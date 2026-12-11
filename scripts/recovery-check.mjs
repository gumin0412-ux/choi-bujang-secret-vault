import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { restoreNote } from './restore-note.mjs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const practiceNote = () => ({
  id: randomUUID(), owner_id: randomUUID(), title: '복원 연습', content: randomUUID() + '\n'
});

// The installed Supabase client sends its requests to this in-memory notes table.
export function practiceDatabase(initialRows = [], { failFirstRead = false } = {}) {
  const rows = new Map(initialRows.map(row => [row.id, row]));
  const methods = [];
  const fetch = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/rest/v1/notes');
    methods.push(init.method);
    if (init.method === 'POST') {
      assert.doesNotMatch(new Headers(init.headers).get('prefer') ?? '', /merge-duplicates/u);
      const row = JSON.parse(init.body);
      if (rows.has(row.id)) return Response.json({ code: '23505' }, { status: 409 });
      rows.set(row.id, row);
      return new Response(null, { status: 201 });
    }
    assert.equal(init.method, 'GET');
    if (failFirstRead) {
      failFirstRead = false;
      return Response.json({ code: 'read_error' }, { status: 400 });
    }
    const filters = new URLSearchParams(url.searchParams);
    filters.delete('select');
    assert.ok(filters.has('id') && filters.has('owner_id'));
    assert.ok(!filters.has('title') && !filters.has('content'));
    const matches = [...rows.values()].filter(row => [...filters].every(([key, value]) =>
      value === (row[key] === null ? 'is.null' : 'eq.' + row[key])));
    return Response.json(matches);
  };
  const client = createClient('https://practice.invalid', 'unused', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch }
  });
  return { client, rows, methods };
}

export async function checkRecovery() {
  const other = practiceNote();
  const note = practiceNote();
  const db = practiceDatabase([other]);
  const backup = Buffer.from(JSON.stringify(note));
  const savedHash = digest(backup);

  const first = await restoreNote(backup, savedHash, db.client);
  const retry = await restoreNote(backup, savedHash, db.client);
  assert.equal(first, 'restored');
  assert.equal(retry, 'already_present');
  assert.ok(isDeepStrictEqual([...db.rows.values()], [other, note]), '복원한 행 또는 기존 행 불일치');

  const changed = Buffer.from(JSON.stringify({ ...note, owner_id: other.owner_id }));
  const before = db.methods.length;
  await assert.rejects(restoreNote(changed, savedHash, db.client), /SHA-256/u);
  const tamperedRequests = db.methods.length - before;
  assert.equal(tamperedRequests, 0);
  await assert.rejects(restoreNote(changed, digest(changed), db.client), /일치하지/u);
  assert.ok(isDeepStrictEqual([...db.rows.values()], [other, note]), '충돌 거부 후 기존 행 불일치');

  return [
    {
      attackId: 'stage10_note_restore',
      expected: '로컬 가상 DB에서 시험 메모를 원래 ID와 소유자로 한 번만 복원',
      observed: `로컬 가상 DB 첫 실행 ${first}, 재실행 ${retry}. 기존 행과 복원한 행 대조 일치`
    },
    {
      attackId: 'stage10_restore_refusal',
      expected: '변조된 백업 및 소유자가 다른 동일 ID의 복원 거부',
      observed: `로컬 가상 DB에서 해시 불일치 거부(DB 요청 ${tamperedRequests}건), 소유자 충돌 거부 후 기존 행 일치`
    }
  ];
}
