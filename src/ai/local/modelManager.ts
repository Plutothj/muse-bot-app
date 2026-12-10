import { Directory, DownloadTask, File, Paths } from 'expo-file-system';
import * as Network from 'expo-network';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { createMMKV } from 'react-native-mmkv';

import {
  getDeviceComputeHealth,
  sha256FileNative,
  type DeviceComputeHealth,
} from '@/src/services/device/nativeAgent';
import {
  getModelSpec,
  LOCAL_MODEL_CATALOG,
  type LocalModelSpec,
  type ModelMirrorKey,
} from './modelCatalog';

export type InstalledModelRecord = {
  id: string;
  fileUri: string;
  sizeBytes: number;
  sha256?: string;
  installedAt: string;
  mirror: ModelMirrorKey | 'custom';
};

export type DownloadJobState = {
  status: 'downloading' | 'paused' | 'verifying' | 'error';
  bytesWritten: number;
  totalBytes: number;
  progress: number;
  speedBps: number;
  error?: string;
};

export type LocalPreprocessSettings = {
  enableNotificationPreprocess: boolean;
  enableShareOcrPreprocess: boolean;
  enableIdeaTriage: boolean;
  enableAutoTitle: boolean;
  enableSmartReply: boolean;
  enablePrivateLocalOnly: boolean;
};

type LocalModelStoreState = {
  mirror: ModelMirrorKey;
  wifiOnly: boolean;
  slmEnabled: boolean;
  embeddingEnabled: boolean;
  activeSlmId: string | null;
  activeEmbeddingId: string | null;
  installed: Record<string, InstalledModelRecord>;
  downloads: Record<string, DownloadJobState>;
  preprocess: LocalPreprocessSettings;
  health: DeviceComputeHealth | null;

  setMirror: (mirror: ModelMirrorKey) => void;
  setWifiOnly: (wifiOnly: boolean) => void;
  setSlmEnabled: (enabled: boolean) => void;
  setEmbeddingEnabled: (enabled: boolean) => void;
  setActiveSlm: (id: string | null) => void;
  setActiveEmbedding: (id: string | null) => void;
  setPreprocess: (patch: Partial<LocalPreprocessSettings>) => void;
  refreshHealth: () => Promise<DeviceComputeHealth | null>;
  refreshInstalled: () => Promise<void>;
  downloadModel: (modelId: string, customUrl?: string) => Promise<{ ok: boolean; message: string }>;
  pauseDownload: (modelId: string) => Promise<void>;
  resumeDownload: (modelId: string) => Promise<{ ok: boolean; message: string }>;
  cancelDownload: (modelId: string) => Promise<void>;
  deleteModel: (modelId: string) => Promise<void>;
};

let mmkvInstance: ReturnType<typeof createMMKV> | null = null;
function mmkv() {
  if (!mmkvInstance) {
    mmkvInstance = createMMKV({ id: 'muse-local-ai' });
  }
  return mmkvInstance;
}

const storage: StateStorage = {
  getItem: (name) => mmkv().getString(name) ?? null,
  setItem: (name, value) => mmkv().set(name, value),
  removeItem: (name) => {
    mmkv().remove(name);
  },
};

const activeTasks = new Map<string, DownloadTask>();

