import { readFile } from 'node:fs/promises';

const commitPattern = /^[0-9a-f]{40}$/u;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
const vercelId = /^(?:[a-z]{3}\d::){1,3}[a-z0-9]{3,12}-\d{10,16}-[0-9a-f]{8,20}$/iu;

export function isHttpSource(source) {
  return source === 'app-http' || source === 'origin-http';
}

function requestId(headers) {
  for (const header of ['x-request-id', 'sb-request-id', 'x-kong-request-id', 'x-vercel-id']) {
    const id = headers?.get?.(header);
    if (typeof id === 'string' && id.length <= 96 && (uuid.test(id) || vercelId.test(id) || /^[0-9a-f]{32}$/iu.test(id))) return id;
  }
  return null;
}

// Only the checked-in application and its matching original notes API are targets.
// In particular, no dashboard query, login header, or URL from an HTTP response is forwarded.
export async function measureHttp(config, fetcher, expectedCommit) {
  const observations = new Map();
  const app = new URL(config.publicAppUrl);
  if (app.protocol !== 'https:' || app.href !== app.origin + '/' || !app.hostname.endsWith('.vercel.app') || app.port) {
    throw new Error('Invalid configured application');
  }
  async function probe(caseId, url, options, inspect) {
    let response;
    observations.set(caseId, { executionStatus: 'unavailable' });
    try {
      response = await fetcher(url, { ...options, redirect: 'error', cache: 'no-store',
        credentials: 'omit', signal: AbortSignal.timeout(4000), alephEvidence: { caseId, requestKey: 'probe' } });
      const status = response?.status;
      if (!Number.isInteger(status) || status < 100 || status > 599) return;
      const base = { httpStatus: status, actualResult: 'HTTP ' + status, requestId: null,
        checkedAt: new Date().toISOString(), testedCommit: null };
      try {
        base.requestId = requestId(response.headers);
        const { matches, detail, ...fields } = await inspect(response);
        observations.set(caseId, { ...base, executionStatus: matches ? 'pass' : 'fail',
          actualResult: base.actualResult + (detail ? ' · ' + detail : ''), ...fields });
      } catch {
        observations.set(caseId, { ...base, executionStatus: 'fail', actualResult: base.actualResult + ' · 응답 형식 확인 실패' });
      }
    } catch { /* Without a response the row stays unavailable, with no result or check time. */ }
    finally { if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {}); }
  }
  function get(id, path, inspect, method = 'GET') {
    return probe(id, new URL(path, app), { method }, inspect);
  }
  async function identity(response) {
    if (response.status !== 200) return { matches: false };
    const value = await response.json();
    if (value?.schema !== 'aleph.defense.deployment.v1' || typeof value.commit !== 'string'
        || !commitPattern.test(value.commit) || value.repoUrl?.toLowerCase() !== config.repoUrl.toLowerCase()
        || value.judgeIssuer !== config.judgeIssuer || value.sampleMarker !== config.sampleMarker
        || !/^https:\/\/[a-z0-9-]+\.vercel\.app$/iu.test(value.publicAppUrl)
        || !Number.isInteger(value.step) || value.step < 1 || value.step > 12) {
      return { matches: false, detail: '배포 식별 불일치' };
    }
    const revisionMatches = !expectedCommit || value.commit === expectedCommit;
    return { matches: value.step === config.step && revisionMatches,
      detail: '단계 ' + value.step + (revisionMatches ? '' : ' · 커밋 불일치'),
      deploymentStep: value.step, testedCommit: value.commit };
  }
  async function anonymous(response) {
    if (response.status !== 401) return { matches: false };
    const matches = (await response.json())?.error === 'Login required';
    return { matches, detail: matches ? '' : '로그인 거부 응답 불일치' };
  }
  async function directRead() {
    const published = JSON.parse(await readFile(new URL('../public/auth-config.json', import.meta.url), 'utf8'));
    const origin = new URL(published.url).origin;
    if (!origin.startsWith('https://') || config.identityProvider.issuer !== origin + '/auth/v1'
        || config.originalApiUrl !== origin + '/rest/v1/notes' || !published.publishableKey) return;
    await probe('s05.direct', new URL(config.originalApiUrl + '?select=id&limit=0'),
      { method: 'HEAD', headers: { apikey: published.publishableKey } },
      res => ({ matches: [401, 403].includes(res.status) }));
  }

  await get('s12.revision', '/aleph.json', identity);
  const first = observations.get('s12.revision');
  await Promise.all([
    get('s02.home', '/', res => {
      const headersOk = res.headers.get('x-content-type-options') === 'nosniff' && Boolean(res.headers.get('content-security-policy'));
      return { matches: res.status === 200 && headersOk, detail: headersOk ? '헤더 2개 확인' : '필수 헤더 누락' };
    }, 'HEAD'),
    get('s02.static', '/data.json', res => ({ matches: res.status === 404 }), 'HEAD'),
    get('s03.anonymous', '/api/notes', anonymous),
    get('s08.anonymous', '/api/announcements', anonymous),
    get('s11.anonymous', '/api/device/registration', anonymous),
    get('s12.anonymous', '/api/instructor/operations', anonymous),
    directRead().catch(() => {}),
  ]);
  // An alias can move during a run. Attribute other app requests only across matching observations.
  if (!first?.testedCommit) return observations;
  await get('s12.revision-end', '/aleph.json', identity);
  const last = observations.get('s12.revision-end');
  if (!last.testedCommit) return observations;
  if (first.testedCommit !== last.testedCommit || first.deploymentStep !== last.deploymentStep) {
    last.executionStatus = 'fail';
    last.actualResult += ' · 측정 중 배포 변경';
    return observations;
  }
  for (const [id, row] of observations) {
    if (id !== 's05.direct' && row.httpStatus) row.testedCommit = first.testedCommit;
  }
  return observations;
}
