import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import notesHandler from '../api/notes.js';
import { createDeviceKey, proofMessage } from '../public/device-proof.js';
import { registrationPath, startVault } from './fixtures/stage11-vault.mjs';
import { runAttackChecks } from '../src/attack-check.mjs';
import { fixtureEnv } from './stage10-policy-fixture.mjs';
import { practiceNote, digest } from '../scripts/recovery-check.mjs';

let vault;
before(async () => { vault = await startVault(); });
after(async () => { await vault?.close(); });

async function registered(status = 'approved', role) {
  const session = await vault.user(role);
  const device = await vault.enroll(session);
  if (status !== 'pending') await vault.decide(device.id, status);
  return { session, device, request: (...args) => vault.signed(session, device, ...args) };
}

test('registration is bound to the authenticated subject and one non-extractable key', async () => {
  const { session, device, request } = await registered('pending');
  assert.equal(device.privateKey.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('jwk', device.privateKey));
  const retry = () => vault.call(registrationPath, { method: 'POST', session,
    body: JSON.stringify({ publicKey: device.publicKey }) });
  const receipts = await Promise.all([retry(), retry()]);
  for (const result of receipts) assert.deepEqual(result, { status: 200, data: { id: device.id } });
  const { rows } = await vault.db.query('select owner_id, public_key, status from stage11_devices where id=$1', [device.id]);
  assert.deepEqual(rows, [{ owner_id: session.user.id, public_key: device.publicKey, status: 'pending' }]);
  const pending = await request(registrationPath);
  assert.equal(pending.data.status, 'pending');
  assert.deepEqual(Object.keys(pending.data).sort(), ['expiresAt', 'status']);
  assert.equal((await request('/api/notes')).status, 403);
  await vault.decide(device.id, 'revoked');
  await retry();
  assert.equal((await request(registrationPath)).data.status, 'revoked');
});

test('registration accepts only a public key and exposes no approval action', async () => {
  const { session, device, request } = await registered('pending');
  for (const fields of [{ status: 'approved' }, { owner_id: randomUUID() }, { role: 'instructor' },
    { expires_at: new Date().toISOString() }, { publicKey: 'invalid' }]) {
    const result = await vault.call(registrationPath, { session, method: 'POST',
      body: JSON.stringify({ publicKey: device.publicKey, ...fields }) });
    assert.equal(result.status, 400);
  }
  assert.equal((await request(registrationPath, 'PATCH', { status: 'approved' })).status, 405);
  assert.equal((await request(registrationPath)).data.status, 'pending');
});

test('migration and read-only inspection enforce RLS, column grants and RPC ACLs', async () => {
  const sql = await readFile(new URL('../db/stage11-check-permissions.sql', import.meta.url), 'utf8');
  const { rows } = await vault.db.query(sql);
  assert.equal(rows.length, 12);
  assert.ok(rows.every(row => row.permissions_ok === true));
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const refused = role === 'service_role' ? [] : ['select * from stage11_devices',
      "select stage11_consume_proof(gen_random_uuid(),gen_random_uuid(),'student','fixture',gen_random_uuid(),1)"];
    refused.push("update stage11_devices set status='approved'", 'select * from stage11_used_proofs');
    for (const statement of refused) {
      await assert.rejects(vault.db.transaction(async tx => {
        await tx.exec('set local role ' + role);
        await tx.exec(statement);
      }), { code: '42501' });
    }
  }
});

for (const state of ['pending', 'approved', 'denied', 'revoked', 'expired']) {
  test('signed status and protected access for ' + state, async () => {
    const { request } = await registered(state);
    const result = await request(registrationPath);
    assert.equal(result.status, 200);
    assert.equal(result.data.status, state);
    const notes = await request('/api/notes');
    assert.equal(notes.status, state === 'approved' ? 200 : 403);
    if (state === 'approved') assert.deepEqual(notes.data, []);
    else assert.equal(notes.data.status, state);
  });
}

test('database time expires pending and approved records; final admission observes revocation', async () => {
  for (const original of ['pending', 'approved']) {
    const { device, request } = await registered(original);
    await vault.db.query("update stage11_devices set expires_at=now()-interval '1 second' where id=$1", [device.id]);
    assert.equal((await request(registrationPath)).data.status, 'expired');
    assert.equal((await request('/api/notes')).status, 403);
  }
  const { device, request } = await registered();
  vault.controls.beforeConsume = () => vault.decide(device.id, 'revoked');
  try { assert.equal((await request('/api/notes')).data.status, 'revoked'); }
  finally { delete vault.controls.beforeConsume; }
});

