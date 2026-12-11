import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { isUUID, validNote } from '../src/notes-api.mjs';

const optionalColumns = ['legacy_id', 'created_at', 'updated_at'];
const noteColumns = new Set(['id', 'owner_id', 'title', 'content', ...optionalColumns]);
const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/iu;

// Only messages created here may be printed. Parser and database errors can contain row data.
class RecoveryError extends Error {}

export function verifiedNote(bytes, savedSha256) {
  if (typeof savedSha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(savedSha256)) {
    throw new RecoveryError('백업 때 보관한 SHA-256 64자리가 필요합니다.');
  }
  if (createHash('sha256').update(bytes).digest('hex') !== savedSha256.toLowerCase()) {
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

export async function restoreNote(bytes, savedSha256, database) {
  const note = verifiedNote(bytes, savedSha256);
  const db = database ?? await projectDatabase();
  // Let the unique constraint arbitrate retries and concurrent inserts.
  const { error: insertError } = await db.from('notes').insert(note);
  if (insertError && insertError.code !== '23505') {
    throw new RecoveryError('메모 추가 결과를 확인할 수 없습니다. 같은 백업으로 다시 실행하세요.');
  }

  let query = db.from('notes').select('id,owner_id,title,content')
    .eq('id', note.id).eq('owner_id', note.owner_id);
  // PostgreSQL compares stored timestamps at its own precision. Keep note text out of the URL.
  for (const column of optionalColumns) {
    if (Object.hasOwn(note, column)) {
      query = note[column] === null ? query.is(column, null) : query.eq(column, note[column]);
    }
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw new RecoveryError('복원 확인 조회에 실패했습니다. 같은 백업으로 다시 실행하세요.');
  if (!data || data.id !== note.id || data.owner_id !== note.owner_id
      || data.title !== note.title || data.content !== note.content) {
    throw new RecoveryError('저장된 메모와 백업이 일치하지 않아 복원을 확인할 수 없습니다.');
  }
  return insertError ? 'already_present' : 'restored';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2) {
      throw new RecoveryError('npm.cmd --silent run recovery:restore -- "<백업 파일>" "<저장한 SHA-256>"');
    }
    const bytes = await readFile(args[0]).catch(() => {
      throw new RecoveryError('백업 파일을 읽을 수 없습니다.');
    });
    const result = await restoreNote(bytes, args[1]);
    console.log(result === 'restored' ? '시험 메모 한 건을 복원했습니다.' : '동일한 시험 메모가 이미 있습니다.');
    console.log('원래 메모 ID, 소유자, 제목, 내용과 백업에 포함된 열의 일치를 확인했습니다.');
  } catch (error) {
    console.error(error instanceof RecoveryError ? error.message : '복원 결과를 확인할 수 없습니다.');
    process.exitCode = 1;
  }
}
