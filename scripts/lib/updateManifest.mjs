/**
 * Builds an Expo Updates (protocol v1) manifest for the self-hosted server.
 *
 * `expo-updates` stores each asset under `<key><fileExtension>` inside the
 * updates directory, so a key must be a bare filename — path separators are
 * rejected at runtime with "not a valid filename". The URL, however, may point
 * at any path served by `/updates/files/*`.
 *
 * Plain ESM (no TypeScript) so `node --test` can import it directly.
 */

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

function normalizePath(relativePath) {
  return String(relativePath)
    .split(/[\\/]+/)
    .filter(Boolean)
    .join('/');
}

/** @param {string} relativePath */
export function manifestFileName(relativePath) {
  const segments = normalizePath(relativePath).split('/');
  return segments[segments.length - 1];
}

function extensionsOf(asset) {
  const fromName = manifestFileName(asset.path).split('.').slice(1);
  return [...fromName, ...(asset.ext ? [asset.ext] : [])].filter(Boolean);
}

function contentTypeFor(asset) {
  const candidates = extensionsOf(asset);
  for (const extension of [...candidates].reverse()) {
    const type = CONTENT_TYPES[extension.toLowerCase()];
    if (type) return type;
  }
  return 'application/octet-stream';
}

function fileUrl(origin, relativePath) {
  return `${origin.replace(/\/+$/, '')}/updates/files/${normalizePath(relativePath)}`;
}

/**
 * @param {{
 *   id: string;
 *   createdAt: string;
 *   runtimeVersion: string;
 *   origin: string;
 *   bundle: { path: string; ext?: string };
 *   assets: ReadonlyArray<{ path: string; ext?: string }>;
 * }} input
 */
export function buildUpdateManifest(input) {
  const launchKey = manifestFileName(input.bundle.path);
  if (!launchKey) {
    throw new Error('update bundle path is empty');
  }

  const assets = input.assets.map((asset) => {
    const key = manifestFileName(asset.path);
    if (!key) {
      throw new Error(`asset path is empty: ${asset.path}`);
    }
    const extension = extensionsOf(asset)[0];
    return {
      key,
      contentType: contentTypeFor(asset),
      ...(extension ? { fileExtension: `.${extension}` } : {}),
      url: fileUrl(input.origin, asset.path),
    };
  });

  return {
    id: input.id,
    createdAt: input.createdAt,
    runtimeVersion: input.runtimeVersion,
    launchAsset: {
      key: launchKey,
      contentType: contentTypeFor(input.bundle),
      url: fileUrl(input.origin, input.bundle.path),
    },
    assets,
    metadata: {},
    extra: {},
  };
}

/** @param {ReturnType<typeof buildUpdateManifest>} manifest */
export function assertManifestKeysAreFileNames(manifest) {
  const keys = [manifest.launchAsset.key, ...manifest.assets.map((asset) => asset.key)];
  const invalid = keys.filter((key) => key.includes('/') || key.includes('\\'));
  if (invalid.length > 0) {
    throw new Error(`manifest keys must be bare filenames: ${invalid.join(', ')}`);
  }
}
