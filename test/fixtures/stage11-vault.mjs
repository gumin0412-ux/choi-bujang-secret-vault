// Local transport for the installed Supabase client. All SQL runs in a fresh
// in-memory PostgreSQL database. No request is forwarded to a network address.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createDeviceKey, signDeviceRequest } from '../../public/device-proof.js';
import registration from '../../api/device/registration.js';
import notes from '../../api/notes.js';
import note from '../../api/notes/[id].js';
import announcements from '../../api/announcements.js';
import announcement from '../../api/announcements/[id].js';
import instructor from '../../api/instructor/announcements.js';
import instructorItem from '../../api/instructor/announcements/[id].js';
import operations from '../../api/instructor/operations.js';
import { createRestoreHandler } from '../../api/notes/restore.js';
import { sha256 } from '../../scripts/recovery-policy.mjs';

export const registrationPath = '/api/device/registration';
const root = new URL('../../', import.meta.url);
const config = JSON.parse(await readFile(new URL('aleph.config.json', root), 'utf8'));
const issuer = config.identityProvider.issuer;
const allowedColumns = new Set(['id', 'owner_id', 'identity_scope', 'public_key', 'legacy_id',
  'content', 'title', 'body', 'audience', 'status', 'created_at', 'updated_at']);

// Implement only the PostgREST operations issued by these handlers. Preserve
// their filters and column grants when executing as the simulated service role.
async function restTable(tx, table, url, init) {
  const column = name => {
    assert.ok(allowedColumns.has(name));
    return name;
  };
  const args = [];
  const param = value => { args.push(value); return '$' + args.length; };
  const selected = url.searchParams.get('select')?.split(',').map(column).join(',');
  const filter = [];
  for (const [key, value] of url.searchParams) {
    if (key === 'select' || key === 'order') continue;
    if (value === 'is.null') filter.push(column(key) + ' is null');
    else {
      assert.ok(value.startsWith('eq.'));
      filter.push(column(key) + ' = ' + param(value.slice(3)));
    }
  }
  const where = filter.length ? ' where ' + filter.join(' and ') : '';
  const method = init.method ?? 'GET';
  if (method === 'HEAD') {
    assert.equal(table, 'stage11_devices');
    assert.equal(selected, 'id');
    assert.match(new Headers(init.headers).get('prefer'), /count=exact/u);
    const { rows } = await tx.query('select count(*)::int as n from ' + table + where, args);
    return new Response(null, { headers: { 'content-range': '*/' + rows[0].n } });
  }
  let sql;
  if (method === 'GET') {
    sql = 'select ' + selected + ' from ' + table + where;
    if (url.searchParams.has('order')) sql += ' order by ' + column(url.searchParams.get('order').split('.')[0]);
  } else if (method === 'DELETE') {
    sql = 'delete from ' + table + where;
  } else {
    const entries = Object.entries(JSON.parse(init.body));
    if (method === 'POST') {
      sql = 'insert into ' + table + ' (' + entries.map(([k]) => column(k)).join(',') +
        ') values (' + entries.map(([, v]) => param(v)).join(',') + ')';
    } else {
      assert.equal(method, 'PATCH');
      sql = 'update ' + table + ' set ' + entries.map(([k, v]) => column(k) + '=' + param(v)).join(',') + where;
    }
  }
  if (method !== 'GET' && selected) sql += ' returning ' + selected;
  const { rows } = await tx.query(sql, args);
  if (!selected) return new Response(null, { status: method === 'POST' ? 201 : 204 });
  if (new Headers(init.headers).get('accept') === 'application/vnd.pgrst.object+json') {
    if (rows.length !== 1) return Response.json({ code: 'PGRST116' }, { status: 406 });
    return Response.json(rows[0]);
  }
  return Response.json(rows);
}

