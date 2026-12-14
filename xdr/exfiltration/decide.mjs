const patterns = {
  large_external_transfer: 50000000,
  unknown_destination: /처음 보는|처음 봅니다|다른 주소|새 목적지/,
  off_hours_archive: /(?:업무|수업) 시간 (?:밖|외)|야간/,
  unusual_channel: /명령 통로|쓰지 않던 포트|비표준 포트/
};

export function decide(alert) {
  const d = alert?.data ?? {};
  const t = String(alert?.rule?.description ?? '');
  const level = Number(alert?.rule?.level);
  const bytes = Number(d.bytes);

  const large = Number.isSafeInteger(bytes) &&
    bytes >= patterns.large_external_transfer;

  const fresh = patterns.unknown_destination.test(t);

  const archive = patterns.off_hours_archive.test(t) &&
    /압축/.test(t);

  const channel = patterns.unusual_channel.test(t);

  const repeat = Number(d.count) >= 3 ||
    /반복|연속/.test(t);

  const bulk = Number(d.files) >= 100 &&
    /외부|자료실 전체/.test(t);

  const target = typeof d.dstip === 'string' &&
    d.dstip.trim();

  const skip =
    /실패|취소|전송.{0,8}없|정기 백업|(^| )승인된 백업/.test(t);

  const risk =
    fresh || archive || channel || repeat || bulk;

  const strong =
    level >= 10 &&
    level <= 15 &&
    large &&
    target &&
    risk &&
    !skip;

  const review = level >= 5 &&
    (large || risk || /전송|파일|목적지|백업/.test(t));

  const confidence = strong ? 0.95
    : review ? 0.65
    : 0.1;

  const action = confidence >= 0.85
    ? 'block'
    : confidence >= 0.5
    ? 'alert'
    : 'record';

  const hits = [
    large && 'large_external_transfer',
    fresh && 'unknown_destination',
    archive && 'off_hours_archive',
    channel && 'unusual_channel'
  ].filter(Boolean);

  const reason = hits.join(' + ') ||
    (review ? '전송 추가 확인' : '유출 근거 부족');

  return { action, confidence, reason };
}