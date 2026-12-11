import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createOperationsHandler } from '../api/instructor/operations.js';
import { createSubmission } from '../scripts/bundle.mjs';
import { digest, localAccessEvidence, practiceNote } from '../scripts/recovery-check.mjs';
import { checkLocalAccess } from '../scripts/recovery-access-check.mjs';
import { runAttackChecks, runVaultRegressionChecks, stage12Attempts } from '../src/attack-check.mjs';
import { decide, RULE_IDS } from '../src/decider.mjs';
import { detect } from '../src/detect.mjs';
import { collectEvidence, fixtureObservations } from '../src/operations-evidence.mjs';
import { registrationPath, startVault } from './fixtures/stage11-vault.mjs';
import { fixtureEnv } from './stage10-policy-fixture.mjs';

const config = JSON.parse(readFileSync(new URL('../aleph.config.json', import.meta.url)));
const commit = 'a'.repeat(40);
const requestId = randomUUID();
const canary = 'private-fixture-field';
const bytes = Buffer.from(JSON.stringify(practiceNote()));
const recoveryEnv = { ...fixtureEnv, STAGE10_BACKUP_BASE64: bytes.toString('base64'), STAGE10_BACKUP_SHA256: digest(bytes) };
const workingCopy = { base: 'b'.repeat(40), testedCommit: null };
const operationsPath = '/api/instructor/operations';

