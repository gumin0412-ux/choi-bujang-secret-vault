const config = await fetch('/auth-config.json').then(r => r.json());

const client = window.supabase.createClient(
  config.url,
  config.publishableKey
);

const $ = selector => document.querySelector(selector);

const loginPanel = $('#login-panel');
const vault = $('#vault');
const notes = $('#notes');
const message = $('#message');

let activeSession = null;
let editingId = null;
let revision = 0;

async function api(path, method = 'GET', body) {
  if (!activeSession) {
    throw new Error('로그인이 필요합니다.');
  }

  const response = await fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${activeSession.access_token}`,
      'Content-Type': 'application/json'
    },
    body: body === undefined
      ? undefined
      : JSON.stringify(body),
    cache: 'no-store'
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }

  return data;
}

function resetForm() {
  editingId = null;
  $('#note-form').reset();
  $('#save-note').textContent = '메모 추가';
  $('#cancel-edit').hidden = true;
}

async function loadNotes() {
  const current = ++revision;

  const data = await api('/api/notes');

  if (current !== revision || !activeSession) return;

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

async function render(session) {
  revision++;
  activeSession = session;

  loginPanel.hidden = Boolean(session);
  vault.hidden = !session;

  notes.replaceChildren();
  resetForm();

  $('#current-user').textContent =
    session ? session.user.email : '';

  if (session) {
    try {
      await loadNotes();
    } catch (error) {
      message.textContent = error.message;
    }
  }
}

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
