const patterns = {
  sql_injection: /SQL\s*(구문|표식|주입)|데이터베이스\s*조회.{0,12}이어\s*붙/i,
  script_injection: /스크립트\s*(삽입|표식|주입)/,
  path_traversal: /경로.{0,16}(거슬러|이탈)|(?:\.\.\/){2,}/,
  command_separator: /명령\s*구분자/
};

export function decide(alert) {
  const text = String(alert?.rule?.description ?? '');
  const level = Number(alert?.rule?.level ?? 0);
  const count = Number(alert?.data?.count ?? 0);
  const ip = alert?.data?.srcip;

  const match = Object.keys(patterns).find(
    k => patterns[k].test(text)
  );

  const repeated = typeof ip === 'string'
    && ip.trim().length > 0
    && Number.isSafeInteger(count)
    && count >= 3;

  const strong = match && repeated
    && level >= 10 && level <= 15;

  const weak = match || (
    level >= 5 &&
    /검색|따옴표|구분 문자|주입|SQL|select|스크립트|경로|주소.{0,10}깁니다/i.test(text)
  );

  const confidence = strong ? 0.95
    : weak ? 0.65
    : 0.1;

  const action = confidence >= 0.85 ? 'block'
    : confidence >= 0.5 ? 'alert'
    : 'record';

  const reason = strong ? match + ' · 반복 경보'
    : weak ? (match || '웹 요청') + ' · 추가 확인 필요'
    : '주입 징후 없음';

  return { action, confidence, reason };
}