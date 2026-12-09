const PATTERNS = Object.freeze([
  {
    "name": "password_guessing",
    "condition": "짧은 시간 동안 동일 출발 주소에서 반복적인 로그인 실패가 확인됨",
    "evidence": "MITRE ATT&CK T1110.001 Password Guessing"
  },
  {
    "name": "password_spraying",
    "condition": "여러 계정에 동일 비밀번호를 시도했다는 상관분석 경보가 확인됨",
    "evidence": "MITRE ATT&CK T1110.003 Password Spraying"
  }
]);

export function decide(alert) {
  const description = String(
    alert?.rule?.description ?? ''
  ).toLowerCase();

  const count = Number(alert?.data?.count ?? 0);
  const level = Number(alert?.rule?.level ?? 0);

  const mitre = Array.isArray(alert?.rule?.mitre)
    ? alert.rule.mitre
    : [];

  const tagged = mitre.some(
    id => /^T1110(?:\.|$)/.test(String(id))
  );

  const failure = /실패|fail|invalid password/i
    .test(description);

  const multipleAccounts =
    /여러 계정|서로 다른 계정|계정\s*\d+\s*개|계정 이름을 바꿔/i
      .test(description);

  const samePassword =
    /같은 비밀번호|동일 비밀번호|password spray/i
      .test(description);

  const repeated =
    /반복|연속|이어졌|쌓였|같은 간격|동안|분 안/i
      .test(description);

  const noSuccess =
    /성공은 없습니다|성공 기록 없음|no successful/i
      .test(description);

  const recovered =
    /뒤에 성공|뒤 성공|그 뒤 성공/i
      .test(description);

  const sourcePresent =
    typeof alert?.data?.srcip === 'string' &&
    alert.data.srcip.length > 0;

  const spray =
    multipleAccounts && samePassword;

  const correlated =
    tagged && sourcePresent && failure;

  let confidence = 0.1;
  let reason = 'no_matching_pattern';

  if (
    tagged && sourcePresent &&
    spray && !recovered &&
    level >= 10
  ) {
    confidence = 0.95;
    reason = PATTERNS[1].name;
  } else if (
    correlated && !recovered &&
    level >= 10 && count >= 10 &&
    (repeated || multipleAccounts || noSuccess)
  ) {
    confidence = 0.92;
    reason = PATTERNS[0].name;
  } else if (
    correlated && !recovered &&
    level >= 10 && count >= 10
  ) {
    confidence = 0.80;
    reason = PATTERNS[0].name;
  } else if (tagged && failure) {
    confidence = 0.65;
    reason = PATTERNS[0].name;
  } else if (tagged && spray) {
    confidence = 0.60;
    reason = PATTERNS[1].name;
  }

  const action =
    confidence >= 0.85 ? 'block' :
    confidence >= 0.5 ? 'alert' :
    'record';

  return { action, confidence, reason };
}