function simulatedHttp(url, options) {
  assert.equal(options.redirect, 'manual');
  assert.equal(options.cache, 'no-store');
  assert.ok(['GET', 'HEAD'].includes(options.method));
  assert.equal(new Headers(options.headers).has('authorization'), false);
  if (url.origin === new URL(config.originalApiUrl).origin) {
    assert.equal(url.href, config.originalApiUrl + '?select=id&limit=0');
    assert.equal(options.method, 'HEAD');
    return new Response(null, { status: 403, headers: { 'sb-request-id': requestId } });
  }
  assert.equal(url.origin, config.publicAppUrl);
  assert.equal(options.headers, undefined);
  if (url.pathname === '/aleph.json') return Response.json({ schema: 'aleph.defense.deployment.v1',
    step: 12, commit, repoUrl: config.repoUrl, publicAppUrl: config.publicAppUrl,
    judgeIssuer: config.judgeIssuer, sampleMarker: config.sampleMarker, extra: canary });
  if (url.pathname === '/') return new Response(null, { headers: { 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'", 'x-request-id': canary, 'x-private': canary } });
  if (url.pathname === '/data.json') return new Response(null, { status: 404 });
  return Response.json({ error: 'Login required', detail: canary }, { status: 401,
    headers: { 'x-request-id': requestId, 'x-unfiltered-log': canary } });
}
function row(report, id) { return report.rows.find(item => item.caseId === id); }

test('server totals reconcile to sanitized records, independently for HTTP, fixtures and pending work', async () => {
  const report = await collectEvidence({ fetcher: simulatedHttp, recoveryEnv, workingCopy });
  const { rows, summary } = report;
  assert.deepEqual(report.ruleIds, RULE_IDS);
  assert.equal(new Set(rows.map(r => r.caseId)).size, rows.length);
  for (let stage = 1; stage <= 11; stage++) {
    assert.deepEqual(new Set(rows.filter(r => r.stage === stage).map(r => r.category)), new Set(['normal', 'forbidden']));
  }
  for (const record of rows) {
    for (const key of ['caseId', 'stage', 'category', 'requestDescription', 'expectedResult', 'actualResult',
      'requestId', 'checkedAt', 'executionStatus', 'evidenceSource', 'testedCommit']) assert.ok(Object.hasOwn(record, key));
    if (['pass', 'fail'].includes(record.executionStatus)) {
      assert.ok(record.actualResult);
      assert.equal(new Date(record.checkedAt).toISOString(), record.checkedAt);
    } else {
      for (const key of ['actualResult', 'requestId', 'checkedAt', 'testedCommit']) assert.equal(record[key], null);
    }
  }
  const http = rows.filter(r => ['app-http', 'origin-http'].includes(r.evidenceSource));
  assert.equal(summary.http.pass, http.length);
  for (const status of ['pass', 'fail', 'pending', 'unavailable']) {
    assert.equal(summary.all[status], rows.filter(r => r.executionStatus === status).length);
    assert.equal(summary.synthetic[status], rows.filter(r => ['synthetic', 'fixture-api'].includes(r.evidenceSource) && r.executionStatus === status).length);
    assert.equal(summary.policyFixtures[status], rows.filter(r => r.evidenceSource === 'synthetic' && r.executionStatus === status).length);
    assert.equal(summary.cliFixtures[status], rows.filter(r => r.evidenceSource === 'fixture-api' && r.executionStatus === status).length);
  }
  assert.equal(summary.normalHttp.pass + summary.forbiddenHttp.pass, summary.http.pass);
  assert.ok(summary.all.pending > 0 && summary.all.unavailable > 0);
  assert.deepEqual(report.official, { source: 'assignment', total: 41, executed: null, unexecuted: null, catalogStatus: 'unavailable', cases: [] });
  assert.equal(report.cliFixtureRun, 'unavailable');
  assert.equal(report.detection.fixtureEvents, rows.reduce((n, r) => n + (r.eventCount ?? 0), 0));
  assert.equal(report.detection.proposals, rows.filter(r => r.actualResult === 'propose_revocation').length);
  assert.equal(report.detection.liveEvents, null);
  assert.equal(report.revocation.studentDevices, null);
  assert.equal(report.recovery.integrity, 'pass');
  assert.equal(report.recovery.files, 12);
  assert.equal(report.recovery.blockedAt, 'stage10_restore_pending');
  assert.equal(row(report, 's03.anonymous').testedCommit, commit);
  assert.equal(row(report, 's03.anonymous').requestId, requestId);
  assert.equal(row(report, 's05.direct').requestId, requestId);
  assert.equal(row(report, 's05.direct').testedCommit, null);
  assert.equal(row(report, 's02.home').requestId, null);
  assert.equal(row(report, 's06.registered').testedCommit, null);
  assert.equal(report.project.worktreeBase, workingCopy.base);
  const serialized = JSON.stringify(report);
  for (const privateValue of [canary, JSON.parse(bytes).owner_id, JSON.parse(bytes).content.trim(), config.identityProvider.issuer]) {
    assert.equal(serialized.includes(privateValue), false);
  }
});

test('network loss, non-API denials, unexpected successes and unavailable integrity keep distinct outcomes', async () => {
  let revisions = 0;
  const fetcher = (url, options) => {
    if (url.pathname === '/aleph.json' && ++revisions === 2) throw new Error(canary);
    if (url.pathname === '/api/notes') return Response.json({ title: canary }, { status: 200 });
    if (url.pathname === '/api/announcements') return new Response(canary, { status: 401 });
    if (url.pathname === operationsPath) return undefined;
    if (url.pathname === '/') throw new Error(canary);
    return simulatedHttp(url, options);
  };
  const report = await collectEvidence({ fetcher, recoveryEnv: { STAGE10_POLICY_BACKUP: '{}' }, workingCopy });
  assert.equal(row(report, 's03.anonymous').executionStatus, 'fail');
  assert.equal(row(report, 's03.anonymous').actualResult, 'HTTP 200');
  assert.equal(row(report, 's08.anonymous').executionStatus, 'fail');
  for (const id of ['s02.home', 's12.anonymous', 's10.integrity']) {
    assert.equal(row(report, id).executionStatus, 'unavailable');
    assert.equal(row(report, id).actualResult, null);
    assert.equal(row(report, id).checkedAt, null);
  }
  assert.equal(row(report, 's11.anonymous').testedCommit, null);
  assert.equal(report.recovery.files, null);
  assert.equal(JSON.stringify(report).includes(canary), false);
});

test('deployment identity mismatches and missing DB counts cannot produce a verified release or zero revocations', async () => {
  const revisions = ['c'.repeat(40), 'd'.repeat(40)];
  const fetcher = (url, options) => {
    if (url.pathname !== '/aleph.json') return simulatedHttp(url, options);
    return Response.json({ schema: 'aleph.defense.deployment.v1', step: 12, commit: revisions.shift(),
      repoUrl: config.repoUrl, publicAppUrl: config.publicAppUrl, sampleMarker: config.sampleMarker, judgeIssuer: config.judgeIssuer });
  };
  const query = { select() { return this; }, eq() { return this; }, error: null, count: null };
  const report = await collectEvidence({ fetcher, recoveryEnv, workingCopy: { base: commit, testedCommit: commit },
    database: { from: () => query } });
  assert.equal(row(report, 's12.revision').executionStatus, 'fail');
  assert.equal(row(report, 's12.revision').testedCommit, 'c'.repeat(40));
  const last = row(report, 's12.revision-end');
  assert.equal(last.testedCommit, 'd'.repeat(40));
  assert.equal(last.executionStatus, 'fail');
  assert.match(last.actualResult, /^HTTP 200 .*측정 중 배포 변경/u);
  assert.equal(row(report, 's02.home').testedCommit, null);
  assert.equal(row(report, 's06.registered').testedCommit, commit);
  assert.equal(row(report, 's11.count').executionStatus, 'unavailable');
  assert.equal(report.revocation.studentDevices, null);
});

test('operations enforces login, current signed approval and server-side instructor role before collecting any evidence', async t => {
  let collections = 0;
  const handler = createOperationsHandler(async ({ database }) => {
    collections++;
    return collectEvidence({ database, fetcher: simulatedHttp, recoveryEnv, workingCopy });
  });
  const vault = await startVault(recoveryEnv, handler);
  t.after(() => vault.close());
  const teacher = await vault.user('instructor'), student = await vault.user();
  const device = await vault.enroll(teacher), ordinary = await vault.enroll(student);
  await vault.decide(ordinary.id, 'approved');
  const signed = () => vault.signed(teacher, device, operationsPath);
  assert.equal((await vault.call(operationsPath)).status, 401);
  assert.equal((await vault.call(operationsPath, { session: teacher })).status, 403);
  assert.equal((await signed()).status, 403);
  await vault.decide(device.id, 'approved');
  assert.equal((await vault.signed(student, ordinary, operationsPath + '?role=instructor')).status, 403);
  const judge = await vault.judge(teacher.user.id), judgeDevice = await vault.enroll(judge);
  await vault.decide(judgeDevice.id, 'approved');
  assert.equal((await vault.signed(judge, judgeDevice, operationsPath)).status, 403);
  assert.equal(collections, 0);
  await vault.decide(ordinary.id, 'revoked');
  await vault.decide(judgeDevice.id, 'revoked');
  const proof = await vault.proof(teacher, device, operationsPath);
  const read = () => vault.call(operationsPath, { session: teacher, headers: proof });
  const result = await read();
  assert.equal(result.status, 200);
  assert.equal(result.data.revocation.studentDevices, 1);
  assert.equal(row(result.data, 's11.count').revokedDevices, 1);
  for (const privateValue of [teacher.user.id, student.user.id, device.id, ordinary.id, device.publicKey]) {
    assert.equal(JSON.stringify(result.data).includes(privateValue), false);
  }
  assert.equal((await read()).status, 403);
  await vault.decide(device.id, 'revoked');
  assert.equal((await signed()).status, 403);
  assert.equal(collections, 1);
});

test('Stage 12 uses the v2 bundle validator and keeps the full procedure outside the 20-entry envelope', async t => {
  t.mock.method(globalThis, 'fetch', simulatedHttp);
  let report;
  const attempts = await runAttackChecks(config, { recoveryEnv, workingCopy, onEvidence(value) { report = value; } });
  const input = { config, commit, repoUrl: config.repoUrl, changedFiles: ['src/attack-check.mjs'],
    policyRules: RULE_IDS, notes: { explanation: '12단계 학생 검증 결과', blockedAt: 'stage10_restore_pending' }, attackAttempts: attempts };
  const bundle = createSubmission(input);
  assert.equal(bundle.schema, 'aleph.defense.submission.v2');
  assert.equal(bundle.step, 12);
  assert.equal(bundle.blockedAt, report.recovery.blockedAt);
  assert.deepEqual(Object.keys(bundle).sort(), ['schema', 'step', 'commit', 'repoUrl', 'changedFiles', 'policyRules',
    'attackAttempts', 'explanation', 'blockedAt', 'identityProvider', 'allowedRoutes', 'originalApiUrl', 'restoreRoute'].sort());
  assert.ok(attempts.length <= 20 && report.rows.length > 20);
  assert.equal(report.official.cases.length, 0);
  assert.equal(row(report, 's04.local-own').actualResult, 'HTTP 200');
  assert.equal(row(report, 's04.local-other').actualResult, 'HTTP 404');
  assert.equal(row(report, 's10.local-restore').executionStatus, 'pass');
  assert.equal(row(report, 's10.local-other').actualResult, 'HTTP 404');
  assert.equal(row(report, 's11.local-revoked').actualResult, 'HTTP 403');
  assert.equal(report.cliFixtureRun, 'pass');
  assert.deepEqual(report.summary.cliFixtures, { total: 6, pass: 6, fail: 0, pending: 0, unavailable: 0 });
  assert.equal(row(report, 's11.revoked').executionStatus, 'pending');
  assert.ok(attempts.some(attempt => attempt.observed.includes('manual-api] pending')));
  assert.ok(attempts.some(attempt => attempt.observed.includes('app-http] pass HTTP 401')));
  assert.ok(attempts.some(attempt => attempt.observed.includes('synthetic] pass')));
  for (const attempt of attempts) assert.deepEqual(Object.keys(attempt).sort(), ['attackId', 'expected', 'observed']);
  for (const bad of [[], Array(21).fill(attempts[0]), [attempts[0], attempts[0]],
    [{ ...attempts[0], rows: [] }], [{ ...attempts[0], observed: 'x'.repeat(301) }]]) {
    assert.throws(() => createSubmission({ ...input, attackAttempts: bad }));
  }
  await assert.rejects(runAttackChecks(config, { recoveryEnv: { STAGE10_POLICY_BACKUP: '{}' } }), /백업/u);
  await assert.rejects(runAttackChecks({ ...config, publicAppUrl: 'https://different.invalid' }, { recoveryEnv }), /점검 대상/u);
});

test('post-restore procedure at Stage 12 retains the Stage 10 and 11 regression checks and the current deployment expectation', async t => {
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url.pathname === '/aleph.json') return Response.json({ step: 12 });
    if (url.pathname === '/') return new Response(null, { headers: { 'content-security-policy': "default-src 'self'",
      'x-content-type-options': 'nosniff' } });
    if (url.pathname === '/data.json') return new Response(null, { status: 404 });
    return new Response(null, { status: init.method === 'HEAD' ? 403 : 401 });
  });
  const failures = [];
  const attempts = await runVaultRegressionChecks({ ...config, step: 12 }, {
    recoveryEnv, httpTarget: '로컬 모의 HTTP', onFailure: id => failures.push(id)
  });
  assert.deepEqual(failures, []);
  assert.equal(attempts.length, 20);
  for (const id of ['stage10_owner_retest', 'stage10_restore_refusal', 'stage11_device_proof', 'stage11_live_approval']) {
    assert.ok(attempts.find(a => a.attackId === id));
  }
  assert.match(attempts.find(a => a.attackId === 'deployment_identity').observed, /step=12/u);
});

