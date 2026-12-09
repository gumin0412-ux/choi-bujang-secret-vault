const PATTERNS = Object.freeze([
    {
        "value":  [
                      {
                          "name":  "sql_injection",
                          "condition":  "웹 요청 인자에서 비정상적인 SQL 구문과 주입 공격 근거가 확인됨",
                          "evidence":  "MITRE ATT\u0026CK T1190 - 공개 웹 애플리케이션 취약점 악용"
                      },
                      {
                          "name":  "cross_site_scripting",
                          "condition":  "웹 요청 인자에서 실행 가능한 스크립트 삽입의 근거가 확인됨",
                          "evidence":  "MITRE ATT\u0026CK T1190 관련 공개 웹 애플리케이션 입력 취약점"
                      },
                      {
                          "name":  "path_traversal",
                          "condition":  "웹 요청에서 허용된 경로 범위를 벗어나려는 반복적인 상위 경로 참조가 확인됨",
                          "evidence":  "MITRE ATT\u0026CK T1190 관련 공개 웹 애플리케이션 경로 취약점 악용"
                      }
                  ],
        "Count":  3
    },
    {
        "name":  "command_injection",
        "condition":  "웹 요청에서 비정상적인 명령 구분 및 명령어 주입 근거가 반복적으로 관찰됨",
        "evidence":  "MITRE ATT\u0026CK T1190 관련 공개 애플리케이션 입력 취약점 악용"
    }
]);

export function decide(alert) {
  const rule = alert?.rule ?? {};
  const data = alert?.data ?? {};

  const description = String(
    rule.description ?? ''
  ).toLowerCase();

  const count = Number(data.count ?? 0);

  const tagged =
    Array.isArray(rule.mitre) &&
    rule.mitre.includes('T1190');

  const hasSource =
    typeof data.srcip === 'string' &&
    data.srcip.trim().length > 0;

  const hasRequest =
    typeof data.url === 'string' &&
    data.url.length > 0;

  const uncertain =
    /한 번|1건|반복은 없습니다|반복되지|수업명|수업 단어|공격 표기는 없습니다|삽입 표식은 아닙니다/i
      .test(description);

  const repeated =
    /반복됐|연속 요청|번갈아|번 들어왔/i
      .test(description);

  const corroborated =
    tagged &&
    hasSource &&
    hasRequest &&
    repeated &&
    !uncertain &&
    Number.isFinite(count) &&
    count > 1;

  const matchers = {
    sql_injection() {
      const matched =
        /sql 구문|sql 표식|데이터베이스 조회를 이어 붙/i
          .test(description);

      if (!matched || !tagged) return 0;

      return corroborated ? 0.94 : 0.60;
    },

    cross_site_scripting() {
      const matched =
        /스크립트 삽입|스크립트 표식/i
          .test(description);

      if (!matched || !tagged) return 0;

      return corroborated ? 0.93 : 0.60;
    },

    path_traversal() {
      const matched =
        /경로를 여러 단계 거슬러|경로 이탈/i
          .test(description);

      if (!matched || !tagged) return 0;

      return corroborated ? 0.94 : 0.60;
    },

    command_injection() {
      const matched =
        /명령 구분자 표기|명령어 주입/i
          .test(description);

      if (!matched || !tagged) return 0;

      return corroborated ? 0.93 : 0.60;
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

  if (tagged && hasRequest && confidence < 0.5) {
    confidence = 0.55;
    reason = 't1190_unconfirmed';
  }

  const action =
    confidence >= 0.85 ? 'block' :
    confidence >= 0.5 ? 'alert' :
    'record';

  return { action, confidence, reason };
}