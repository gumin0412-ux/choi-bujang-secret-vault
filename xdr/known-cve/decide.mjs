const lookup = /\$\{jndi:(?:ldaps?|rmi|dns):\/\/[^\s{}\/?#]+[^\s{}]*\}/i;

const patterns = {
  jndi_header: lookup,
  jndi_parameter: lookup,
  vulnerability_scanner: /취약점\s*점검|점검\s*도구|vulnerability scanner/i
};

export function decide(alert) {
  const data = alert?.data ?? {};
  const ua = String(data.useragent ?? '');
  const url = String(data.url ?? '');
  const desc = String(alert?.rule?.description ?? '');
  const level = Number(alert?.rule?.level ?? 0);

  const header = patterns.jndi_header.test(ua);
  const param = patterns.jndi_parameter.test(url);

  const scan = patterns.vulnerability_scanner.test(
    desc + ' ' + ua
  );

  const hint = /jndi|log4j|CVE-2021-44228|취약점|조회\s*(형태|구문)|라이브러리|중괄호/i.test(
    [desc, ua, url].join(' ')
  );

  let confidence = 0.1;
  let reason = '원격 조회 징후 없음';

  if (header || param) {
    confidence = level >= 10 ? 0.95 : 0.8;

    reason = [
      header && 'jndi_header',
      param && 'jndi_parameter',
      scan && 'vulnerability_scanner'
    ].filter(Boolean).join(' + ');

  } else if (scan || hint) {
    confidence = scan ? 0.65 : 0.55;

    reason = scan
      ? 'vulnerability_scanner · 점검 흔적'
      : '관련 표현만 확인 · 추가 검토';
  }

  const action = confidence >= 0.85
    ? 'block'
    : confidence >= 0.5
    ? 'alert'
    : 'record';

  return { action, confidence, reason };
}