test('anonymous requests, missing signatures and client approval flags never open vault resources', async () => {
  const { session, device } = await registered();
  const id = randomUUID();
  const routes = [['/api/notes', 'GET'], ['/api/notes/' + id, 'GET'], ['/api/notes/restore', 'POST'],
    ['/api/announcements', 'GET'], ['/api/announcements/' + id, 'GET'], ['/api/instructor/announcements', 'GET'],
    ['/api/instructor/announcements/' + id, 'PUT'], [registrationPath, 'GET']];
  const before = vault.controls.vaultRequests;
  for (const [path, method] of routes) {
    const proof = await vault.proof(session, device, path, method);
    assert.equal((await vault.call(path, { method, headers: proof })).status, 401);
    delete proof['x-vault-signature'];
    assert.equal((await vault.call(path, { method, session, headers: { ...proof, 'x-device-approved': 'true' } })).status, 403);
  }
  assert.equal((await vault.call(registrationPath, { method: 'POST', body: '{}' })).status, 401);
  assert.equal(vault.controls.vaultRequests, before);
});

test('wrong key, stale and future signed proofs are rejected before vault storage', async () => {
  const { session, device } = await registered();
  const wrong = { ...await createDeviceKey(), id: device.id };
  const path = '/api/notes';
  const before = vault.controls.vaultRequests;
  assert.equal((await vault.signed(session, wrong, path)).status, 403);
  for (const shift of [-120, 120]) {
    const issuedAt = String(Math.floor(Date.now() / 1000) + shift);
    const proofId = randomUUID();
    const digest = createHash('sha256').update('').digest('base64url');
    const message = proofMessage({ scope: 'student', userId: session.user.id, deviceId: device.id,
      method: 'GET', target: path, digest, issuedAt, proofId });
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.privateKey, Buffer.from(message));
    const headers = { 'x-vault-proof': proofId, 'x-vault-device': device.id, 'x-vault-time': issuedAt,
      'x-vault-signature': Buffer.from(signature).toString('base64url') };
    assert.equal((await vault.call(path, { session, headers })).status, 403);
    const { rows } = await vault.db.query('select stage11_consume_proof($1,$2,$3,$4,$5,$6) as result',
      [device.id, session.user.id, 'student', device.publicKey, proofId, Number(issuedAt)]);
    assert.deepEqual(rows, [{ result: null }]);
  }
  assert.equal(vault.controls.vaultRequests, before);
});

test('method, actual item path, query order/encoding and exact UTF-8 body are signed', async () => {
  const { session, device } = await registered();
  const target = '/api/notes?a=%2F&b=1&b=2';
  const body = JSON.stringify({ title: '연습', body: 'line\n2' });
  const headers = await vault.proof(session, device, target, 'POST', body);
  const before = vault.controls.vaultRequests;
  for (const [path, method, raw] of [
    [target, 'GET', body], [target.replace('notes', 'announcements'), 'POST', body],
    [target.replace('%2F', '%2f'), 'POST', body], [target.replace('1&b=2', '2&b=1'), 'POST', body],
    [target, 'POST', body + ' '], [target, 'POST', body.replace('line', 'changed')], [target, 'POST', undefined]
  ]) {
    const result = await vault.call(path, { method, body: raw, session, headers: { ...headers, 'x-original-url': target } });
    // Use the notes item route for a method-preserving path check below. A
    // read-only announcements route also rejects POST at its method gate.
    assert.equal(result.status, path.startsWith('/api/announcements') ? 405 : 403);
  }
  const item = '/api/notes/' + randomUUID();
  const itemProof = await vault.proof(session, device, item);
  assert.equal((await vault.call('/api/notes/' + randomUUID(), { session, headers: itemProof })).status, 403);
  assert.equal(vault.controls.vaultRequests, before);
  const saved = await vault.call(target, { method: 'POST', session, body, headers });
  assert.equal(saved.status, 201);
  const actual = await vault.signed(session, device, '/api/notes/' + saved.data.id + '?id=' + randomUUID());
  assert.equal(actual.data.id, saved.data.id);
});

