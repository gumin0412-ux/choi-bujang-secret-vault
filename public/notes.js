import { createDeviceKey, signDeviceRequest } from './device-proof.js';
import { renderOperations } from './operations.js';

const config = await fetch('/auth-config.json').then(r => r.json());

// STAGE11_SESSION_HARDENING

const legacyStorageKey =
  'sb-' + new URL(config.url).hostname.split('.')[0] + '-auth-token';

try {
  window.localStorage.removeItem(legacyStorageKey);
  window.localStorage.removeItem(legacyStorageKey + '-code-verifier');
} catch {
  // Storage may be unavailable.
}

const client = window.supabase.createClient(
  config.url,
  config.publishableKey,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: true,
      detectSessionInUrl: false
    }
  }
);

const $ = selector => document.querySelector(selector);

const loginPanel = $('#login-panel');
const vault = $('#vault');
const notes = $('#notes');
const message = $('#message');

let activeSession = null;
let editingId = null;
let revision = 0;
let generation = 0;
let device = null;
let status = 'signedOut';
let checking = false;
let refreshTimer, expiryTimer;
let operationsOpen = false;
let operationsRequest = 0;
const operationsPath = '/api/instructor/operations';
const registrationPath = '/api/device/registration';
const statusText = {
  signedOut: '로그인 후 기기 승인을 요청하세요.',
  unregistered: '이 탭에서 사용할 기기 승인을 요청하세요.',
  pending: '승인 대기 중입니다. 관리자에게 요청 번호를 확인해 주세요.',
  approved: '승인된 기기입니다.',
  denied: '관리자가 요청을 거절했습니다.',
  revoked: '관리자가 승인을 회수했습니다.',
  expired: '승인 유효기간이 끝났습니다.',
  unavailable: '기기 승인을 확인할 수 없습니다. 다시 시도해 주세요.',
  offline: '오프라인 상태입니다. 보호 자료를 표시하지 않습니다.',
  checking: '기기 승인을 확인하고 있습니다.'
};
const terminal = new Set(['denied', 'revoked', 'expired']);
const disconnected = () => navigator.onLine === false || document.hidden;

function setStatus(next) {
  status = next;
  if (next !== 'approved' && operationsOpen) closeOperations();
  $('#device-status').textContent = statusText[next];
  $('#current-user').textContent = activeSession && !disconnected() && !operationsOpen ? activeSession.user.email : '';
  $('#registration-id').hidden = !device?.id || !activeSession || disconnected() || operationsOpen;
  $('#registration-id').textContent = $('#registration-id').hidden ? '' : '요청 번호 ' + device.id;
  const button = $('#request-device');
  button.disabled = checking || !activeSession || disconnected();
  button.textContent = terminal.has(next) ? '새 기기 승인 요청' : device?.id ? '승인 상태 확인' : '기기 승인 요청';
  vault.hidden = next !== 'approved' || operationsOpen;
  if (next !== 'approved') {
    revision++;
    notes.replaceChildren();
    resetForm();
  }
}

function lock(next) {
  generation++;
  checking = false;
  window.clearTimeout(refreshTimer);
  window.clearTimeout(expiryTimer);
  setStatus(next);
}

