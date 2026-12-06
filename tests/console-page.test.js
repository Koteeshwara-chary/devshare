'use strict';

/**
 * The console page has three mutually exclusive screens: the first-visit
 * welcome, the "not authorised" notice, and the console itself. Showing two
 * at once produced a live-looking console whose buttons could only answer
 * 401, so this guards the invariant at the source level - there is no DOM
 * here to assert against.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const PAGE = path.join(__dirname, '..', 'apps', 'console', 'public');
const js = fs.readFileSync(path.join(PAGE, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(PAGE, 'index.html'), 'utf8');

const SCREENS = ['welcome', 'auth-error', 'app'];

test('every screen starts hidden', () => {
  for (const id of SCREENS) {
    const tag = new RegExp(`id="${id}"[^>]*>`).exec(html);
    assert.ok(tag, `#${id} must exist in the page`);
    assert.match(tag[0], /\bhidden\b/, `#${id} must start hidden`);
  }
});

test('the screens are only ever toggled through showOnly', () => {
  // Anything else can leave two of them on screen at the same time.
  for (const id of SCREENS) {
    const needle = `show($('${id}')`;
    const count = js.split(needle).length - 1;
    assert.strictEqual(
      count, 0,
      `#${id} is toggled directly ${count} time(s); use showOnly()`
    );
  }
  assert.match(js, /function showOnly\(/);
});

test('showOnly covers exactly the three screens', () => {
  const body = /function showOnly\(id\) \{[\s\S]*?\n\}/.exec(js);
  assert.ok(body, 'showOnly must be a plain declaration');
  for (const id of SCREENS) {
    assert.ok(body[0].includes(`'${id}'`), `showOnly must handle #${id}`);
  }
});

test('polling gives up the console screen instead of swallowing failures', () => {
  // The old `refresh().catch(() => {})` left a dead UI on screen after the
  // console stopped, the session expired, or the gateway redeployed.
  assert.doesNotMatch(js, /refresh\(\)\.catch\(\(\) => \{\}\)/);
  assert.match(js, /function startPolling\(/);
  assert.match(js, /POLL_MISSES_ALLOWED/);
});

test('a blip does not throw the user out', () => {
  const allowed = /const POLL_MISSES_ALLOWED = (\d+)/.exec(js);
  assert.ok(allowed, 'the miss budget must be named, not inline');
  assert.ok(Number(allowed[1]) >= 2, 'one failed poll must not be enough');
});
