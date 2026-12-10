import { useShareIntent } from 'expo-share-intent';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { localAIEngine, type IdeaTriageResult } from '@/src/ai/local/localAIEngine';
import { useLocalModelStore } from '@/src/ai/local/modelManager';
import { redactPII } from '@/src/ai/local/piiRedaction';
import { recordLocalShareSummary } from '@/src/services/context/SensorHub';
import { recognizeTextFromUri } from '@/src/services/device/nativeAgent';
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
 * Shared images get a local ML Kit OCR pass first. The OCR text is a *sidecar*,
 * not a replacement for the image: text-heavy screenshots (receipts, tickets)
 * can be sent as compact text, while charts, photos and UI screenshots keep the
 * original image for multimodal understanding. The chat composer exposes the
 * switch; nothing is uploaded until the user sends.
 *
 * Also emits `input.screenshot_shared` as a context event so the proactive engine
 * and the memory extractor can see that the user fed something in.
 */

export type SharedFile = {
  uri: string;
  name: string;
  mimeType?: string;
  kind: 'image' | 'file';
};

export type SharedIntake = {
  analysis: SharedAnalysis;
  text: string;
  fileUris: string[];
  files: SharedFile[];
  /** Local OCR result for an image share; never sent unless the route is `text`. */
  ocrText?: string;
  /** Which channel the composer should send by default. */
  route?: 'text' | 'image';
  /** Stable id so the chat does not double-insert the same share. */
  intakeId: string;
};

/** OCR longer than this is truncated before it enters the chat prompt. */
const MAX_OCR_PROMPT_CHARS = 8_000;
/** A stalled OCR call must not hold the share intake hostage. */
const OCR_TIMEOUT_MS = 6_000;
/** Below this, OCR is too sparse to be more useful than the image itself. */
const OCR_TEXT_DENSE_MIN_CHARS = 40;
/** Kinds whose screenshots are text-heavy even when the OCR string is short. */
const TEXT_DENSE_KINDS = new Set(['receipt', 'ticket', 'flight', 'document']);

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
  const rawFiles = shareIntent.files ?? [];
  const files: SharedFile[] = rawFiles
    .map((file, index): SharedFile | null => {
      const uri = (file.path ?? file.contentUri ?? '').trim();
      if (!uri) return null;
      const mimeType = file.mimeType ?? '';
      const name = file.fileName ?? (mimeType.startsWith('image/') ? `图片 ${index + 1}` : `文件 ${index + 1}`);
      return {
        uri,
        name,
        mimeType: mimeType || undefined,
        kind: mimeType.startsWith('image/') ? 'image' : 'file',
      };
    })
    .filter((file): file is SharedFile => file !== null);
  const firstFile = rawFiles[0];
  const text = (shareIntent.text ?? shareIntent.webUrl ?? '').trim();
  if (!text && files.length === 0) return null;

  const analysis = analyzeShared({
    text,
    fileName: firstFile?.fileName,
    mimeType: firstFile?.mimeType,
    type: shareIntent.type,
  });

  return {
    analysis,
    text,
    fileUris: files.map((file) => file.uri),
    files,
    // Filename + type + text hash keeps repeated shares idempotent without
    // pulling in a crypto dependency.
    intakeId: `share-${Date.now()}-${(text + (firstFile?.fileName ?? '')).slice(0, 24).replace(/\W/g, '')}`,
  };
}

/**
 * Runs local OCR on the first shared image and reclassifies the intake.
 *
 * The route is a default, not a verdict: `text` means the OCR text is compact
 * and complete enough to send instead of the image, `image` means the visual
 * content matters (chart, photo, UI) and the original should go to the
 * multimodal model. The composer can flip either way.
 */
