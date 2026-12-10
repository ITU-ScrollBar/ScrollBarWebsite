import express from 'express';
import { DocumentReference, Timestamp } from 'firebase-admin/firestore';
import * as admin from 'firebase-admin';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { authenticateRequest, getTicketAccess } from '../httpAuth';
import { listTicketsFor, updateTicketStatus } from '../calendar';
import { drinkCollection, listLimit, mapDrinkSubmission } from '../forms/drinkRoutes';
import { feedbackCollection, mapFeedback } from '../forms/feedbackRoutes';
import { lendingCollection, mapLendingRequest } from '../forms/lendingRoutes';
import { createForm, listForms, listResponses } from '../forms/customFormRoutes';
import { approveAuthRequest, describeAuthRequest, envCollection, getMcpAccess, McpAccess, provider, publicOrigin } from './auth';

const db = admin.firestore();
const DAY_MS = 24 * 60 * 60 * 1000;

// Timestamps become ISO strings and references become paths, so tools can return raw documents.
const toPlain = (doc: admin.firestore.DocumentSnapshot) =>
  JSON.parse(JSON.stringify({ id: doc.id, ...doc.data() }, function (this: Record<string, unknown>, key, value) {
    const raw = this[key];
    if (raw instanceof Timestamp) return raw.toDate().toISOString();
    if (raw instanceof DocumentReference) return raw.path;
    return value;
  }));

const asResult = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });

const dateRange = { from: z.string().optional().describe('ISO date or date-time. Default: today'),
  to: z.string().optional().describe('ISO date or date-time. Default: 60 days after from') };

const parseRange = (from?: string, to?: string) => {
  const start = from ? new Date(from) : new Date(new Date().setHours(0, 0, 0, 0));
  const end = to ? new Date(to) : new Date(start.getTime() + 60 * DAY_MS);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('from and to must be ISO dates, for example 2026-12-31');
  }
  return { start, end };
};

