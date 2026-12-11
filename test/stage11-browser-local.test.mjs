import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { registrationPath, startVault } from './fixtures/stage11-vault.mjs';

let server;
before(async () => { server = await startVault(); });
after(async () => { await server?.close(); });

async function browserFixture(t) {
  const elements = new Map();
  const events = new Map();
  const requests = [];
  const removed = [];
  const navigator = { onLine: true };
  const timers = new Map();
  const controls = {};
  const session = await server.user();
  await server.db.query('insert into notes(id,owner_id,title,content) values($1,$2,$3,$4)',
    [randomUUID(), session.user.id, 'Fixture title', 'Fixture body']);

  let authCallback;
  let authOptions;
  let registrationId;

  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        hidden: ['#vault', '#session-panel', '#registration-id'].includes(id),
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
    if (path === registrationPath && options.method === 'POST') registrationId = result.data.id;
    if (controls.afterResponse) await controls.afterResponse(path, options);
    return Response.json(result.data, { status: result.status });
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
