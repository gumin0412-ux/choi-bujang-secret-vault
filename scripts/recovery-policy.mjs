import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const policyRevision = '7fcbd68e429fc13342d76e6af7e000fa29ceef83';
export const policyFiles = Object.freeze([
  'src/decider.mjs', 'src/detect.mjs', 'src/notes-api.mjs', 'src/announcements-api.mjs',
  'api/notes.js', 'api/notes/[id].js', 'api/announcements.js', 'api/announcements/[id].js',
  'api/instructor/announcements.js', 'api/instructor/announcements/[id].js',
  'db/stage8-announcements.sql', 'allowedRoutes.json'
].sort());

// Fingerprint of the public Git sources at policyRevision, independent of the private manifest.
// Hash sorted [path, SHA-256(text)] pairs, normalizing CRLF and the JSON layout of allowedRoutes.
const originalPolicyHash = 'd77ecbb093b271a4fb1f6d2d936b56b38fe22eaf420534fc42a2f11a6cddecd3';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const utf8 = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

export function backupDirectory(env) {
  return env.STAGE10_POLICY_BACKUP_DIR ?? join(homedir(), 'byte-back-stage10-7fcbd68e429f');
}

export function decodeBackup(value) {
  if (typeof value !== 'string' || !value.length) throw new Error('백업 항목이 없습니다.');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error('백업 인코딩 오류');
  return bytes;
}

// A server without the private directory can receive the same bytes through its secret settings.
// No file path from the manifest or the HTTP request is ever opened.
export async function verifyRecoveryPolicy(env = process.env) {
  try {
    const packed = env.STAGE10_POLICY_BACKUP;
    const copy = packed === undefined ? null : JSON.parse(packed);
    const dir = backupDirectory(env);
    const local = packed === undefined;
    const manifestBytes = local ? await readFile(join(dir, 'manifest.json')) : decodeBackup(copy.manifest);
    const saved = local ? utf8(await readFile(join(dir, 'manifest.sha256'))).trim() : copy.manifestSha256;
    if (typeof saved !== 'string' || sha256(manifestBytes) !== saved.toLowerCase()) throw new Error();

    const manifest = JSON.parse(utf8(manifestBytes));
    if (manifest.version !== policyRevision || manifest.algorithm !== 'SHA256'
        || !Array.isArray(manifest.files) || manifest.files.length !== policyFiles.length) throw new Error();
    const listed = new Map(manifest.files.map(entry => [entry.file, entry.sha256]));
    const fingerprints = [];
    for (const name of policyFiles) {
      const expected = listed.get(name);
      if (typeof expected !== 'string') throw new Error();
      const bytes = local ? await readFile(join(dir, 'safe', name)) : decodeBackup(copy.files[name]);
      if (sha256(bytes) !== expected.toLowerCase()) throw new Error();
      const text = utf8(bytes);
      const original = name === 'allowedRoutes.json' ? JSON.stringify(JSON.parse(text)) : text.replace(/\r\n/gu, '\n');
      fingerprints.push([name, sha256(original)]);
    }
    if (sha256(JSON.stringify(fingerprints)) !== originalPolicyHash) throw new Error();
    return { revision: policyRevision, files: listed.size };
  } catch {
    throw new Error('안전 정책 백업의 원본 버전, 항목 또는 SHA-256을 확인할 수 없습니다.');
  }
}