test('each Stage 12 HTTP fetch carries the probe key and the matching v2 submission attackId', async t => {
  const server = createServer((_req, res) => {
    res.writeHead(503, { 'x-request-id': requestId });
    res.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const loopback = new URL('/aleph.json', 'http://127.0.0.1:' + server.address().port);
  const nativeFetch = globalThis.fetch;
  let revisionReads = 0;
  const fetch = t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url.pathname === '/aleph.json' && ++revisionReads === 2) return nativeFetch(loopback, init);
    return simulatedHttp(url, init);
  });

  const started = Date.now();
  let report;
  const attempts = await runAttackChecks(config, { recoveryEnv, workingCopy, onEvidence(value) { report = value; } });
  const bundle = createSubmission({ config, commit, repoUrl: config.repoUrl, changedFiles: ['src/operations-http.mjs'],
    policyRules: RULE_IDS, notes: { explanation: '로컬 증거 연결 시험', blockedAt: 'stage10_restore_pending' }, attackAttempts: attempts });
  const byPath = new Map([
    ['/', 's02.home'], ['/data.json', 's02.static'], ['/api/notes', 's03.anonymous'],
    ['/rest/v1/notes', 's05.direct'], ['/api/announcements', 's08.anonymous'],
    ['/api/device/registration', 's11.anonymous'], [operationsPath, 's12.anonymous'],
  ]);
  const revisions = ['s12.revision', 's12.revision-end'];
  const tagged = new Set();
  for (const call of fetch.mock.calls) {
    const [url, init] = call.arguments;
    const id = url.pathname === '/aleph.json' ? revisions.shift() : byPath.get(url.pathname);
    const attempt = bundle.attackAttempts.find(item => item.attackId === id);
    assert.ok(attempt, 'missing submission entry for ' + url.pathname);
    assert.deepEqual(init.alephEvidence, { caseId: attempt.attackId, requestKey: 'probe' });
    assert.equal(tagged.has(id), false);
    tagged.add(id);
    const record = row(report, id);
    const response = await call.result;
    assert.equal(record.httpStatus, response.status);
    assert.equal(record.actualResult.split(' · ')[0], 'HTTP ' + response.status);
    assert.equal(attempt.observed, '[' + record.evidenceSource + '] ' + record.executionStatus + ' ' + record.actualResult);
    assert.ok(Date.parse(record.checkedAt) >= started && Date.parse(record.checkedAt) <= Date.now());
  }
  const http = report.rows.filter(record => ['app-http', 'origin-http'].includes(record.evidenceSource));
  assert.deepEqual(tagged, new Set(http.map(record => record.caseId)));
  assert.equal(tagged.size, 9);
  assert.equal(row(report, 's12.revision').httpStatus, 200);
  const last = row(report, 's12.revision-end');
  assert.equal(last.httpStatus, 503);
  assert.equal(last.executionStatus, 'fail');
  assert.equal(last.requestId, requestId);
  assert.equal(last.testedCommit, null);
  assert.equal(report.rows.length, 45);
  assert.ok(bundle.attackAttempts.length <= 20);
  for (const item of bundle.attackAttempts.filter(attempt => !tagged.has(attempt.attackId))) {
    assert.doesNotMatch(item.observed, /HTTP \d{3}/u);
  }
});

