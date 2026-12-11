import assert from 'node:assert/strict';
import { mock } from 'node:test';
import * as notesApi from '../src/notes-api.mjs';
import { digest, practiceDatabase, practiceNote } from './recovery-check.mjs';
import { createRestoreHandler } from '../api/notes/restore.js';

// Run in a separate Node process. Only the authenticated session and storage are synthetic.
async function checkAccess() {
  const note = practiceNote();
  const other = practiceNote();
  const db = practiceDatabase([other, { ...note, title: '수정본', content: '변경' }]);
  let userId = note.owner_id;
  const login = async (req, res) => userId
    ? { identity: { kind: 'student', userId }, database: db.client }
    : notesApi.requireLogin(req, res);
  mock.module(new URL('../src/notes-api.mjs', import.meta.url), { namedExports: { ...notesApi, requireLogin: login } });
  const { default: collection } = await import('../api/notes.js');
  const { default: item } = await import('../api/notes/[id].js');
  async function call(handler, method, id = note.id, body) {
    const res = {
      setHeader() {},
      status(code) { this.code = code; return this; },
      json(data) { this.data = data; return this; }
    };
    await handler({ method, query: { id }, body, headers: {} }, res);
    return res;
  }

  const backup = Buffer.from(JSON.stringify(note));
  const restore = createRestoreHandler(login, { ...process.env,
    STAGE10_BACKUP_BASE64: backup.toString('base64'), STAGE10_BACKUP_SHA256: digest(backup) });
  const repaired = await call(restore, 'POST', note.id, { id: note.id });
  assert.equal(repaired.code, 200);
  assert.equal(repaired.data.result, 'restored');
  const own = await call(item, 'GET');
  assert.equal(own.code, 200);
  assert.ok(own.data.id === note.id && digest(own.data.body) === digest(note.content));
  const list = await call(collection, 'GET');
  assert.ok(list.code === 200 && list.data.length === 1 && list.data[0].id === note.id);

  const input = { title: '임시', body: '연습' };
  const create = await call(collection, 'POST', undefined, input);
  assert.equal(create.code, 201);
  const scratch = create.data.id;
  const crud = [create.code];
  crud.push((await call(item, 'GET', scratch)).code);
  crud.push((await call(item, 'PUT', scratch, { ...input, body: '수정' })).code);
  crud.push((await call(item, 'DELETE', scratch)).code);
  crud.push((await call(item, 'GET', scratch)).code);
  assert.deepEqual(crud, [201, 200, 200, 200, 404]);

  userId = other.owner_id;
  const otherList = await call(collection, 'GET');
  assert.ok(otherList.code === 200 && otherList.data.length === 1 && otherList.data[0].id === other.id);
  const denied = [];
  for (const method of ['GET', 'PUT', 'DELETE']) denied.push((await call(item, method, note.id, input)).code);
  assert.deepEqual(denied, [404, 404, 404]);
  userId = null;
  const anonymous = await call(item, 'GET');
  assert.equal(anonymous.code, 401);
  assert.ok(db.rows.size === 2 && db.rows.get(note.id).content === note.content && db.rows.get(other.id).content === other.content);
  return {
    attackId: 'stage10_owner_retest',
    expected: '로컬 API에서 복구 후 본인 목록·조회 200, 임시 CRUD 및 삭제 후 조회 201/200/200/200/404, 타인 GET/PUT/DELETE 404, 비로그인 401',
    observed: `로컬 가상 세션·DB에서 본인 목록/조회 ${list.code}/${own.code}, 임시 CRUD·재조회 ${crud.join('/')}, 타인 목록 분리 및 ${denied.join('/')}, 비로그인 ${anonymous.code}`
  };
}

try {
  console.log(JSON.stringify(await checkAccess()));
} catch {
  console.error('로컬 복구 후 계정별 API 요청 점검에 실패했습니다.');
  process.exitCode = 1;
}
