'use strict';

const API = '/__devshare/api';
const $ = (id) => document.getElementById(id);

const state = { shareKey: null, sessionId: null, poll: null };

/* ---------------------------------------------------------------- utils */

const show = (el, visible = true) => { el.hidden = !visible; };

const setError = (el, message) => {
  if (!message) { show(el, false); return; }
  el.textContent = message;
  show(el, true);
};

async function api(path, options) {
  const response = await fetch(path, options);
  let data = {};
  try { data = await response.json(); } catch { /* empty body */ }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

/* ------------------------------------------------------------- copying */

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button.copy');
  if (!button) return;

  const text = $(button.dataset.copy).textContent;
  const original = button.textContent;

  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    // Clipboard API needs a secure context; fall back to selecting the text.
    const range = document.createRange();
    range.selectNodeContents($(button.dataset.copy));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent = 'Select + copy';
  }

  setTimeout(() => { button.textContent = original; }, 1600);
});

/* -------------------------------------------------- the one-liner */

/** Kept in sync with the URL field so it is always copy-ready. */
function renderQuickCommand() {
  const target = ($('local-url').value.trim() || 'http://localhost:3000')
    .replace(/^https?:\/\/(localhost|127\.0\.0\.1):/, '')
    .replace(/\/+$/, '');

  const isDefaultGateway = /^https?:\/\/(localhost|127\.0\.0\.1):8080$/
    .test(window.location.origin);

  $('quick-command').textContent = isDefaultGateway
    ? `npm run share ${target}`
    : `npm run share ${target} -- --gateway ${window.location.origin}`;
}

/** The receiver-side command, kept in sync with the key they typed. */
function renderReceiveCommand() {
  const key = $('receive-key').value.trim();
  const link = key
    ? `${window.location.origin}/s/${encodeURIComponent(key)}`
    : `${window.location.origin}/s/<share-key>`;
  $('receive-command').textContent = `npx @koteeshwara-chary/devshare receive ${link}`;
}

// The console command carries the gateway so the console defaults to it.
function renderConsoleCommand() {
  const isDefaultGateway = /^https?:\/\/(localhost|127\.0\.0\.1):8080$/
    .test(window.location.origin);
  $('console-command').textContent = isDefaultGateway
    ? 'npm run console'
    : `npm run console -- --gateway ${window.location.origin}`;
}

$('local-url').addEventListener('input', renderQuickCommand);
$('receive-key').addEventListener('input', renderReceiveCommand);
$('share-form').addEventListener('submit', (event) => event.preventDefault());
renderQuickCommand();
renderConsoleCommand();
renderReceiveCommand();

/* ------------------------------------------------- monitoring a share */

const STATUS_COPY = {
  pending: 'Waiting for the agent to connect',
  online: 'Online — your collaborator can open the link',
  offline: 'Agent offline — the link stays valid, restart the agent'
};

function renderStatus(data) {
  $('status-dot').className = `dot ${data.status}`;
  $('request-count').textContent = data.requestCount;
  $('meta-local').textContent = data.localUrl;

  let text = STATUS_COPY[data.status] || data.status;
  if (data.status !== 'online' && typeof data.expiresInMs === 'number') {
    text += ` (expires in ${Math.ceil(data.expiresInMs / 60000)} min)`;
  }
  $('status-text').textContent = text;
}

function renderShare(data) {
  state.shareKey = data.shareKey;
  state.sessionId = data.sessionId;

  $('receiver-url').textContent = data.receiverUrl;
  $('share-key').textContent = data.shareKey;

  const lanList = $('lan-list');
  lanList.textContent = '';
  for (const url of data.lanUrls || []) {
    const li = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = url;
    li.append(code);
    lanList.append(li);
  }
  show($('lan-details'), (data.lanUrls || []).length > 0);

  show($('share-result'), true);
  renderStatus(data);
}

function startMonitoring(shareKey) {
  clearInterval(state.poll);

  const tick = async () => {
    try {
      const data = await api(`${API}/manage?key=${encodeURIComponent(shareKey)}`);
      renderShare(data);
    } catch (error) {
      clearInterval(state.poll);
      if (state.shareKey) {
        $('status-dot').className = 'dot offline';
        $('status-text').textContent = 'Share ended or expired';
      } else {
        setError($('share-error'), error.message);
      }
    }
  };

  tick();
  state.poll = setInterval(tick, 2000);
}

$('end-share').addEventListener('click', async () => {
  if (!state.sessionId) return;
  try {
    await api(`${API}/sessions/${encodeURIComponent(state.sessionId)}`, { method: 'DELETE' });
  } catch { /* already gone */ }
  clearInterval(state.poll);
  state.shareKey = null;
  state.sessionId = null;
  show($('share-result'), false);
  window.history.replaceState({}, '', window.location.pathname);
});

/* ------------------------------------------------------ receiver panel */

$('receive-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('receive-submit');
  button.disabled = true;
  setError($('receive-error'), '');
  show($('receive-ok'), false);

  const key = $('receive-key').value.trim();

  try {
    const data = await api(`${API}/resolve?key=${encodeURIComponent(key)}`);

    if (data.status !== 'online') {
      setError(
        $('receive-error'),
        'That key is valid, but the developer’s agent is not connected right now. ' +
        'Ask them to start it, then try again.'
      );
      return;
    }

    $('receive-ok').textContent = 'Connected — opening the shared server…';
    show($('receive-ok'), true);
    window.location.href = data.url;
  } catch (error) {
    setError($('receive-error'), error.message);
  } finally {
    button.disabled = false;
  }
});

/* ------------------------------------------------------------ bootstrap */

const params = new URLSearchParams(window.location.search);

// ?monitor=<key> comes from the agent's terminal output.
const monitorKey = params.get('monitor');
if (monitorKey) startMonitoring(monitorKey);

// ?key=<key> pre-fills the receiver box.
const prefill = params.get('key');
if (prefill) {
  $('receive-key').value = prefill;
  renderReceiveCommand();
  $('receive-key').focus();
}
