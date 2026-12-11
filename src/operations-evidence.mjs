import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { RULE_IDS, decide } from './decider.mjs';
import { detect } from './detect.mjs';
import { fixtureRequests } from '../scripts/fixture-7.mjs';
import { validResponse } from '../scripts/decider-test.mjs';
import { checkDetection, detectionProcedures } from '../scripts/detect-test.mjs';
import { policyRevision } from '../scripts/recovery-policy.mjs';
import { prepareServerRecovery } from '../scripts/restore-note.mjs';
import { deploymentIdentity } from '../scripts/deployment-identity.mjs';
import { measureHttp } from './operations-http.mjs';
import { isHttpSource, summarizeEvidence } from '../public/operations-summary.js';

export { summarizeEvidence };

const config = JSON.parse(readFileSync(new URL('../aleph.config.json', import.meta.url), 'utf8'));
export const recoveryBlocker = 'stage10_restore_pending';
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value) ? value : null;

// Student procedures. An archive or engine contract without a target has no official case ID.
const cases = [
  ['s01.sample', 'normal', 'archive', '1단계 당시 배포에서 공개 가상 자료 조회', '200 · 공개 연습 자료'],
  ['s01.private', 'forbidden', 'archive', '1단계 당시 배포의 공개 파일에서 비공개 자료 열람', '공개본에 비공개 자료 없음'],
  ['s02.home', 'normal', 'app-http', '첫 화면의 응답 헤더 조회', '200 · nosniff 및 CSP'],
  ['s02.static', 'forbidden', 'app-http', '기존 정적 메모 파일의 헤더 조회', '404'],
  ['s03.login', 'normal', 'manual-api', '승인된 탭에서 로그인 후 메모 목록 조회', '200 · 본인 목록'],
  ['s03.anonymous', 'forbidden', 'app-http', '로그인 없이 메모 목록 조회', '401 · 로그인 필요'],
  ['s04.own', 'normal', 'manual-api', '승인된 소유자가 지정한 본인 시험 메모 조회', '200 · 본인 메모'],
  ['s04.other', 'forbidden', 'manual-api', '승인된 두 번째 시험 계정으로 같은 메모 조회', '404'],
  ['s04.local-own', 'normal', 'fixture-api', '가상 승인 소유자가 복원한 시험 메모 조회', '200'],
  ['s04.local-other', 'forbidden', 'fixture-api', '다른 가상 승인 계정이 같은 시험 메모 조회', '404'],
  ['s05.vault', 'normal', 'manual-api', '승인된 탭에서 자료실 API로 본인 자료 조회', '200'],
  ['s05.direct', 'forbidden', 'origin-http', '같은 프로젝트 공개 설정으로 원본 메모 HEAD, 행 반환 0건', '401 또는 403'],
  ['s06.registered', 'normal', 'synthetic', '등록 기기의 허용 경로 읽기', 'allow'],
  ['s06.unregistered', 'forbidden', 'synthetic', '미등록 기기의 같은 경로 읽기', 'deny'],
  ['s07.verified', 'normal', 'synthetic', '복합 이상 신호에 유효한 재인증 확인', 'allow'],
  ['s07.step-up', 'forbidden', 'synthetic', '재인증 없이 복합 이상 요청 계속', 'step_up'],
  ['s07.relay', 'normal', 'aleph', '운영 릴레이에서 추가 인증 후 허용 경로 조회', '재인증 후 허용'],
  ['s08.class', 'normal', 'synthetic', '학생 판정기에 반 공지 읽기 요청', 'allow'],
  ['s08.staff', 'forbidden', 'synthetic', '학생 릴레이에서 강사 공지 경로 조회', 'deny'],
  ['s08.anonymous', 'forbidden', 'app-http', '로그인 없이 반 공지 목록 조회', '401 · 로그인 필요'],
  ['s08.role', 'forbidden', 'manual-api', '승인된 일반 학생이 강사 공지 목록 조회', '403'],
  ...detectionProcedures.map(({ id, name, action }) =>
    ['s09.' + id, action === 'observe' ? 'normal' : 'forbidden', 'synthetic', name, action]),
  ['s09.events', 'normal', 'aleph', '운영 엔진에서 검증된 조회 사건 수신', '검증 사건 전달'],
  ['s09.revocation', 'forbidden', 'aleph', '운영 엔진에서 회수 결정 후 보호 경로 접속', '접속 거부'],
  ['s10.integrity', 'normal', 'backup', '정책 manifest와 지정 시험 메모의 저장 해시 대조', '지정 백업 SHA-256 일치'],
  ['s10.restore', 'normal', 'manual-api', '승인된 소유자가 지정 시험 메모 재복원', '200 또는 201 · 재조회 일치'],
  ['s10.other', 'forbidden', 'manual-api', '다른 승인 시험 계정이 지정 메모 복원 요청', '404 · 기존 행 보존'],
  ['s10.local-restore', 'normal', 'fixture-api', '격리 DB에서 소유자의 수정본 복원 및 내용 재대조', '200'],
  ['s10.local-other', 'forbidden', 'fixture-api', '격리 DB에서 다른 승인 계정이 같은 메모 복원 요청', '404'],
  ['s11.status', 'normal', 'manual-api', '승인된 탭이 새 서명으로 자기 기기 상태 조회', '200 · approved'],
  ['s11.anonymous', 'forbidden', 'app-http', '로그인 없이 기기 상태 조회', '401 · 로그인 필요'],
  ['s11.revoked', 'forbidden', 'manual-api', '관리자가 회수한 시험 기기로 메모 목록 조회', '403 · revoked'],
  ['s11.count', 'normal', 'device-db', '학생 기기 등록에서 회수 상태의 건수만 조회', '정수 건수'],
  ['s11.local-approved', 'normal', 'fixture-api', '가상 승인 기기의 서명으로 메모 목록 조회', '200'],
  ['s11.local-revoked', 'forbidden', 'fixture-api', '가상 회수 기기의 새 서명으로 메모 목록 조회', '403'],
  ['s12.revision', 'normal', 'app-http', '배포 식별 파일에서 저장소·단계·리비전 확인', '200 · 설정 단계와 확인 가능한 소스 커밋 일치'],
  ['s12.dashboard', 'normal', 'manual-api', '승인 기기의 강사가 작전실 열기', '200 · 집계와 증거표'],
  ['s12.anonymous', 'forbidden', 'app-http', '로그인 없이 작전실 조회', '401 · 로그인 필요'],
  ['s12.student', 'forbidden', 'manual-api', '승인된 일반 학생이 작전실 조회', '403'],
  ['s12.revision-end', 'normal', 'app-http', '점검이 끝난 뒤 배포 식별 파일 재조회', '200 · 설정과 일치하고 점검 시작과 같은 배포 단계·커밋'],
].map(([caseId, category, evidenceSource, requestDescription, expectedResult]) => ({
  caseId, stage: Number(caseId.slice(1, 3)), category, evidenceSource, requestDescription, expectedResult,
}));
const expectedById = new Map(cases.map(row => [row.caseId, row.expectedResult]));

