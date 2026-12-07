'use strict';

const $ = (id) => document.getElementById(id);

// The token is handed to us in the URL the CLI printed. Keep it out of the
// address bar afterwards so it does not end up in screenshots or history.
const TOKEN = new URLSearchParams(window.location.search).get('token');

const state = { poll: null, pendingReceive: null, lastState: null };

/* ---------------------------------------------------------------- api */

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json', ...(options.headers || {}) };
  // With no token in the URL the server falls back to the session cookie it
  // set the first time the console was opened from the terminal link.
  if (TOKEN) headers['x-devshare-token'] = TOKEN;

  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });

  let data = {};
  try { data = await response.json(); } catch { /* empty */ }

  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.needsConfirmation = Boolean(data.needsConfirmation);
    error.confirm = data.confirm;
    throw error;
  }
  return data;
}

/* -------------------------------------------------------------- utils */

const show = (el, visible = true) => { el.hidden = !visible; };

const setError = (el, message) => {
  if (!message) { show(el, false); return; }
  el.textContent = message;
  show(el, true);
};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const since = (timestamp) => {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
};

/**
 * Copy `code`'s text, reporting the result on `button`. The Clipboard API
 * needs a secure context, which a LAN address over plain http is not; there
 * the text is selected instead so Ctrl+C still works.
 */
const copyFrom = async (code, button) => {
  try {
    await navigator.clipboard.writeText(code.textContent);
    button.textContent = 'Copied';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent = 'Select + copy';
  }
  setTimeout(() => { button.textContent = 'Copy'; }, 1600);
};

/** Copy-to-clipboard row: a code box plus a button. */
const copyRow = (text) => {
  const wrap = el('div', 'copyable');
  const code = el('code', null, text);
  const button = el('button', 'copy', 'Copy');

  button.type = 'button';
  button.addEventListener('click', () => copyFrom(code, button));

  wrap.append(code, button);
  return wrap;
};

// Buttons written into the page itself name their source with data-copy.
document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-copy]');
  if (!button) return;
  const code = document.getElementById(button.dataset.copy);
  if (code) copyFrom(code, button);
});

const metaRow = (pairs) => {
  const dl = el('dl', 'meta');
  for (const [label, value] of pairs) {
    const group = el('div');
    group.append(el('dt', null, label), el('dd', null, String(value)));
    dl.append(group);
  }
  return dl;
};

const logBox = (entries) => {
  const box = el('div', 'log');
  if (!entries || entries.length === 0) {
    box.append(el('div', null, 'No traffic yet.'));
    return box;
  }
  for (const entry of entries) box.append(el('div', null, entry.text));
  return box;
};

/* ------------------------------------------------------------ render */

const SHARE_STATUS = {
  connecting: 'Connecting to the gateway…',
  online: 'Online — the link works',
  offline: 'Agent offline — link stays valid',
  reconnecting: 'Reconnecting…',
  failed: 'Failed',
  stopped: 'Stopped'
};

function renderShares(shares) {
  const list = $('share-list');
  list.textContent = '';

  if (shares.length === 0) {
    list.append(el('p', 'empty', 'Nothing being shared right now.'));
    return;
  }

  for (const share of shares) {
    const entry = el('div', 'entry');

    const head = el('div', 'entry-head');
    head.append(el('span', `dot ${share.status}`));
    head.append(el('span', 'entry-title', share.localUrl));

    const stop = el('button', 'ghost', 'Stop');
    stop.type = 'button';
    stop.addEventListener('click', async () => {
      stop.disabled = true;
      try { await api(`/api/shares/${share.id}`, { method: 'DELETE' }); await refresh(); }
      catch (error) { setError($('share-error'), error.message); stop.disabled = false; }
    });
    head.append(stop);
    entry.append(head);

    entry.append(el('p', 'hint', SHARE_STATUS[share.status] || share.status));
    if (share.error) entry.append(el('div', 'alert error', share.error));

    entry.append(el('h3', null, 'Share link'));
    entry.append(copyRow(share.receiverUrl));

    if (share.lanUrls && share.lanUrls.length > 0) {
      const details = el('details');
      details.append(el('summary', null, 'Same Wi-Fi link'));
      const ul = el('ul', 'lan-list');
      for (const url of share.lanUrls) {
        const li = el('li');
        li.append(el('code', null, url));
        ul.append(li);
      }
      details.append(ul);
      entry.append(details);
    }

    entry.append(metaRow([
      ['Requests', share.requestCount],
      ['Gateway', share.gateway],
      ['Uptime', since(share.startedAt)]
    ]));

    entry.append(logBox(share.log));
    list.append(entry);
  }
}