async function send(path, method, body, signed) {
  const current = generation;
  const sessionAtRequest = activeSession;
  const stillCurrent = () => current === generation && activeSession === sessionAtRequest && !disconnected();
  if (!sessionAtRequest || !stillCurrent()) throw new Error('접속 상태를 확인해 주세요.');
  const raw = body === undefined ? undefined : JSON.stringify(body);
  let response, data;
  try {
    const proof = signed ? await signDeviceRequest(device.privateKey, {
      scope: 'student', userId: sessionAtRequest.user.id, deviceId: device.id, method, target: path, body: raw
    }) : {};
    if (!stillCurrent()) throw new Error();
    response = await fetch(path, {
      method, body: raw, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(path === operationsPath ? 20000 : 8000),
      headers: { Authorization: `Bearer ${sessionAtRequest.access_token}`, 'Content-Type': 'application/json', ...proof }
    });
    data = method === 'HEAD' ? null : await response.json();
  } catch {
    if (stillCurrent()) lock('unavailable');
    throw new Error('접속 상태를 확인해 주세요.');
  }
  if (!stillCurrent()) throw new Error('접속 상태가 변경되었습니다.');
  if (!response.ok) {
    if (path === operationsPath && response.status === 403 && data?.error === 'Instructor role required') {
      throw new Error('강사 권한이 필요합니다.');
    }
    if ([401, 403, 404].includes(response.status) || response.status >= 500) {
      lock(terminal.has(data?.status) || data?.status === 'pending' ? data.status : 'unavailable');
    }
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return data;
}

function api(path, method = 'GET', body) {
  if (status !== 'approved') throw new Error('기기 승인이 필요합니다.');
  return send(path, method, body, true);
}

function resetForm() {
  editingId = null;
  $('#note-form').reset();
  $('#save-note').textContent = '메모 추가';
  $('#cancel-edit').hidden = true;
}

async function loadNotes() {
  if (operationsOpen) return;
  const current = ++revision;

  const data = await api('/api/notes');

  if (current !== revision || !activeSession || navigator.onLine === false) return;

  notes.replaceChildren();

  for (const note of data) {
    const li = document.createElement('li');

    const title = document.createElement('strong');
    title.textContent = note.title;

    const body = document.createElement('p');
    body.textContent = note.body;

    const edit = document.createElement('button');
    edit.textContent = '수정';

    edit.onclick = () => {
      editingId = note.id;
      $('#note-title').value = note.title;
      $('#note-body').value = note.body;
      $('#save-note').textContent = '수정 저장';
      $('#cancel-edit').hidden = false;
    };

    const remove = document.createElement('button');
    remove.textContent = '삭제';

    remove.onclick = async () => {
      if (!confirm('이 메모를 삭제하시겠습니까?')) return;

      try {
        await api(
          '/api/notes/' + encodeURIComponent(note.id),
          'DELETE'
        );

        message.textContent = '삭제 완료';
        resetForm();
        await loadNotes();

      } catch (error) {
        message.textContent = error.message;
      }
    };

    li.append(title, body, edit, remove);
    notes.append(li);
  }
}

async function checkDevice(enroll = false) {
  if (checking || !activeSession || disconnected() || (!enroll && !device?.id)) return;
  const current = generation;
  const wasApproved = status === 'approved';
  if (enroll && terminal.has(status)) device = null;
  checking = true;
  window.clearTimeout(refreshTimer);
  setStatus(wasApproved ? 'approved' : 'checking');
  try {
    if (!device) {
      const key = await createDeviceKey();
      if (generation !== current) return;
      device = key;
    }
    if (!device.id) {
      const receipt = await send(registrationPath, 'POST', { publicKey: device.publicKey }, false);
      if (generation !== current) return;
      if (typeof receipt?.id !== 'string' || !receipt.id) throw new Error();
      device.id = receipt.id;
    }
    const result = await send(registrationPath, 'GET', undefined, true);
    if (generation !== current) return;
    if (!['pending', 'approved', 'denied', 'revoked', 'expired'].includes(result?.status)) throw new Error();
    const remaining = Date.parse(result.expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) throw new Error();
    if (result.status !== 'approved' || remaining <= 0) {
      lock(remaining <= 0 && !terminal.has(result.status) ? 'expired' : result.status);
      if (status === 'pending') refreshTimer = window.setTimeout(checkDevice, 10000);
      return;
    }
    window.clearTimeout(expiryTimer);
    expiryTimer = window.setTimeout(() => lock('expired'), Math.min(remaining, 2147483647));
    setStatus('approved');
    if (!wasApproved) await loadNotes();
    else if (operationsOpen) await api(operationsPath, 'HEAD');
    if (generation === current) refreshTimer = window.setTimeout(checkDevice, 10000);
  } catch {
    if (generation === current) lock('unavailable');
  } finally {
    if (generation === current) {
      checking = false;
      setStatus(status);
    }
  }
}

function render(session) {
  if (!session || session.user.id !== activeSession?.user.id) device = null;
  activeSession = session;
  lock(navigator.onLine === false ? 'offline' : !session ? 'signedOut' : device?.id ? 'checking' : 'unregistered');
  loginPanel.hidden = Boolean(session);
  $('#session-panel').hidden = !session;
  message.textContent = '';
  if (device?.id) void checkDevice();
}

$('#request-device').onclick = () => checkDevice(true);

function closeOperations() {
  operationsOpen = false;
  operationsRequest++;
  $('#ops-content').replaceChildren();
  $('#ops-status').textContent = '';
  $('#operations').hidden = true;
  $('#app-guide').hidden = false;
  $('#page-title').textContent = '자료실';
}

async function refreshOperations() {
  if (!operationsOpen || status !== 'approved') return;
  const current = ++operationsRequest;
  $('#ops-content').replaceChildren();
  $('#ops-status').textContent = '서버에서 증거를 확인하고 있습니다.';
  $('#refresh-operations').disabled = true;
  try {
    const report = await api(operationsPath);
    if (current !== operationsRequest) return;
    renderOperations($('#ops-content'), report);
    $('#ops-status').textContent = '';
  } catch (error) {
    if (current === operationsRequest) {
      $('#ops-content').replaceChildren();
      $('#ops-status').textContent = error.message === '강사 권한이 필요합니다.' ? error.message : '운영 현황을 확인할 수 없습니다.';
    }
  } finally {
    if (current === operationsRequest) $('#refresh-operations').disabled = false;
  }
}

$('#open-operations').onclick = async () => {
  if (status !== 'approved' || disconnected()) return;
  operationsOpen = true;
  revision++;
  notes.replaceChildren();
  resetForm();
  message.textContent = '';
  $('#page-title').textContent = '탈환 작전실';
  $('#app-guide').hidden = true;
  $('#operations').hidden = false;
  setStatus(status);
  await refreshOperations();
};
$('#refresh-operations').onclick = refreshOperations;
$('#back-to-vault').onclick = async () => {
  closeOperations();
  setStatus(status);
  if (status === 'approved') {
    try { await loadNotes(); } catch { message.textContent = '자료실 접속 상태를 확인해 주세요.'; }
  }
};

$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  message.textContent = '';

  try {
    const { error } = await client.auth.signInWithPassword({
      email: $('#email').value,
      password: $('#password').value
    });

    if (error) {
      message.textContent = '로그인 실패: ' + error.message;
    }
  } catch (error) {
    message.textContent = error.message;
  } finally {
    $('#password').value = '';
  }
});

$('#logout').onclick = async () => {
  render(null);
  const { error } = await client.auth.signOut();

  message.textContent = error
    ? error.message
    : '로그아웃 완료';
};

$('#note-form').addEventListener('submit', async event => {
  event.preventDefault();

  const body = {
    title: $('#note-title').value,
    body: $('#note-body').value
  };

  try {
    if (editingId) {
      await api(
        '/api/notes/' + encodeURIComponent(editingId),
        'PUT',
        body
      );

      message.textContent = '수정 완료';
    } else {
      await api('/api/notes', 'POST', body);
      message.textContent = '추가 완료';
    }

    resetForm();
    await loadNotes();

  } catch (error) {
    message.textContent = error.message;
  }
});

$('#cancel-edit').onclick = resetForm;

client.auth.onAuthStateChange((_event, session) => {
  void render(session);
});


window.addEventListener('offline', () => render(activeSession));
window.addEventListener('online', () => render(activeSession));
document.addEventListener('visibilitychange', () => render(activeSession));
window.addEventListener('pagehide', () => render(null));
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});
