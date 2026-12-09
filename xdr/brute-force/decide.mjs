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

  const mitre = JSON.stringify(
    alert?.rule?.mitre ?? []
  );

  const failure = /실패|fail|invalid password/i
    .test(description);

  const multipleAccounts =
    /여러 계정|서로 다른 계정|계정.*개|계정 이름을 바꿔/i
      .test(description);

  const samePassword =
    /같은 비밀번호|동일 비밀번호|password spray/i
      .test(description);

  const repeated =
    /반복|연속|이어졌|쌓였|동안|분 안|한 글자씩/i
      .test(description);

  const spray = multipleAccounts && samePassword;

  let confidence = 0.1;
  let reason = 'no_matching_pattern';

  if (spray && level >= 10) {
    confidence = 0.95;
    reason = PATTERNS[1].name;
  } else if (
    failure && repeated &&
    level >= 10 && count >= 10
  ) {
    confidence = 0.92;
    reason = PATTERNS[0].name;
  } else if (
    failure && level >= 5 && count >= 3
  ) {
    confidence = 0.65;
    reason = PATTERNS[0].name;
  } else if (
    failure && mitre.includes('T1110')
  ) {
    confidence = 0.55;
    reason = PATTERNS[0].name;
  }

  const action =
    confidence >= 0.85 ? 'block' :
    confidence >= 0.5 ? 'alert' :
    'record';

  return { action, confidence, reason };
}