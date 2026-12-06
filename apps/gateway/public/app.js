'use strict';

const API = '/__devshare/api';
const $ = (id) => document.getElementById(id);

const state = { shareKey: null, sessionId: null, localUrl: null, poll: null };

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

/* ------------------------------------------------------------ commands */

const PKG = 'npx @koteeshwara-chary/devshare';

/** The gateway only needs naming when it is not the local default. */
const gatewayFlag = () => (
  /^https?:\/\/(localhost|127\.0\.0\.1):8080$/.test(window.location.origin)
    ? ''
    : ` --gateway ${window.location.origin}`
);

const targetFromInput = () =>
  ($('local-url').value.trim() || 'http://localhost:3000').replace(/\/+$/, '');

/** One-shot: creates the share and connects it, without this page. */
function renderQuickCommand() {
  $('quick-command').textContent = `${PKG} ${targetFromInput()}${gatewayFlag()}`;
}

function renderConsoleCommand() {
  $('console-command').textContent = `${PKG} console${gatewayFlag()}`;
}

/**
 * Attaches the developer's machine to a share this page already created.
 * The CLI's rejoin form is positional: <url> <session-id> <share-key> [gateway].
 */
function renderConnectCommand({ localUrl, sessionId, shareKey }) {
  const args = `${localUrl} ${sessionId} ${shareKey} ${window.location.origin}`;
  $('connect-command').textContent = `${PKG} ${args}`;
  $('connect-command-clone').textContent = `npm run share -- ${args}`;
}

/** The receiver-side command, kept in sync with the key they typed. */
function renderReceiveCommand() {
  const key = $('receive-key').value.trim();
  const link = key
    ? `${window.location.origin}/s/${encodeURIComponent(key)}`
    : `${window.location.origin}/s/<share-key>`;
  $('receive-command').textContent = `${PKG} receive ${link}`;
}

$('local-url').addEventListener('input', renderQuickCommand);
$('receive-key').addEventListener('input', renderReceiveCommand);
renderQuickCommand();
renderConsoleCommand();
renderReceiveCommand();

/* ------------------------------------------------- monitoring a share */

const STATUS_COPY = {
  pending: 'Link is live — run step 1 to connect your machine',
  online: 'Online — your collaborator can open the link',
  offline: 'Your machine disconnected — the link stays valid, run step 1 again'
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
  state.sessionId = data.sessionId || state.sessionId;
  state.localUrl = data.localUrl || state.localUrl;

  $('receiver-url').textContent = data.receiverUrl;
  $('share-key').textContent = data.shareKey;

  // Step 1 doubles as the reconnect command, so it stays available while the
  // share is pending or offline and disappears once the machine is attached.
  if (state.sessionId) {
    renderConnectCommand({
      localUrl: state.localUrl || 'http://localhost:3000',
      sessionId: state.sessionId,
      shareKey: data.shareKey
    });
  }
  show($('connect-step'), Boolean(state.sessionId) && data.status !== 'online');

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

/* --------------------------------------------------- creating a share */

$('share-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('share-submit');
  button.disabled = true;
  setError($('share-error'), '');

  try {
    const localUrl = targetFromInput();
    const data = await api(`${API}/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ localUrl })
    });

    state.sessionId = data.sessionId;
    state.localUrl = data.localUrl || localUrl;

    renderShare(data);
    startMonitoring(data.shareKey);

    // Survive a reload: the key alone is enough to pick the share back up.
    window.history.replaceState(
      {}, '', `${window.location.pathname}?monitor=${encodeURIComponent(data.shareKey)}`
    );
  } catch (error) {
    setError($('share-error'), error.message);
  } finally {
    button.disabled = false;
  }
});

$('end-share').addEventListener('click', async () => {
  if (!state.sessionId) return;
  try {
    await api(`${API}/sessions/${encodeURIComponent(state.sessionId)}`, { method: 'DELETE' });
  } catch { /* already gone */ }
  clearInterval(state.poll);
  state.shareKey = null;
  state.sessionId = null;
  state.localUrl = null;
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
        'That key is valid, but the developer’s machine is not connected ' +
        'right now. Ask them to start it, then try again.'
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

// ?monitor=<key> comes from the terminal output, or from a page reload.
const monitorKey = params.get('monitor');
if (monitorKey) startMonitoring(monitorKey);

// ?key=<key> pre-fills the receiver box.
const prefill = params.get('key');
if (prefill) {
  $('receive-key').value = prefill;
  renderReceiveCommand();
  $('receive-key').focus();
}
