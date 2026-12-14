const patterns = {
  admin_group_addition: /관리자 그룹에? (추가|들어)|다시 관리자로 들어/,
  unusual_admin_command: /관리자 명령|권한 명령|명령 실행|관리자 권한으로 바뀌/,
  off_hours_privilege: /(?:수업|업무) 시간 (?:밖|외)|업무처럼 보이지 않는 시각/
};

export function decide(alert) {
  const t = String(alert?.rule?.description ?? '');
  const level = Number(alert?.rule?.level ?? 0);

  const group = patterns.admin_group_addition.test(t);
  const cmd = patterns.unusual_admin_command.test(t);
  const late = patterns.off_hours_privilege.test(t);

  const fresh = /처음 보는 주소|주소는 처음|낯선 주소/.test(t);
  const approved = /(^|\s)승인(된|받은| 완료)/.test(t);

  const uncertain =
    /실패|취소|거부|추가되지 않|실행되지 않|명령은 없/.test(t);

  const risk =
    (group && (
      cmd ||
      /원격 주소|계정 ([2-9]|[1-9][0-9]+)개|다시 관리자로/.test(t)
    )) ||
    (cmd && (
      /방금 관리자가 된|다른 계정의 권한/.test(t) ||
      (fresh && (late || /관리자 권한으로 바뀌/.test(t)))
    ));

  const strong =
    level >= 10 &&
    level <= 15 &&
    risk &&
    !approved &&
    !uncertain;

  const review =
    level >= 5 &&
    /관리자|권한|그룹|계정 종류/.test(t);

  const confidence = strong ? 0.95
    : review ? 0.65
    : 0.1;

  const action = confidence >= 0.85
    ? 'block'
    : confidence >= 0.5
    ? 'alert'
    : 'record';

  const names = Object.keys(patterns).filter(
    k => patterns[k].test(t)
  );

  const reason = strong
    ? names.join(' + ')
    : review
    ? (names.join(' + ') || '계정·권한 변경 여부') + ' 추가 확인'
    : '권한 상승 근거 부족';

  return { action, confidence, reason };
}