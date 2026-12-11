import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertManifestKeysAreFileNames,
  buildUpdateManifest,
  manifestFileName,
} from './lib/updateManifest.mjs';

const base = {
  id: 'update-1',
  createdAt: '2026-12-11T00:00:00.000Z',
  runtimeVersion: 'native-v1',
  origin: '{origin}',
  bundle: { path: '_expo/static/js/android/index-abc123.hbc', ext: 'hbc' },
  assets: [
    { path: 'assets/0a328cd9c1afd0afe8e3b1ec5165b1b4', ext: 'png' },
    { path: 'assets/778ffc9fe8773a878e9c30a6304784de', ext: 'png' },
  ],
};

test('expo-updates requires bare filenames as keys', () => {
  const manifest = buildUpdateManifest(base);
  assert.equal(manifest.launchAsset.key, 'index-abc123.hbc');
  assert.equal(manifest.assets[0].key, '0a328cd9c1afd0afe8e3b1ec5165b1b4');
  assert.equal(manifestFileName('_expo/static/js/android/index-abc123.hbc'), 'index-abc123.hbc');
  assert.doesNotThrow(() => assertManifestKeysAreFileNames(manifest));
});

test('urls keep the full export path while keys stay flat', () => {
  const manifest = buildUpdateManifest(base);
  assert.equal(
    manifest.launchAsset.url,
    '{origin}/updates/files/_expo/static/js/android/index-abc123.hbc',
  );
  assert.equal(
    manifest.assets[0].url,
    '{origin}/updates/files/assets/0a328cd9c1afd0afe8e3b1ec5165b1b4',
  );
});

test('asset extensions and content types are preserved', () => {
  const manifest = buildUpdateManifest(base);
  assert.equal(manifest.assets[0].fileExtension, '.png');
  assert.equal(manifest.assets[0].contentType, 'image/png');
  assert.equal(manifest.launchAsset.contentType, 'application/javascript');
  assert.equal(manifest.runtimeVersion, 'native-v1');
  assert.equal(manifest.id, 'update-1');
});

test('windows separators are normalised in urls but never in keys', () => {
  const manifest = buildUpdateManifest({
    ...base,
    bundle: { path: '_expo\\static\\js\\android\\index-win.hbc', ext: 'hbc' },
    assets: [{ path: 'assets\\deadbeef', ext: 'jpg' }],
  });
  assert.equal(manifest.launchAsset.key, 'index-win.hbc');
  assert.equal(manifest.assets[0].key, 'deadbeef');
  assert.equal(
    manifest.launchAsset.url,
    '{origin}/updates/files/_expo/static/js/android/index-win.hbc',
  );
  assert.doesNotThrow(() => assertManifestKeysAreFileNames(manifest));
});

test('the guard rejects path separators in any key', () => {
  assert.throws(() =>
    assertManifestKeysAreFileNames({
      id: 'x',
      createdAt: '',
      runtimeVersion: 'native-v1',
      launchAsset: { key: '_expo/static/index.hbc', contentType: '', url: '' },
      assets: [],
      metadata: {},
      extra: {},
    }),
  );
});