function renderReceives(receives) {
  const list = $('receive-list');
  list.textContent = '';

  if (receives.length === 0) {
    list.append(el('p', 'empty', 'Not receiving anything right now.'));
    return;
  }

  for (const receive of receives) {
    const entry = el('div', 'entry');

    const head = el('div', 'entry-head');
    head.append(el('span', `dot ${receive.status}`));
    head.append(el('span', 'entry-title', receive.localUrl));

    const stop = el('button', 'ghost', 'Stop');
    stop.type = 'button';
    stop.addEventListener('click', async () => {
      stop.disabled = true;
      try { await api(`/api/receives/${receive.id}`, { method: 'DELETE' }); await refresh(); }
      catch (error) { setError($('receive-error'), error.message); stop.disabled = false; }
    });
    head.append(stop);
    entry.append(head);

    const open = el('a', null, `Open ${receive.localUrl}`);
    open.href = receive.localUrl;
    open.target = '_blank';
    open.rel = 'noopener';
    entry.append(open);

    if (receive.clearedStale && receive.clearedStale.length > 0) {
      entry.append(el('p', 'hint',
        `Cleared stale mapping: ${receive.clearedStale.join(', ')}`));
    }
    if (receive.error) entry.append(el('div', 'alert error', receive.error));

    entry.append(metaRow([
      ['Requests', receive.requestCount],
      ['Hostname', receive.hostname || '—'],
      ['Gateway', receive.gateway],
      ['Uptime', since(receive.startedAt)]
    ]));

    entry.append(logBox(receive.log));
    list.append(entry);
  }
}

function renderAdminHint(data) {
  const hint = $('admin-hint');
  const wantsHost = $('receive-host').value.trim().length > 0;

  if (data.canWriteHosts) {
    hint.textContent = 'Hosts file is writable — no permission prompt needed.';
    show(hint, wantsHost);
    return;
  }

  hint.textContent = data.platform === 'win32'
    ? 'A Windows permission prompt will appear — approve it to map the hostname.'
    : 'You will be asked for your password to edit the hosts file.';
  show(hint, wantsHost);
}

function renderHosts(data) {
  $('hosts-path').textContent = data.hostsPath;
  const list = $('hosts-list');
  list.textContent = '';

  if (!data.hostsEntries || data.hostsEntries.length === 0) {
    list.append(el('p', 'empty', 'No DevShare entries in your hosts file.'));
    $('hosts-clean').disabled = true;
    return;
  }

  $('hosts-clean').disabled = false;
  for (const host of data.hostsEntries) {
    const entry = el('div', 'entry');
    const head = el('div', 'entry-head');
    head.append(el('span', 'entry-title', `${host.ip}  ${host.hostname}`));
    head.append(el('span', 'hint', host.pid ? `pid ${host.pid}` : 'untagged'));
    entry.append(head);
    list.append(entry);
  }
}

function renderDetected(ports) {
  const box = $('detected');
  box.textContent = '';
  box.append(el('span', 'chips-label', 'Detected:'));

  if (!ports || ports.length === 0) { show(box, false); return; }

  for (const port of ports) {
    const chip = el('button', 'chip', String(port));
    chip.type = 'button';
    chip.addEventListener('click', () => { $('share-target').value = String(port); });
    box.append(chip);
  }
  show(box, true);
}

