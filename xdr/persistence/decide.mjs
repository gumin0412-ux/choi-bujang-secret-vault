const patterns = {
  unsigned_service: /서비스/,
  suspicious_task: /예약 작업/,
  startup_change: /시작 (폴더|프로그램|항목)/
};

export function decide(alert) {
  const text = String(alert?.rule?.description ?? '');
  const level = Number(alert?.rule?.level ?? 0);

  const names = Object.keys(patterns).filter(
    k => patterns[k].test(text)
  );

  const unknown = /평소 목록에 없는/.test(text);
  const unsigned = /서명(이)? 없/.test(text);
  const temp = /임시 (폴더|파일)/.test(text);

  const service = patterns.unsigned_service.test(text) &&
    ((unsigned &&
      /새 서비스|서비스 등록이 연속|실행 파일이 바뀌/.test(text)) ||
     (unknown &&
      /다시 켜도 남도록 등록/.test(text)));

  const task = patterns.suspicious_task.test(text) &&
    temp &&
    /수업 시간 밖|임의 문자열/.test(text);

  const startup = patterns.startup_change.test(text) &&
    ((unknown && /프로그램이 추가/.test(text)) ||
     (patterns.suspicious_task.test(text) &&
      /같은 임시 파일/.test(text)));

  const strong = level >= 10 &&
    (service || task || startup);

  const review = level >= 5 && names.length > 0;

  const confidence = strong ? 0.95
    : review ? 0.6
    : 0.1;

  const action = confidence >= 0.85
    ? 'block'
    : confidence >= 0.5
    ? 'alert'
    : 'record';

  const reason = strong
    ? names.join(' + ') + ' · 복합 징후'
    : review
    ? names.join(' + ') + ' · 추가 확인 필요'
    : '지속성 의심 근거 부족';

  return { action, confidence, reason };
}