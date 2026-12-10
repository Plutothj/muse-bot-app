/**
 * Deep-link compatibility shim.
 *
 * Quick Settings tiles, home-screen widgets and notifications minted before the
 * chat route moved to `/` still carry `museapp://chat?...` or
 * `museapp://approval?id=...`. Expo Router has no `/chat` or `/approval` route
 * (the chat screen is `app/(drawer)/index.tsx` → `/`), so those URLs used to
 * land on +not-found. Rewrite them to the root chat and keep the query string
 * (`focus=composer`, `approval=...`).
 */
export function redirectSystemPath({
  path,
}: {
  path: string | null;
  initial: boolean;
}): string | null {
  if (!path) return null;
  try {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    const queryIndex = normalized.indexOf('?');
    const rawPathname = queryIndex >= 0 ? normalized.slice(0, queryIndex) : normalized;
    const query = queryIndex >= 0 ? normalized.slice(queryIndex + 1) : '';
    const pathname =
      rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') : rawPathname;

    if (pathname === '/chat' || pathname === '/approval' || pathname === '/index') {
      return query ? `/?${query}` : '/';
    }
    return path;
  } catch {
    // redirectSystemPath must never throw: a crash here kills the app at launch.
    return path;
  }
}
