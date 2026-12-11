import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectEvidence } from '../src/operations-evidence.mjs';
import { localAccessEvidence } from './recovery-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

export function workingCopyRevision() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const base = git('rev-parse', '--verify', 'HEAD');
  return { base, testedCommit: git('status', '--porcelain', '--untracked-files=all') ? null : base };
}

export async function writeEvidence(report, submissionCommit) {
  if (submissionCommit !== undefined && !/^[a-f0-9]{40}$/u.test(submissionCommit)) throw new Error('Invalid submission revision');
  const name = submissionCommit ? 'stage12-evidence-' + submissionCommit + '.json' : 'stage12-evidence.json';
  const target = resolve(root, 'artifacts', name);
  const temporary = target + '.' + randomUUID() + '.tmp';
  await mkdir(dirname(target), { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, target);
  } finally { await rm(temporary, { force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await collectEvidence({ workingCopy: workingCopyRevision(), localAccess: localAccessEvidence });
    await writeEvidence(report);
    const { http, policyFixtures, cliFixtures, all } = report.summary;
    console.log('artifacts/stage12-evidence.json');
    console.log('배포·원본 HTTP 일치 ' + http.pass + ', 불일치 ' + http.fail + ', 응답 없음 ' + http.unavailable + ', 미실행 ' + http.pending);
    console.log('가상 판정·탐지 일치 ' + policyFixtures.pass + '/' + policyFixtures.total);
    console.log('CLI 전용 API 일치 ' + cliFixtures.pass + ', 불일치 ' + cliFixtures.fail +
      ', 미실행 ' + cliFixtures.pending + ', 확인 불가 ' + cliFixtures.unavailable + ' · 실행 상태 ' + report.cliFixtureRun);
    console.log('학생 검증표 ' + all.total + '행 · 전체 미실행 ' + all.pending + '행 · 확인 불가 ' + all.unavailable + '행');
    if (all.fail || report.cliFixtureRun === 'fail') process.exitCode = 1;
    else if (http.unavailable || http.pending || report.cliFixtureRun !== 'pass' || report.recovery.integrity !== 'pass') process.exitCode = 2;
  } catch {
    console.error('작전실 검증표를 생성할 수 없습니다.');
    process.exitCode = 1;
  }
}