const buildServer = (access: McpAccess, origin: string): McpServer => {
  const server = new McpServer({ name: 'ScrollBar', version: '1.0.0' });
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  server.registerTool('list_users', {
    description: 'List ScrollBar members with contact details, study line, roles and active status.',
    inputSchema: {
      search: z.string().optional().describe('Case-insensitive match on name or email'),
      includeInactive: z.boolean().optional().describe('Include deactivated members. Default false'),
    },
    annotations: readOnly,
  }, async ({ search, includeInactive }) => {
    const needle = search?.toLowerCase();
    const users = (await db.collection('users').get()).docs
      .map((doc) => {
        const u = doc.data();
        return { id: doc.id, displayName: u.displayName, email: u.email, phone: u.phone ?? null,
          studyline: u.studyline ?? null, roles: u.roles ?? [], isAdmin: u.isAdmin === true, active: u.active !== false };
      })
      .filter((u) => includeInactive || u.active)
      .filter((u) => !needle || `${u.displayName} ${u.email}`.toLowerCase().includes(needle));
    return asResult(users);
  });

  server.registerTool('list_events', {
    description: 'List bar events (parties, Friday bars and so on) starting within a date range.',
    inputSchema: dateRange,
    annotations: readOnly,
  }, async ({ from, to }) => {
    const { start, end } = parseRange(from, to);
    const snapshot = await envCollection('events').where('start', '>=', start).where('start', '<=', end).orderBy('start').get();
    return asResult(snapshot.docs.filter((doc) => doc.get('deleted') !== true).map(toPlain));
  });

  server.registerTool('list_shifts', {
    description: 'List shifts starting within a date range, with their event and the anchors and tenders on each.',
    inputSchema: dateRange,
    annotations: readOnly,
  }, async ({ from, to }) => {
    const { start, end } = parseRange(from, to);
    const [shifts, engagements, users] = await Promise.all([
      envCollection('shifts').where('start', '>=', start).where('start', '<=', end).orderBy('start').get(),
      // A shift ends at most a day after it starts, so this window holds every engagement of these shifts.
      envCollection('engagements').where('shiftEnd', '>=', start).where('shiftEnd', '<=', new Date(end.getTime() + DAY_MS)).get(),
      db.collection('users').get(),
    ]);
    const names = new Map(users.docs.map((doc) => [doc.id, doc.get('displayName') as string]));
    const eventIds = [...new Set(shifts.docs.map((doc) => doc.get('eventId') as string).filter(Boolean))];
    const events = eventIds.length ? await db.getAll(...eventIds.map((id) => envCollection('events').doc(id))) : [];
    const eventTitles = new Map(events.map((doc) => [doc.id, doc.get('title') as string | undefined]));

    return asResult(shifts.docs.map((doc) => ({
      ...toPlain(doc),
      eventTitle: eventTitles.get(doc.get('eventId')) ?? null,
      people: engagements.docs
        .filter((e) => e.get('shiftId') === doc.id)
        .map((e) => ({ type: e.get('type'), userId: e.get('userId') ?? null,
          name: names.get(e.get('userId')) ?? null, upForGrabs: e.get('upForGrabs') === true })),
    })));
  });

  server.registerTool('list_form_responses', {
    description: 'List responses to the site forms: equipment lending requests, anonymous feedback or drink builder submissions. Board members only. For forms built in the form builder, use list_custom_forms.',
    inputSchema: { form: z.enum(['lending', 'feedback', 'drinks']) },
    annotations: readOnly,
  }, async ({ form }) => {
    // Same rule as /admin/forms on the site: the board role itself, no admin bypass.
    if (!access.board) {
      return { ...asResult('Form responses are only available to board members.'), isError: true };
    }
    if (form === 'lending') return asResult((await lendingCollection().get()).docs.map(mapLendingRequest));
    if (form === 'feedback') return asResult((await feedbackCollection().get()).docs.map(mapFeedback));
    return asResult((await drinkCollection().orderBy('createdAt', 'desc').limit(listLimit).get()).docs.map(mapDrinkSubmission));
  });

  // Board-built forms: board only, like /admin/formbuilder.
  const boardOnly = (run: () => Promise<unknown>) => async () =>
    access.board ? asResult(await run()) : { ...asResult('Forms are only available to board members.'), isError: true };

  server.registerTool('list_teams', {
    description: 'List the bar teams with their ids, for targeting an internal form at specific teams.',
    annotations: readOnly,
  }, async () => asResult((await envCollection('teams').get()).docs.map(toPlain)));

  server.registerTool('list_custom_forms', {
    description: 'List the forms the board built in the form builder, newest first, with answer counts. Board members only.',
    annotations: readOnly,
  }, boardOnly(listForms));

  server.registerTool('get_custom_form_responses', {
    description: 'Get all answers to one board-built form, newest first. Answers are keyed by question id (see list_custom_forms). Image answers are storage paths. Board members only.',
    inputSchema: { formId: z.string().regex(/^[A-Za-z0-9]{1,64}$/) },
    annotations: readOnly,
  }, async ({ formId }) => boardOnly(() => listResponses(formId))());

  server.registerTool('create_custom_form', {
    description: 'Create and schedule a form, like the board form builder does. It goes live for its audience at publishAt and closes at the deadline. '
      + 'Internal forms are for signed-in tenders (optionally only some teams); external forms are open to anyone with the link. '
      + 'With reminderDaysBefore 1 or 2, tenders who have not answered an internal form get a reminder email. Board members only. Returns the form link.',
    inputSchema: {
      title: z.string(),
      description: z.string().default(''),
      visibility: z.enum(['internal', 'external']),
      questions: z.array(z.object({
        id: z.string().regex(/^[\w-]{1,64}$/).optional().describe('Unique, letters, digits, - or _. Generated when left out'),
        label: z.string(),
        type: z.enum(['short_text', 'long_text', 'single_choice', 'multiple_choice', 'rating', 'image'])
          .describe('image answers (photo uploads) work on internal forms only'),
        required: z.boolean().default(false),
        options: z.array(z.string()).optional().describe('Choice questions only'),
        scaleMin: z.number().int().optional().describe('Rating questions only: lowest value, -100 to 100. Default 1'),
        scaleMax: z.number().int().optional().describe('Rating questions only: highest value, -100 to 100, above scaleMin. Default 5'),
      })).min(1),
      publishAt: z.string().describe('ISO date-time the form opens, e.g. 2026-12-31T18:00:00Z. Use the current time to open it now'),
      deadline: z.string().describe('ISO date-time the form closes'),
      reminderDaysBefore: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0),
      maxResponses: z.number().int().default(0).describe('0 means no limit'),
      targetTeamIds: z.array(z.string()).default([]).describe('Internal forms only; empty means every tender'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => {
    if (!access.board) {
      return { ...asResult('Forms are only available to board members.'), isError: true };
    }
    // Same validation as the form builder's API, so the tool can't store a form the site can't show.
    const created = await createForm({
      ...input,
      // The auto- prefix keeps generated ids clear of ids the caller picked.
      questions: input.questions.map((q, i) => ({
        ...q,
        id: q.id ?? `auto-${i + 1}`,
        scaleMin: q.type === 'rating' ? q.scaleMin ?? 1 : undefined,
        scaleMax: q.type === 'rating' ? q.scaleMax ?? 5 : undefined,
      })),
    }, access.uid);
    if (typeof created === 'string') {
      return { ...asResult(created), isError: true };
    }
    return asResult({ ...created, link: `${origin}/forms/${created.id}` });
  });

  // Tickets follow the site's ticket board rules (getTicketAccess), checked on every call.
  const noTicketAccess = { ...asResult('You do not have access to tickets.'), isError: true };
  const ticketStatus = z.enum(['open', 'in_progress', 'resolved']);

  server.registerTool('list_tickets', {
    description: 'List tickets from the ticket board (IT, bar and other requests), most recently updated first. Status in_progress is the Doing column, resolved is Done.',
    inputSchema: { status: ticketStatus.optional().describe('Only tickets with this status') },
    annotations: readOnly,
  }, async ({ status }) => {
    const ticketAccess = await getTicketAccess(access.uid);
    if (!ticketAccess) return noTicketAccess;
    const tickets = await listTicketsFor(ticketAccess);
    return asResult(status ? tickets.filter((t) => t.status === status) : tickets);
  });

  server.registerTool('set_ticket_status', {
    description: 'Move a ticket to open, in_progress (Doing) or resolved (Done), like dragging it on the ticket board.',
    inputSchema: { ticketId: z.string().regex(/^[A-Za-z0-9]{1,64}$/), status: ticketStatus },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ ticketId, status }) => {
    const ticketAccess = await getTicketAccess(access.uid);
    if (!ticketAccess) return noTicketAccess;
    const result = await updateTicketStatus(ticketId, status, ticketAccess);
    if (result !== 'ok') {
      return { ...asResult(result === 'not_found' ? 'Ticket not found' : 'You can only change IT tickets'), isError: true };
    }
    return asResult({ ok: true, ticketId, status });
  });

  return server;
};

const app = express();
// Cloud Functions sits behind Google's proxies; the SDK's rate limiters key on req.ip.
app.set('trust proxy', true);
const rateLimit = { validate: false };

app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (req, res) => {
  const origin = publicOrigin(req);
  res.json({ resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: 'ScrollBar' });
});