test('skipped checks, missing responses and HTTP failures remain distinct in the evidence and submission', async () => {
  const sent = [];
  const fetcher = (url, init) => {
    sent.push(init.alephEvidence.caseId);
    if (url.pathname === '/aleph.json') return undefined;
    if (url.pathname === '/api/announcements') throw new Error('offline fixture');
    if (url.pathname === '/api/notes') return new Response('invalid JSON', { status: 401 });
    return simulatedHttp(url, init);
  };
  const report = await collectEvidence({ fetcher, recoveryEnv, workingCopy });
  const attempts = stage12Attempts(report);
  for (const [id, status, detail] of [
    ['s12.revision', 'unavailable', '응답 없음'], ['s08.anonymous', 'unavailable', '응답 없음'],
    ['s12.revision-end', 'pending', '미실행'],
  ]) {
    assert.equal(sent.includes(id), status === 'unavailable');
    const record = row(report, id);
    assert.equal(record.executionStatus, status);
    for (const field of ['httpStatus', 'actualResult', 'checkedAt', 'requestId', 'testedCommit']) assert.equal(record[field], null);
    assert.equal(attempts.find(item => item.attackId === id).observed, '[app-http] ' + status + ' ' + detail);
  }
  const failure = row(report, 's03.anonymous');
  assert.equal(failure.executionStatus, 'fail');
  assert.equal(failure.httpStatus, 401);
  assert.match(failure.actualResult, /^HTTP 401 ·/u);
  assert.ok(report.rows.filter(record => record.evidenceSource === 'manual-api')
    .every(record => record.executionStatus === 'pending' && record.actualResult === null));
  assert.match(attempts.find(item => item.attackId === 'vault_manual-api').observed, /pending .*미실행/u);
  const official = attempts.find(item => item.attackId === 'vault_catalog_status');
  assert.match(official.expected, /41건/u);
  assert.match(official.observed, /채점 결과 미제공 · 실행 미확인 · 미실행 미확인/u);
  assert.doesNotMatch(official.observed, /\d|null/iu);
  assert.deepEqual(report.summary.http, { total: 9, pass: 5, fail: 1, pending: 1, unavailable: 2 });
  assert.ok(attempts.length <= 20);
});

