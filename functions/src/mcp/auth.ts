import { createHash, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import * as admin from 'firebase-admin';
import type { OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthClientInformationFull, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { InvalidClientMetadataError, InvalidGrantError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { resolveEnv } from '../httpAuth';
import { Role } from '../types/types-file';

const db = admin.firestore();
export const envCollection = (name: string) => db.collection('env').doc(resolveEnv()).collection(name);

const ACCESS_TTL_SECONDS = 60 * 60;
// Sliding: every refresh issues a new refresh token, so only 90 days without use signs an admin out.
const REFRESH_TTL_SECONDS = 90 * 24 * 60 * 60;
const CODE_TTL_MS = 10 * 60 * 1000;

// Codes and tokens are stored by hash only, so reading the collection never yields a usable one.
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const newSecret = () => randomBytes(32).toString('base64url');
const grants = () => envCollection('mcpGrants');

// Behind Hosting the function sees its own host, so the site's host comes from x-forwarded-host.
export const publicOrigin = (req: Request): string =>
  `https://${(req.get('x-forwarded-host') ?? req.get('host') ?? '').split(',')[0].trim()}`;

export type McpAccess = { uid: string; board: boolean };

// Admins and board members get in. Board-only data (form responses) is checked per tool, as on the site.
export const getMcpAccess = async (uid: string): Promise<McpAccess | null> => {
  const user = (await db.collection('users').doc(uid).get()).data();
  if (!user || user.active === false) {
    return null;
  }
  const board = Array.isArray(user.roles) && user.roles.includes(Role.BOARD);
  return user.isAdmin === true || board ? { uid, board } : null;
};

type Grant = {
  kind: 'code' | 'access' | 'refresh';
  uid: string;
  clientId: string;
  scopes: string[];
  expiresAt: number;
  codeChallenge?: string;
  redirectUri?: string;
};

const readGrant = async (secret: string, kind: Grant['kind'], clientId?: string) => {
  const ref = grants().doc(hash(secret));
  const grant = (await ref.get()).data() as Grant | undefined;
  if (!grant || grant.kind !== kind || grant.expiresAt < Date.now() || (clientId && grant.clientId !== clientId)) {
    return null;
  }
  return { ref, grant };
};

// The exists precondition makes a code or refresh token single-use even under concurrent requests.
const consume = (ref: admin.firestore.DocumentReference) =>
  ref.delete({ exists: true }).catch(() => {
    throw new InvalidGrantError('This grant was already used');
  });

const issueTokens = async (uid: string, clientId: string, scopes: string[]): Promise<OAuthTokens> => {
  if (!(await getMcpAccess(uid))) {
    throw new InvalidGrantError('This account no longer has admin or board access');
  }
  const accessToken = newSecret();
  const refreshToken = newSecret();
  const batch = db.batch();
  const base = { uid, clientId, scopes };
  batch.set(grants().doc(hash(accessToken)), { ...base, kind: 'access', expiresAt: Date.now() + ACCESS_TTL_SECONDS * 1000 });
  batch.set(grants().doc(hash(refreshToken)), { ...base, kind: 'refresh', expiresAt: Date.now() + REFRESH_TTL_SECONDS * 1000 });
  await batch.commit();
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: scopes.join(' '),
  };
};

// What the consent page shows. Read from the stored request, never the URL, so a crafted link can't
// pass an attacker's client off as Claude: the redirect host shows where the approval really goes.
export const describeAuthRequest = async (requestId: string) => {
  const request = (await envCollection('mcpAuthRequests').doc(requestId).get()).data();
  if (!request || request.expiresAt < Date.now()) {
    return null;
  }
  return { client: (request.clientName as string | null) ?? 'An AI tool', redirectHost: new URL(request.redirectUri).host };
};

/**
 * Called by the site's /connect-ai page once a signed-in admin or board member clicks Allow.
 * Returns the client's redirect URL carrying a one-time code.
 */
export const approveAuthRequest = async (requestId: string, uid: string): Promise<string | null> => {
  const ref = envCollection('mcpAuthRequests').doc(requestId);
  const request = (await ref.get()).data();
  // The exists precondition stops two concurrent approvals from both minting a code.
  if (!request || request.expiresAt < Date.now() || !(await ref.delete({ exists: true }).then(() => true, () => false))) {
    return null;
  }

  const code = newSecret();
  await grants().doc(hash(code)).set({
    kind: 'code',
    uid,
    clientId: request.clientId,
    scopes: request.scopes,
    codeChallenge: request.codeChallenge,
    redirectUri: request.redirectUri,
    expiresAt: Date.now() + CODE_TTL_MS,
  });

  const redirect = new URL(request.redirectUri);
  redirect.searchParams.set('code', code);
  if (request.state) {
    redirect.searchParams.set('state', request.state);
  }
  return redirect.href;
};

// Only known AI tools may register, so a phishing link can't send an admin's approval to an attacker's site.
const ALLOWED_REDIRECT_HOSTS = new Set(['claude.ai', 'claude.com', 'chatgpt.com']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const isAllowedRedirect = (uri: string) => {
  const { protocol, hostname } = new URL(uri);
  return (protocol === 'https:' && ALLOWED_REDIRECT_HOSTS.has(hostname)) || (protocol === 'http:' && LOOPBACK_HOSTS.has(hostname));
};

// shortcut: expired grants and auth requests are only deleted when used; add a Firestore TTL policy on expiresAt if they pile up.
export const provider: OAuthServerProvider = {
  clientsStore: {
    getClient: async (clientId) =>
      (await envCollection('mcpClients').doc(clientId).get()).data() as OAuthClientInformationFull | undefined,
    registerClient: async (client) => {
      const full = client as OAuthClientInformationFull;
      if (!full.redirect_uris.every(isAllowedRedirect)) {
        throw new InvalidClientMetadataError('Only Claude, ChatGPT and local apps can connect to ScrollBar');
      }
      // JSON round trip drops undefined fields, which Firestore refuses.
      await envCollection('mcpClients').doc(full.client_id).set(JSON.parse(JSON.stringify(full)));
      return full;
    },
  },

  // The user signs in on the site itself, where they are usually already logged in.
  async authorize(client, params, res) {
    const ref = envCollection('mcpAuthRequests').doc();
    await ref.set({
      clientId: client.client_id,
      clientName: client.client_name ?? null,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state ?? null,
      scopes: params.scopes ?? [],
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    const page = new URL('/connect-ai', publicOrigin(res.req));
    page.searchParams.set('request', ref.id);
    res.redirect(page.href);
  },

  async challengeForAuthorizationCode(client, code) {
    const found = await readGrant(code, 'code', client.client_id);
    if (!found?.grant.codeChallenge) {
      throw new InvalidGrantError('Invalid or expired authorization code');
    }
    return found.grant.codeChallenge;
  },

  async exchangeAuthorizationCode(client, code, _codeVerifier, redirectUri) {
    const found = await readGrant(code, 'code', client.client_id);
    if (!found || (redirectUri && redirectUri !== found.grant.redirectUri)) {
      throw new InvalidGrantError('Invalid or expired authorization code');
    }
    await consume(found.ref);
    return issueTokens(found.grant.uid, client.client_id, found.grant.scopes);
  },

  async exchangeRefreshToken(client, refreshToken) {
    const found = await readGrant(refreshToken, 'refresh', client.client_id);
    if (!found) {
      throw new InvalidGrantError('Invalid or expired refresh token');
    }
    await consume(found.ref);
    return issueTokens(found.grant.uid, client.client_id, found.grant.scopes);
  },

  // Role and active status are re-checked on every request, so removing a role cuts access within one call.
  async verifyAccessToken(token) {
    const found = await readGrant(token, 'access');
    const access = found && (await getMcpAccess(found.grant.uid));
    if (!found || !access) {
      throw new InvalidTokenError('Invalid or expired token');
    }
    return {
      token,
      clientId: found.grant.clientId,
      scopes: found.grant.scopes,
      expiresAt: Math.floor(found.grant.expiresAt / 1000),
      extra: access,
    };
  },

  async revokeToken(client, { token }) {
    const found = (await readGrant(token, 'access', client.client_id)) ?? (await readGrant(token, 'refresh', client.client_id));
    await found?.ref.delete();
  },
};
