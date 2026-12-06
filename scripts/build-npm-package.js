#!/usr/bin/env node
'use strict';

/**
 * Assemble a self-contained `devshare` package for npm.
 *
 * The repo uses workspaces, which npm links by symlink. `npm pack` does not
 * follow those symlinks, so a naive publish ships a CLI with no library code.
 * This copies the workspace packages in as REAL directories under
 * node_modules/ and lists them in bundleDependencies, so the published
 * tarball is complete and `npx devshare` works with nothing else installed.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const read = (relative) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));

const copyDir = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target);
  }
};

const WORKSPACES = [
  { name: '@devshare/protocol', dir: 'packages/protocol', include: ['index.js', 'package.json'] },
  { name: '@devshare/agent', dir: 'apps/agent', include: ['index.js', 'src', 'package.json'] },
  { name: '@devshare/console', dir: 'apps/console', include: ['src', 'public', 'package.json'] }
];

const build = () => {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  const cliPkg = read('apps/cli/package.json');

  // The CLI's own source.
  copyDir(path.join(ROOT, 'apps/cli/src'), path.join(DIST, 'src'));

  // Workspace packages copied in as real directories, not symlinks.
  for (const workspace of WORKSPACES) {
    const target = path.join(DIST, 'node_modules', ...workspace.name.split('/'));
    fs.mkdirSync(target, { recursive: true });

    for (const item of workspace.include) {
      const source = path.join(ROOT, workspace.dir, item);
      if (!fs.existsSync(source)) continue;
      const destination = path.join(target, item);
      if (fs.statSync(source).isDirectory()) copyDir(source, destination);
      else fs.copyFileSync(source, destination);
    }

    // Strip workspace-only fields that would confuse a consumer's installer.
    const manifestPath = path.join(target, 'package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    delete manifest.bundleDependencies;
    delete manifest.scripts;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  // npm only bundles a dependency that is ALSO declared in `dependencies`.
  // Listing them in both is what makes the tarball self-contained; the
  // bundled copies mean nothing is fetched from the registry for them.
  const bundled = Object.fromEntries(
    WORKSPACES.map((w) => [w.name, read(`${w.dir}/package.json`).version])
  );

  const manifest = {
    ...cliPkg,
    dependencies: {
      ...bundled,
      ws: read('apps/agent/package.json').dependencies.ws
    },
    bundleDependencies: WORKSPACES.map((w) => w.name),
    files: ['src', 'node_modules', 'README.md']
  };

  fs.writeFileSync(
    path.join(DIST, 'package.json'),
    `${JSON.stringify(manifest, null, 2)}\n`
  );

  for (const file of ['README.md', 'LICENSE']) {
    const source = path.join(ROOT, file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(DIST, file));
  }

  const count = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).reduce(
      (total, entry) => total + (entry.isDirectory()
        ? count(path.join(dir, entry.name))
        : 1),
      0
    );

  console.log(`[build] dist/ ready — ${count(DIST)} files`);
  console.log('[build] Publish with:  cd dist && npm publish');
};

if (require.main === module) build();

module.exports = { build, DIST };
