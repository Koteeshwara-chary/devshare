import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

/**
 * Text lives in JSON files outside the bundle, so changing it needs no
 * rebuild and no redeploy.
 *
 * Two sources are read and merged:
 *   1. The copy bundled with the app (/locales/...) - always there, so the
 *      page never shows raw keys even if the remote host is down or missing.
 *   2. A remote copy you can edit anywhere (by default a public GitHub repo).
 *      Its strings win. A key it lacks falls back to the bundled one, so a
 *      remote file that is behind the code still renders fully.
 */

const BUNDLED = '/locales/{{lng}}/{{ns}}.json';

/** Edit a file in this repo on github.com and pages pick it up in ~5 min. */
export const DEFAULT_REMOTE =
  'https://raw.githubusercontent.com/Koteeshwara-chary/devshare-locales/main/{{lng}}/{{ns}}.json';

const REMOTE_TIMEOUT_MS = 3000;

const fill = (template, lng, ns) =>
  template.replaceAll('{{lng}}', lng).replaceAll('{{ns}}', ns);

const fetchJson = async (url, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // no-cache revalidates with the host, so an edit shows up as soon as the
    // host's own cache lets it.
    const response = await fetch(url, { signal: controller.signal, cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
};

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

/** Remote strings over bundled ones, key by key at every depth. */
export const deepMerge = (base, override) => {
  if (!isObject(base) || !isObject(override)) return override ?? base;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    out[key] = isObject(value) && isObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
};

const mergingBackend = (remoteTemplate) => ({
  type: 'backend',
  init() {},
  read(lng, ns, callback) {
    const bundled = fetchJson(fill(BUNDLED, lng, ns), 10000);
    const remote = remoteTemplate
      ? fetchJson(fill(remoteTemplate, lng, ns), REMOTE_TIMEOUT_MS)
      : Promise.reject(new Error('no remote configured'));

    Promise.allSettled([bundled, remote]).then(([local, edited]) => {
      if (local.status === 'rejected' && edited.status === 'rejected') {
        callback(local.reason, null);
        return;
      }
      if (edited.status === 'rejected' && remoteTemplate) {
        // Expected until the remote repo exists; the bundled text is used.
        console.info(`[i18n] Using bundled text: ${edited.reason.message}`);
      }
      callback(null, deepMerge(
        local.status === 'fulfilled' ? local.value : {},
        edited.status === 'fulfilled' ? edited.value : {}
      ));
    });
  }
});

/**
 * @param {string|null} remoteTemplate URL with {{lng}} and {{ns}}, or null /
 *   'none' to use only the bundled text.
 */
export const initI18n = (remoteTemplate) => {
  const remote = remoteTemplate && remoteTemplate !== 'none' ? remoteTemplate : null;
  return i18n
    .use(mergingBackend(remote))
    .use(initReactI18next)
    .init({
      lng: 'en',
      fallbackLng: 'en',
      ns: ['translation'],
      defaultNS: 'translation',
      interpolation: { escapeValue: false }, // React escapes already
      react: { useSuspense: false }
    });
};

export default i18n;
