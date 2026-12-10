// End-to-end check of the MCP connector (OAuth sign-in, tools, refresh, role removal).
// Run after `npm run build`, with Firestore and Auth emulators on 8080/9099:
//   firebase emulators:start --only firestore,auth --project demo-mcp
//   node scripts/test-mcp.js
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099';
process.env.GCLOUD_PROJECT='demo-mcp';
process.env.VITE_APP_ENV='dev';
const assert = require('node:assert');
const crypto = require('node:crypto');
const F = require('node:path').join(__dirname, '..');
const admin = require(F + '/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-mcp' });
const app = require(F + '/lib/mcp').default;
const db = admin.firestore();
const { semesterKey } = require(F + '/lib/types/types-file');
assert.equal(semesterKey(new Date('2026-07-31T21:30:00Z')), '2026-spring'); // 23:30 Danish time
assert.equal(semesterKey(new Date('2026-07-31T22:30:00Z')), '2026-autumn'); // 00:30 on 1 August
assert.equal(semesterKey(new Date('2026-12-31T23:30:00Z')), '2027-spring');
(async () => {
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const H = { 'x-forwarded-host': 'scrollbar.test' };
  const user = await admin.auth().createUser({ email: `a${Date.now()}@x.dk`, password: 'secret123' });
  await db.doc(`users/${user.uid}`).set({ displayName: 'Ada Admin', email: user.email, phone: '123', isAdmin: true, roles: [], active: true });
  await db.doc('users/other').set({ displayName: 'Tim Tender', email: 't@x.dk', roles: ['tender'], active: true });
  const ev = db.collection('env/dev/events').doc('ev1');
  const soon = new Date(Date.now() + 3 * 86400000);
  await ev.set({ title: 'Friday bar', start: soon, end: new Date(soon.getTime() + 6 * 3600000), deleted: false });
  await db.doc('env/dev/shifts/s1').set({ title: 'Opening', eventId: 'ev1', start: soon, end: new Date(soon.getTime() + 3 * 3600000) });
  await db.doc('env/dev/engagements/e1').set({ shiftId: 's1', userId: 'other', type: 'tender', shiftEnd: new Date(soon.getTime() + 3 * 3600000), upForGrabs: false });
  // Real shift docs carry an empty id field; the doc id must win.
  await db.doc('env/dev/shifts/s1').update({ id: '' });
  // A shift moved after sign-up: its engagement still has the old shiftEnd, months earlier.
  await db.doc('env/dev/shifts/s2').set({ id: '', title: 'Closing', eventId: 'ev1', start: soon, end: soon });
  await db.doc('env/dev/engagements/e2').set({ shiftId: 's2', userId: 'other', type: 'anchor', shiftEnd: new Date('2026-01-01'), upForGrabs: false });
  // A shift whose event was deleted must not show up.
  await db.doc('env/dev/events/evGone').set({ title: 'Cancelled', start: soon, end: soon, deleted: true });
  await db.doc('env/dev/shifts/s3').set({ title: 'Ghost', eventId: 'evGone', start: soon, end: soon });
  await db.doc('env/dev/engagements/e3').set({ shiftId: 's3', userId: 'other', type: 'tender', shiftEnd: soon, upForGrabs: false });
  await db.doc('users/other').update({ 'archivedShiftStats.dev': { count: 5, semesters: { '2025-autumn': 2 } } });

  let r = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401); console.log('401 header:', r.headers.get('www-authenticate'));
  console.log('AS metadata:', await (await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: H })).json());
  console.log('PRM:', await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`, { headers: H })).json());

  const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
  const client = await (await fetch(`${base}/mcp/register`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: 'Claude', token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  r = await fetch(`${base}/mcp/register`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'], client_name: 'Claude' }) });
  assert.equal(r.status, 400); console.log('unknown redirect host refused');
  console.log('client', client.client_id, !!client.client_secret, client.client_secret_expires_at);
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'st8' });
  r = await fetch(`${base}/mcp/authorize?${q}`, { headers: H, redirect: 'manual' });
  const loc = new URL(r.headers.get('location')); console.log('authorize ->', r.status, loc.href);
  console.log('request info', await (await fetch(`${base}/mcp/request/${loc.searchParams.get('request')}`, { headers: H })).json());
  const idToken = (await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: user.email, password: 'secret123', returnSecureToken: true }) })).json()).idToken;
  r = await fetch(`${base}/mcp/approve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: JSON.stringify({ request: loc.searchParams.get('request') }) });
  const { redirect } = await r.json(); console.log('approve ->', redirect);
  const code = new URL(redirect).searchParams.get('code'); assert.equal(new URL(redirect).searchParams.get('state'), 'st8');
  const tok = (body) => fetch(`${base}/mcp/token`, { method: 'POST', headers: { ...H, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, ...body }) });
  r = await tok({ grant_type: 'authorization_code', code, code_verifier: 'wrong'.padEnd(43, 'x'), redirect_uri: redirectUri }); console.log('bad verifier', r.status);
  r = await tok({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri });
  let tokens = await r.json(); console.log('tokens', r.status, Object.keys(tokens));
  r = await tok({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }); console.log('code reuse', r.status);

  const call = async (method, params, token = tokens.access_token) => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...H, 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return res.status === 200 ? res.json() : res.status;
  };
  console.log('init', JSON.stringify(await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).slice(0, 150));
  console.log('tools', (await call('tools/list', {})).result.tools.map(t => t.name));
  const shiftsRes = JSON.parse((await call('tools/call', { name: 'list_shifts', arguments: {} })).result.content[0].text);
  assert.deepEqual(shiftsRes.map(x => x.id).sort(), ['s1', 's2']);
  assert.equal(shiftsRes.find(x => x.id === 's2').people[0].name, 'Tim Tender');
  const member = JSON.parse((await call('tools/call', { name: 'get_member_shifts', arguments: { userId: 'other' } })).result.content[0].text);
  console.log('member shifts', JSON.stringify(member).slice(0, 200));
  assert.equal(member.profileShiftCount, 8); // 3 live engagements + 5 archived, like the profile
  assert.equal(member.pastShiftCount, 5); assert.equal(member.upcomingShiftCount, 0); // ev1 has shiftsPublished unset = draft
  assert.deepEqual(member.shifts.map(x => x.id).sort(), ['s1', 's2']);
  assert.deepEqual(member.archivedShiftsBySemester, { '2025-autumn': 2 });
  for (const [name, args] of [['list_users', { search: 'tim' }], ['list_events', {}], ['list_shifts', {}], ['list_form_responses', { form: 'feedback' }], ['create_custom_form', { title: 'T', visibility: 'external', publishAt: 'x', deadline: 'y', questions: [{ label: 'Q', type: 'short_text' }] }], ['list_events', { from: 'nope' }]]) {
    console.log(name, JSON.stringify((await call('tools/call', { name, arguments: args })).result).slice(0, 400));
  }
  r = await fetch(`${base}/mcp/token`, { method: 'POST', headers: { ...H, 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64') }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }) });
  tokens = await r.json(); console.log('basic-auth refresh', r.status, !!tokens.access_token);
  r = await tok({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }); const t2 = await r.json(); console.log('refresh', r.status, !!t2.access_token);
  r = await tok({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }); console.log('refresh reuse', r.status);
  await db.doc(`users/${user.uid}`).update({ roles: ['board'] , isAdmin: false});
  console.log('board feedback', JSON.stringify((await call('tools/call', { name: 'list_form_responses', arguments: { form: 'feedback' } }, t2.access_token)).result).slice(0, 200));
  const tool = async (name, args) => (await call('tools/call', { name, arguments: args }, t2.access_token)).result;
  const now = Date.now();
  let res = await tool('create_custom_form', { title: 'Xmas party', visibility: 'internal', publishAt: new Date(now).toISOString(), deadline: new Date(now + 7 * 864e5).toISOString(),
    questions: [{ label: 'Coming?', type: 'single_choice', options: ['Yes', 'No'], required: true }, { label: 'How excited?', type: 'rating', scaleMax: 5 }] });
  const form = JSON.parse(res.content[0].text); console.log('create form', form);
  assert.ok(form.link.endsWith(`/forms/${form.id}`));
  res = await tool('create_custom_form', { title: 'Bad', visibility: 'external', publishAt: 'x', deadline: 'y', questions: [{ label: 'Q', type: 'short_text' }] });
  console.log('bad form', res.isError, res.content[0].text);
  await db.collection(`env/dev/customForms/${form.id}/responses`).add({ answers: { 'auto-1': 'Yes', 'auto-2': 4 }, userRef: db.doc('users/other'), submittedAt: new Date() });
  console.log('list forms', (await tool('list_custom_forms', {})).content[0].text.slice(0, 200));
  console.log('responses', (await tool('get_custom_form_responses', { formId: form.id })).content[0].text);
  console.log('teams', (await tool('list_teams', {})).content[0].text.slice(0, 100));
  await db.doc('env/dev/tickets/t1').set({ title: 'Tap broken', department: 'bar', status: 'open', createdAt: new Date() });
  const tcall = async (name, args) => (await call('tools/call', { name, arguments: args }, t2.access_token)).result;
  console.log('tickets', (await tcall('list_tickets', { status: 'open' })).content[0].text.slice(0, 120));
  console.log('set status', (await tcall('set_ticket_status', { ticketId: 't1', status: 'resolved' })).content[0].text);
  assert.equal((await db.doc('env/dev/tickets/t1').get()).get('status'), 'resolved');
  assert.ok((await db.doc('env/dev/tickets/t1').get()).get('resolvedAt'));
  const missing = await tcall('set_ticket_status', { ticketId: 'nope', status: 'open' });
  console.log('missing ticket', missing.isError, missing.content[0].text, (await db.doc('env/dev/tickets/nope').get()).exists);
  assert.equal(missing.isError, true); assert.equal((await db.doc('env/dev/tickets/nope').get()).exists, false);
  await db.doc(`users/${user.uid}`).update({ roles: [] });
  console.log('after role removal', await call('tools/list', {}, t2.access_token));
  server.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