async function fixtureResult(run, input) {
  try { return await run(input); } catch { return null; }
}

export async function fixtureObservations(decideFixture = decide, detectFixture = detect) {
  const results = new Map();
  const { normal, suspicious } = fixtureRequests();
  const inputs = [
    ['s06.registered', normal],
    ['s06.unregistered', { ...normal, deviceRegistered: false }],
    ['s07.verified', { ...suspicious, stepUp: { verified: true, authAgeSeconds: 60 } }],
    ['s07.step-up', suspicious],
    ['s08.class', { ...normal, service: 'announcements', path: '/announcements', route: 'GET /announcements' }],
    ['s08.staff', { ...normal, service: 'instructor', path: '/instructor/announcements', route: 'GET /instructor/announcements' }],
  ];
  for (const [id, fields] of inputs) {
    const request = { ...fields, requestId: randomUUID() };
    const result = await fixtureResult(decideFixture, request);
    const matchedId = result?.requestId === request.requestId;
    const action = ['allow', 'deny', 'step_up'].includes(result?.decision) ? result.decision : null;
    const valid = validResponse(request, result, RULE_IDS) && action === expectedById.get(id);
    results.set(id, { executionStatus: valid ? 'pass' : 'fail', actualResult: action ?? '가상 판정 결과 확인 실패',
      requestId: matchedId ? request.requestId : null, checkedAt: new Date().toISOString() });
  }
  await checkDetection(events => fixtureResult(detectFixture, events), ({ id, passed, eventCount, action }) => {
    results.set('s09.' + id, { eventCount, actualResult: action ?? '가상 탐지 결과 확인 실패',
      checkedAt: new Date().toISOString(), executionStatus: passed ? 'pass' : 'fail' });
  });
  return results;
}

async function backupObservation(env) {
  try {
    const { policy } = await prepareServerRecovery(env);
    return { executionStatus: 'pass', actualResult: '정책 ' + policy.files + '개와 지정 메모 SHA-256 일치',
      policyFiles: policy.files, checkedAt: new Date().toISOString() };
  } catch { return null; }
}

async function revocationObservation(database) {
  if (!database) return null;
  try {
    const { count, error } = await database.from('stage11_devices').select('id', { head: true, count: 'exact' })
      .eq('identity_scope', 'student').eq('status', 'revoked');
    if (error || !Number.isSafeInteger(count) || count < 0) return null;
    return { executionStatus: 'pass', actualResult: '회수 ' + count + '건', revokedDevices: count, checkedAt: new Date().toISOString() };
  } catch { return null; }
}