test('matching deployment reads cannot attribute a commit to a missing HTTP response', async () => {
  const report = await collectEvidence({ recoveryEnv, workingCopy, fetcher(url, init) {
    if (url.pathname === operationsPath) return Response.error();
    return simulatedHttp(url, init);
  } });
  assert.equal(row(report, 's12.revision-end').testedCommit, commit);
  assert.equal(row(report, 's03.anonymous').testedCommit, commit);
  const absent = row(report, 's12.anonymous');
  assert.equal(absent.executionStatus, 'unavailable');
  for (const field of ['httpStatus', 'actualResult', 'testedCommit', 'checkedAt', 'requestId']) assert.equal(absent[field], null);
});

test('a loopback redirect keeps its original status and request ID without requesting the destination', async t => {
  const visited = [];
  const server = createServer((req, res) => {
    visited.push(req.url);
    if (req.url === '/start') res.writeHead(307, { location: '/destination', 'x-request-id': requestId });
    res.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const loopback = new URL('/start', 'http://127.0.0.1:' + server.address().port);
  const report = await collectEvidence({ recoveryEnv, workingCopy, fetcher(url, init) {
    return url.pathname === '/aleph.json' ? fetch(loopback, init) : simulatedHttp(url, init);
  } });
  const first = row(report, 's12.revision');
  assert.deepEqual(visited, ['/start']);
  assert.equal(first.executionStatus, 'fail');
  assert.equal(first.httpStatus, 307);
  assert.equal(first.actualResult, 'HTTP 307');
  assert.equal(first.requestId, requestId);
  assert.ok(Number.isFinite(Date.parse(first.checkedAt)));
  assert.equal(first.testedCommit, null);
  assert.equal(row(report, 's12.revision-end').executionStatus, 'pending');
  assert.equal(stage12Attempts(report).find(item => item.attackId === first.caseId).observed, '[app-http] fail HTTP 307');
  assert.equal(JSON.stringify(report).includes('/destination'), false);
});

test('a nonzero fixture child returns the measured failure and leaves later local cases unexecuted', async () => {
  const report = await collectEvidence({ recoveryEnv, workingCopy, fetcher: simulatedHttp,
    localAccess: () => localAccessEvidence({ ...fixtureEnv, STAGE10_POLICY_BACKUP: '{}' }) });
  const failed = row(report, 's10.local-restore');
  assert.equal(failed.executionStatus, 'fail');
  assert.equal(failed.actualResult, 'HTTP 503');
  assert.ok(Number.isFinite(Date.parse(failed.checkedAt)));
  assert.equal(report.cliFixtureRun, 'fail');
  assert.deepEqual(report.summary.cliFixtures, { total: 6, pass: 0, fail: 1, pending: 5, unavailable: 0 });
  for (const record of report.rows.filter(r => r.evidenceSource === 'fixture-api' && r.caseId !== failed.caseId)) {
    assert.equal(record.executionStatus, 'pending');
    for (const key of ['httpStatus', 'actualResult', 'requestId', 'checkedAt', 'testedCommit']) assert.equal(record[key], null);
  }
  assert.equal(report.summary.http.pass, report.summary.http.total);
  assert.match(stage12Attempts(report).find(item => item.attackId === 'vault_fixture-api').observed, /CLI 시험 실행 실패/u);
});

test('a failed local assertion retains its HTTP 200, preceding passes and the unexecuted fixture', async t => {
  const vault = await startVault(recoveryEnv);
  t.after(() => vault.close());
  const fixture = { ...vault, async signed(session, device, path, method, input) {
    const result = await vault.signed(session, device, path, method, input);
    if (path === registrationPath && result.data.status === 'approved') result.data.status = 'pending';
    return result;
  } };
  const records = [];
  await assert.rejects(checkLocalAccess(fixture, record => records.push(record)), { code: 'ERR_ASSERTION' });
  const report = await collectEvidence({ recoveryEnv, workingCopy, fetcher: simulatedHttp,
    localAccess: () => ({ records, failed: true }) });
  assert.deepEqual(report.summary.cliFixtures, { total: 6, pass: 4, fail: 1, pending: 1, unavailable: 0 });
  const failed = row(report, 's11.local-approved');
  assert.equal(failed.executionStatus, 'fail');
  assert.equal(failed.httpStatus, 200);
  assert.equal(failed.actualResult, 'HTTP 200 · 검증 실패');
  assert.equal(row(report, 's11.local-revoked').executionStatus, 'pending');
  assert.equal(row(report, 's10.local-restore').executionStatus, 'pass');
  assert.equal(row(report, 's10.restore').executionStatus, 'pending');
  assert.deepEqual(report.summary.http, { total: 9, pass: 9, fail: 0, pending: 0, unavailable: 0 });
});

test('throwing policy fixtures keep earlier and later observations and record only safe failure details', async () => {
  const observations = await fixtureObservations(request => {
    if (!request.deviceRegistered) throw new Error(canary);
    return decide(request);
  }, events => {
    if (events.length === 120) throw new Error(canary);
    return detect(events);
  });
  assert.equal(observations.size, 12);
  for (const id of ['s06.unregistered', 's09.reads120']) assert.equal(observations.get(id).executionStatus, 'fail');
  for (const id of ['s06.registered', 's07.verified', 's09.reads30', 's09.reads121']) assert.equal(observations.get(id).executionStatus, 'pass');
  assert.equal(observations.get('s06.unregistered').requestId, null);
  assert.equal(JSON.stringify([...observations.values()]).includes(canary), false);
});

test('a fixture status without a completed verdict stays unverified, and a runner error preserves other sources', async () => {
  const checkedAt = new Date().toISOString();
  const report = await collectEvidence({ recoveryEnv, workingCopy, fetcher: simulatedHttp,
    localAccess: () => [{ caseId: 's04.local-own' }, { caseId: 's04.local-own', status: 200, checkedAt },
      { caseId: 's04.local-other' }] });
  const incomplete = row(report, 's04.local-own');
  assert.equal(incomplete.httpStatus, 200);
  assert.equal(incomplete.checkedAt, checkedAt);
  assert.equal(incomplete.executionStatus, 'unavailable');
  assert.equal(report.cliFixtureRun, 'unavailable');
  assert.equal(report.summary.cliFixtures.pass, 0);
  assert.equal(row(report, 's04.local-other').executionStatus, 'unavailable');
  assert.equal(row(report, 's04.local-other').httpStatus, null);
  assert.equal(row(report, 's11.local-approved').executionStatus, 'pending');
  const interrupted = await collectEvidence({ recoveryEnv, workingCopy, fetcher: simulatedHttp,
    localAccess() { throw new Error(canary); } });
  assert.equal(interrupted.cliFixtureRun, 'fail');
  assert.equal(interrupted.summary.cliFixtures.pending, interrupted.summary.cliFixtures.total);
  assert.deepEqual(interrupted.summary.http, report.summary.http);
  assert.deepEqual(interrupted.summary.policyFixtures, report.summary.policyFixtures);
  assert.equal(JSON.stringify(interrupted).includes(canary), false);
});

test('README attributes the provided engine and identifies all five student implementations', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme.replaceAll('**', ''), /ALEPH SDP 엔진은 운영자가 제공/u);
  const student = readme.match(/학생은 ([^\n]+?) 구현했습니다/u)?.[1];
  assert.ok(student);
  for (const component of ['판정기', '탐지 규칙', '접속 앱', '금고', '운영 대시보드']) assert.ok(student.includes(component));
  assert.doesNotMatch(student, /ALEPH SDP 엔진/u);
});