function modelsDirectory(): Directory {
  const dir = new Directory(Paths.document, 'muse-models');
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function modelFileFor(spec: LocalModelSpec): File {
  return new File(modelsDirectory(), spec.fileName);
}

function partFileFor(spec: LocalModelSpec): File {
  return new File(modelsDirectory(), `${spec.fileName}.part`);
}

export const useLocalModelStore = create<LocalModelStoreState>()(
  persist(
    (set, get) => ({
      mirror: 'modelscope',
      wifiOnly: true,
      slmEnabled: true,
      embeddingEnabled: true,
      activeSlmId: null,
      activeEmbeddingId: null,
      installed: {},
      downloads: {},
      preprocess: {
        enableNotificationPreprocess: true,
        enableShareOcrPreprocess: true,
        enableIdeaTriage: true,
        enableAutoTitle: true,
        enableSmartReply: true,
        enablePrivateLocalOnly: false,
      },
      health: null,

      setMirror: (mirror) => set({ mirror }),
      setWifiOnly: (wifiOnly) => set({ wifiOnly }),
      setSlmEnabled: (slmEnabled) => {
        set({ slmEnabled });
        if (!slmEnabled) {
          void import('./slmRuntime')
            .then((m) => m.releaseSlmOnly())
            .catch(() => undefined);
        }
      },
      setEmbeddingEnabled: (embeddingEnabled) => {
        set({ embeddingEnabled });
        if (!embeddingEnabled) {
          void import('./slmRuntime')
            .then((m) => m.releaseEmbeddingOnly())
            .catch(() => undefined);
        }
      },
      setActiveSlm: (id) => {
        const prev = get().activeSlmId;
        set({ activeSlmId: id, ...(id ? { slmEnabled: true } : { slmEnabled: false }) });
        if (prev !== id) {
          void import('./slmRuntime')
            .then((m) => m.releaseSlmOnly())
            .catch(() => undefined);
        }
      },
      setActiveEmbedding: (id) => {
        const prev = get().activeEmbeddingId;
        set({ activeEmbeddingId: id, ...(id ? { embeddingEnabled: true } : { embeddingEnabled: false }) });
        if (prev !== id) {
          void import('./slmRuntime')
            .then((m) => m.releaseEmbeddingOnly())
            .catch(() => undefined);
        }
      },
      setPreprocess: (patch) =>
        set((state) => ({ preprocess: { ...state.preprocess, ...patch } })),

      refreshHealth: async () => {
        if (Platform.OS === 'web') return null;
        const health = await getDeviceComputeHealth();
        set({ health });
        return health;
      },

      refreshInstalled: async () => {
        if (Platform.OS === 'web') return;
        try {
          const prev = get().installed;
          const next: Record<string, InstalledModelRecord> = {};
          for (const spec of LOCAL_MODEL_CATALOG) {
            const file = modelFileFor(spec);
            if (file.exists && (file.size ?? 0) >= spec.minValidBytes) {
              next[spec.id] = prev[spec.id] ?? {
                id: spec.id,
                fileUri: file.uri,
                sizeBytes: file.size ?? 0,
                installedAt: new Date().toISOString(),
                mirror: get().mirror,
              };
              next[spec.id] = {
                ...next[spec.id],
                fileUri: file.uri,
                sizeBytes: file.size ?? next[spec.id].sizeBytes,
              };
            }
          }
          const currentSlm = get().activeSlmId;
          const currentEmb = get().activeEmbeddingId;
          const fallbackSlm =
            currentSlm && next[currentSlm]
              ? currentSlm
              : get().slmEnabled
                ? (LOCAL_MODEL_CATALOG.find((m) => m.role === 'slm' && next[m.id])?.id ?? null)
                : null;
          const fallbackEmb =
            currentEmb && next[currentEmb]
              ? currentEmb
              : get().embeddingEnabled
                ? (LOCAL_MODEL_CATALOG.find((m) => m.role === 'embedding' && next[m.id])?.id ?? null)
                : null;
          set({ installed: next, activeSlmId: fallbackSlm, activeEmbeddingId: fallbackEmb });
        } catch (error) {
          console.warn('[local-ai] refreshInstalled failed', error);
        }
      },

      downloadModel: async (modelId, customUrl) => {
        if (Platform.OS === 'web') {
          return { ok: false, message: 'Web 预览不支持下载端侧 GGUF 模型' };
        }
        const spec = getModelSpec(modelId);
        if (!spec) return { ok: false, message: '未知模型配置' };

        if (activeTasks.has(modelId)) {
          return { ok: false, message: '该模型正在下载中' };
        }

        // 1. Wi-Fi guardrail (spec iron rule #1)
        if (get().wifiOnly) {
          const net = await Network.getNetworkStateAsync().catch(() => null);
          if (net && net.type !== Network.NetworkStateType.WIFI) {
            const message = '当前为移动网络，已开启「仅 Wi-Fi 下载」以防流量消耗。连上 Wi-Fi 后重试，或在下方关闭该限制。';
            set((state) => ({
              downloads: {
                ...state.downloads,
                [modelId]: {
                  status: 'error',
                  bytesWritten: 0,
                  totalBytes: spec.approxSizeMb * 1024 * 1024,
                  progress: 0,
                  speedBps: 0,
                  error: message,
                },
              },
            }));
            return { ok: false, message };
          }
        }

        // 2. Storage guardrail (require ~1.35x model size free)
        const health = await get().refreshHealth();
        const requiredMb = Math.round(spec.approxSizeMb * 1.35);
        if (health && health.freeStorageMb > 0 && health.freeStorageMb < requiredMb) {
          const message = `本机剩余存储约 ${health.freeStorageMb} MB，安装 ${spec.shortName} 至少需要 ${requiredMb} MB 空闲空间。`;
          set((state) => ({
            downloads: {
              ...state.downloads,
              [modelId]: {
                status: 'error',
                bytesWritten: 0,
                totalBytes: spec.approxSizeMb * 1024 * 1024,
                progress: 0,
                speedBps: 0,
                error: message,
              },
            },
          }));
          return { ok: false, message };
        }

        const mirror = get().mirror;
        const url = customUrl?.trim() || spec.urls[mirror];
        const finalFile = modelFileFor(spec);
        const partFile = partFileFor(spec);
        if (partFile.exists) {
          try {
            partFile.delete();
          } catch {
            // Ignore cleanup failure.
          }
        }

        let lastTickAt = Date.now();
        let lastBytes = 0;

        set((state) => ({
          downloads: {
            ...state.downloads,
            [modelId]: {
              status: 'downloading',
              bytesWritten: 0,
              totalBytes: spec.approxSizeMb * 1024 * 1024,
              progress: 0,
              speedBps: 0,
            },
          },
        }));

        const task = new DownloadTask(url, partFile, {
          onProgress: (data) => {
            const now = Date.now();
            const dt = (now - lastTickAt) / 1000;
            // Throttle store writes to ~3 Hz so UI stays 60fps.
            if (dt < 0.3 && data.bytesWritten < data.totalBytes) return;
            const speedBps = dt > 0 ? Math.max(0, (data.bytesWritten - lastBytes) / dt) : 0;
            lastTickAt = now;
            lastBytes = data.bytesWritten;
            const total =
              data.totalBytes > 0 ? data.totalBytes : spec.approxSizeMb * 1024 * 1024;
            const progress = Math.min(1, Math.max(0, data.bytesWritten / total));
            set((state) => ({
              downloads: {
                ...state.downloads,
                [modelId]: {
                  status: 'downloading',
                  bytesWritten: data.bytesWritten,
                  totalBytes: total,
                  progress,
                  speedBps,
                },
              },
            }));
          },
        });

        activeTasks.set(modelId, task);

        try {
          const downloaded = await task.downloadAsync();
          if (!downloaded) {
            // Paused cleanly by user.
            return { ok: false, message: '已暂停下载' };
          }

          return await finalizeDownloadedModel({
            modelId,
            spec,
            partFile,
            finalFile,
            mirror: customUrl ? 'custom' : mirror,
            set,
            get,
          });
        } catch (error) {
          const msg = error instanceof Error ? error.message : '下载失败，请尝试切换下载镜像源';
          if (activeTasks.get(modelId) === task) activeTasks.delete(modelId);
          set((state) => ({
            downloads: {
              ...state.downloads,
              [modelId]: {
                ...(state.downloads[modelId] ?? {
                  bytesWritten: 0,
                  totalBytes: spec.approxSizeMb * 1024 * 1024,
                  progress: 0,
                  speedBps: 0,
                }),
                status: 'error',
                error: msg,
              },
            },
          }));
          return { ok: false, message: msg };
        }
      },

      pauseDownload: async (modelId) => {
        const task = activeTasks.get(modelId);
        if (!task) return;
        try {
          await task.pauseAsync();
          set((state) => ({
            downloads: {
              ...state.downloads,
              [modelId]: {
                ...(state.downloads[modelId] ?? {
                  bytesWritten: 0,
                  totalBytes: 1,
                  progress: 0,
                  speedBps: 0,
                }),
                status: 'paused',
                speedBps: 0,
              },
            },
          }));
        } catch {
          // Non-fatal.
        }
      },

      resumeDownload: async (modelId) => {
        const spec = getModelSpec(modelId);
        const task = activeTasks.get(modelId);
        if (!spec || !task) {
          return get().downloadModel(modelId);
        }
        set((state) => ({
          downloads: {
            ...state.downloads,
            [modelId]: {
              ...(state.downloads[modelId] ?? {
                bytesWritten: 0,
                totalBytes: spec.approxSizeMb * 1024 * 1024,
                progress: 0,
                speedBps: 0,
              }),
              status: 'downloading',
              error: undefined,
            },
          },
        }));
        try {
          const downloaded = await task.resumeAsync();
          if (!downloaded) return { ok: false, message: '已暂停下载' };
          return await finalizeDownloadedModel({
            modelId,
            spec,
            partFile: partFileFor(spec),
            finalFile: modelFileFor(spec),
            mirror: get().mirror,
            set,
            get,
          });
        } catch (error) {
          activeTasks.delete(modelId);
          const msg = error instanceof Error ? error.message : '恢复下载失败';
          set((state) => ({
            downloads: {
              ...state.downloads,
              [modelId]: {
                ...(state.downloads[modelId] ?? {
                  bytesWritten: 0,
                  totalBytes: spec.approxSizeMb * 1024 * 1024,
                  progress: 0,
                  speedBps: 0,
                }),
                status: 'error',
                error: msg,
              },
            },
          }));
          return { ok: false, message: msg };
        }
      },

      cancelDownload: async (modelId) => {
        const task = activeTasks.get(modelId);
        if (task) {
          try {
            task.cancel();
            task.release();
          } catch {
            // Non-fatal.
          }
          activeTasks.delete(modelId);
        }
        const spec = getModelSpec(modelId);
        if (spec) {
          const partFile = partFileFor(spec);
          if (partFile.exists) {
            try {
              partFile.delete();
            } catch {
              // Non-fatal.
            }
          }
        }
        set((state) => {
          const next = { ...state.downloads };
          delete next[modelId];
          return { downloads: next };
        });
      },

      deleteModel: async (modelId) => {
        await get().cancelDownload(modelId);
        // Release active native context if this model was loaded.
        try {
          const { releaseLocalRuntime } = await import('./slmRuntime');
          await releaseLocalRuntime();
        } catch {
          // Non-fatal.
        }
        const spec = getModelSpec(modelId);
        if (spec && Platform.OS !== 'web') {
          const file = modelFileFor(spec);
          if (file.exists) {
            try {
              file.delete();
            } catch {
              // Non-fatal.
            }
          }
        }
        set((state) => {
          const nextInstalled = { ...state.installed };
          delete nextInstalled[modelId];
          return {
            installed: nextInstalled,
            activeSlmId:
              state.activeSlmId === modelId
                ? (LOCAL_MODEL_CATALOG.find((m) => m.role === 'slm' && nextInstalled[m.id])?.id ??
                  null)
                : state.activeSlmId,
            activeEmbeddingId:
              state.activeEmbeddingId === modelId
                ? (LOCAL_MODEL_CATALOG.find(
                    (m) => m.role === 'embedding' && nextInstalled[m.id],
                  )?.id ?? null)
                : state.activeEmbeddingId,
          };
        });
      },
    }),
    {
      name: 'muse-local-model-store',
      storage: createJSONStorage(() => storage),
      partialize: (state) => ({
        mirror: state.mirror,
        wifiOnly: state.wifiOnly,
        activeSlmId: state.activeSlmId,
        activeEmbeddingId: state.activeEmbeddingId,
        installed: state.installed,
        preprocess: state.preprocess,
      }),
    },
  ),
);

async function finalizeDownloadedModel(input: {
  modelId: string;
  spec: LocalModelSpec;
  partFile: File;
  finalFile: File;
  mirror: ModelMirrorKey | 'custom';
  set: (partial: Partial<LocalModelStoreState> | ((s: LocalModelStoreState) => Partial<LocalModelStoreState>)) => void;
  get: () => LocalModelStoreState;
}): Promise<{ ok: boolean; message: string }> {
  const { modelId, spec, partFile, finalFile, mirror, set, get } = input;
  activeTasks.delete(modelId);

  set((state) => ({
    downloads: {
      ...state.downloads,
      [modelId]: {
        ...(state.downloads[modelId] ?? {
          bytesWritten: partFile.size ?? 0,
          totalBytes: partFile.size ?? 1,
          progress: 1,
          speedBps: 0,
        }),
        status: 'verifying',
        progress: 1,
        speedBps: 0,
      },
    },
  }));

  const actualBytes = partFile.size ?? 0;
  if (actualBytes < spec.minValidBytes) {
    try {
      partFile.delete();
    } catch {
      // Non-fatal.
    }
    const msg = `下载文件异常（仅 ${(actualBytes / (1024 * 1024)).toFixed(1)} MB），可能被镜像限流或网络中断，请切换镜像重试。`;
    set((state) => ({
      downloads: {
        ...state.downloads,
        [modelId]: {
          status: 'error',
          bytesWritten: actualBytes,
          totalBytes: spec.approxSizeMb * 1024 * 1024,
          progress: 0,
          speedBps: 0,
          error: msg,
        },
      },
    }));
    return { ok: false, message: msg };
  }

  // Native streaming SHA-256 verification (no JS heap spike).
  const hashResult = await sha256FileNative(partFile.uri);

  if (finalFile.exists) {
    try {
      finalFile.delete();
    } catch {
      // Non-fatal.
    }
  }
  partFile.moveSync(finalFile);

  const record: InstalledModelRecord = {
    id: modelId,
    fileUri: finalFile.uri,
    sizeBytes: hashResult.sizeBytes ?? actualBytes,
    sha256: hashResult.ok ? hashResult.sha256 : undefined,
    installedAt: new Date().toISOString(),
    mirror,
  };

  set((state) => {
    const nextDownloads = { ...state.downloads };
    delete nextDownloads[modelId];
    return {
      downloads: nextDownloads,
      installed: { ...state.installed, [modelId]: record },
      activeSlmId:
        spec.role === 'slm'
          ? state.activeSlmId && state.installed[state.activeSlmId]
            ? state.activeSlmId
            : modelId
          : state.activeSlmId,
      slmEnabled: spec.role === 'slm' ? true : state.slmEnabled,
      activeEmbeddingId:
        spec.role === 'embedding'
          ? state.activeEmbeddingId && state.installed[state.activeEmbeddingId]
            ? state.activeEmbeddingId
            : modelId
          : state.activeEmbeddingId,
      embeddingEnabled: spec.role === 'embedding' ? true : state.embeddingEnabled,
    };
  });

  await get().refreshHealth();
  return {
    ok: true,
    message: `${spec.shortName} 安装完成${record.sha256 ? `（SHA-256: ${record.sha256.slice(0, 12)}…）` : ''}`,
  };
}
