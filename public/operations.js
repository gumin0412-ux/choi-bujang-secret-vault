import { formatCount, officialExecutionText, summarizeEvidence } from './operations-summary.js';

const sources = {
  'app-http': '배포 HTTP', 'origin-http': '원본 DB HTTP', 'manual-api': '실계정 수동 확인',
  synthetic: '가상 판정·탐지', 'fixture-api': 'CLI 전용 · 격리 DB와 API', backup: '보관 백업 대조', 'device-db': '학생 기기 DB',
  aleph: 'ALEPH SDP 계약', archive: '1단계 보관본'
};
const statuses = { pass: '일치', fail: '불일치', pending: '미실행', unavailable: '확인 불가' };
function outcomeCounts(counts) {
  return Object.entries(statuses).map(([status, label]) => label + ' ' + formatCount(counts[status])).join(' · ');
}
function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

export function renderOperations(target, report) {
  const { summary, project, official, recovery, revocation, detection } = report;
  const { policyFixtures, cliFixtures } = summary.cliFixtures ? summary : summarizeEvidence(report.rows);
  const grid = element('div');
  grid.className = 'ops-grid';
  function card(title, ...lines) {
    const box = element('article');
    box.append(element('h3', title), ...lines.map(line => element('p', line)));
    grid.append(box);
  }
  card('실제 HTTP 응답', '정상 요청 일치 ' + summary.normalHttp.pass + '건 · 금지 요청 일치 ' + summary.forbiddenHttp.pass + '건',
    '불일치 ' + summary.http.fail + '건 · 응답 없음 ' + summary.http.unavailable + '건 · 미실행 ' + summary.http.pending + '건');
  card('학생 검증표', '전체 ' + summary.all.total + '행', outcomeCounts(summary.all),
    '가상 판정·탐지 · ' + outcomeCounts(policyFixtures),
    'CLI 전용 격리 API · ' + outcomeCounts(cliFixtures));
  card('공식 최종 시험', '과제 안내 총 ' + formatCount(official.total), '공식 사례 목록·채점 결과 미제공', officialExecutionText(official));
  card('프로젝트와 배포', '설정 ' + project.stage + '단계 · 배포 ' + (project.deploymentStage ?? '미확인'),
    '배포 커밋 ' + (project.deploymentRevision ?? '미확인'), '실행 소스 커밋 ' + (project.runtimeCommit ?? '미확인'));
  card('학생 판정 규칙 · 소스', ...report.ruleIds);
  card('탐지 사건', '운영 사건 수 ' + formatCount(detection.liveEvents), '가상 사건 ' + detection.fixtureEvents + '개 · 시나리오 ' + detection.fixtureCases + '건',
    '가상 회수 제안 ' + detection.proposals + '건');
  card('회수 상태', '학생 DB 회수 기기 ' + formatCount(revocation.studentDevices),
    '운영 엔진의 접속 회수 ' + formatCount(revocation.engineEnforcements));
  card('복구 무결성', recovery.revision, recovery.integrity === 'pass' ? '정책 ' + recovery.files + '개 · 지정 메모 해시 일치' : '백업 무결성 확인 불가',
    recovery.blockedAt);

  const heading = element('h2', '단계별 검증 증거');
  const filter = element('select');
  for (const [key, label] of Object.entries({ all: '전체', ...statuses })) {
    const option = element('option', label);
    option.value = key;
    filter.append(option);
  }
  const label = element('label', '실행 상태');
  label.append(filter);
  const scroll = element('div');
  scroll.className = 'ops-scroll';
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', '단계별 검증 증거표');
  const table = element('table'), head = element('thead'), header = element('tr'), body = element('tbody');
  for (const title of ['단계 · 학생 사례', '구분', '요청', '기대 결과', '관측 결과', '실행 상태', '근거', '요청 번호', '확인 시각 (UTC)', '시험 커밋']) {
    const th = element('th', title);
    th.scope = 'col';
    header.append(th);
  }
  head.append(header);
  table.append(head, body);
  scroll.append(table);
  function showRows() {
    body.replaceChildren();
    for (const row of report.rows) {
      if (filter.value !== 'all' && row.executionStatus !== filter.value) continue;
      const tr = element('tr');
      tr.setAttribute('data-status', row.executionStatus);
      for (const value of [row.stage + ' · ' + row.caseId, row.category === 'normal' ? '정상' : '금지',
        row.requestDescription, row.expectedResult, row.actualResult, statuses[row.executionStatus],
        sources[row.evidenceSource], row.requestId, row.checkedAt, row.testedCommit]) {
        tr.append(element('td', value ?? '—'));
      }
      body.append(tr);
    }
  }
  filter.value = 'all';
  filter.addEventListener('change', showRows);
  showRows();
  target.replaceChildren(element('h2', '운영 현황'), grid, heading, label, scroll);
}
