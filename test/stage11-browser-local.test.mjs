import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { registrationPath, startVault } from './fixtures/stage11-vault.mjs';
import { createOperationsHandler } from '../api/instructor/operations.js';
import { collectEvidence } from '../src/operations-evidence.mjs';
import { fixtureEnv } from './stage10-policy-fixture.mjs';
import { renderOperations } from '../public/operations.js';

let server;
before(async () => {
  const operations = createOperationsHandler(({ database }) => collectEvidence({ database, recoveryEnv: fixtureEnv,
    fetcher: async url => {
      if (url.pathname === '/') return new Response(null, { headers: {
        'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff' } });
      if (url.pathname === '/data.json') return new Response(null, { status: 302 });
      if (url.pathname === '/api/notes') return Response.json({ error: 'Login required' }, { status: 401 });
      throw new Error('offline fixture');
    } }));
  server = await startVault(fixtureEnv, operations);
});
after(async () => { await server?.close(); });

async function browserFixture(t, role = 'student') {
  const elements = new Map();
  const events = new Map();
  const requests = [];
  const removed = [];
  const navigator = { onLine: true };
  const timers = new Map();
  const controls = {};
  const session = await server.user(role);
  await server.db.query('insert into notes(id,owner_id,title,content) values($1,$2,$3,$4)',
    [randomUUID(), session.user.id, 'Fixture title', 'Fixture body']);

  let authCallback;
  let authOptions;
  let registrationId;

  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        hidden: ['#vault', '#session-panel', '#registration-id', '#operations'].includes(id),
        children: [],
        textContent: '',
        value: '',
        handlers: {},
        append(...items) {
          this.children.push(...items);
        },
        replaceChildren(...items) {
          this.children = items;
        },
        setAttribute(name, value) { this[name] = value; },
        reset() {
          element('#note-title').value = '';
          element('#note-body').value = '';
        },
        addEventListener(name, fn) {
          this.handlers[name] = fn;
        }
      });
    }
    return elements.get(id);
  }

  const window = {
    setTimeout(fn, delay) {
      const id = randomUUID();
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    localStorage: {
      removeItem(key) {
        removed.push(key);
      },
      setItem() {
        throw new Error('Persistent storage write');
      }
    },
    addEventListener(name, fn) {
      events.set(name, fn);
    },
    supabase: {
      createClient(url, key, options) {
        authOptions = options.auth;
        return {
          auth: {
            onAuthStateChange(fn) {
              authCallback = fn;
            },
            async signOut() { authCallback('SIGNED_OUT', null); return {}; }
          }
        };
      }
    }
  };

  const localSupabase = globalThis.fetch;
  const fetch = async (path, options = {}) => {
    if (path === '/auth-config.json') {
      return {
        json: async () => ({
          url: 'https://fixture.supabase.co',
          publishableKey: 'fixture'
        })
      };
    }

    if (typeof path !== 'string' || !path.startsWith('/')) return localSupabase(path, options);
    requests.push({ path, method: options.method, cache: options.cache,
      signed: Boolean(options.headers['x-vault-signature']) });
    const result = await server.call(path, options);
    if (path === '/api/instructor/operations' && options.method === 'GET' && result.status === 200) controls.report = result.data;
    if (path === registrationPath && options.method === 'POST') registrationId = result.data.id;
    if (controls.afterResponse) await controls.afterResponse(path, options);
    return options.method === 'HEAD' ? new Response(null, { status: result.status }) : Response.json(result.data, { status: result.status });
  };

  const document = { hidden: false, querySelector: element, createElement: () => element(randomUUID()),
    addEventListener: (name, fn) => events.set(name, fn) };
  for (const [name, value] of Object.entries({ window, navigator, document, fetch })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  await import('../public/notes.js?fixture=' + randomUUID());

  return {
    element, events, navigator, requests, removed, authOptions, controls, document,
    login() { authCallback('SIGNED_IN', session); },
    click() { return element('#request-device').onclick(); },
    decide(state) { return server.decide(registrationId, state); },
    setRole(role) { server.setRole(session, role); },
    async approve() {
      this.login();
      await this.click();
      assert.match(element('#device-status').textContent, /대기/u);
      await this.decide('approved');
      await this.click();
      assert.equal(element('#notes').children.length, 1);
    },
    async poll() {
      const entry = [...timers].find(([, timer]) => timer.delay === 10000);
      assert.ok(entry);
      timers.delete(entry[0]);
      await entry[1].fn();
    }
  };
}

test('manifest and application icons', () => {
  const manifest = JSON.parse(readFileSync(
    new URL('../public/manifest.webmanifest', import.meta.url),
    'utf8'
  ));

  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.ok(manifest.name);
  assert.ok(manifest.icons.some(i => i.sizes === '192x192'));
  assert.ok(manifest.icons.some(i => i.sizes === '512x512'));

  for (const icon of manifest.icons) {
    const bytes = readFileSync(
      new URL('../public' + icon.src, import.meta.url)
    );
    assert.ok(bytes.length > 0);
  }
});

test('persistent session disabled', async t => {
  const app = await browserFixture(t);

  assert.equal(app.authOptions.persistSession, false);
  assert.ok(app.removed.includes('sb-fixture-auth-token'));
  assert.equal(app.requests.length, 0);
  assert.equal(app.element('#vault').hidden, true);
});

test('Stage 12 displays signed instructor evidence and clears all operational rows on disconnect', async t => {
  const app = await browserFixture(t, 'instructor');
  await app.approve();
  await app.element('#open-operations').onclick();
  assert.equal(app.element('#operations').hidden, false);
  assert.equal(app.element('#vault').hidden, true);
  assert.equal(app.element('#app-guide').hidden, true);
  assert.equal(app.element('#notes').children.length, 0);
  assert.equal(app.element('#registration-id').textContent, '');
  const content = app.element('#ops-content');
  assert.equal(content.children[0].textContent, '운영 현황');
  const table = content.children.at(-1).children[0];
  const rows = table.children[1].children;
  assert.ok(rows.length > 20);
  assert.equal(rows[0].children.length, 10);
  assert.ok(rows.some(tr => tr.children[0].textContent.includes('s11.revoked')));
  assert.deepEqual(app.requests.at(-1), { path: '/api/instructor/operations', method: 'GET', cache: 'no-store', signed: true });
  const started = Promise.withResolvers(), delayed = Promise.withResolvers();
  app.controls.afterResponse = path => {
    if (path === '/api/instructor/operations') { started.resolve(); return delayed.promise; }
  };
  const refresh = app.element('#refresh-operations').onclick();
  await started.promise;
  app.navigator.onLine = false;
  app.events.get('offline')();
  delayed.resolve();
  await refresh;
  assert.equal(app.element('#operations').hidden, true);
  assert.equal(content.children.length, 0);
});

test('Stage 12 role refusal exposes no records and an approved student can return to the vault', async t => {
  const app = await browserFixture(t);
  await app.approve();
  await app.element('#open-operations').onclick();
  assert.equal(app.element('#ops-status').textContent, '강사 권한이 필요합니다.');
  assert.equal(app.element('#ops-content').children.length, 0);
  await app.element('#back-to-vault').onclick();
  assert.equal(app.element('#operations').hidden, true);
  assert.equal(app.element('#notes').children.length, 1);
});

test('Stage 12 dashboard totals and every status filter agree with the instructor report', async t => {
  const app = await browserFixture(t, 'instructor');
  await app.approve();
  await app.element('#open-operations').onclick();
  const [, grid, , label, scroll] = app.element('#ops-content').children;
  const body = scroll.children[0].children[1];
  const rows = body.children;
  const report = app.controls.report;
  assert.deepEqual(rows.map(tr => [tr.children[0].textContent, tr['data-status'], tr.children[4].textContent]),
    report.rows.map(r => [r.stage + ' · ' + r.caseId, r.executionStatus, r.actualResult ?? '—']));
  const count = (records, status) => records.filter(tr => tr['data-status'] === status).length;
  const http = rows.filter(tr => ['배포 HTTP', '원본 DB HTTP'].includes(tr.children[6].textContent));
  const policy = rows.filter(tr => tr.children[6].textContent === '가상 판정·탐지');
  const cli = rows.filter(tr => tr.children[6].textContent === 'CLI 전용 · 격리 DB와 API');
  const outcomes = records => '일치 ' + count(records, 'pass') + '건 · 불일치 ' + count(records, 'fail') +
    '건 · 미실행 ' + count(records, 'pending') + '건 · 확인 불가 ' + count(records, 'unavailable') + '건';
  assert.equal(cli.length, report.summary.cliFixtures.total);
  assert.equal(count(cli, 'unavailable'), cli.length);
  assert.equal(count(policy, 'pass'), report.summary.policyFixtures.pass);
  const lines = title => grid.children.find(card => card.children[0].textContent === title)
    .children.slice(1).map(node => node.textContent);
  assert.deepEqual(lines('실제 HTTP 응답'), [
    '정상 요청 일치 ' + count(http.filter(tr => tr.children[1].textContent === '정상'), 'pass') +
      '건 · 금지 요청 일치 ' + count(http.filter(tr => tr.children[1].textContent === '금지'), 'pass') + '건',
    '불일치 ' + count(http, 'fail') + '건 · 응답 없음 ' + count(http, 'unavailable') + '건 · 미실행 ' + count(http, 'pending') + '건',
  ]);
  assert.deepEqual(lines('학생 검증표'), [
    '전체 ' + rows.length + '행', outcomes(rows),
    '가상 판정·탐지 · ' + outcomes(policy), 'CLI 전용 격리 API · ' + outcomes(cli),
  ]);
  assert.deepEqual(lines('공식 최종 시험'), ['과제 안내 총 ' + report.official.total + '건', '공식 사례 목록·채점 결과 미제공', '실행 미확인 · 미실행 미확인']);
  assert.deepEqual(lines('탐지 사건'), ['운영 사건 수 미확인',
    '가상 사건 ' + report.detection.fixtureEvents + '개 · 시나리오 ' + report.detection.fixtureCases + '건', '가상 회수 제안 ' + report.detection.proposals + '건']);
  assert.deepEqual(lines('회수 상태'), ['학생 DB 회수 기기 ' + report.revocation.studentDevices + '건', '운영 엔진의 접속 회수 미확인']);
  const filter = label.children[0];
  const cases = records => records.map(tr => tr.children[0].textContent);
  for (const status of ['pass', 'fail', 'pending', 'unavailable']) {
    filter.value = status;
    filter.handlers.change();
    assert.deepEqual(cases(body.children), cases(rows.filter(tr => tr['data-status'] === status)));
    assert.equal(body.children.length, report.summary.all[status]);
  }
});

test('the saved CLI report displays its own HTTP and fixture totals and treats assignment-only grading as unknown', async t => {
  const file = new URL('../artifacts/stage12-evidence.json', import.meta.url);
  if (!existsSync(file)) return t.skip('the private CLI report is absent from a clean checkout');
  const saved = JSON.parse(readFileSync(file));
  const app = await browserFixture(t);
  const target = app.element('#ops-content');
  renderOperations(target, saved);
  const [, grid, , , scroll] = target.children;
  const cards = Object.fromEntries(grid.children.map(card =>
    [card.children[0].textContent, card.children.slice(1).map(node => node.textContent)]));
  const policy = saved.rows.filter(r => r.evidenceSource === 'synthetic');
  const cli = saved.rows.filter(r => r.evidenceSource === 'fixture-api');
  const expected = rows => ['pass', 'fail', 'pending', 'unavailable'].map(status => rows.filter(r => r.executionStatus === status).length);
  const numbers = line => [...line.matchAll(/(\d+)건/gu)].map(match => Number(match[1]));
  assert.equal(scroll.children[0].children[1].children.length, saved.rows.length);
  assert.deepEqual(numbers(cards['학생 검증표'][1]), expected(saved.rows));
  assert.deepEqual(numbers(cards['학생 검증표'][2]), expected(policy));
  assert.deepEqual(numbers(cards['학생 검증표'][3]), expected(cli));
  const http = saved.rows.filter(r => ['app-http', 'origin-http'].includes(r.evidenceSource));
  assert.deepEqual(numbers(cards['실제 HTTP 응답'][0]), ['normal', 'forbidden'].map(category =>
    http.filter(r => r.category === category && r.executionStatus === 'pass').length));
  assert.deepEqual(numbers(cards['실제 HTTP 응답'][1]), ['fail', 'unavailable', 'pending'].map(status =>
    http.filter(r => r.executionStatus === status).length));
  assert.equal(cards['공식 최종 시험'].at(-1), '실행 미확인 · 미실행 미확인');
});

test('an open operations view rechecks the instructor role and removes the table after demotion', async t => {
  const app = await browserFixture(t, 'instructor');
  await app.approve();
  await app.element('#open-operations').onclick();
  await app.poll();
  assert.ok(app.element('#ops-content').children.length > 0);
  assert.equal(app.requests.at(-1).method, 'HEAD');
  app.setRole('student');
  await app.poll();
  assert.equal(app.element('#ops-content').children.length, 0);
  assert.equal(app.element('#operations').hidden, true);
});

test('existing online requests use no-store', async t => {
  const app = await browserFixture(t);
  await app.approve();
  assert.deepEqual(app.requests.map(r => [r.path, r.method, r.signed]), [
    [registrationPath, 'POST', false], [registrationPath, 'GET', true],
    [registrationPath, 'GET', true], ['/api/notes', 'GET', true]
  ]);
  assert.ok(app.requests.every(r => r.cache === 'no-store'));
  assert.equal(app.element('#notes').children.length, 1);
});

test('offline clears displayed notes and editing data', async t => {
  const app = await browserFixture(t);
  await app.approve();

  app.element('#note-title').value = 'Fixture';
  app.element('#note-body').value = 'Fixture';

  app.navigator.onLine = false;
  app.events.get('offline')();

  assert.equal(app.element('#vault').hidden, true);
  assert.equal(app.element('#notes').children.length, 0);
  assert.equal(app.element('#note-title').value, '');
  assert.equal(app.element('#note-body').value, '');
});

test('offline prevents further protected requests', async t => {
  const app = await browserFixture(t);
  await app.approve();

  app.navigator.onLine = false;
  app.events.get('offline')();

  const before = app.requests.length;

  await app.element('#note-form').handlers.submit({
    preventDefault() {}
  });

  assert.equal(app.requests.length, before);
});

test('sign-in alone cannot fetch notes; registration and pending status return only approval metadata', async t => {
  const app = await browserFixture(t);
  app.login();
  assert.equal(app.requests.length, 0);
  assert.equal(app.element('#request-device').disabled, false);
  assert.equal(app.element('#vault').hidden, true);
  await app.click();
  assert.equal(app.requests.length, 2);
  assert.ok(app.requests.every(r => r.path === registrationPath));
  assert.equal(app.element('#registration-id').hidden, false);
  assert.match(app.element('#device-status').textContent, /대기/u);
  assert.equal(app.element('#notes').children.length, 0);
});

for (const [state, text] of [['denied', '거절'], ['revoked', '회수'], ['expired', '유효기간']]) {
  test('status refresh clears the display on ' + state, async t => {
    const app = await browserFixture(t);
    await app.approve();
    app.element('#note-title').value = 'Fixture';
    app.element('#note-body').value = 'Fixture';
    await app.decide(state);
    await app.poll();
    assert.ok(app.element('#device-status').textContent.includes(text));
    assert.equal(app.element('#vault').hidden, true);
    assert.equal(app.element('#notes').children.length, 0);
    assert.equal(app.element('#note-title').value, '');
    assert.equal(app.element('#note-body').value, '');
    await app.click();
    assert.match(app.element('#device-status').textContent, /대기/u);
    assert.equal(app.requests.filter(r => r.path === '/api/notes').length, 1);
  });
}

test('an approval service error and a protected authorization failure both clear notes', async t => {
  const app = await browserFixture(t);
  await app.approve();
  server.controls.unavailable = 'rpc/stage11_consume_proof';
  try { await app.poll(); } finally { server.controls.unavailable = ''; }
  assert.match(app.element('#device-status').textContent, /확인할 수 없/u);
  assert.equal(app.element('#notes').children.length, 0);
  await app.click();
  assert.equal(app.element('#notes').children.length, 1);
  await app.decide('revoked');
  await app.element('#note-form').handlers.submit({ preventDefault() {} });
  assert.match(app.element('#device-status').textContent, /회수/u);
  assert.equal(app.element('#notes').children.length, 0);
  assert.equal(app.element('#vault').hidden, true);
});

test('an in-flight note response cannot repaint after logout or disconnection', async t => {
  const app = await browserFixture(t);
  for (const interrupted of ['offline', 'logout']) {
    app.navigator.onLine = true;
    app.login();
    await app.click();
    await app.decide('approved');
    const started = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    app.controls.afterResponse = path => {
      if (path === '/api/notes') { started.resolve(); return delayed.promise; }
    };
    const checking = app.click();
    await started.promise;
    if (interrupted === 'offline') {
      app.navigator.onLine = false;
      app.events.get('offline')();
    } else await app.element('#logout').onclick();
    delayed.resolve();
    await checking;
    assert.equal(app.element('#vault').hidden, true);
    assert.equal(app.element('#notes').children.length, 0);
    delete app.controls.afterResponse;
    await app.element('#logout').onclick();
  }
  app.login();
  assert.equal(app.element('#registration-id').hidden, true);
  assert.equal(app.element('#vault').hidden, true);
});