test('atomic replay admission allows one concurrent write and rejects later reuse', async () => {
  const { session, device } = await registered();
  const body = JSON.stringify({ title: '동시 요청', body: '연습' });
  const path = '/api/notes';
  const headers = await vault.proof(session, device, path, 'POST', body);
  const send = () => vault.call(path, { method: 'POST', session, body, headers });
  const results = await Promise.all(Array.from({ length: 8 }, send));
  assert.deepEqual(results.map(r => r.status).sort(), [201, 403, 403, 403, 403, 403, 403, 403]);
  assert.equal((await send()).status, 403);
  const { rows } = await vault.db.query('select count(*)::int as n from notes where owner_id=$1', [session.user.id]);
  assert.deepEqual(rows, [{ n: 1 }]);
});

test('loopback HTTP verifies the received bytes and dispatches only their decoded JSON', async t => {
  const { session, device } = await registered();
  const server = createServer((req, res) => {
    // A parser's earlier interpretation must never become the protected input.
    req.body = { title: 'different', body: 'different' };
    res.status = code => { res.statusCode = code; return res; };
    res.json = value => res.end(JSON.stringify(value));
    void notesHandler(req, res).catch(() => { res.statusCode = 500; res.end(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const path = '/api/notes?q=%2f&q=2';
  const body = JSON.stringify({ title: '한글', body: '연습' });
  const headers = await vault.proof(session, device, path, 'POST', body);
  function send(raw) {
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port: server.address().port, path, method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', authorization: 'Bearer ' + session.access_token } }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      const bytes = Buffer.from(raw);
      const cut = bytes.indexOf(Buffer.from('한')) + 1;
      req.write(bytes.subarray(0, cut));
      req.end(bytes.subarray(cut));
    });
  }
  assert.equal(await send(body + ' '), 403);
  assert.equal(await send(body), 201);
  const result = await vault.signed(session, device, '/api/notes');
  assert.equal(result.data[0].title, '한글');
  assert.equal(result.data[0].body, '연습');
});

test('approval lookup or replay store failure closes registration, status and protected operations', async () => {
  const { session, device, request } = await registered();
  const before = vault.controls.vaultRequests;
  try {
    for (const table of ['stage11_devices', 'rpc/stage11_consume_proof']) {
      vault.controls.unavailable = table;
      assert.equal((await request(registrationPath)).status, 503);
      assert.equal((await request('/api/notes', 'POST', { title: '임시', body: '' })).status, 503);
    }
    vault.controls.unavailable = 'stage11_devices';
    assert.equal((await vault.call(registrationPath, { session, method: 'POST',
      body: JSON.stringify({ publicKey: device.publicKey }) })).status, 503);
  } finally { vault.controls.unavailable = ''; }
  assert.equal(vault.controls.vaultRequests, before);
});

test('a different owner or judge identity cannot borrow an approved student registration', async () => {
  const { session, device } = await registered();
  const other = await vault.user();
  const judge = await vault.judge(session.user.id);
  const headers = await vault.proof(session, device, '/api/notes');
  for (const different of [other, judge]) {
    assert.equal((await vault.call('/api/notes', { session: different, headers })).status, 403);
    assert.equal((await vault.signed(different, device, registrationPath)).status, 403);
    assert.equal((await vault.call('/api/notes', { session: different })).status, 403);
  }
  const separate = await vault.enroll(judge);
  assert.equal((await vault.signed(judge, separate, registrationPath)).data.status, 'pending');
});

test('approved owner CRUD, cross-owner refusals and recovery retain their original checks', async () => {
  const owner = await registered();
  const other = await registered();
  const input = { title: '임시', body: '가상' };
  const created = await owner.request('/api/notes', 'POST', input);
  assert.equal(created.status, 201);
  const { id } = created.data;
  const item = '/api/notes/' + id;
  assert.equal((await owner.request('/api/notes')).data.length, 1);
  assert.equal((await owner.request(item)).data.id, id);
  assert.equal((await owner.request(item, 'PUT', { ...input, body: '수정' })).data.body, '수정');
  assert.deepEqual((await other.request('/api/notes')).data, []);
  for (const verb of ['GET', 'PUT', 'DELETE']) assert.equal((await other.request(item, verb, verb === 'PUT' ? input : undefined)).status, 404);
  assert.equal((await owner.request(item, 'DELETE')).status, 200);
  vault.backup({ id, owner_id: owner.session.user.id, title: input.title, content: input.body });
  const restore = '/api/notes/restore';
  assert.equal((await other.request(restore, 'POST', { id })).status, 404);
  assert.equal((await owner.request(restore, 'POST', { id, owner_id: owner.session.user.id })).status, 400);
  assert.equal((await owner.request(restore, 'POST', { id })).status, 201);
  assert.equal((await owner.request(restore, 'POST', { id })).data.result, 'already_present');
  assert.equal((await owner.request(item)).data.body, input.body);
});

test('approved devices still need the instructor role and correct announcement audience', async () => {
  const student = await registered();
  const teacher = await registered('approved', 'instructor');
  const classId = randomUUID(), staffId = randomUUID();
  await vault.db.query("insert into announcements values ($1,'class','가상',''),($2,'instructor','연습','')", [classId, staffId]);
  const path = '/api/announcements', staff = '/api/instructor/announcements';
  assert.ok((await student.request(path)).data.every(row => row.id !== staffId));
  assert.equal((await student.request(path + '/' + classId)).data.id, classId);
  assert.equal((await student.request(path + '/' + staffId)).status, 404);
  assert.equal((await student.request(staff)).status, 403);
  assert.ok((await teacher.request(staff)).data.some(row => row.id === staffId));
  const update = { title: '연습 변경', body: '가상' };
  assert.equal((await student.request(staff + '/' + classId, 'PUT', update)).status, 403);
  assert.equal((await teacher.request(staff + '/' + classId, 'PUT', update)).data.title, update.title);
  assert.equal((await teacher.request(staff + '/' + staffId, 'PUT', update)).status, 404);
});

test('Stage 11 submission fits 20 entries and labels synthetic, measured HTTP and unrun checks', async t => {
  const config = JSON.parse(await readFile(new URL('../aleph.config.json', import.meta.url)));
  const httpTarget = '로컬 모의 HTTP';
  const observedPaths = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    observedPaths.push(url.pathname);
    if (url.href.startsWith(config.originalApiUrl + '?')) {
      assert.equal(init.method, 'HEAD');
      return new Response(null, { status: 403 });
    }
    assert.equal(url.origin, 'https://practice.invalid');
    if (url.pathname === '/aleph.json') return Response.json({ step: 11 });
    if (url.pathname === '/') return new Response(null, { headers: {
      'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff' } });
    if (url.pathname === '/data.json') return new Response(null, { status: 404 });
    // An unexpected anonymous status response must survive in the evidence.
    return new Response(null, { status: url.pathname === registrationPath ? 200 : 401 });
  });
  const bytes = Buffer.from(JSON.stringify(practiceNote()));
  const failures = [];
  const checks = await runAttackChecks({ ...config, step: 11, publicAppUrl: 'https://practice.invalid' }, {
    httpTarget, onFailure: id => failures.push(id),
    recoveryEnv: { ...fixtureEnv, STAGE10_BACKUP_BASE64: bytes.toString('base64'), STAGE10_BACKUP_SHA256: digest(bytes) }
  });
  assert.equal(checks.length, 20);
  assert.equal(new Set(checks.map(c => c.attackId)).size, 20);
  for (const check of checks) {
    assert.deepEqual(Object.keys(check).sort(), ['attackId', 'expected', 'observed']);
    assert.ok(check.expected.length <= 300 && check.observed.length <= 300);
  }
  const observations = Object.fromEntries(checks.map(c => [c.attackId, c.observed]));
  for (const id of ['stage10_policy_backup', 'stage10_note_restore', 'stage10_restore_refusal', 'stage10_owner_retest',
    'stage5_direct_read', 'stage6_device_decisions', 'stage7_post_restore', 'stage8_resource_group_1',
    'stage8_resource_group_2', 'stage9_detection']) assert.ok(observations[id]);
  assert.match(observations.stage11_device_proof, /로컬 가상.+approved=200.+concurrent=200\/403.+unavailable=503/u);
  assert.match(observations.stage11_anonymous_status, /로컬 모의 HTTP 불일치 HTTP 200/u);
  assert.match(observations.stage11_live_approval, /미실행/u);
  assert.deepEqual(failures, ['stage11_anonymous_status']);
  assert.equal(observedPaths.length, 9);
});
