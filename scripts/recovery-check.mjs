import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { restoreNote } from './restore-note.mjs';
import { backupDirectory, sha256 as digest } from './recovery-policy.mjs';

export { digest };
export const practiceNote = () => ({
  id: randomUUID(), owner_id: randomUUID(), title: '복원 연습', content: randomUUID() + '\n'
});

// The installed Supabase client sends its requests to this in-memory notes table.
export function practiceDatabase(initialRows = [], { failFirstRead = false, beforeRequest } = {}) {
  const rows = new Map(initialRows.map(row => [row.id, structuredClone(row)]));
  const methods = [];
  const fetch = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/rest/v1/notes');
    methods.push(init.method);
    beforeRequest?.(init.method, rows);
    if (init.method === 'POST') {
      assert.doesNotMatch(new Headers(init.headers).get('prefer') ?? '', /merge-duplicates/u);
      const row = JSON.parse(init.body);
      if (rows.has(row.id)) return Response.json({ code: '23505' }, { status: 409 });
      rows.set(row.id, row);
      return new Response(null, { status: 201 });
    }
    if (failFirstRead && init.method === 'GET') {
      failFirstRead = false;
      return Response.json({ code: 'read_error' }, { status: 400 });
    }
    const filters = new URLSearchParams(url.searchParams);
    const selected = filters.get('select');
    filters.delete('select');
    filters.delete('order');
    assert.ok(filters.has('owner_id'));
    if (init.method !== 'GET' || selected?.includes('owner_id')) assert.ok(filters.has('id'));
    assert.ok(!filters.has('title') && !filters.has('content'));
    const matches = [...rows.values()].filter(row => [...filters].every(([key, value]) =>
      value === (row[key] === null ? 'is.null' : 'eq.' + row[key])));
    const project = row => Object.fromEntries(selected.split(',').map(column => [column, row[column]]));
    if (init.method === 'PATCH') {
      const patch = JSON.parse(init.body);
      assert.deepEqual(Object.keys(patch).sort(), ['content', 'title']);
      for (const row of matches) rows.set(row.id, { ...row, ...patch });
      return selected ? Response.json(matches.map(row => project(rows.get(row.id)))) : new Response(null, { status: 204 });
    }
    if (init.method === 'DELETE') {
      for (const row of matches) rows.delete(row.id);
      return Response.json(matches.map(row => ({ id: row.id })));
    }
    assert.equal(init.method, 'GET');
    return Response.json(matches.map(project));
  };
  const client = createClient('https://practice.invalid', 'unused', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch }
  });
  return { client, rows, methods };
}

export async function checkRecovery(env = process.env) {
  const other = practiceNote();
  const note = practiceNote();
  const sibling = { ...practiceNote(), owner_id: note.owner_id };
  const db = practiceDatabase([other, sibling]);
  const backup = Buffer.from(JSON.stringify(note));
  const savedHash = digest(backup);
  const restore = () => restoreNote(backup, savedHash, db.client, env);

  const first = await restore();
  db.rows.set(note.id, { ...note, title: '수정됨', content: '가상 변경' });
  const repaired = await restore();
  const retry = await restore();
  assert.equal(first, 'restored');
  assert.equal(repaired, 'restored');
  assert.equal(retry, 'already_present');
  assert.ok(isDeepStrictEqual([...db.rows.values()], [other, sibling, note]), '복원한 행 또는 기존 행 불일치');

  const changed = Buffer.from(JSON.stringify({ ...note, title: '다른 제목' }));
  const before = db.methods.length;
  await assert.rejects(restoreNote(changed, savedHash, db.client, env), /SHA-256/u);
  const tamperedRequests = db.methods.length - before;
  assert.equal(tamperedRequests, 0);
  const conflict = { ...note, owner_id: other.owner_id };
  const conflictDb = practiceDatabase([other, sibling, conflict]);
  await assert.rejects(restoreNote(backup, savedHash, conflictDb.client, env), /일치하지/u);
  assert.ok(isDeepStrictEqual([...conflictDb.rows.values()], [other, sibling, conflict]), '충돌 거부 후 기존 행 불일치');

  return [
    {
      attackId: 'stage10_note_restore',
      expected: '로컬 가상 DB에서 누락 및 수정된 시험 메모의 ID·소유자·제목·본문 SHA-256 일치, 재실행과 무관한 행 보존',
      observed: `로컬 가상 DB 누락 ${first}, 같은 소유자의 수정본 ${repaired}, 재실행 ${retry}. 재조회 일치, 무관한 2행 보존`
    },
    {
      attackId: 'stage10_restore_refusal',
      expected: '변조된 백업 및 소유자가 다른 동일 ID의 복원 거부',
      observed: `로컬 가상 DB에서 해시 불일치 거부(DB 요청 ${tamperedRequests}건), 소유자 충돌 거부 후 기존 행 일치`
    }
  ];
}

function runLocalAccess({ STAGE10_POLICY_BACKUP, STAGE10_POLICY_BACKUP_DIR }, flags) {
  // Keep ephemeral sessions and local transport out of the process that sends deployment requests.
  const file = fileURLToPath(new URL('./recovery-access-check.mjs', import.meta.url));
  return promisify(execFile)(process.execPath, [file, ...flags],
    { env: { SystemRoot: process.env.SystemRoot, STAGE10_POLICY_BACKUP, STAGE10_POLICY_BACKUP_DIR },
      windowsHide: true, timeout: 30000, encoding: 'utf8' });
}

export async function recoveryAccessEvidence(env, includeDevices = false) {
  const policyEnv = { STAGE10_POLICY_BACKUP_DIR: backupDirectory(env) };
  if (env.STAGE10_POLICY_BACKUP !== undefined) policyEnv.STAGE10_POLICY_BACKUP = env.STAGE10_POLICY_BACKUP;
  try {
    const { stdout } = await runLocalAccess(policyEnv, includeDevices ? ['--device-evidence'] : []);
    return JSON.parse(stdout);
  } catch {
    throw new Error('복구 후 로컬 메모 API 재시험에 실패했습니다.');
  }
}

export async function localAccessEvidence(policyEnv) {
  const env = policyEnv ?? (await import('../test/stage10-policy-fixture.mjs')).fixtureEnv;
  let stdout, failed = false;
  try {
    ({ stdout } = await runLocalAccess(env, ['--operations-evidence']));
  } catch (error) {
    stdout = error.stdout ?? '';
    failed = true;
  }
  const records = [];
  for (const line of stdout.trim().split(/\r?\n/u)) {
    if (!line) continue;
    try { records.push(JSON.parse(line)); } catch { failed = true; }
  }
  return { records, failed };
}

export async function checkRecoveredAccess(env) {
  const [ownerCheck] = await recoveryAccessEvidence(env);
  return ownerCheck;
}
