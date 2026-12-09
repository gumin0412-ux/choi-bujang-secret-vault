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
  const rule = alert?.rule ?? {};
  const data = alert?.data ?? {};
  const description = String(rule.description ?? '').toLowerCase();
  const count = Number(data.count ?? 0);
  const level = Number(rule.level ?? 0);

  const mitre = Array.isArray(rule.mitre)
    ? rule.mitre
    : [];

  const tagged = mitre.some(
    id => /^T1110(?:\.|$)/.test(String(id))
  );

  const hasSource =
    typeof data.srcip === 'string' &&
    data.srcip.trim().length > 0;

  const failure =
    /실패|fail|invalid password/i.test(description);

  const recovered =
    /뒤에 성공|뒤 성공|그 뒤 성공/i.test(description);

  const samePassword =
    /같은 비밀번호|동일 비밀번호|password spray/i
      .test(description);

  const multipleAccounts =
    /여러 계정|서로 다른 계정|계정\s*\d+\s*개/i
      .test(description);

  const repeatedEvidence =
    /반복|연속|이어졌|쌓였|같은 간격|분 안|동안|성공은 없습니다/i
      .test(description);

  const accountRotation =
    /계정 이름을 바꿔/i.test(description);

  const guessingSequence =
    /비밀번호를.*바꿔.*실패/i.test(description);

  const matchers = {
    password_guessing() {
      if (!tagged || !failure) return 0;

      const corroborated =
        hasSource && !recovered &&
        (repeatedEvidence ||
         accountRotation ||
         multipleAccounts ||
         guessingSequence);

      if (corroborated &&
          Number.isFinite(count) &&
          count >= 10 &&
          level >= 10) {
        return 0.92;
      }

      return 0.65;
    },

    password_spraying() {
      if (!tagged || !multipleAccounts || !samePassword) {
        return 0;
      }

      if (hasSource && !recovered && level >= 10) {
        return 0.95;
      }

      return 0.60;
    }
  };

  let confidence = 0.1;
  let reason = 'no_matching_pattern';

  for (const pattern of PATTERNS) {
    const score = matchers[pattern.name]?.() ?? 0;

    if (score > confidence) {
      confidence = score;
      reason = pattern.name;
    }
  }

  const action =
    confidence >= 0.85 ? 'block' :
    confidence >= 0.5 ? 'alert' :
    'record';

  return { action, confidence, reason };
}