export async function startVault(policyEnv, operationsHandler = operations) {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table public.notes (id uuid primary key, owner_id uuid not null, title text, content text,
      legacy_id integer, created_at timestamptz, updated_at timestamptz);
    revoke all on public.notes from public, anon, authenticated;
    alter table public.notes enable row level security;
  `);
  await db.exec(await readFile(new URL('db/stage8-announcements.sql', root), 'utf8'));
  await db.exec(await readFile(new URL('db/stage11-devices.sql', root), 'utf8'));
  const keys = await generateKeyPair('ES256');
  const kid = randomUUID();
  const jwk = { ...await exportJWK(keys.publicKey), kid, alg: 'ES256' };
  const roles = new Map();
  const controls = { unavailable: '', vaultRequests: 0 };
  const oldFetch = globalThis.fetch;
  const env = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY };
  process.env.SUPABASE_URL = new URL(issuer).origin;
  process.env.SUPABASE_SECRET_KEY = randomUUID();
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.href === config.judgeIssuer + '/.well-known/jwks.json') return Response.json({ keys: [jwk] });
    assert.equal(url.origin, new URL(issuer).origin);
    if (url.href === issuer + '/.well-known/jwks.json') return Response.json({ keys: [jwk] });
    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      const id = url.pathname.split('/').at(-1);
      return Response.json({ id, app_metadata: { role: roles.get(id) } });
    }
    const table = url.pathname.slice('/rest/v1/'.length);
    assert.ok(['notes', 'announcements', 'stage11_devices', 'rpc/stage11_consume_proof'].includes(table));
    if (table === 'notes' || table === 'announcements') controls.vaultRequests++;
    // A 400 avoids the SDK's transport retries while exercising its normal error return.
    if (table === controls.unavailable) return Response.json({ code: 'fixture_unavailable' }, { status: 400 });
    if (table.startsWith('rpc/') && controls.beforeConsume) await controls.beforeConsume();
    try {
      return await db.transaction(async tx => {
        await tx.exec('set local role service_role');
        if (!table.startsWith('rpc/')) return restTable(tx, table, url, init);
        const p = JSON.parse(init.body);
        const { rows } = await tx.query('select public.stage11_consume_proof($1,$2,$3,$4,$5,$6) as result',
          [p.p_device_id, p.p_owner_id, p.p_scope, p.p_public_key, p.p_proof_id, p.p_issued_at]);
        return Response.json(rows[0].result);
      });
    } catch (error) {
      if (!error.code) throw error;
      return Response.json({ code: error.code }, { status: error.code === '23505' ? 409 : 400 });
    }
  };

  const recoveryEnv = { ...(policyEnv ?? (await import('../stage10-policy-fixture.mjs')).fixtureEnv) };
  const restore = createRestoreHandler(undefined, recoveryEnv);
  const byPath = new Map([[registrationPath, registration], ['/api/notes', notes],
    ['/api/notes/restore', restore], ['/api/announcements', announcements],
    ['/api/instructor/announcements', instructor], ['/api/instructor/operations', operationsHandler]]);
  async function call(path, { method = 'GET', headers = {}, body, session } = {}) {
    const pathname = path.split('?', 1)[0];
    const parent = pathname.slice(0, pathname.lastIndexOf('/'));
    const handler = byPath.get(pathname) ?? new Map([['/api/notes', note], ['/api/announcements', announcement],
      ['/api/instructor/announcements', instructorItem]]).get(parent);
    assert.ok(handler, 'Unknown fixture route');
    const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
    const received = new Headers(headers);
    if (session) received.set('authorization', 'Bearer ' + session.access_token);
    if (body !== undefined && !received.has('content-type')) received.set('content-type', 'application/json');
    Object.assign(req, { method, url: path, headers: Object.fromEntries(received),
      query: Object.fromEntries(new URL(path, 'http://fixture.invalid').searchParams) });
    const res = { headers: new Headers(), setHeader(k, v) { this.headers.set(k, v); },
      status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; }, end() { return this; } };
    await handler(req, res);
    assert.ok(res.code);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return { status: res.code, data: res.data };
  }
  async function user(role = 'student') {
    const id = randomUUID();
    roles.set(id, role);
    const access_token = await new SignJWT({ role: 'authenticated' }).setSubject(id).setIssuedAt()
      .setExpirationTime('10m').setIssuer(issuer).setAudience(config.identityProvider.audience)
      .setProtectedHeader({ alg: 'ES256', kid }).sign(keys.privateKey);
    return { user: { id }, access_token };
  }
  async function enroll(session) {
    const key = await createDeviceKey();
    const result = await call(registrationPath, { method: 'POST', session, body: JSON.stringify({ publicKey: key.publicKey }) });
    assert.equal(result.status, 200);
    return { ...key, id: result.data.id };
  }
  async function judge(userId) {
    const run = randomUUID();
    const access_token = await new SignJWT({ aleph_role: 'judge', aleph_identity: 'a', aleph_run: run })
      .setSubject(userId).setIssuedAt().setExpirationTime('10m').setIssuer(config.judgeIssuer)
      .setAudience(new URL(config.publicAppUrl).hostname).setProtectedHeader({ alg: 'ES256', kid }).sign(keys.privateKey);
    return { user: { id: userId }, access_token, scope: 'judge:' + run + ':a' };
  }
  async function proof(session, device, target, method = 'GET', body) {
    return signDeviceRequest(device.privateKey, { scope: session.scope ?? 'student', userId: session.user.id,
      deviceId: device.id, method, target, body });
  }
  async function signed(session, device, path, method = 'GET', input) {
    const body = input === undefined ? undefined : JSON.stringify(input);
    return call(path, { method, body, session, headers: await proof(session, device, path, method, body) });
  }
  async function decide(id, status) {
    await db.query("update public.stage11_devices set status=$2, expires_at=clock_timestamp()+interval '1 hour' where id=$1", [id, status]);
  }
  return { db, controls, call, user, judge, enroll, proof, signed, decide,
    setRole(session, role) { roles.set(session.user.id, role); },
    backup(note) {
      const bytes = Buffer.from(JSON.stringify(note));
      recoveryEnv.STAGE10_BACKUP_BASE64 = bytes.toString('base64');
      recoveryEnv.STAGE10_BACKUP_SHA256 = sha256(bytes);
    },
    async close() {
      globalThis.fetch = oldFetch;
      for (const [name, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await db.close();
    }
  };
}
