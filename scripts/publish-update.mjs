#!/usr/bin/env node
/**
 * Publishes an over-the-air JS update to the self-hosted Expo Updates server.
 *
 *   node scripts/publish-update.mjs
 *   MUSE_UPDATES_REMOTE=root@api.puwei-itech.com:/opt/muse-bot/updates \
 *     node scripts/publish-update.mjs
 *
 * What it does:
 *  1. `expo export` the production bundle with the same API base as the APK.
 *  2. Copy the Hermes bundle + assets into `updates/files/`.
 *  3. Write `updates/manifest-<runtimeVersion>.json` (the Expo Updates v1
 *     manifest, with `{origin}` placeholders the server fills in).
 *  4. Optionally rsync the whole `updates/` directory to the server.
 *
 * Native changes (new permissions, Kotlin, native libs) still require a full
 * APK build and a new `runtimeVersion`; this script is only for JS changes.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

const root = path.resolve(import.meta.dirname, '..');
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'https://api.puwei-itech.com';
const outDir = path.join(root, 'dist-update');
const updatesDir = process.env.UPDATES_OUT_DIR ?? path.join(root, 'updates');
const remote = process.env.MUSE_UPDATES_REMOTE?.trim();

const appConfig = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
const runtimeVersion = appConfig.runtimeVersion;
if (typeof runtimeVersion !== 'string' || !runtimeVersion.trim()) {
  throw new Error(
    'app.json needs an explicit string runtimeVersion (e.g. "native-v1") for self-hosted updates.',
  );
}

const CONTENT_TYPES = {
  hbc: 'application/javascript',
  js: 'application/javascript',
  json: 'application/json; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
};

function contentTypeFor(key, ext) {
  const suffix = (ext || path.extname(key).slice(1)).toLowerCase();
  return CONTENT_TYPES[suffix] ?? 'application/octet-stream';
}

console.log(`Exporting update bundle (runtime ${runtimeVersion}, API ${apiUrl})…`);
rmSync(outDir, { recursive: true, force: true });
// Spawning `npx.cmd` directly fails with EINVAL on Node 24/Windows, so run
// Expo's CLI entry with the current Node binary instead.
execFileSync(
  process.execPath,
  [require.resolve('expo/bin/cli'), 'export', '--platform', 'android', '--output-dir', outDir],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, EXPO_NO_DOTENV: '1', EXPO_PUBLIC_API_URL: apiUrl },
  },
);

const metadata = JSON.parse(readFileSync(path.join(outDir, 'metadata.json'), 'utf8'));
const android = metadata.fileMetadata?.android;
if (!android?.bundle) {
  throw new Error('expo export produced no android bundle');
}

const filesRoot = path.join(updatesDir, 'files');

/** Copies one exported file under files/ and returns its manifest key. */
function stage(relativePath) {
  const segments = String(relativePath).split(/[\\/]+/).filter(Boolean);
  const key = segments.join('/');
  const source = path.join(outDir, ...segments);
  const target = path.join(filesRoot, ...segments);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target);
  return key;
}

const bundleKey = stage(android.bundle);
const assets = (android.assets ?? []).map((asset) => {
  const key = stage(asset.path);
  return {
    key,
    contentType: contentTypeFor(key, asset.ext),
    ...(asset.ext ? { fileExtension: `.${asset.ext}` } : {}),
    url: `{origin}/updates/files/${key}`,
  };
});

const manifest = {
  id: randomUUID(),
  createdAt: new Date().toISOString(),
  runtimeVersion,
  launchAsset: {
    key: bundleKey,
    contentType: 'application/javascript',
    url: `{origin}/updates/files/${bundleKey}`,
  },
  assets,
  metadata: {},
  extra: {},
};

const manifestPath = path.join(updatesDir, `manifest-${runtimeVersion}.json`);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`\nStaged update ${manifest.id}`);
console.log(`  manifest: ${manifestPath}`);
console.log(`  bundle:   ${bundleKey}`);
console.log(`  assets:   ${assets.length}`);

if (remote) {
  console.log(`\nUploading to ${remote} …`);
  execFileSync('rsync', ['-az', '--chmod=D755,F644', `${updatesDir}/`, remote], {
    stdio: 'inherit',
  });
  console.log('Uploaded.');
} else {
  console.log('\nSet MUSE_UPDATES_REMOTE=user@host:/opt/muse-bot/updates to upload.');
  console.log('The server must mount that directory at MUSE_UPDATES_DIR (/app/updates).');
}
