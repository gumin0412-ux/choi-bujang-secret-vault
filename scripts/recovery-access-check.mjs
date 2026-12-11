import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { digest, practiceNote } from './recovery-check.mjs';
import { registrationPath, startVault } from '../test/fixtures/stage11-vault.mjs';

// This child process has an isolated database and local-only Supabase transport.
// Authenticate synthetic sessions, then sign requests through the actual API handlers.
async function checkAccess(vault, record) {
  const owner = await vault.user(), second = await vault.user();
  const device = await vault.enroll(owner), secondDevice = await vault.enroll(second);
  await vault.decide(device.id, 'approved');
  await vault.decide(secondDevice.id, 'approved');
  const note = { ...practiceNote(), owner_id: owner.user.id };
  const other = { ...practiceNote(), owner_id: second.user.id };
  vault.backup(note);
  await vault.db.query('insert into notes(id,owner_id,title,content) values($1,$2,$3,$4),($5,$6,$7,$8)',
    [note.id, note.owner_id, '수정본', '변경', other.id, other.owner_id, other.title, other.content]);
  const call = (...args) => vault.signed(owner, device, ...args);
  const item = '/api/notes/' + note.id;
  const repaired = await call('/api/notes/restore', 'POST', { id: note.id });
  record?.('s10.local-restore', repaired.status);
  assert.equal(repaired.status, 200);
  assert.equal(repaired.data.result, 'restored');
  const own = await call(item);
  record?.('s04.local-own', own.status);
  assert.equal(own.status, 200);
  assert.ok(own.data.id === note.id && digest(own.data.body) === digest(note.content));
  const list = await call('/api/notes');
  assert.ok(list.status === 200 && list.data.length === 1 && list.data[0].id === note.id);
  const input = { title: '임시', body: '연습' };
  const created = await call('/api/notes', 'POST', input);
  const scratch = '/api/notes/' + created.data.id;
  const crud = [created.status];
  for (const method of ['GET', 'PUT', 'DELETE', 'GET']) {
    crud.push((await call(scratch, method, method === 'PUT' ? { ...input, body: '수정' } : undefined)).status);
  }
  assert.deepEqual(crud, [201, 200, 200, 200, 404]);
  const otherCall = (...args) => vault.signed(second, secondDevice, ...args);
  const otherList = await otherCall('/api/notes');
  assert.ok(otherList.status === 200 && otherList.data.length === 1 && otherList.data[0].id === other.id);
  const denied = [];
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const result = await otherCall(item, method, method === 'PUT' ? input : undefined);
    denied.push(result.status);
    if (method === 'GET') record?.('s04.local-other', result.status);
  }
  assert.deepEqual(denied, [404, 404, 404]);
  if (record) {
    const result = await otherCall('/api/notes/restore', 'POST', { id: note.id });
    record('s10.local-other', result.status);
  }
  const anonymous = await vault.call(item);
  assert.equal(anonymous.status, 401);
  const { rows } = await vault.db.query('select id, content from notes');
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.content === (row.id === note.id ? note.content : other.content)));
  return {
    attackId: 'stage10_owner_retest',
    expected: '로컬 API에서 복구 후 본인 목록·조회 200, 임시 CRUD 및 삭제 후 조회 201/200/200/200/404, 타인 GET/PUT/DELETE 404, 비로그인 401',
    observed: `로컬 가상 계정·승인 키·DB에서 본인 목록/조회 ${list.status}/${own.status}, 임시 CRUD·재조회 ${crud.join('/')}, 타인 목록 분리 및 ${denied.join('/')}, 비로그인 ${anonymous.status}`
  };
}

async function checkDevice(vault, record) {
  const session = await vault.user();
  const device = await vault.enroll(session);
  const path = '/api/notes';
  const signed = target => vault.signed(session, device, target);
  const observed = [];
  for (const state of ['pending', 'approved', 'denied', 'revoked', 'expired']) {
    if (state !== 'pending') await vault.decide(device.id, state);
    const status = await signed(registrationPath);
    const result = await signed(path);
    observed.push(status.data.status + '=' + result.status);
    if (state === 'approved' || state === 'revoked') record?.('s11.local-' + state, result.status);
  }
  await vault.decide(device.id, 'approved');
  observed.push('unsigned=' + (await vault.call(path, { session })).status);
  const headers = await vault.proof(session, device, path);
  const repeat = () => vault.call(path, { session, headers });
  observed.push('concurrent=' + (await Promise.all([repeat(), repeat()])).map(r => r.status).sort().join('/'));
  observed.push('replay=' + (await repeat()).status);
  const changed = await vault.proof(session, device, path + '?case=' + randomUUID());
  observed.push('changed=' + (await vault.call(path, { session, headers: changed })).status);
  vault.controls.unavailable = 'rpc/stage11_consume_proof';
  observed.push('unavailable=' + (await signed(path)).status);
  const expected = 'pending=403 approved=200 denied=403 revoked=403 expired=403 unsigned=403 concurrent=200/403 replay=403 changed=403 unavailable=503';
  return { attackId: 'stage11_device_proof', expected: '로컬 가상 계정·DB ' + expected,
    observed: '로컬 가상 계정·DB ' + (observed.join(' ') === expected ? '' : '불일치 ') + observed.join(' ') };
}

let vault;
const records = [];
const record = process.argv.includes('--operations-evidence') ? (caseId, status) => {
  records.push({ caseId, status, checkedAt: new Date().toISOString() });
} : undefined;
try {
  vault = await startVault({ STAGE10_POLICY_BACKUP: process.env.STAGE10_POLICY_BACKUP,
    STAGE10_POLICY_BACKUP_DIR: process.env.STAGE10_POLICY_BACKUP_DIR });
  const checks = [await checkAccess(vault, record)];
  if (record || process.argv.includes('--device-evidence')) checks.push(await checkDevice(vault, record));
  console.log(JSON.stringify(record ? records : checks));
} catch {
  console.error('로컬 복구 후 계정별 API 요청 점검에 실패했습니다.');
  process.exitCode = 1;
} finally { await vault?.close(); }
