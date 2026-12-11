import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { isUUID, validNote } from '../src/notes-api.mjs';
import { backupDirectory, decodeBackup, sha256, verifyRecoveryPolicy } from './recovery-policy.mjs';

const optionalColumns = ['legacy_id', 'created_at', 'updated_at'];
const noteColumns = new Set(['id', 'owner_id', 'title', 'content', ...optionalColumns]);
const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/iu;

// Only messages created here may be printed. Parser and database errors can contain row data.
class RecoveryError extends Error {}

export function verifiedNote(bytes, savedSha256) {
  if (typeof savedSha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(savedSha256)) {
    throw new RecoveryError('백업 때 보관한 SHA-256 64자리가 필요합니다.');
  }
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) throw new RecoveryError('메모 백업이 없습니다.');
  if (sha256(bytes) !== savedSha256.toLowerCase()) {
    throw new RecoveryError('백업 파일의 SHA-256이 저장한 값과 다릅니다.');
  }

  let row;
  try {
    row = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new RecoveryError('백업 파일은 UTF-8 JSON이어야 합니다.');
  }
  if (Array.isArray(row)) {
    if (row.length !== 1) throw new RecoveryError('시험 메모 한 건을 선택하세요.');
    [row] = row;
  }
  // Stage 10 backup field compatibility
  if (row && typeof row === 'object' && Object.hasOwn(row, 'body')) {
    if (typeof row.body !== 'string') {
      throw new RecoveryError('Invalid backup body');
    }

    if (Object.hasOwn(row, 'content') && row.content !== row.body) {
      throw new RecoveryError('Conflicting backup fields');
    }

    row = { ...row, content: row.body };
    delete row.body;
  }

  if (!isUUID(row?.id) || !isUUID(row.owner_id) || !validNote({ title: row.title, body: row.content })) {
    throw new RecoveryError('백업의 메모 ID, 소유자 ID, 제목 또는 내용 형식을 확인하세요.');
  }
  if (Object.keys(row).some(key => !noteColumns.has(key))
      || (row.legacy_id != null && !Number.isSafeInteger(row.legacy_id))
      || [row.created_at, row.updated_at].some(value =>
        value != null && (typeof value !== 'string' || !timestamp.test(value)))) {
    throw new RecoveryError('지원하는 메모 백업 열과 자료형을 확인하세요.');
  }
  return { ...row, id: row.id.toLowerCase(), owner_id: row.owner_id.toLowerCase() };
}

async function projectDatabase() {
  const config = JSON.parse(await readFile(new URL('../aleph.config.json', import.meta.url), 'utf8'));
  const project = new URL(config.identityProvider.issuer);
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  const url = process.env.SUPABASE_URL?.trim();
  if (!key || !url) throw new RecoveryError('서버의 Supabase 환경변수 설정을 확인하세요.');
  if (project.protocol !== 'https:' || url.replace(/\/$/u, '') !== project.origin) {
    throw new RecoveryError('Supabase 주소가 이 자료실의 로그인 발급자와 다릅니다.');
  }
  return createClient(project.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }) }
  });
}

