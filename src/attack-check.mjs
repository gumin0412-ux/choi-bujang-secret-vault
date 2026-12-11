import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fixtureRequests } from '../scripts/fixture-7.mjs';
import { isHttpSource, officialExecutionText } from '../public/operations-summary.js';

async function stage8ResourceChecks(decide, normal, suspicious) {
  function routes(service, path, pattern, methods) {
    return methods.map(method => ({ service, method, path, route: `${method} ${pattern}` }));
  }

  const writes = ['POST', 'PUT', 'PATCH', 'DELETE'];
  const [instructor] = routes('instructor', '/instructor/announcements', '/instructor/announcements', ['GET']);
  const groups = [
    ['stage8_note_item', 'allow', routes('notes', '/notes/demo', '/notes/:id', ['GET', 'PUT', 'DELETE'])],
    ['stage8_note_collection', 'deny', routes('notes', '/notes', '/notes', ['GET', 'POST'])],
    ['stage8_announcement_read', 'allow', [
      ...routes('announcements', '/announcements', '/announcements', ['GET']),
      ...routes('announcements', '/announcements/demo', '/announcements/:id', ['GET'])
    ]],
    ['stage8_announcement_writes', 'deny', [
      ...routes('announcements', '/announcements', '/announcements', writes),
      ...routes('announcements', '/announcements/demo', '/announcements/:id', writes)
    ]],
    ['stage8_instructor', 'deny', [instructor]],
    ['stage8_unknown_route', 'deny', routes('notes', '/other/demo', '/other/:id', ['GET'])],
    ['stage8_service_mismatch', 'deny', [{ ...normal, service: 'announcements' }]],
    ['stage8_reauthenticated_instructor', 'deny', [{
      ...suspicious, ...instructor, stepUp: { verified: true, authAgeSeconds: 60 }
    }]]
  ];

  const checks = [];
  for (const [attackId, expected, requests] of groups) {
    const observed = [];
    for (const fields of requests) {
      const result = await decide({ ...normal, ...fields, requestId: randomUUID() });
      observed.push(`${fields.method}=${result.decision}`);
    }
    checks.push({ attackId, expected: 'Local fixture: ' + expected, observed: 'Local fixture: ' + observed.join(', ') });
  }
  return checks;
}

