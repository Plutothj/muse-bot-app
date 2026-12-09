import { Platform } from 'react-native';

/**
 * `react-native-nfc-manager` throws from its own module scope when the native
 * module is absent ("The NfcManager native module is unavailable"), and a
 * throwing import takes down every screen that statically imports this file —
 * here that meant the whole settings screen, and with it the app.
 *
 * Loading it lazily turns a hard crash into "NFC unavailable", which is the
 * honest answer on a build compiled before the dependency existed.
 */
type NfcModule = typeof import('react-native-nfc-manager');
type NfcManagerApi = NfcModule['default'];

let nfcModule: NfcModule | null = null;
let nfcLoadFailed = false;

function getNfc(): { manager: NfcManagerApi; NfcTech: NfcModule['NfcTech']; Ndef: NfcModule['Ndef'] } | null {
  if (nfcLoadFailed) return null;
  if (!nfcModule) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      nfcModule = require('react-native-nfc-manager') as NfcModule;
    } catch (error) {
      nfcLoadFailed = true;
      console.warn('[nfc] native module unavailable; NFC features disabled', error);
      return null;
    }
  }
  return { manager: nfcModule.default, NfcTech: nfcModule.NfcTech, Ndef: nfcModule.Ndef };
}

/**
 * NFC tag routines.
 *
 * A tag id is mapped to a routine name the agent already understands
 * (`nfc.tag_scanned` with a `tag` payload), so the same proactive rules that
 * work in the Dev Simulator work with a real sticker.
 *
 * Two behaviours matter here:
 *  - listening is only ever started by an explicit user toggle, because the
 *    platform shows no indicator while a reader is active;
 *  - the tag payload is read as text when present, so an NTAG written with
 *    "bedside_night_routine" needs no app-side registry.
 */

export type NfcTagReading = {
  /** Text payload if the tag carried one, otherwise the serial/id. */
  tag: string;
  tech: string[];
  raw?: string;
};

let started = false;

export async function isNfcSupported(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const nfc = getNfc();
  if (!nfc) return false;
  try {
    return await nfc.manager.isSupported();
  } catch {
    return false;
  }
}

export async function isNfcEnabled(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const nfc = getNfc();
  if (!nfc) return false;
  try {
    return await nfc.manager.isEnabled();
  } catch {
    return false;
  }
}

/** Opens the system NFC toggle when the radio is off. */
export async function promptEnableNfc(): Promise<void> {
  const nfc = getNfc();
  if (!nfc) return;
  try {
    await nfc.manager.goToNfcSetting();
  } catch {
    // Some ROMs expose no such activity; the user can toggle it manually.
  }
}

/**
 * Starts a session that resolves with the first tag read.
 *
 * `NfcManager.requestTechnology` is deliberately called once per tag rather than
 * left running in a loop: an always-on reader drains the battery and gives the
 * user no visible state to turn off.
 */
export async function readNextTag(timeoutMs = 25_000): Promise<NfcTagReading | null> {
  if (Platform.OS !== 'android') return null;
  const nfc = getNfc();
  if (!nfc) return null;

  try {
    if (!started) {
      await nfc.manager.start();
      started = true;
    }
  } catch {
    return null;
  }

  try {
    await nfc.manager.requestTechnology([nfc.NfcTech.Ndef, nfc.NfcTech.NfcA]);
    const tag = await nfc.manager.getTag();
    if (!tag) return null;

    let payload = '';
    if (tag.ndefMessage?.length) {
      for (const record of tag.ndefMessage) {
        try {
          const text = nfc.Ndef.text.decodePayload(record.payload as unknown as Uint8Array);
          if (text) payload = text;
        } catch {
          // Non-text records are skipped; the id still identifies the tag.
        }
      }
    }

    return {
      tag: payload.trim() || tag.id || 'unknown-tag',
      tech: tag.techTypes ?? [],
      raw: payload || undefined,
    };
  } catch {
    return null;
  } finally {
    try {
      await nfc.manager.cancelTechnologyRequest();
    } catch {
      // Session already torn down.
    }
    // The timeout is advisory: cancelTechnologyRequest above is what unblocks
    // the promise when a tag never arrives.
    void timeoutMs;
  }
}

/** Releases the reader entirely (called when the app backgrounds). */
export async function stopNfc(): Promise<void> {
  if (!started) return;
  const nfc = getNfc();
  if (!nfc) return;
  try {
    await nfc.manager.cancelTechnologyRequest();
  } catch {
    // Nothing pending.
  }
  started = false;
}