export async function enrichIntakeWithOcr(intake: SharedIntake): Promise<SharedIntake> {
  const image = intake.files.find((file) => file.kind === 'image');
  if (!image) return intake;

  const ocr = await Promise.race([
    recognizeTextFromUri(image.uri),
    new Promise<{ ok: false; message: string }>((resolve) => {
      setTimeout(() => resolve({ ok: false, message: '本地 OCR 超时' }), OCR_TIMEOUT_MS);
    }),
  ]);
  const text = 'text' in ocr ? (ocr.text ?? '').trim() : '';
  if (!ocr.ok || !text) return intake;

  // Reclassify with the OCR text: an image that arrived as `image` may actually
  // be a receipt, boarding pass or delivery notice.
  let analysis = analyzeShared({
    text,
    fileName: image.name,
    mimeType: image.mimeType,
    type: 'media',
  });

  // If deterministic patterns didn't specialize the image and the user enabled
  // local OCR preprocessing with an installed SLM, run fast local triage.
  if (
    (analysis.kind === 'image' || analysis.kind === 'text') &&
    useLocalModelStore.getState().preprocess.enableShareOcrPreprocess
  ) {
    try {
      const gate = await localAIEngine.canRunLocalSLM();
      if (gate.ok) {
        const triaged = await localAIEngine.runStructuredTask<IdeaTriageResult>(
          'idea_triage',
          text.slice(0, 600),
          {
            preferLocal: true,
            allowCloudFallback: false,
            timeoutMs: 4_500,
            triggerSource: '分享截图归类',
          },
        );
        if (triaged.engine === 'slm' && triaged.data?.title) {
          analysis = {
            ...analysis,
            label: triaged.data.title,
            suggestedPrompt: `帮我处理截图里的「${triaged.data.title}」${
              triaged.data.dueHint ? `（时间：${triaged.data.dueHint}）` : ''
            }`,
          };
        }
      }
    } catch {
      // Keep deterministic analysis on any failure.
    }
  }
  const route: 'text' | 'image' =
    text.length >= OCR_TEXT_DENSE_MIN_CHARS || TEXT_DENSE_KINDS.has(analysis.kind)
      ? 'text'
      : 'image';

  return {
    ...intake,
    analysis,
    ocrText: text.slice(0, MAX_OCR_PROMPT_CHARS),
    route,
  };
}

export { OCR_TEXT_DENSE_MIN_CHARS, MAX_OCR_PROMPT_CHARS };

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
  /** Newest share wins if two arrive while the first OCR is still running. */
  const latestIntakeId = useRef<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web' || !isReady || !hasShareIntent) return;

    const intake = buildIntake(shareIntent as never);
    if (!intake) {
      resetShareIntent();
      return;
    }
    if (handled.current === intake.intakeId) return;
    handled.current = intake.intakeId;
    latestIntakeId.current = intake.intakeId;

    // OCR is local and may take a second on a large screenshot. Let the share
    // intent stay pending until it returns; if a newer share arrives meanwhile,
    // its id wins and this result is dropped.
    void enrichIntakeWithOcr(intake).then((enriched) => {
      if (latestIntakeId.current !== enriched.intakeId) return;

      const rawSummary = (enriched.ocrText || enriched.text || enriched.analysis.label).trim();
      if (rawSummary) {
        recordLocalShareSummary({
          kind: enriched.analysis.kind,
          label: enriched.analysis.label,
          summary: rawSummary,
        });
      }

      // Semantic event: the cloud gate decides what to do with it, and the memory
      // extractor can learn that this kind of share matters to the user.
      useContextStore.getState().simulateScenario({
        id: 'share-intake',
        label: `分享：${enriched.analysis.label}`,
        group: '隐形入口',
        eventType: 'input.screenshot_shared',
        payload: {
          kind: enriched.analysis.kind,
          label: redactPII(enriched.analysis.label),
          summary: rawSummary ? redactPII(rawSummary).slice(0, 140) : undefined,
          entities: enriched.analysis.entities,
          hasFiles: enriched.fileUris.length > 0,
          hasOcr: Boolean(enriched.ocrText),
          ocrChars: enriched.ocrText?.length ?? 0,
          route: enriched.route ?? 'image',
        },
        snapshotDelta: {},
      });

      emitSharedIntake(enriched);
      resetShareIntent();
    });
  }, [hasShareIntent, shareIntent, isReady, resetShareIntent]);
}
