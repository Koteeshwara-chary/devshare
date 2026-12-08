/**
 * The token is handed to us in the URL the CLI printed. It is dropped from
 * the address bar once the console is shown, so it does not end up in
 * screenshots or history.
 */
export const TOKEN = new URLSearchParams(window.location.search).get('token');

export async function api(path, options = {}) {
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

/**
 * Is this page served by a gateway, or by a console on this machine? On a
 * console that path is not an API route, so the request fails - and that
 * failure is the answer.
 */
export async function gatewayInfo() {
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