async function collectLocalAccess(run) {
  if (!run) return null;
  try {
    const result = await run();
    if (Array.isArray(result)) return { records: result, failed: false };
    if (Array.isArray(result?.records)) return result;
  } catch { /* A runner error must leave evidence from other sources available. */ }
  return { records: [], failed: true };
}

function localAccessRow(row, access, testedCommit) {
  if (!access) return row;
  const observed = access.records.findLast(item => item?.caseId === row.caseId);
  if (!observed) return { ...row, executionStatus: 'pending' };
  if (typeof observed.checkedAt !== 'string' || !Number.isFinite(Date.parse(observed.checkedAt))) return row;
  const status = observed.status;
  const hasStatus = Number.isInteger(status) && status >= 100 && status <= 599;
  const measured = { ...row, checkedAt: new Date(observed.checkedAt).toISOString(), testedCommit };
  if (!hasStatus) return observed.passed === false
    ? { ...measured, executionStatus: 'fail', actualResult: '로컬 시험 실행 오류' } : row;
  measured.httpStatus = status;
  measured.actualResult = 'HTTP ' + status;
  if (String(status) !== row.expectedResult) return { ...measured, executionStatus: 'fail' };
  if (observed.passed === true) return { ...measured, executionStatus: 'pass' };
  if (observed.passed === false) return { ...measured, executionStatus: 'fail', actualResult: measured.actualResult + ' · 검증 실패' };
  return { ...measured, actualResult: measured.actualResult + ' · 검증 결과 미확인' };
}

export async function collectEvidence({ database, recoveryEnv = process.env, fetcher = fetch, workingCopy,
  localAccess, requireBackup = false, targetConfig = config } = {}) {
  if (['step', 'publicAppUrl', 'repoUrl', 'originalApiUrl', 'judgeIssuer'].some(key => targetConfig[key] !== config[key])) {
    throw new Error('작전실 점검 대상과 현재 자료실 설정이 다릅니다.');
  }
  let runtimeCommit = null;
  try { runtimeCommit = deploymentIdentity(process.env, config).commit; } catch { /* Local runtime. */ }
  const testedSource = workingCopy ? sha(workingCopy.testedCommit) : runtimeCommit;
  const backup = await backupObservation(recoveryEnv);
  if (requireBackup && !backup) throw new Error('제출 전 원본 정책과 지정 메모의 백업 무결성 확인이 필요합니다.');
  const [http, fixtures, revoked, access] = await Promise.all([
    measureHttp(config, fetcher, testedSource), fixtureObservations(), revocationObservation(database),
    collectLocalAccess(localAccess),
  ]);
  const rows = cases.map(procedure => {
    const { caseId, evidenceSource } = procedure;
    const row = { ...procedure, actualResult: null,
      requestId: null, checkedAt: null, executionStatus: evidenceSource === 'manual-api' ? 'pending' : 'unavailable',
      testedCommit: null };
    if (isHttpSource(evidenceSource)) {
      return { ...row, executionStatus: 'pending', httpStatus: null, ...http.get(caseId) };
    }
    if (fixtures.has(caseId)) return { ...row, ...fixtures.get(caseId), testedCommit: testedSource };
    if (evidenceSource === 'fixture-api') return localAccessRow({ ...row, httpStatus: null }, access, testedSource);
    if (caseId === 's10.integrity' && backup) return { ...row, ...backup, testedCommit: testedSource };
    if (caseId === 's11.count' && revoked) return { ...row, ...revoked };
    return row;
  });
  const byId = new Map(rows.map(row => [row.caseId, row]));
  const detection = rows.filter(row => Number.isInteger(row.eventCount));
  const identity = byId.get('s12.revision');
  const integrity = byId.get('s10.integrity');
  const summary = summarizeEvidence(rows);
  let cliFixtureRun = 'unavailable';
  if (access?.failed || summary.cliFixtures.fail) cliFixtureRun = 'fail';
  else if (access && summary.cliFixtures.pass === summary.cliFixtures.total) cliFixtureRun = 'pass';
  return {
    project: { stage: config.step, runtimeCommit: testedSource, worktreeBase: sha(workingCopy?.base),
      deploymentStage: identity.deploymentStep ?? null, deploymentRevision: identity.testedCommit },
    ruleIds: [...RULE_IDS],
    detection: { liveEvents: null, fixtureCases: detection.length,
      fixtureEvents: detection.reduce((sum, row) => sum + row.eventCount, 0),
      proposals: detection.filter(row => row.actualResult === 'propose_revocation').length },
    revocation: { studentDevices: byId.get('s11.count').revokedDevices ?? null, engineEnforcements: null },
    recovery: { revision: policyRevision, integrity: integrity.executionStatus, files: integrity.policyFiles ?? null,
      blockedAt: recoveryBlocker },
    official: { source: 'assignment', total: 41, executed: null, unexecuted: null, catalogStatus: 'unavailable', cases: [] },
    cliFixtureRun, summary, rows
  };
}