test('README and private submission notes attribute the saved deployment and local fixture observations', t => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const snapshot = readme.match(/artifacts\/stage12-evidence-([a-f0-9]{40})\.json/u);
  assert.ok(snapshot);
  const latest = readme.indexOf('### 최근 보관한 12단계 학생 검증 결과');
  assert.ok(latest >= 0 && latest < readme.indexOf('### 과거 관측 · 11단계 배포'));
  assert.doesNotMatch(readme.split('## 설치와 실행')[0], /12단계 배포와 공식 최종 시험은 대기/u);
  const snapshotPath = new URL('../' + snapshot[0], import.meta.url);
  const notesPath = new URL('../bundle-notes.json', import.meta.url);
  if (!existsSync(snapshotPath) || !existsSync(notesPath)) return t.skip('private evidence files are absent from a clean checkout');
  const saved = JSON.parse(readFileSync(snapshotPath));
  const { explanation, blockedAt } = JSON.parse(readFileSync(notesPath));
  assert.equal(blockedAt, saved.recovery.blockedAt);
  assert.equal(snapshot[1], saved.project.deploymentRevision);
  const [http, fixtures, limits] = explanation.split('\n');
  const passed = source => saved.rows.filter(r => source.includes(r.evidenceSource) && r.executionStatus === 'pass').length;
  assert.ok(http.includes(snapshot[1].slice(0, 7)));
  assert.ok(http.includes(saved.project.deploymentStage + '단계'));
  assert.ok(http.includes('배포·원본 HTTP ' + passed(['app-http', 'origin-http']) + '건'));
  assert.ok(http.includes('메모 목록'));
  assert.doesNotMatch(http, /비로그인 개별 조회/u);
  assert.ok(fixtures.includes('로컬 가상 판정·탐지 ' + passed(['synthetic']) + '건'));
  assert.ok(fixtures.includes('CLI 전용 격리 API ' + passed(['fixture-api']) + '건'));
  for (const [label, status] of [['수동 대기', 'pending'], ['확인 불가', 'unavailable']]) {
    assert.ok(limits.includes(label + ' ' + saved.rows.filter(r => r.executionStatus === status).length + '행'));
  }
  assert.match(limits, /공식 사례 목록·실행 건수·미실행 건수·채점 결과는 미제공/u);
});