/* ------------------------------------------------------------ refresh */

async function refresh() {
  const data = await api('/api/state');
  renderShares(data.shares);
  renderReceives(data.receives);
  renderHosts(data);
  renderAdminHint(data);
  state.lastState = data;
  $('share-gateway').textContent = data.defaultGateway;
  return data;
}

/* ------------------------------------------------------------ actions */

$('share-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('share-start');
  button.disabled = true;
  setError($('share-error'), '');

  try {
    await api('/api/shares', {
      method: 'POST',
      body: JSON.stringify({
        target: $('share-target').value.trim()
      })
    });
    await refresh();
  } catch (error) {
    setError($('share-error'), error.message);
  } finally {
    button.disabled = false;
  }
});

/**
 * Starting a receiver can need the user's say-so on two separate things:
 * overriding a public domain, and installing mkcert for HTTPS. Each answer is
 * kept so a second question does not undo the first.
 */
const CONFIRM_BUTTONS = {
  public: { yes: 'Override it anyway', no: 'Cancel' },
  mkcert: { yes: 'Install mkcert', no: 'Use a self-signed certificate' }
};

async function submitReceive(answers = {}) {
  const button = $('receive-start');
  button.disabled = true;
  setError($('receive-error'), '');

  const body = {
    link: $('receive-link').value.trim(),
    port: $('receive-port').value.trim() || undefined,
    hostname: $('receive-host').value.trim() || undefined,
    https: $('receive-https').checked,
    confirmPublic: Boolean(answers.public),
    installMkcert: typeof answers.mkcert === 'boolean' ? answers.mkcert : undefined
  };

  try {
    await api('/api/receives', { method: 'POST', body: JSON.stringify(body) });
    show($('confirm-public'), false);
    state.pendingReceive = null;
    await refresh();
  } catch (error) {
    if (error.needsConfirmation) {
      const kind = error.confirm || 'public';
      const labels = CONFIRM_BUTTONS[kind] || CONFIRM_BUTTONS.public;
      $('confirm-text').textContent = kind === 'public'
        ? `${error.message} Continue?`
        : error.message;
      $('confirm-yes').textContent = labels.yes;
      $('confirm-no').textContent = labels.no;
      state.pendingReceive = { answers, kind };
      show($('confirm-public'), true);
    } else {
      setError($('receive-error'), error.message);
    }
  } finally {
    button.disabled = false;
  }
}

$('receive-form').addEventListener('submit', (event) => {
  event.preventDefault();
  show($('confirm-public'), false);
  submitReceive({});
});

$('confirm-yes').addEventListener('click', () => {
  const pending = state.pendingReceive;
  if (!pending) return;
  show($('confirm-public'), false);
  submitReceive({ ...pending.answers, [pending.kind]: true });
});

$('confirm-no').addEventListener('click', () => {
  const pending = state.pendingReceive;
  show($('confirm-public'), false);
  state.pendingReceive = null;
  // Declining mkcert still receives, just with a self-signed certificate.
  if (pending && pending.kind === 'mkcert') {
    submitReceive({ ...pending.answers, mkcert: false });
  }
});

// A hostname implies serving on port 80 unless the user says otherwise.
const syncDefaultPort = () => {
  const port = $('receive-port');
  if (port.dataset.touched) return;
  const hasHost = $('receive-host').value.trim().length > 0;
  const secure = $('receive-https').checked;
  port.value = hasHost ? (secure ? '443' : '80') : '3000';
};

$('receive-host').addEventListener('input', () => {
  syncDefaultPort();
  if (state.lastState) renderAdminHint(state.lastState);
});