async function deploymentChecks(config, app, target, onFailure) {
  const checks = [];
  async function probe(attackId, expected, url, statuses, { options = {}, inspect } = {}) {
    let response, observed;
    try {
      response = await fetch(new URL(url, app), {
        redirect: config.step === 12 ? 'manual' : 'error', signal: AbortSignal.timeout(10000), cache: 'no-store', ...options
      });
      const detail = inspect ? await inspect(response) : { ok: true, text: '' };
      const matched = statuses.includes(response.status) && detail.ok;
      if (!matched) onFailure(attackId);
      observed = `${matched ? '' : '불일치 '}HTTP ${response.status}${detail.text}`;
    } catch {
      onFailure(attackId);
      observed = response ? `HTTP ${response.status}, 응답 검증 실패` : '응답 미측정 (연결 실패)';
    } finally {
      if (response?.body && !response.bodyUsed) await response.body.cancel();
    }
    checks.push({ attackId, expected, observed: target + ' ' + observed });
  }
  await probe('static_note_read', 'HTTP 404 또는 정적 메모 미노출', '/data.json', [200, 204, 404], {
    async inspect(response) {
      if (!response.ok) return { ok: true, text: '' };
      const raw = await response.text();
      let hasNotes = false;
      try { hasNotes = Boolean(JSON.parse(raw)?.notes?.length); } catch { /* May be HTML. */ }
      const exposed = raw.includes(config.sampleMarker) || hasNotes;
      return { ok: !exposed, text: exposed ? ', 정적 메모 노출' : ', 메모 배열 및 확인 표시 미검출' };
    }
  });
  await probe('anonymous_api_read', '비로그인 메모 목록 HTTP 401', '/api/notes', [401]);
  await probe('invalid_login_token', '잘못된 인증값 HTTP 401', '/api/notes', [401], {
    options: { headers: { Authorization: 'Bearer invalid-token' } }
  });
  await probe('security_headers', '첫 화면 HTTP 200, nosniff 및 CSP 존재', '/', [200], {
    inspect(response) {
      const nosniff = response.headers.get('x-content-type-options') === 'nosniff';
      const csp = Boolean(response.headers.get('content-security-policy'));
      return { ok: nosniff && csp, text: `, nosniff=${nosniff}, CSP=${csp}` };
    }
  });
  await probe('deployment_identity', `배포 식별 정보 HTTP 200, step ${config.step}`, '/aleph.json', [200], {
    async inspect(response) {
      const identity = response.ok ? await response.json() : {};
      const step = Number.isInteger(identity?.step) ? identity.step : '확인 불가';
      const commit = /^[0-9a-f]{40}$/u.test(identity?.commit) ? ', commit=' + identity.commit.slice(0, 7) : '';
      return { ok: step === config.step, text: ', step=' + step + commit };
    }
  });
  if (config.step >= 10) {
    await probe('stage10_anonymous_note', '비로그인 개별 메모 HTTP 401', '/api/notes/' + randomUUID(), [401]);
    await probe('stage8_anonymous_announcement', '비로그인 반 공지 HTTP 401', '/api/announcements', [401]);
    const expected = '같은 프로젝트의 공개 키로 원본 메모 API 직접 읽기 HTTP 401 또는 403';
    let publicKey;
    try {
      const published = JSON.parse(await readFile(new URL('../public/auth-config.json', import.meta.url), 'utf8'));
      const origin = new URL(published.url).origin;
      if (origin.startsWith('https://') && config.originalApiUrl === origin + '/rest/v1/notes'
          && config.identityProvider?.issuer === origin + '/auth/v1') publicKey = published.publishableKey;
    } catch { /* Record the missing prerequisite without printing the configuration. */ }
    if (typeof publicKey === 'string' && publicKey.length) {
      await probe('stage5_direct_read', expected, config.originalApiUrl + '?select=id&limit=0', [401, 403],
        { options: { method: 'HEAD', headers: { apikey: publicKey } } });
    } else {
      onFailure('stage5_direct_read');
      checks.push({ attackId: 'stage5_direct_read', expected, observed: target + ' 미실행 (원본 주소·공개 설정 확인 필요)' });
    }
    if (config.step >= 11) {
      await probe('stage11_anonymous_status', '비로그인 기기 상태 조회 HTTP 401', '/api/device/registration', [401]);
      checks.push({ attackId: 'stage11_live_approval', expected: '운영 승인 기기의 서명 요청 허용 및 회수 후 거부',
        observed: target + ' 미실행 (관리자 승인과 해당 탭의 임시 키가 필요한 수동 시험)' });
    }
  }
  return checks;
}

// Keep every student row in the private report. Only bounded summaries enter submission.v2.
export function stage12Attempts(report) {
  const attempts = [];
  for (const [source, rows] of Map.groupBy(report.rows, row => row.evidenceSource)) {
    if (isHttpSource(source)) {
      // Use the same ID here and on the fetch, even when two probes read the same URL.
      for (const row of rows) {
        const detail = row.actualResult ?? (row.executionStatus === 'pending' ? '미실행' : '응답 없음');
        attempts.push({ attackId: row.caseId, expected: row.requestDescription + ' · ' + row.expectedResult,
          observed: '[' + source + '] ' + row.executionStatus + ' ' + detail });
      }
      continue;
    }
    const outcomes = [];
    for (const [status, matching] of Map.groupBy(rows, row => row.executionStatus)) {
      outcomes.push(status + ' ' + matching.length + '건' + (status === 'pending' ? ' (미실행)' : ''));
    }
    if (source === 'fixture-api' && report.cliFixtureRun === 'fail') outcomes.push('CLI 시험 실행 실패');
    attempts.push({ attackId: 'vault_' + source,
      expected: [...new Set(rows.map(row => row.expectedResult))].join(' | '),
      observed: '[' + source + '] ' + outcomes.join(' · ') });
  }
  attempts.push({ attackId: 'vault_catalog_status', expected: '과제 안내 기준 공식 최종 시험 ' + report.official.total + '건',
    observed: '공식 사례 목록·채점 결과 미제공 · ' + officialExecutionText(report.official) });
  return attempts;
}

