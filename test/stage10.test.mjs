import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { restoreNote } from '../scripts/restore-note.mjs';

const asBytes = value => Buffer.from(JSON.stringify(value));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fixture = () => ({
  id: randomUUID(), owner_id: randomUUID(), title: '복원 연습', content: randomUUID() + '\n'
});

// Exercise the installed Supabase client with an in-memory notes table.
function practiceDatabase(initialRows = [], { failFirstRead = false } = {}) {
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

test('restore one exported row with its original owner and metadata', async () => {
  const other = fixture();
  const db = practiceDatabase([other]);
  const note = { ...fixture(), legacy_id: null, created_at: '2026-10-01T00:00:00.123456Z' };
  const exported = [{ ...note, id: note.id.toUpperCase(), owner_id: note.owner_id.toUpperCase() }];
  const bytes = Buffer.from('\uFEFF' + JSON.stringify(exported));
  assert.equal(await restoreNote(bytes, digest(bytes).toUpperCase(), db.client), 'restored');
  assert.deepEqual([...db.rows.values()], [other, note]);
  assert.deepEqual(db.methods, ['POST', 'GET']);
});

test('concurrent restores leave exactly one verified note', async () => {
  const db = practiceDatabase();
  const note = fixture();
  const bytes = asBytes(note);
  const restore = () => restoreNote(bytes, digest(bytes), db.client);
  assert.deepEqual((await Promise.all([restore(), restore()])).sort(), ['already_present', 'restored']);
  assert.deepEqual([...db.rows.values()], [note]);
});

for (const column of ['owner_id', 'title', 'content', 'legacy_id', 'updated_at']) {
  test('an existing note with a different ' + column + ' is preserved', async () => {
    const note = { ...fixture(), legacy_id: 1, updated_at: null };
    const changes = { ...fixture(), legacy_id: 2, updated_at: '2026-10-02T00:00:00Z' };
    const existing = { ...note, [column]: changes[column] };
    if (column === 'title') existing.title += ' (수정)';
    const db = practiceDatabase([existing]);
    const bytes = asBytes(note);
    await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /일치하지/u);
    assert.deepEqual([...db.rows.values()], [existing]);
  });
}

test('a changed file or invalid saved digest is refused before database access', async () => {
  const db = practiceDatabase();
  const note = fixture();
  const bytes = asBytes(note);
  const changed = asBytes({ ...note, owner_id: randomUUID() });
  await assert.rejects(restoreNote(changed, digest(bytes), db.client), /SHA-256/u);
  await assert.rejects(restoreNote(bytes, '', db.client), /SHA-256/u);
  assert.deepEqual(db.methods, []);
});

test('refuse malformed, unowned and multi-note backups before any write', async () => {
  const db = practiceDatabase();
  const note = fixture();
  for (const bytes of [
    Buffer.from('{'), Buffer.from([0xff]), asBytes([]), asBytes([note, fixture()]),
    asBytes({ ...note, owner_id: null }), asBytes({ ...note, id: 'invalid' }),
    asBytes({ ...note, content: null }), asBytes({ ...note, legacy_id: {} }),
    asBytes({ ...note, created_at: 'now' }), asBytes({ ...note, unsupported_column: true })
  ]) {
    await assert.rejects(restoreNote(bytes, digest(bytes), db.client));
  }
  assert.deepEqual(db.methods, []);
});

test('a failed read-back is reported and a retry verifies the original insert', async () => {
  const db = practiceDatabase([], { failFirstRead: true });
  const note = fixture();
  const bytes = asBytes(note);
  await assert.rejects(restoreNote(bytes, digest(bytes), db.client), /조회에 실패/u);
  assert.equal(await restoreNote(bytes, digest(bytes), db.client), 'already_present');
  assert.deepEqual([...db.rows.values()], [note]);
});


test('legacy body backup compatibility', async () => {
  const note = fixture();
  const db = practiceDatabase();
  const { content, ...fields } = note;
  const bytes = asBytes({ ...fields, body: content });

  assert.equal(
    await restoreNote(bytes, digest(bytes), db.client),
    'restored'
  );

  assert.deepEqual([...db.rows.values()], [note]);
});

test('conflicting backup body and content are rejected', async () => {
  const note = fixture();
  const db = practiceDatabase();
  const bytes = asBytes({
    ...note,
    body: note.content + ' conflict'
  });

  await assert.rejects(
    restoreNote(bytes, digest(bytes), db.client)
  );

  assert.deepEqual(db.methods, []);
});
