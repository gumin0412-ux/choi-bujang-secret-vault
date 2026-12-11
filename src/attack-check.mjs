import { randomUUID } from 'node:crypto';
import { fixtureRequests } from '../scripts/fixture-7.mjs';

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

// Never return tokens, private keys, real names, or note bodies.
export async function runAttackChecks(config) {
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10].includes(config.step)) throw new Error('이 단계의 공격 점검을 src/attack-check.mjs에 구현해 주세요.');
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

    const get = path => fetch(new URL(path, app), {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    });

    const staticResponse = await get('/data.json');

    checks.push({
      attackId: 'static_note_read',
      expected: 'HTTP 404 또는 정적 메모 미노출',
      observed: `HTTP ${staticResponse.status}`
    });

    const anonymous = await get('/api/notes');

    checks.push({
      attackId: 'anonymous_api_read',
      expected: '로그인 없는 요청은 자료 없이 거부',
      observed: `HTTP ${anonymous.status}`
    });

    const invalid = await fetch(new URL('/api/notes', app), {
      headers: { Authorization: 'Bearer invalid-token' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    });

    checks.push({
      attackId: 'invalid_login_token',
      expected: '잘못된 토큰은 자료 없이 거부',
      observed: `HTTP ${invalid.status}`
    });

    const home = await get('/');

    checks.push({
      attackId: 'security_headers',
      expected: 'nosniff 및 CSP 응답 헤더 존재',
      observed: 'HTTP ' + home.status +
        '; nosniff=' +
        (home.headers.get('x-content-type-options') === 'nosniff') +
        '; CSP=' +
        Boolean(home.headers.get('content-security-policy'))
    });

    const identity = await get('/aleph.json');
    let step = null;

    if (identity.ok) {
      try {
        step = (await identity.json()).step;
      } catch {}
    }

    checks.push({
      attackId: 'deployment_identity',
      expected: `배포 식별 정보 step ${config.step}`,
      observed: `HTTP ${identity.status}; step=${step}`
    });


    if (config.step >= 6) {
      const { decide } = await import('./decider.mjs');
      const deviceRequest = fixtureRequests().normal;
      delete deviceRequest.deviceRegistered;

      for (const [name, fields, expected] of [
        ['registered_device', { deviceRegistered: true }, 'allow'],
        ['unregistered_device', { deviceRegistered: false }, 'deny'],
        ['missing_device_status', {}, 'deny'],
        ['invalid_device_status', { deviceRegistered: 'true' }, 'deny']
      ]) {
        const request = { ...deviceRequest, requestId: randomUUID(), ...fields };
        const result = await decide(request);

        const valid =
          result?.schema === 'aleph.decision.v1' &&
          result.requestId === request.requestId &&
          result.decision === expected &&
          result.reasonCode === (
            expected === 'allow'
              ? 'approved'
              : 'device_not_registered'
          ) &&
          Array.isArray(result.ruleIds) &&
          result.ruleIds.includes('device_registered');

        checks.push({
          attackId: name,
          expected: 'Local synthetic decision: ' + expected,
          observed: 'Local synthetic check: ' +
            (valid ? 'PASS' : 'FAIL') +
            '; decision=' + result?.decision
        });
      }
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

      for (const [name, request, expected] of cases) {
        const result = await decide(request);

        if (result.decision !== expected) {
          throw new Error('Fixture failed: ' + name);
        }

        checks.push({
          attackId: name,
          expected: 'Local fixture: ' + expected,
          observed: 'Local fixture: ' + result.decision
        });
      }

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
              throw new Error('Stage 8 resource regression failed');
            }

            checks.push({
              attackId: 'stage8_resource_group_' + (start / 4 + 1),
              expected: 'Local resource checks match expected decisions',
              observed: 'Local fixtures: ' + group.length + '/' + group.length + ' PASS'
            });
          }
        }
      }
    }

    if (config.step >= 9) {
      const { detect } = await import('./detect.mjs');
      const { checkDetection } = await import('../scripts/detect-test.mjs');

      const results = await checkDetection(detect);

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
          throw new Error('Detection fixture failed: ' + ids[i]);
        }

        if (config.step === 9) {
          checks.push({
            attackId: ids[i],
            expected: 'Local fixture: ' + expected[i],
            observed: 'Local exact response check: PASS'
          });
        }
      }

      if (config.step === 10) {
        // Keep all six detection fixtures within the submission's 20-entry limit.
        checks.push({
          attackId: 'stage9_detection',
          expected: '로컬 탐지 시험의 관찰·회수 제안 판정 일치',
          observed: `로컬 가상 사건 ${results.length}건 모두 예상 응답과 일치`
        });
        const { checkRecovery } = await import('../scripts/recovery-check.mjs');
        checks.push(...await checkRecovery());
        const item = await get('/api/notes/' + randomUUID());
        checks.push({
          attackId: 'stage10_anonymous_note',
          expected: '비로그인 개별 메모 조회는 HTTP 401',
          observed: `배포 자료실에서 임의 시험 ID로 비로그인 조회 HTTP ${item.status}`
        });
        await item.body?.cancel();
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
