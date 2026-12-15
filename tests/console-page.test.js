'use strict';

/**
 * The console's page is a React app (apps/console/web) built into
 * apps/console/public. There is no DOM here, so these check the source and
 * the build output for the mistakes that have actually happened.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const WEB = path.join(__dirname, '..', 'apps', 'console', 'web');
const BUILT = path.join(__dirname, '..', 'apps', 'console', 'public');
const LOCALE = path.join(WEB, 'public', 'locales', 'en', 'translation.json');

const sources = () => {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(jsx?|mjs)$/.test(entry.name)) out.push(full);
    }
  };
  walk(path.join(WEB, 'src'));
  return out.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));
};

const english = JSON.parse(fs.readFileSync(LOCALE, 'utf8'));

const lookup = (key) => key.split('.').reduce(
  (node, part) => (node && typeof node === 'object' ? node[part] : undefined),
  english
);

/** Every text key the code asks for, literal or built from a known set. */
const usedKeys = () => {
  const keys = new Set();
  for (const { text } of sources()) {
    for (const match of text.matchAll(/\bt\(\s*'([a-zA-Z][\w.]*)'/g)) keys.add(match[1]);
    for (const match of text.matchAll(/i18nKey="([\w.]+)"/g)) keys.add(match[1]);
    for (const match of text.matchAll(/messageKey:\s*'([\w.]+)'/g)) keys.add(match[1]);
    for (const match of text.matchAll(/(?:yes|no):\s*'([\w.]+)'/g)) keys.add(match[1]);
  }
  // Keys built at runtime from a fixed set of values.
  for (const state of ['copy', 'copied', 'selectToCopy']) keys.add(`common.${state}`);
  for (const status of ['connecting', 'online', 'offline', 'reconnecting', 'failed', 'stopped']) {
    keys.add(`share.status.${status}`);
  }
  return [...keys];
};

test('every text key the page uses exists in the English file', () => {
  // A missing key renders as the raw key - "share.title" - on the page.
  const missing = usedKeys().filter((key) => typeof lookup(key) !== 'string');
  assert.deepStrictEqual(missing, [], `missing from ${path.relative(process.cwd(), LOCALE)}`);
});

test('the key scan actually finds keys', () => {
  // Guards the test above against a regex that silently matches nothing.
  assert.ok(usedKeys().length > 50, `only found ${usedKeys().length} keys`);
});

test('rich-text keys only use the tags the components provide', () => {
  // <Trans> maps named tags to components; an unknown tag renders as text.
  const allowed = new Set(['code', 'strong', 'mail']);
  const walk = (node, prefix) => Object.entries(node).forEach(([key, value]) => {
    if (typeof value === 'object') { walk(value, `${prefix}${key}.`); return; }
    for (const tag of value.matchAll(/<\/?([a-zA-Z0-9]+)>/g)) {
      assert.ok(allowed.has(tag[1]), `${prefix}${key} uses <${tag[1]}>`);
    }
  });
  walk(english, '');
});

test('one screen at a time, chosen by a single value', () => {
  const app = fs.readFileSync(path.join(WEB, 'src', 'App.jsx'), 'utf8');
  for (const name of ['loading', 'auth', 'welcome', 'app']) {
    assert.match(app, new RegExp(`screen\\.name === '${name}'`), `no branch for ${name}`);
  }
  // The old page toggled `hidden`, which a CSS rule silently overrode.
  assert.doesNotMatch(app, /\bhidden\b/);
});

test('polling gives the screen back when the console goes away', () => {
  const app = fs.readFileSync(path.join(WEB, 'src', 'App.jsx'), 'utf8');
  const allowed = /export const POLL_MISSES_ALLOWED = (\d+)/.exec(app);
  assert.ok(allowed, 'the miss budget must be named');
  assert.ok(Number(allowed[1]) >= 2, 'one failed poll must not be enough');
  assert.match(app, /misses < POLL_MISSES_ALLOWED/);
  assert.doesNotMatch(app, /refresh\(\)\.catch\(\(\) => \{\}\)/, 'failures must not be swallowed');
});

test('the hidden attribute still hides, in every stylesheet', () => {
  for (const file of [
    path.join(WEB, 'src', 'app.css'),
    path.join(__dirname, '..', 'apps', 'gateway', 'public', 'app.css')
  ]) {
    if (!fs.existsSync(file)) continue;
    const css = fs.readFileSync(file, 'utf8');
    assert.match(
      css,
      /\[hidden\][^{]*\{[^}]*display\s*:\s*none\s*!important/,
      `${path.relative(process.cwd(), file)} must force [hidden] to display:none`
    );
  }
});

test('the build produced what both servers serve', () => {
  // `npm ci` runs `prepare`, which builds this. A missing file here means the
  // gateway and console would serve an empty page.
  for (const file of ['index.html', 'app.js', 'app.css', 'locales/en/translation.json']) {
    assert.ok(fs.existsSync(path.join(BUILT, file)), `${file} was not built - run npm run build:web`);
  }
  const html = fs.readFileSync(path.join(BUILT, 'index.html'), 'utf8');
  assert.match(html, /<title>DevShare Console<\/title>/);
  assert.match(html, /src="\/app\.js"/);
  assert.match(html, /href="\/app\.css"/);
});

test('the built text matches the source text', () => {
  const built = fs.readFileSync(path.join(BUILT, 'locales', 'en', 'translation.json'), 'utf8');
  assert.deepStrictEqual(JSON.parse(built), english, 'rebuild: npm run build:web');
});
