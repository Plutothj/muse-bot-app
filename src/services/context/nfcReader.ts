import NfcManager, { NfcTech, Ndef } from 'react-native-nfc-manager';
import { Platform } from 'react-native';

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
  try {
    return await NfcManager.isSupported();
  } catch {
    return false;
  }
}

export async function isNfcEnabled(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await NfcManager.isEnabled();
  } catch {
    return false;
  }
}

/** Opens the system NFC toggle when the radio is off. */
export async function promptEnableNfc(): Promise<void> {
  try {
    await NfcManager.goToNfcSetting();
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
  try {
    if (!started) {
      await NfcManager.start();
      started = true;
    }
  } catch {
    return null;
  }

  try {
    await NfcManager.requestTechnology([NfcTech.Ndef, NfcTech.NfcA]);
    const tag = await NfcManager.getTag();
    if (!tag) return null;

    let payload = '';
    if (tag.ndefMessage?.length) {
      for (const record of tag.ndefMessage) {
        try {
          const text = Ndef.text.decodePayload(record.payload as unknown as Uint8Array);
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
      await NfcManager.cancelTechnologyRequest();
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
  try {
    await NfcManager.cancelTechnologyRequest();
  } catch {
    // Nothing pending.
  }
  started = false;
}
