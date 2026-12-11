export function isHttpSource(source) {
  return source === 'app-http' || source === 'origin-http';
}

function counts(rows) {
  const result = { total: rows.length, pass: 0, fail: 0, pending: 0, unavailable: 0 };
  for (const row of rows) result[row.executionStatus]++;
  return result;
}

export function summarizeEvidence(rows) {
  const http = rows.filter(row => isHttpSource(row.evidenceSource));
  const policyFixtures = rows.filter(row => row.evidenceSource === 'synthetic');
  const cliFixtures = rows.filter(row => row.evidenceSource === 'fixture-api');
  return {
    all: counts(rows), http: counts(http),
    normalHttp: counts(http.filter(row => row.category === 'normal')),
    forbiddenHttp: counts(http.filter(row => row.category === 'forbidden')),
    synthetic: counts([...policyFixtures, ...cliFixtures]),
    policyFixtures: counts(policyFixtures), cliFixtures: counts(cliFixtures),
  };
}

export const formatCount = value => Number.isSafeInteger(value) && value >= 0 ? value + '건' : '미확인';

export function officialExecutionText(official) {
  // Assignment-only reports predate execution data. Older copies used numeric placeholders.
  if (official.source === 'assignment') return '실행 미확인 · 미실행 미확인';
  return '실행 ' + formatCount(official.executed) + ' · 미실행 ' + formatCount(official.unexecuted);
}