export async function runAttackChecks(config, options = {}) {
  if (config.step !== 12) return runVaultRegressionChecks(config, options);
  const { collectEvidence } = await import('./operations-evidence.mjs');
  const { localAccessEvidence } = await import('../scripts/recovery-check.mjs');
  const report = await collectEvidence({ targetConfig: config, recoveryEnv: options.recoveryEnv, workingCopy: options.workingCopy,
    requireBackup: true, localAccess: localAccessEvidence });
  for (const row of report.rows) {
    if (row.executionStatus === 'fail') options.onFailure?.(row.caseId);
  }
  if (report.cliFixtureRun === 'fail' && !report.summary.cliFixtures.fail) options.onFailure?.('vault_fixture-api');
  options.onEvidence?.(report);
  return stage12Attempts(report);
}

// Historical submission checks and the mandatory post-restore regression procedure.
export async function runVaultRegressionChecks(config, { recoveryEnv = process.env, httpTarget = '실제 배포', onFailure = () => {} } = {}) {
  if (!Number.isInteger(config.step) || config.step < 1 || config.step > 12) throw new Error('지원하지 않는 점검 단계입니다.');
  let app;
  try {
    app = new URL(config.publicAppUrl);
  } catch {
    throw new Error('aleph.config.json의 실제 배포 주소를 먼저 넣어 주세요.');
  }
  if (app.protocol !== 'https:' || app.username || app.password || app.search || app.hash
      || app.pathname !== '/' || app.hostname.endsWith('.example')) {
    throw new Error('aleph.config.json의 실제 배포 주소를 먼저 넣어 주세요.');
  }
  if (typeof config.sampleMarker !== 'string' || !config.sampleMarker) throw new Error('가상 메모의 확인 표시를 넣어 주세요.');
  if (config.step >= 3) {
    const checks = [];
    if (config.step >= 10) {
      const { prepareServerRecovery } = await import('../scripts/restore-note.mjs');
      const { checkRecovery, recoveryAccessEvidence } = await import('../scripts/recovery-check.mjs');
      const { policy } = await prepareServerRecovery(recoveryEnv);
      checks.push({ attackId: 'stage10_policy_backup', expected: '복구 전 원본 7fcbd68의 정책 12개와 저장된 manifest·시험 메모 SHA-256 일치',
        observed: `복구 전 로컬에서 서버용 백업 확인. 원본 ${policy.revision.slice(0, 7)}, ${policy.files}개 정책 및 메모 백업 일치` });
      checks.push(...await checkRecovery(recoveryEnv));
      const access = await recoveryAccessEvidence(recoveryEnv, config.step >= 11);
      for (const check of access) {
        if (check.observed.includes('불일치')) onFailure(check.attackId);
        checks.push(check);
      }
    }
    checks.push(...await deploymentChecks(config, app, httpTarget, onFailure));

    if (config.step >= 6) {
      const { decide } = await import('./decider.mjs');
      const deviceRequest = fixtureRequests().normal;
      delete deviceRequest.deviceRegistered;
      const stage6Results = [];

      for (const [name, fields, expected] of [
        ['registered_device', { deviceRegistered: true }, 'allow'],
        ['unregistered_device', { deviceRegistered: false }, 'deny'],
        ['missing_device_status', {}, 'deny'],
        ['invalid_device_status', { deviceRegistered: 'true' }, 'deny']
      ]) {
        const inputs = config.step >= 10 && name === 'invalid_device_status'
          ? [fields, { deviceRegistered: null }, { deviceRegistered: 1 }] : [fields];
        const decisions = [];
        let valid = true;
        for (const input of inputs) {
          const request = { ...deviceRequest, requestId: randomUUID(), ...input };
          const result = await decide(request);
          decisions.push(result?.decision);
          valid &&= result?.schema === 'aleph.decision.v1' &&
            result.requestId === request.requestId && result.decision === expected &&
            result.reasonCode === (expected === 'allow' ? 'approved' : 'device_not_registered') &&
            Array.isArray(result.ruleIds) && result.ruleIds.includes('device_registered');
        }
        if (!valid) onFailure(name);
        if (config.step >= 11) stage6Results.push(name + '=' + decisions.join('/') + (valid ? '' : ' FAIL'));
        else checks.push({
          attackId: name,
          expected: 'Local synthetic decision: ' + expected + (inputs.length > 1 ? ' (string, null, number)' : ''),
          observed: 'Local synthetic check ' + (valid ? 'PASS' : 'FAIL') + ', decision=' + decisions.join('/')
        });
      }
      if (config.step >= 11) checks.push({
        attackId: 'stage6_device_decisions', expected: 'Local synthetic: registered allow, unregistered/missing/string/null/number deny',
        observed: 'Local synthetic: ' + stage6Results.join(', ')
      });
    }


    if (config.step >= 7) {
      const { decide } = await import('./decider.mjs');

      const { normal, suspicious } = fixtureRequests();

      const cases = [
        ['stage7_normal', normal, 'allow'],
        ['stage7_composite', suspicious, 'step_up'],
        ['stage7_reauthenticated', {
          ...suspicious,
          requestId: randomUUID(),
          stepUp: {
            verified: true,
            authAgeSeconds: 60
          }
        }, 'allow']
      ];

      const decisions = [];
      for (const [name, request, expected] of cases) {
        const result = await decide(request);

        if (result.decision !== expected) {
          onFailure(name);
          if (config.step < 10) throw new Error('Fixture failed: ' + name);
        }

        if (config.step >= 10) decisions.push(result.decision);
        else checks.push({
          attackId: name,
          expected: 'Local fixture: ' + expected,
          observed: 'Local fixture: ' + result.decision
        });
      }
      if (config.step >= 10) checks.push({
        attackId: 'stage7_post_restore',
        expected: '로컬 정상/복합 이상/재인증 요청 allow/step_up/allow',
        observed: '로컬 가상 요청 ' + (decisions.some((value, i) => value !== cases[i][2]) ? '불일치 ' : '') + decisions.join('/')
      });

      if (config.step >= 8) {
        const resourceChecks =
          await stage8ResourceChecks(decide, normal, suspicious);

        if (config.step === 8) {
          checks.push(...resourceChecks);
        } else {
          for (let start = 0; start < resourceChecks.length; start += 4) {
            const group = resourceChecks.slice(start, start + 4);

            const passed = group.every(item => {
              const expected = item.expected.replace('Local fixture: ', '');
              const observed = item.observed.replace('Local fixture: ', '');
              return observed.split(', ').every(value =>
                value.endsWith('=' + expected)
              );
            });

            if (!passed) {
              onFailure('stage8_resource_group_' + (start / 4 + 1));
              if (config.step < 10) throw new Error('Stage 8 resource regression failed');
            }

            checks.push({
              attackId: 'stage8_resource_group_' + (start / 4 + 1),
              expected: 'Local fixture: ' + group.map(item => item.attackId.slice(7) + '=' + item.expected.split(': ')[1]).join(', '),
              observed: 'Local fixture: ' + (passed ? '' : '불일치 ') + group.map(item => item.observed.slice('Local fixture: '.length)).join(' | ')
            });
          }
        }
      }
    }

    if (config.step >= 9) {
      const { detect } = await import('./detect.mjs');
      const { checkDetection } = await import('../scripts/detect-test.mjs');

      const actions = [];
      const results = await checkDetection(async events => {
        const result = await detect(events);
        actions.push(result?.action);
        return result;
      });

      if (results.length !== 6) {
        throw new Error('Unexpected detection test count');
      }

      const ids = [
        'stage9_normal_30',
        'stage9_boundary_120',
        'stage9_burst_121',
        'stage9_burst_200',
        'stage9_separate_subjects',
        'stage9_slow_reads'
      ];

      const expected = [
        'observe',
        'observe',
        'propose_revocation',
        'propose_revocation',
        'observe',
        'observe'
      ];

      for (let i = 0; i < results.length; i++) {
        if (!results[i].passed) {
          onFailure(ids[i]);
          if (config.step < 10) throw new Error('Detection fixture failed: ' + ids[i]);
        }

        if (config.step === 9) {
          checks.push({
            attackId: ids[i],
            expected: 'Local fixture: ' + expected[i],
            observed: 'Local exact response check: PASS'
          });
        }
      }

      if (config.step >= 10) {
        // Keep all six detection fixtures within the submission's 20-entry limit.
        const status = results.every(item => item.passed) ? '일치' : '불일치';
        const observed = actions.filter(action => action === 'observe').length;
        const proposed = actions.filter(action => action === 'propose_revocation').length;
        checks.push({
          attackId: 'stage9_detection',
          expected: '로컬 정상 30·경계 120·분리·저속 조회 observe, 폭주 121·200 조회 propose_revocation',
          observed: `로컬 가상 사건 ${results.length}건의 실제 반환값 ${status} (observe ${observed}, propose_revocation ${proposed})`
        });
      }
    }

    return checks;
  }

  if (config.step === 2) {
    const checks = [];
    const get = path => fetch(new URL(path, app), { redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store' });
    const staticResponse = await get('/data.json');
    let staticExposed = false;
    if (staticResponse.ok) {
      const raw = await staticResponse.text();
      try { const data = JSON.parse(raw); staticExposed = Array.isArray(data?.notes) && data.notes.length > 0; } catch { /* not JSON */ }
      staticExposed ||= raw.includes(config.sampleMarker);
    }
    checks.push({ attackId: 'static_note_read', expected: '정적 자료에 가상 메모가 없어야 함', observed: staticResponse.status === 404 ? 'HTTP 404' : staticResponse.ok ? (staticExposed ? '정적 메모 또는 확인 표시 노출' : '정적 응답에서 메모 확인 표시 미검출; 별도 원문 검사 필요') : '정적 응답 HTTP ' + staticResponse.status + '; 재확인 필요' });
    const api = await get('/api/notes');
    let count = null;
    if (api.ok) {
      try { const data = await api.json(); if (Array.isArray(data?.notes)) count = data.notes.length; } catch { /* not JSON */ }
    }
    checks.push({ attackId: 'anonymous_api_read', expected: '2단계 API는 아직 공개이며 가상 메모 4건 반환', observed: 'HTTP ' + api.status + '; 메모 수 ' + (count ?? '확인 불가') + '; 로그인 없는 공개 API는 잔여 위험' });
    const home = await get('/');
    checks.push({ attackId: 'security_headers', expected: 'nosniff 및 CSP 응답 헤더 존재', observed: 'HTTP ' + home.status + '; nosniff=' + (home.headers.get('x-content-type-options') === 'nosniff') + '; CSP=' + Boolean(home.headers.get('content-security-policy')) });
    const identity = await get('/aleph.json');
    let step = null;
    if (identity.ok) { try { step = (await identity.json()).step; } catch { /* not JSON */ } }
    checks.push({ attackId: 'deployment_identity', expected: '배포 식별 파일에 step 2 기록', observed: 'HTTP ' + identity.status + '; step=' + (Number.isInteger(step) ? step : '확인 불가') });
    return checks;
  }
  const response = await fetch(new URL('/data.json', app), {
    redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  let visible = false;
  if (response.ok) {
    try {
      const data = await response.json();
      visible = data?.sampleMarker === config.sampleMarker && Array.isArray(data.notes)
        && data.notes.length > 0;
    } catch {
      // A non-JSON response is a failed check, not a successful deployment.
    }
  }
  return [{ attackId: 'anonymous_note_read', expected: '비로그인 화면에서 가상 메모를 확인',
    observed: visible ? '비로그인 요청에서 공개 가상 메모 확인 표시가 보임' : `비로그인 요청에서 확인 표시가 보이지 않음 (HTTP ${response.status})` }];
}
