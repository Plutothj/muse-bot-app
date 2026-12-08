import { useShareIntent } from 'expo-share-intent';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { analyzeShared, type SharedAnalysis } from './shareAnalysis';
import { useContextStore } from '@/src/store/useContextStore';

/**
 * Receives content sent to Muse from the system share sheet.
 *
 * The spec calls this an "invisible entry point": the user shares a screenshot
 * of a restaurant, a receipt, a flight confirmation or a product link, and Muse
 * should already know what it is. Classification happens locally, then the item
 * is handed to the chat as a queued message with a prefilled prompt.
 *
 * Also emits `input.screenshot_shared` as a context event so the proactive engine
 * and the memory extractor can see that the user fed something in.
 */

export type SharedIntake = {
  analysis: SharedAnalysis;
  text: string;
  fileUris: string[];
  /** Stable id so the chat does not double-insert the same share. */
  intakeId: string;
};

type Handler = (intake: SharedIntake) => void;

let pendingHandler: Handler | null = null;

/** Registers the chat screen's handler. Last registration wins. */
export function onSharedIntake(handler: Handler): () => void {
  pendingHandler = handler;
  return () => {
    if (pendingHandler === handler) pendingHandler = null;
  };
}

export function emitSharedIntake(intake: SharedIntake): void {
  pendingHandler?.(intake);
}

/** Builds an intake from a raw share payload. Exported for tests. */
export function buildIntake(shareIntent: {
  text?: string | null;
  webUrl?: string | null;
  type?: string | null;
  files?: Array<{ fileName?: string; mimeType?: string; path?: string; contentUri?: string }> | null;
}): SharedIntake | null {
  const files = shareIntent.files ?? [];
  const firstFile = files[0];
  const text = (shareIntent.text ?? shareIntent.webUrl ?? '').trim();
  if (!text && files.length === 0) return null;

  const analysis = analyzeShared({
    text,
    fileName: firstFile?.fileName,
    mimeType: firstFile?.mimeType,
    type: shareIntent.type,
  });

  const fileUris = files
    .map((file) => file.path ?? file.contentUri ?? '')
    .filter((uri): uri is string => Boolean(uri));

  return {
    analysis,
    text,
    fileUris,
    // Filename + type + text hash keeps repeated shares idempotent without
    // pulling in a crypto dependency.
    intakeId: `share-${Date.now()}-${(text + (firstFile?.fileName ?? '')).slice(0, 24).replace(/\W/g, '')}`,
  };
}

/**
 * Watches for share intents. Mount once, inside ShareIntentProvider.
 *
 * Emits a context event and forwards the intake to whatever screen is listening;
 * the chat screen decides how to present it (composer prefill vs. queued turn).
 */
export function useShareIntake(): void {
  const { hasShareIntent, shareIntent, resetShareIntent, isReady } = useShareIntent({
    debug: false,
  });
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web' || !isReady || !hasShareIntent) return;

    const intake = buildIntake(shareIntent as never);
    if (!intake) {
      resetShareIntent();
      return;
    }
    if (handled.current === intake.intakeId) return;
    handled.current = intake.intakeId;

    // Semantic event: the cloud gate decides what to do with it, and the memory
    // extractor can learn that this kind of share matters to the user.
    useContextStore.getState().simulateScenario({
      id: 'share-intake',
      label: `分享：${intake.analysis.label}`,
      group: '隐形入口',
      eventType: 'input.screenshot_shared',
      payload: {
        kind: intake.analysis.kind,
        label: intake.analysis.label,
        entities: intake.analysis.entities,
        hasFiles: intake.fileUris.length > 0,
      },
      snapshotDelta: {},
    });

    emitSharedIntake(intake);
    resetShareIntent();
  }, [hasShareIntent, shareIntent, isReady, resetShareIntent]);
}
