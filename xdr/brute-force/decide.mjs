const patterns = {
  rapid_login_failure: /로그인\s*실패|실패.*간격/,
  password_guessing: /비밀번호.*실패|계정.*실패|잠금.*실패/,
  password_spraying: /여러 계정|다른 계정|계정 이름을 바꿔|계정\s*\d+개|두 계정/,
};

export function decide(alert) {
  const text = String(alert?.rule?.description ?? '');
  const level = Number(alert?.rule?.level ?? 0);
  const count = Number(alert?.data?.count ?? 0);

  const multi = patterns.password_spraying.test(text);
  const spray = multi && /같은 비밀번호|동일한 비밀번호/.test(text);
  const guessing = patterns.password_guessing.test(text);
  const failure = /실패/.test(text) &&
    (patterns.rapid_login_failure.test(text) || guessing);

  const pattern = spray ? 'password_spraying'
    : guessing && !multi ? 'password_guessing'
    : 'rapid_login_failure';

  let confidence = 0.1;
  let reason = '반복 실패 근거 부족';

  if (spray || (failure && Number.isSafeInteger(count) && count >= 3)) {
    const strong = level >= 10 && (spray || count >= 20);
    confidence = strong ? 0.95 : 0.65;
    reason = pattern + (spray
      ? ' · 여러 계정에 동일 비밀번호 시도'
      : ' · 반복 실패 ' + count + '건');
  }

  const action = confidence >= 0.85 ? 'block'
    : confidence >= 0.5 ? 'alert'
    : 'record';

  return { action, confidence, reason };
}