$('receive-https').addEventListener('change', syncDefaultPort);
$('receive-port').addEventListener('input', () => {
  $('receive-port').dataset.touched = '1';
});

$('hosts-clean').addEventListener('click', async () => {
  $('hosts-clean').disabled = true;
  try { await api('/api/hosts/clean', { method: 'POST' }); await refresh(); }
  catch (error) { setError($('receive-error'), error.message); }
});

/* ---------------------------------------------------------- bootstrap */

/**
 * Is this page being served by a gateway, or by a console on this machine?
 * On a console that path is not an API route, so the request fails - and
 * that failure is the answer.
 */
async function gatewayInfo() {
  try {
    const response = await fetch('/__devshare/api/hello', {
      headers: { accept: 'application/json' }
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data && data.gateway ? data : null;
  } catch {
    return null;
  }
}

/**
 * The three screens are mutually exclusive. Showing two at once produced a
 * live-looking console whose every button answered 401.
 */
function showOnly(id) {
  for (const section of ['welcome', 'auth-error', 'app']) {
    show($(section), section === id);
  }
}

function showDisconnected(message) {
  showOnly('auth-error');
  $('auth-error').querySelector('.alert').textContent = message;
}

/** The first-visit page: no console behind us, so say what to do about it. */
function showWelcome() {
  const origin = window.location.origin;
  const flag = /^https?:\/\/(localhost|127\.0\.0\.1):8080$/.test(origin)
    ? ''
    : ` --gateway ${origin}`;
  $('welcome-command').textContent = `npx @koteeshwara-chary/devshare${flag}`;
  $('welcome-command-clone').textContent = `npm run console${flag ? ` --${flag}` : ''}`;
  showOnly('welcome');
}

/**
 * Keep polling, but hand the screen back when the console itself goes away -
 * Ctrl+C, an expired session, or a gateway redeploy that wiped it. A couple
 * of misses are tolerated so a blip does not throw the user out.
 */
const POLL_MISSES_ALLOWED = 3;

function startPolling() {
  let misses = 0;
  clearInterval(state.poll);

  state.poll = setInterval(async () => {
    try {
      await refresh();
      misses = 0;
    } catch {
      misses += 1;
      if (misses < POLL_MISSES_ALLOWED) return;

      clearInterval(state.poll);
      state.poll = null;

      if (await gatewayInfo()) { showWelcome(); return; }
      showDisconnected(
        'Lost the connection to your DevShare console. Start it again, ' +
        'then reload this page.'
      );
    }
  }, 1500);
}

$('welcome-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('welcome-submit');
  button.disabled = true;
  setError($('welcome-error'), '');

  try {
    const key = $('welcome-key').value.trim();
    const response = await fetch(
      `/__devshare/api/resolve?key=${encodeURIComponent(key)}`
    );
    let data = {};
    try { data = await response.json(); } catch { /* not json */ }

    if (!response.ok) throw new Error(data.error || 'That key was not recognised.');
    if (data.status !== 'online') {
      throw new Error(
        'That key is valid, but the developer’s machine is not connected ' +
        'right now. Ask them to start it, then try again.'
      );
    }
    window.location.href = data.url;
  } catch (error) {
    setError($('welcome-error'), error.message);
  } finally {
    button.disabled = false;
  }
});

async function boot() {
  // Try regardless: the cookie may already authorise this browser.
  try {
    await refresh();
  } catch (error) {
    // Served by a gateway with no console attached: this is a first visit,
    // not an authorisation failure.
    if (await gatewayInfo()) { showWelcome(); return; }

    showDisconnected(TOKEN
      ? error.message
      : 'This browser has not been authorised yet. Open the link printed by ' +
        '`npm run console` once — it carries a token and is remembered here.');
    return;
  }

  showOnly('app');
  window.history.replaceState({}, '', window.location.pathname);

  api('/api/scan').then((data) => renderDetected(data.ports)).catch(() => {});
  startPolling();
}

boot();