async function readStoredNote(db, note, inserted) {
  let query = db.from('notes').select('id,owner_id,title,content')
    .eq('id', note.id).eq('owner_id', note.owner_id);
  // Compare exported metadata in PostgreSQL at its own precision. A later edit may advance updated_at.
  for (const column of optionalColumns) {
    if (Object.hasOwn(note, column) && (inserted || column !== 'updated_at')) {
      query = note[column] === null ? query.is(column, null) : query.eq(column, note[column]);
    }
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw new RecoveryError('복원 확인 조회에 실패했습니다. 같은 백업으로 다시 실행하세요.');
  if (!data || data.id !== note.id || data.owner_id !== note.owner_id) {
    throw new RecoveryError('저장된 메모의 ID, 소유자 또는 원본 메타데이터가 일치하지 않습니다.');
  }
  return data;
}

async function restoreVerifiedNote(note, db) {
  const contentHash = sha256(note.content);
  const matches = row => row.title === note.title && typeof row.content === 'string'
    && sha256(row.content) === contentHash;
  // A plain insert lets the unique constraint arbitrate retries without updating another owner's row.
  const { error: insertError } = await db.from('notes').insert(note);
  if (insertError && insertError.code !== '23505') throw new RecoveryError('메모 추가 결과를 확인할 수 없습니다.');
  const created = !insertError;
  let stored = await readStoredNote(db, note, created);
  if (!created && matches(stored)) return { result: 'already_present', created };
  if (!created) {
    const { error } = await db.from('notes').update({ title: note.title, content: note.content })
      .eq('id', note.id).eq('owner_id', note.owner_id);
    if (error) throw new RecoveryError('시험 메모 수정 결과를 확인할 수 없습니다.');
    stored = await readStoredNote(db, note, false);
  }
  if (!matches(stored)) throw new RecoveryError('복원 후 제목 또는 본문 SHA-256이 일치하지 않습니다.');
  return { result: 'restored', created };
}

export async function prepareServerRecovery(env = process.env) {
  const policy = await verifyRecoveryPolicy(env);
  let bytes, saved;
  try {
    if (env.STAGE10_BACKUP_BASE64 !== undefined || env.STAGE10_BACKUP_SHA256 !== undefined) {
      bytes = decodeBackup(env.STAGE10_BACKUP_BASE64);
      saved = env.STAGE10_BACKUP_SHA256;
    } else {
      const path = join(backupDirectory(env), 'note-backup', 'note-b.json');
      bytes = await readFile(path);
      saved = (await readFile(path + '.sha256', 'utf8')).trim();
    }
  } catch {
    throw new RecoveryError('서버의 시험 메모 백업을 읽을 수 없습니다.');
  }
  const note = verifiedNote(bytes, saved);
  return { policy, id: note.id, ownerId: note.owner_id, backupHash: saved.toLowerCase(),
    restore: db => restoreVerifiedNote(note, db) };
}

function checkSelectedBackup(bytes, saved, recovery) {
  if (typeof saved !== 'string' || saved.toLowerCase() !== recovery.backupHash || sha256(bytes) !== recovery.backupHash) {
    throw new RecoveryError('선택한 파일이 서버에 지정된 시험 메모 백업과 일치하지 않습니다.');
  }
}

export async function restoreNote(bytes, savedSha256, database, env = process.env) {
  if (database) {
    await verifyRecoveryPolicy(env);
    return (await restoreVerifiedNote(verifiedNote(bytes, savedSha256), database)).result;
  }
  const recovery = await prepareServerRecovery(env);
  checkSelectedBackup(bytes, savedSha256, recovery);
  return (await recovery.restore(await projectDatabase())).result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const verifyOnly = args.length === 1 && args[0] === '--verify';
    if (args.length !== 0 && args.length !== 2 && !verifyOnly) {
      throw new RecoveryError('npm.cmd run recovery:restore 또는 npm.cmd run recovery:verify 를 사용하세요.');
    }
    const recovery = await prepareServerRecovery();
    console.log(`원본 정책 ${recovery.policy.revision.slice(0, 7)} · ${recovery.policy.files}개 항목 및 시험 메모 백업 SHA-256 일치`);
    if (!verifyOnly) {
      if (args.length) checkSelectedBackup(await readFile(args[0]), args[1], recovery);
      const { result } = await recovery.restore(await projectDatabase());
      console.log(`${result} · 저장된 행의 ID, 소유자, 제목 및 본문 SHA-256 일치`);
    }
  } catch (error) {
    console.error(error instanceof RecoveryError ? error.message : '안전 정책 백업 또는 복원 입력을 확인할 수 없어 중단했습니다.');
    process.exitCode = 1;
  }
}
