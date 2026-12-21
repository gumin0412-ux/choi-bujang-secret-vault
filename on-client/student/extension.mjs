// 이 파일은 학생이 같은 프로젝트에서 이어서 구현합니다.
// 제공 UI를 받은 것만으로 단계 완료를 인정하지 않습니다.
export function createStudentView() {
  return {
    renderIdentity({ me, devices, sessions }) {
      const root = document.createElement('section');

      const value = v => String(v ?? '').trim() || '확인 불가';

      const device = d => {
        const status = d?.status === 'compliant'
          ? '보안 기준 충족'
          : d?.status === 'noncompliant'
          ? '보안 기준 미충족'
          : '확인 불가';

        return value(d?.label) + ' (ID: ' +
          value(d?.id) + ') · ' + status;
      };

      const session = s => {
        const status = s?.status === 'active'
          ? '활성'
          : s?.status === 'expired'
          ? '만료'
          : s?.status === 'revoked'
          ? '철회됨'
          : '확인 불가';

        return 'ID: ' + value(s?.id) + ' · ' + status;
      };

      function line(text) {
        const p = document.createElement('p');
        p.textContent = text;
        root.appendChild(p);
      }

      function show(title, input, draw) {
        const mode = input?.mode === 'demo'
          ? '예제 자료'
          : input?.mode === 'disconnected'
          ? '연결 없음'
          : input?.mode === 'unknown'
          ? '확인 불가'
          : '';

        const heading = document.createElement('h3');
        heading.textContent = title + (mode ? ' · ' + mode : '');
        root.appendChild(heading);

        if (input?.status === 'loading') {
          return line('불러오는 중');
        }

        if (input?.status === 'error') {
          return line('연결 실패: ' + value(input.error?.message));
        }

        if (input?.status !== 'ok' || input.data == null) {
          return line('확인 불가');
        }

        draw(input.data);
      }

      function list(rows, format, empty) {
        if (!Array.isArray(rows)) {
          return line('확인 불가');
        }

        if (!rows.length) {
          return line(empty);
        }

        for (const row of rows) {
          line(format(row));
        }
      }

      show('현재 계정', me, data => {
        line('사용자: ' + value(data.user?.label) +
          ' (ID: ' + value(data.user?.id) + ')');

        line('현재 기기: ' + device(data.device));

        line('현재 세션: ' + session(data.session));
      });

      show('기기 목록', devices, rows => {
        list(rows, device, '표시할 기기 없음');
      });

      show('세션 목록', sessions, rows => {
        list(rows, session, '표시할 세션 없음');
      });

      return root;
    },
    renderDecision({ status, mode, data, error, appId }) {
      const root = document.createElement('section');
      function line(text) {
        const p = document.createElement('p');
        p.textContent = text;
        root.appendChild(p);
      }
      if (mode === 'demo') line('예제 자료');
      if (status === 'idle') {
        line('업무 앱을 골라 접속을 요청하세요.');
        return root;
      }
      const id = appId ?? (status === 'ok' ? data?.appId : null);
      if (id) line('업무 앱 ID: ' + id);
      if (status === 'loading') {
        line('판정 확인 중');
      } else if (status === 'error') {
        line('요청 실패: ' + (error?.message || '오류 내용 확인 불가'));
        line('접근 거부 판정이 아닙니다.');
      } else if (status === 'ok' && data && (!appId || !data.appId || data.appId === appId)) {
        switch (data.decision) {
          case 'allow':
            line('접근 허용(allow)');
            line('정책상 허용이며 실제 앱 접속 성공을 보장하지 않습니다.');
            break;
          case 'deny':
            line('접근 거부(deny)');
            break;
          case 'challenge':
            line('추가 확인 필요(challenge)');
            line('케셰브가 추가 인증을 대신 수행하지 않습니다.');
            break;
          default:
            line('판정 확인 불가(unknown)');
        }
        line('판정 이유: ' + (data.reason || '확인 불가'));
        line('판정 시각: ' + (data.checkedAt || '확인 불가'));
      } else {
        line('판정 확인 불가(unknown)');
      }
      return root;
    },
    renderEvents({ status, mode, data, error }) {
      const root = document.createElement('section');
      function add(parent, tag, text) {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        parent.appendChild(el);
        return el;
      }
      if (mode === 'demo') add(root, 'p', '예제 자료');
      if (mode === 'disconnected') add(root, 'p', '연결 없음');
      if (mode === 'unknown') add(root, 'p', '연결 상태 확인 불가');
      const message = error?.message ? ': ' + error.message : '';
      if (error?.code === 'CONTRACT_MISMATCH') {
        add(root, 'p', '기록 확인 불가' + message);
      } else if (status === 'loading') {
        add(root, 'p', '기록을 불러오는 중');
      } else if (status === 'error') {
        add(root, 'p', '기록을 불러오지 못했습니다' + message);
      } else if (status !== 'ok' || !Array.isArray(data)) {
        add(root, 'p', '기록 확인 불가');
      } else if (!data.length) {
        add(root, 'p', '표시할 기록이 없습니다');
      } else {
        const events = [...data].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
        const kinds = { access: '접속 기록', xdr: 'XDR 경보' };
        const access = { allowed: '접근 허용', denied: '접근 거부', unknown: '확인 불가' };
        const sessions = { active: '활성', expired: '만료', revoked: '철회됨', unknown: '확인 불가' };
        const devices = { compliant: '보안 기준 충족', noncompliant: '보안 기준 미충족', unknown: '확인 불가' };
        const describe = (map, value) => (map[value] ?? '확인 불가') + '(' + value + ')';
        const app = e => e.appId || '앱 확인 불가';
        function filter(name, read, map) {
          const label = add(root, 'label', name);
          const select = add(label, 'select');
          select.setAttribute('aria-label', name);
          add(select, 'option', '전체').value = 'all';
          for (const value of new Set(events.map(read))) {
            if (value) add(select, 'option', map ? describe(map, value) : value).value = value;
          }
          select.addEventListener('change', draw);
          return select;
        }
        const kind = filter('기록 종류', e => e.kind, kinds);
        const appId = filter('업무 앱', e => e.appId);
        const state = filter('접속 상태', e => e.state.access, access);
        const count = add(root, 'p');
        const list = add(root, 'div');
        const detail = add(root, 'div');
        function draw() {
          list.replaceChildren();
          detail.replaceChildren();
          const visible = events.filter(e =>
            (kind.value === 'all' || kind.value === e.kind) &&
            (appId.value === 'all' || appId.value === e.appId) &&
            (state.value === 'all' || state.value === e.state.access));
          count.textContent = '표시 기록 ' + visible.length + '건';
          if (!visible.length) add(list, 'p', '표시할 기록이 없습니다');
          for (const e of visible) {
            const row = add(list, 'article');
            row.setAttribute('data-student-event-id', e.id);
            add(row, 'p', '사건 ID ' + e.id + ' · 시각 ' + e.at + ' · ' + describe(kinds, e.kind));
            add(row, 'p', '업무 앱 ' + app(e) + ' · 요약 ' + e.summary);
            const button = add(row, 'button', e.id + ' 상세');
            button.type = 'button';
            button.addEventListener('click', () => show(e));
          }
        }
        function show(e) {
          detail.replaceChildren();
          const box = add(detail, 'section');
          box.setAttribute('data-student-event-detail', e.id);
          add(box, 'h3', '사건 ID ' + e.id + ' · 업무 앱 ' + app(e));
          for (const [title, items] of [['근거', e.evidence], ['규칙', e.rules]]) {
            add(box, 'h4', title);
            if (!items.length) add(box, 'p', '없음');
            for (const item of items) add(box, 'p', item.id + ' · ' + item.text);
          }
          add(box, 'p', '접속 상태 ' + describe(access, e.state.access));
          add(box, 'p', '세션 상태 ' + describe(sessions, e.state.session));
          add(box, 'p', '기기 상태 ' + describe(devices, e.state.device));
          if (e.supportedActions?.length) {
            add(box, 'p', '아직 지원하지 않는 조치입니다. 조치 실행 연결은 준비 중입니다.');
            for (const action of e.supportedActions) {
              const button = add(box, 'button', action + ' 미지원');
              button.type = 'button';
              button.disabled = true;
            }
          }
        }
        draw();
      }
      return root;
    },
    renderStatus({ devices, sessions, notifications, diagnostics, mode }) {
      const root = document.createElement('section');
      function add(tag, text) {
        const el = document.createElement(tag);
        el.textContent = text;
        root.appendChild(el);
        return el;
      }
      if (mode === 'demo') add('p', '예제 자료');
      if (mode === 'disconnected') add('p', '연결 없음');
      if (mode === 'unknown') add('p', '연결 상태 확인 불가');
      function ready(r, name, retry) {
        if (r.status === 'ok') return true;
        if (r.status === 'loading') add('p', name + ' 불러오는 중');
        else if (r.status === 'error') {
          const timeout = /TIMEOUT/i.test(r.error?.code || '') ? '시간 초과 · ' : '';
          add('p', timeout + name + '를 불러오지 못했습니다: ' + (r.error?.message || '원인 확인 불가'));
          add('p', '다시 시도하려면 ' + retry + ' 버튼을 직접 누르세요.');
        } else add('p', retry + ' 버튼을 눌러 확인하세요.');
        return false;
      }
      const device = { compliant: '보안 기준 충족', noncompliant: '보안 기준 미충족', unknown: '확인 불가' };
      const session = { active: '활성', expired: '만료', revoked: '철회됨', unknown: '확인 불가' };
      function list(r, title, empty, field, labels) {
        add('h3', title);
        if (!ready(r, title + ' 정보', '위쪽 다시 불러오기')) return;
        if (!Array.isArray(r.data)) return add('p', title + ' 확인 불가');
        if (!r.data.length) add('p', empty);
        for (const row of r.data) {
          add('p', row[field] + ' · ' + (labels[row.status] ?? '확인 불가') + '(' + row.status + ')');
        }
      }
      list(devices, '기기', '등록된 기기가 없습니다.', 'label', device);
      list(sessions, '세션', '현재 연결이 없습니다.', 'id', session);
      add('p', '세션 조회 범위는 현재 검증된 연결 한 개입니다.');
      add('h3', '알림');
      if (!notifications.length) add('p', '주의할 알림이 없습니다.');
      for (const n of notifications) add('p', n.resource + ' · ' + n.code + ' · ' + n.message);
      add('h3', '진단 정보');
      let text = '';
      if (ready(diagnostics, '진단 정보', '도움정보 불러오기')) {
        const d = diagnostics.data;
        const fields = { requestId: d?.requestId, component: d?.component, version: d?.version,
          checkedAt: d?.checkedAt, 'engine.mode': d?.engine?.mode, 'engine.code': d?.engine?.code };
        if (Object.values(fields).every(v => typeof v === 'string' && v.trim())) {
          text = Object.entries(fields).map(([k, v]) => k + ': ' + v).join('\n');
          add('pre', text);
        } else add('p', '진단 정보 확인 불가');
      }
      add('p', '도움 요청에 필요한 진단 정보 여섯 항목만 복사합니다.');
      const button = add('button', '도움정보 복사');
      button.type = 'button';
      button.disabled = !text;
      const result = add('p', '');
      button.addEventListener('click', async () => {
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          result.textContent = '진단 정보를 복사했습니다.';
        } catch {
          result.textContent = '복사하지 못했습니다. 표시된 진단 정보를 직접 복사하세요.';
        }
      });
      return root;
    },
    renderVulnerabilities() { return '학생 구현 대기: 정확한 설치 버전·OSV 출처·조회 시각·부분 결과·조회 실패를 구분하세요.'; },
    renderAiConnection() { return '학생 구현 대기: 모델 응답 점검과 실제 사건 설명을 구분하고 AI 오류·취소·수동 복구를 안내하세요.'; },
    renderExplanation() { return '학생 구현 대기: 선택한 사건의 근거·규칙·현재 상태와 AI 설명을 연결하세요. 제안은 자동 실행하지 않습니다.'; },
    renderAction() { return '학생 구현 대기: 현재 사건·조치·실제 대상·사람 확인·ACK와 원천 효과·unknown을 구분하세요.'; },
  };
}