// Hand-written because the SDK's mcpAuthRouter puts /register at the site root, where the signup page lives.
app.get('/.well-known/oauth-authorization-server', (req, res) => {
  const origin = publicOrigin(req);
  res.json({
    issuer: origin,
    authorization_endpoint: `${origin}/mcp/authorize`,
    token_endpoint: `${origin}/mcp/token`,
    registration_endpoint: `${origin}/mcp/register`,
    revocation_endpoint: `${origin}/mcp/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    revocation_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
  });
});

// The SDK only reads client credentials from the form body; RFC 6749 clients may send HTTP Basic instead.
const basicClientAuth: express.RequestHandler = (req, _res, next) => {
  const header = req.get('authorization');
  if (header?.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString();
    const colon = decoded.indexOf(':');
    if (colon < 0) {
      next();
      return;
    }
    req.body = {
      ...req.body,
      client_id: decodeURIComponent(decoded.slice(0, colon)),
      client_secret: decodeURIComponent(decoded.slice(colon + 1)),
    };
  }
  next();
};
app.use(['/mcp/token', '/mcp/revoke'], express.urlencoded({ extended: false }), basicClientAuth);

app.use('/mcp/authorize', authorizationHandler({ provider, rateLimit }));
app.use('/mcp/token', tokenHandler({ provider, rateLimit }));
// Secrets never expire, so a connector keeps refreshing without a new sign-in.
app.use('/mcp/register', clientRegistrationHandler({ clientsStore: provider.clientsStore, clientSecretExpirySeconds: 0, rateLimit }));
app.use('/mcp/revoke', revocationHandler({ provider, rateLimit }));

const isRequestId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9]{1,64}$/.test(value);

app.get('/mcp/request/:id', async (req, res) => {
  try {
    const info = isRequestId(req.params.id) ? await describeAuthRequest(req.params.id) : null;
    if (!info) {
      res.status(404).send('This sign-in link has expired. Start connecting again from your AI tool.');
      return;
    }
    res.json(info);
  } catch (error) {
    console.error('MCP request lookup error', error);
    res.status(500).send('Unable to load the sign-in request');
  }
});

app.post('/mcp/approve', express.json(), async (req, res) => {
  try {
    const uid = await authenticateRequest(req, res);
    if (!uid) {
      return;
    }
    if (!(await getMcpAccess(uid))) {
      res.status(403).send('Only admins and board members can connect AI tools');
      return;
    }
    const requestId = req.body?.request;
    const redirect = isRequestId(requestId) ? await approveAuthRequest(requestId, uid) : null;
    if (!redirect) {
      res.status(400).send('This sign-in link has expired. Start connecting again from your AI tool.');
      return;
    }
    res.json({ redirect });
  } catch (error) {
    console.error('MCP approve error', error);
    res.status(500).send('Unable to connect the AI tool');
  }
});

app.post('/mcp', express.json(), (req, res, next) =>
  requireBearerAuth({ verifier: provider, resourceMetadataUrl: `${publicOrigin(req)}/.well-known/oauth-protected-resource/mcp` })(req, res, next),
async (req, res) => {
  try {
    // Stateless: a fresh server per request, so any function instance can answer.
    const server = buildServer(req.auth!.extra as McpAccess, publicOrigin(req));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('MCP request error', error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  }
});

app.all('/mcp', (_req, res) => {
  res.status(405).set('Allow', 'POST').send('Method not allowed');
});

export default app;
