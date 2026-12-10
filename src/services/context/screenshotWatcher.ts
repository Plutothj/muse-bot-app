import {
  Asset,
  AssetField,
  MediaType,
  Query,
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-media-library';
import { Platform } from 'react-native';

/**
 * Media-library awareness.
 *
 * The spec asks for "recent screenshots" awareness so Muse can offer to act on a
 * screenshot the moment it is taken. Three constraints shaped this:
 *
 *  - It is opt-in and read-only: nothing is uploaded, and only the newest
 *    screenshot's existence and timestamp leave this module.
 *  - Android has no "screenshot taken" broadcast an app may observe, so the
 *    check runs on app-foreground transitions (and the 识屏 tile) rather than a
 *    background poll. A 20s timer was the first implementation and it is pure
 *    battery burn for a feature the user almost always triggers by switching
 *    back to Muse.
 *  - Callers may still opt into a slow poll (`pollIntervalMs`) for split-screen
 *    use; the default is a single check per start.
 */
export type RecentScreenshot = {
  uri: string;
  createdAt: number;
};

let lastSeenTimestamp = 0;

export async function hasMediaPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const current = await getPermissionsAsync();
    return current.granted;
  } catch {
    return false;
  }
}

export async function requestMediaPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const result = await requestPermissionsAsync();
    return result.granted;
  } catch {
    return false;
  }
}

/**
 * Newest screenshot newer than `after`, or null.
 *
 * Filename is the only portable signal (Android names them `Screenshot_*.png`);
 * iOS additionally exposes a screenshot media subtype, checked as a fallback.
 * The query asks the store to sort by creation time so this does not have to
 * scan the whole library.
 */
export async function findLatestScreenshot(after = 0): Promise<RecentScreenshot | null> {
  if (Platform.OS === 'web') return null;
  try {
    const metadata = await new Query()
      .eq(AssetField.MEDIA_TYPE, MediaType.IMAGE)
      .orderBy({ key: AssetField.CREATION_TIME, ascending: false })
      .limit(30)
      .exeForMetadata();

    for (const item of metadata) {
      const createdAt = item.creationTime ?? 0;
      if (createdAt <= after) break;
      const filename = item.filename ?? '';
      const subtypeScreenshot =
        (item.mediaSubtypes ?? []).some((subtype) => /screenshot/i.test(String(subtype))) ?? false;
      if (!/screenshot/i.test(filename) && !subtypeScreenshot) continue;

      const uri = await new Asset(item.id).getUri();
      return { uri, createdAt };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Foreground watcher for new screenshots.
 *
 * Returns a stop function. The caller pairs this with the app-state listener so
 * it stops when the app backgrounds.
 */
export function watchScreenshots(
  onScreenshot: (shot: RecentScreenshot) => void,
  options: { pollIntervalMs?: number } = {},
): () => void {
  if (Platform.OS === 'web') return () => undefined;

  let cancelled = false;

  const tick = async () => {
    if (cancelled) return;
    if (!(await hasMediaPermission())) return;
    const shot = await findLatestScreenshot(lastSeenTimestamp);
    if (!shot || cancelled) return;
    lastSeenTimestamp = shot.createdAt;
    onScreenshot(shot);
  };

  // Default: one check per start. The caller restarts this on every foreground
  // transition, which is when a screenshot taken elsewhere is actually waiting.
  void tick();
  const interval = options.pollIntervalMs ?? 0;
  const timer = interval > 0 ? setInterval(tick, interval) : null;
  return () => {
    cancelled = true;
    if (timer) clearInterval(timer);
  };
}

/** Seeds the cursor so the first poll does not fire for a months-old screenshot. */
export async function primeScreenshotCursor(): Promise<void> {
  const latest = await findLatestScreenshot(0);
  lastSeenTimestamp = latest?.createdAt ?? Date.now();
}
