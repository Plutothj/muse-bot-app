import * as Haptics from 'expo-haptics';
import {
  CheckCircle2,
  Cpu,
  Download,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';

import {
  localAIEngine,
  type LocalTaskKind,
} from '@/src/ai/local/localAIEngine';
import {
  getModelSpec,
  LOCAL_MODEL_CATALOG,
  MODEL_MIRRORS,
  type LocalModelSpec,
} from '@/src/ai/local/modelCatalog';
import { useLocalModelStore } from '@/src/ai/local/modelManager';
import {
  useLocalAITelemetry,
  type LocalRunLogEntry,
  type LocalRuntimeStatus,
} from '@/src/ai/local/runtimeTelemetry';
import { isLlamaNativeLinked } from '@/src/ai/local/slmRuntime';
import {
  ListRow,
  ProgressBar,
  Segmented,
  SpecPage,
  SpecSwitch,
  StatusDot,
  SurfaceBlock,
  TextButton,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { showToast } from '@/src/services/toast';
import { Typography } from '@/src/theme/tokens';

/**
 * 端侧隐私 AI 中心 (`/settings/local-ai`)
 *
 * Manages on-device GGUF preprocessing models (Qwen3 0.6B / 1.7B + BGE-Small-ZH):
 *  - Device compute health (RAM, battery temp, free storage, llama.rn status)
 *  - Mirror selector (ModelScope / HF-Mirror / HuggingFace) & Wi-Fi-only guard
 *  - Resumable download progress, streaming SHA-256 verification, delete & activate
 *  - Local preprocessing pipeline switches
 *  - Live on-device sandbox to test extraction/triage/title/smart-reply locally
 */

const SAMPLE_TASKS: Array<{
  key: LocalTaskKind;
  label: string;
  sample: string;
}> = [
  {
    key: 'notification_extract',
    label: '通知提取',
    sample: '【顺丰速运】您的包裹已放入东门丰巢柜，取件码 847291，请尽快领取。',
  },
  {
    key: 'idea_triage',
    label: '灵感归类',
    sample: '下周三前记得给爸妈买一台臂式血压计，顺便查下医保能不能报销',
  },
  {
    key: 'chat_title',
    label: '对话命名',
    sample: '帮我规划下周末带家人去杭州两日游的行程和酒店预算',
  },
  {
    key: 'smart_reply',
    label: '快捷回复',
    sample: '老王：明天上午十点的项目评审改到 302 会议室了，你能准时到吗？',
  },
  {
    key: 'offline_qa',
    label: '离线问答',
    sample: '我今天感觉有点累，帮我安排一个 20 分钟就能恢复精力的午休方案',
  },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

function formatRunTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function runtimeStatusLabel(status: LocalRuntimeStatus): { label: string; tone: 'ok' | 'warn' | 'accent' | 'muted' } {
  switch (status) {
    case 'inferring':
      return { label: '正在本地推理…', tone: 'accent' };
    case 'loading':
      return { label: '正在加载模型…', tone: 'warn' };
    case 'loaded_ready':
      return { label: '常驻待命（空闲 60s 自动卸载）', tone: 'ok' };
    default:
      return { label: '待机未加载（不占内存）', tone: 'muted' };
  }
}

function engineBadgeLabel(entry: LocalRunLogEntry): string {
  if (entry.engine === 'slm') return entry.modelName ?? '本机 SLM';
  if (entry.engine === 'embedding') return entry.modelName ?? '语义向量';
  if (entry.engine === 'l0') return 'L0 规则引擎';
  if (entry.engine === 'skipped') return '已跳过';
  return '执行异常';
}

export default function LocalAIScreen() {
  const palette = useSpecPalette();
  const mirror = useLocalModelStore((s) => s.mirror);
  const wifiOnly = useLocalModelStore((s) => s.wifiOnly);
  const activeSlmId = useLocalModelStore((s) => s.activeSlmId);
  const activeEmbeddingId = useLocalModelStore((s) => s.activeEmbeddingId);
  const slmEnabled = useLocalModelStore((s) => s.slmEnabled);
  const embeddingEnabled = useLocalModelStore((s) => s.embeddingEnabled);
  const installed = useLocalModelStore((s) => s.installed);
  const downloads = useLocalModelStore((s) => s.downloads);
  const preprocess = useLocalModelStore((s) => s.preprocess);
  const health = useLocalModelStore((s) => s.health);

  const runtimeStatus = useLocalAITelemetry((s) => s.runtimeStatus);
  const loadedSlmId = useLocalAITelemetry((s) => s.loadedSlmId);
  const loadedEmbId = useLocalAITelemetry((s) => s.loadedEmbId);
  const currentTask = useLocalAITelemetry((s) => s.currentTask);
  const idleReleaseAt = useLocalAITelemetry((s) => s.idleReleaseAt);
  const lastError = useLocalAITelemetry((s) => s.lastError);
  const logs = useLocalAITelemetry((s) => s.logs);
  const clearRunLogs = useLocalAITelemetry((s) => s.clearRunLogs);

  const setMirror = useLocalModelStore((s) => s.setMirror);
  const setWifiOnly = useLocalModelStore((s) => s.setWifiOnly);
  const setActiveSlm = useLocalModelStore((s) => s.setActiveSlm);
  const setActiveEmbedding = useLocalModelStore((s) => s.setActiveEmbedding);
  const setSlmEnabled = useLocalModelStore((s) => s.setSlmEnabled);
  const setEmbeddingEnabled = useLocalModelStore((s) => s.setEmbeddingEnabled);
  const setPreprocess = useLocalModelStore((s) => s.setPreprocess);
  const refreshHealth = useLocalModelStore((s) => s.refreshHealth);
  const refreshInstalled = useLocalModelStore((s) => s.refreshInstalled);
  const downloadModel = useLocalModelStore((s) => s.downloadModel);
  const pauseDownload = useLocalModelStore((s) => s.pauseDownload);
  const resumeDownload = useLocalModelStore((s) => s.resumeDownload);
  const cancelDownload = useLocalModelStore((s) => s.cancelDownload);
  const deleteModel = useLocalModelStore((s) => s.deleteModel);

  const [gateSummary, setGateSummary] = useState<{ ok: boolean; reason?: string }>({
    ok: false,
    reason: '正在检测本机推理环境…',
  });
  const [testKind, setTestKind] = useState<LocalTaskKind>('notification_extract');
  const [testInput, setTestInput] = useState(SAMPLE_TASKS[0].sample);
  const [testing, setTesting] = useState(false);
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testMeta, setTestMeta] = useState<string | null>(null);

  const llamaLinked = isLlamaNativeLinked();
  const activeSlmSpec = activeSlmId ? getModelSpec(activeSlmId) : undefined;

  async function refreshAll() {
    await Promise.all([refreshInstalled(), refreshHealth()]);
    const gate = await localAIEngine.canRunLocalSLM();
    setGateSummary(gate);
  }

  useEffect(() => {
    void refreshAll();
  }, [activeSlmId, slmEnabled, embeddingEnabled]);

  async function handleDownload(spec: LocalModelSpec) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const res = await downloadModel(spec.id);
    if (res.ok) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(res.message);
      await refreshAll();
    } else if (res.message !== '已暂停下载') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast(res.message);
    }
  }

  function confirmDelete(spec: LocalModelSpec) {
    Alert.alert(
      `删除 ${spec.shortName}？`,
      `将从手机释放约 ${spec.sizeLabel} 空间，之后可随时重新下载。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            void deleteModel(spec.id).then(() => {
              showToast(`已删除 ${spec.shortName}`);
              return refreshAll();
            });
          },
        },
      ],
    );
  }

  async function runLocalTest() {
    if (testing || !testInput.trim()) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setTesting(true);
    setTestOutput(null);
    setTestMeta(null);
    try {
      const res = await localAIEngine.runStructuredTask<unknown>(testKind, testInput.trim(), {
        preferLocal: true,
        allowCloudFallback: false,
        triggerSource: '端侧沙盒测试',
      });
      setTestMeta(
        `执行引擎：${res.engine === 'slm' ? `本机 ${activeSlmSpec?.shortName ?? 'SLM'}` : '本机 L0 规则引擎'} · 耗时 ${res.elapsedMs ?? 0}ms · 数据未离机`,
      );
      setTestOutput(
        typeof res.data === 'string' ? res.data : JSON.stringify(res.data, null, 2),
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setTestMeta('本机执行未通过');
      setTestOutput(error instanceof Error ? error.message : '执行失败');
    } finally {
      setTesting(false);
    }
  }

  return (
    <SpecPage header={{ left: 'back', title: '端侧隐私 AI 中心' }}>
      {/* Hardware Compute Health Card */}
      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Cpu size={18} color={gateSummary.ok ? palette.accentPrimary : palette.textSecondary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '700', color: palette.textPrimary }}>
              {gateSummary.ok && activeSlmSpec
                ? `端侧模型就绪 · ${activeSlmSpec.shortName}`
                : 'L0 规则 + ML Kit OCR 运行中'}
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
              {gateSummary.ok
                ? '空闲 60 秒自动释放内存，电量 <20% 或高温自动降级'
                : gateSummary.reason ?? '下载下方微型模型即可解锁本地智能预处理'}
            </Text>
          </View>
          <Pressable
            hitSlop={8}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void refreshAll();
            }}>
            <RefreshCw size={16} color={palette.textSecondary} />
          </Pressable>
        </View>

        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
            marginTop: 12,
            paddingTop: 12,
            borderTopWidth: 1,
            borderTopColor: palette.borderSubtle,
          }}>
          <StatChip
            label="引擎"
            value={llamaLinked ? 'llama.rn 就绪' : '待重新构建'}
            tone={llamaLinked ? 'ok' : 'warn'}
          />
          {health ? (
            <>
              <StatChip
                label="可用内存"
                value={`${(health.availableRamMb / 1024).toFixed(1)} / ${(health.totalRamMb / 1024).toFixed(0)} GB`}
                tone={health.lowMemory ? 'warn' : 'ok'}
              />
              <StatChip
                label="存储余量"
                value={`${(health.freeStorageMb / 1024).toFixed(1)} GB`}
                tone={health.freeStorageMb < 1500 ? 'warn' : 'ok'}
              />
              {health.batteryTempC !== null ? (
                <StatChip
                  label="电池温度"
                  value={`${health.batteryTempC.toFixed(1)}°C`}
                  tone={health.batteryTempC > 40 ? 'warn' : 'ok'}
                />
              ) : null}
            </>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} color={palette.accentPrimary} />
            <Text style={[Typography.caption, { color: palette.textSecondary }]}>
              模型文件仅存本机，预处理不上传云端
            </Text>
          </View>
          <TextButton
            label="释放内存"
            tone="muted"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void localAIEngine.releaseModel().then(() => showToast('已主动释放端侧推理内存'));
            }}
          />
        </View>
      </SurfaceBlock>

      {/* Download Mirror & Wi-Fi Guard */}
      <SurfaceBlock>
        <Text style={{ fontSize: 13.5, fontWeight: '600', color: palette.textPrimary, marginBottom: 8 }}>
          模型下载镜像源
        </Text>
        <Segmented
          items={MODEL_MIRRORS.map((m) => ({
            key: m.key,
            label: m.key === 'modelscope' ? '魔搭国内' : m.key === 'hf_mirror' ? 'HF 镜像' : '官方源',
          }))}
          value={mirror}
          onChange={(next) => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setMirror(next);
          }}
        />
        <Text style={[Typography.caption, { color: palette.textTertiary, marginTop: 6 }]}>
          {MODEL_MIRRORS.find((m) => m.key === mirror)?.hint}
        </Text>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 12,
            paddingTop: 12,
            borderTopWidth: 1,
            borderTopColor: palette.borderSubtle,
          }}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: palette.textPrimary }}>
              仅在 Wi-Fi 下下载模型
            </Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
              避免移动流量意外消耗 400MB–1.1GB
            </Text>
          </View>
          <SpecSwitch
            value={wifiOnly}
            accessibilityLabel="仅 Wi-Fi 下载"
            onChange={(val) => setWifiOnly(val)}
          />
        </View>
      </SurfaceBlock>

      {/* Curated GGUF Models */}
      <View style={{ gap: 4, marginTop: 4 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>
          端侧模型仓库（按需下载，不占安装包体积）
        </Text>
        <Text style={[Typography.caption, { color: palette.textTertiary, lineHeight: 17 }]}>
          Qwen3 0.6B 与 1.7B 分开存放且互不冲突，内存只按需加载当前启用的单个 SLM，空闲 60 秒自动释放；若 1.7B 遇到可用内存不足或高温会自动安全回落到 0.6B。
        </Text>
      </View>
      {LOCAL_MODEL_CATALOG.map((spec) => {
        const record = installed[spec.id];
        const job = downloads[spec.id];
        const isActive =
          spec.role === 'slm' ? activeSlmId === spec.id : activeEmbeddingId === spec.id;
        const roleEnabled = spec.role === 'slm' ? slmEnabled : embeddingEnabled;
        const isRunningRole = isActive && roleEnabled;
        const lowRamWarning =
          health && health.totalRamMb > 0 && health.totalRamMb < spec.minRamMb;

        return (
          <SurfaceBlock key={spec.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <StatusDot
                tone={
                  isRunningRole
                    ? 'ok'
                    : isActive
                      ? 'warn'
                      : record
                        ? 'accent'
                        : job?.status === 'downloading'
                          ? 'warn'
                          : 'muted'
                }
              />
              <Text style={{ flex: 1, fontSize: 14.5, fontWeight: '700', color: palette.textPrimary }}>
                {spec.name}
              </Text>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                {spec.sizeLabel}
              </Text>
            </View>

            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 6, lineHeight: 18 }]}>
              {spec.summary}
            </Text>

            <View style={{ marginTop: 8, gap: 3 }}>
              {spec.unlocks.map((item) => (
                <Text key={item} style={[Typography.caption, { color: palette.textTertiary }]}>
                  · {item}
                </Text>
              ))}
            </View>

            {lowRamWarning ? (
              <Text style={[Typography.caption, { color: palette.statusWarning, marginTop: 8 }]}>
                提示：该模型推荐 {(spec.minRamMb / 1024).toFixed(0)}GB+ 内存，当前设备约{' '}
                {(health.totalRamMb / 1024).toFixed(0)}GB，建议优先使用 Qwen3 0.6B。
              </Text>
            ) : null}

            {/* Active download progress bar */}
            {job ? (
              <View style={{ marginTop: 12, gap: 6 }}>
                <ProgressBar progress={Math.round(job.progress * 100)} />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[Typography.caption, { color: job.status === 'error' ? palette.statusDanger : palette.textSecondary }]}>
                    {job.status === 'verifying'
                      ? '正在流式校验 SHA-256…'
                      : job.status === 'paused'
                        ? `已暂停 · ${formatBytes(job.bytesWritten)} / ${formatBytes(job.totalBytes)}`
                        : job.status === 'error'
                          ? job.error ?? '下载失败'
                          : `${formatBytes(job.bytesWritten)} / ${formatBytes(job.totalBytes)} · ${Math.round(job.progress * 100)}% ${formatSpeed(job.speedBps)}`}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    {job.status === 'downloading' ? (
                      <Pressable hitSlop={8} onPress={() => void pauseDownload(spec.id)}>
                        <Pause size={16} color={palette.textSecondary} />
                      </Pressable>
                    ) : job.status === 'paused' ? (
                      <Pressable hitSlop={8} onPress={() => void resumeDownload(spec.id)}>
                        <Play size={16} color={palette.accentPrimary} />
                      </Pressable>
                    ) : null}
                    <Pressable hitSlop={8} onPress={() => void cancelDownload(spec.id)}>
                      <X size={16} color={palette.statusDanger} />
                    </Pressable>
                  </View>
                </View>
              </View>
            ) : null}

            {/* Action bar */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 12,
                paddingTop: 10,
                borderTopWidth: 1,
                borderTopColor: palette.borderSubtle,
              }}>
              {record ? (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    <CheckCircle2 size={14} color={palette.statusRunning} />
                    <Text style={[Typography.caption, { color: palette.textSecondary }]} numberOfLines={1}>
                      已安装 · {formatBytes(record.sizeBytes)}
                      {record.sha256 ? ` · #${record.sha256.slice(0, 8)}` : ''}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    {isRunningRole ? (
                      <>
                        <Text style={[Typography.caption, { color: palette.statusRunning, fontWeight: '600' }]}>
                          已启用
                        </Text>
                        <TextButton
                          label="停用"
                          tone="muted"
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            if (spec.role === 'slm') setSlmEnabled(false);
                            else setEmbeddingEnabled(false);
                            showToast(`已停用 ${spec.shortName}（保留模型文件）`);
                          }}
                        />
                      </>
                    ) : isActive && !roleEnabled ? (
                      <>
                        <Text style={[Typography.caption, { color: palette.statusWarning, fontWeight: '600' }]}>
                          已停用
                        </Text>
                        <TextButton
                          label="启用"
                          tone="accent"
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            if (spec.role === 'slm') setSlmEnabled(true);
                            else setEmbeddingEnabled(true);
                            showToast(`已启用 ${spec.shortName}`);
                          }}
                        />
                      </>
                    ) : (
                      <TextButton
                        label="启用此模型"
                        tone="accent"
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          if (spec.role === 'slm') setActiveSlm(spec.id);
                          else setActiveEmbedding(spec.id);
                          showToast(`已启用并切换为 ${spec.shortName}`);
                        }}
                      />
                    )}
                    <Pressable hitSlop={8} onPress={() => confirmDelete(spec)}>
                      <Trash2 size={16} color={palette.statusDanger} />
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text style={[Typography.caption, { color: palette.textTertiary }]}>
                    峰值内存约 {spec.peakRamMb} MB
                  </Text>
                  <Pressable
                    disabled={job?.status === 'downloading' || job?.status === 'verifying'}
                    onPress={() => void handleDownload(spec)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 14,
                      paddingVertical: 7,
                      borderRadius: 999,
                      backgroundColor: palette.accentPrimary,
                      opacity: job?.status === 'downloading' || job?.status === 'verifying' ? 0.5 : 1,
                    }}>
                    <Download size={14} color="#FFFFFF" />
                    <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>
                      {job?.status === 'error' ? '重试下载' : '下载安装'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </SurfaceBlock>
        );
      })}

      {/* Preprocessing switches */}
      <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary, marginTop: 4 }}>
        本地预处理能力开关
      </Text>
      <View>
        <ListRow
          title="通知栏智能降噪与结构化"
          description="L0 正则未命中的快递/会议变动/账单交由本机模型提取"
          right={
            <SpecSwitch
              value={preprocess.enableNotificationPreprocess}
              accessibilityLabel="通知栏本地预处理"
              onChange={(v) => setPreprocess({ enableNotificationPreprocess: v })}
            />
          }
        />
        <ListRow
          title="截图 / 分享 OCR 后本地分诊"
          description="本机识字并脱敏后先分类摘要，减少上传原图与 Token 消耗"
          right={
            <SpecSwitch
              value={preprocess.enableShareOcrPreprocess}
              accessibilityLabel="截图本地分诊"
              onChange={(v) => setPreprocess({ enableShareOcrPreprocess: v })}
            />
          }
        />
        <ListRow
          title="灵感速记秒级自动归类"
          description="自动拆解标题、归属空间与时间标签，断网照样可用"
          right={
            <SpecSwitch
              value={preprocess.enableIdeaTriage}
              accessibilityLabel="灵感自动归类"
              onChange={(v) => setPreprocess({ enableIdeaTriage: v })}
            />
          }
        />
        <ListRow
          title="对话自动命名（零云端 Token）"
          description="侧边对话自动由本机生成不超过 8 字中文标题"
          right={
            <SpecSwitch
              value={preprocess.enableAutoTitle}
              accessibilityLabel="本地对话命名"
              onChange={(v) => setPreprocess({ enableAutoTitle: v })}
            />
          }
        />
        <ListRow
          last
          title="快捷回复草稿（Smart Reply）"
          description="为消息生成 2–3 条自然口语候选回复"
          right={
            <SpecSwitch
              value={preprocess.enableSmartReply}
              accessibilityLabel="本地快捷回复"
              onChange={(v) => setPreprocess({ enableSmartReply: v })}
            />
          }
        />
      </View>

      {/* Live Runtime Status & Execution History */}
      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <StatusDot tone={runtimeStatusLabel(runtimeStatus).tone} />
            <Text style={{ fontSize: 14.5, fontWeight: '700', color: palette.textPrimary }}>
              实时运行状态与执行记录
            </Text>
          </View>
          {logs.length > 0 ? (
            <TextButton
              label="清空记录"
              tone="muted"
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                clearRunLogs();
              }}
            />
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          <StatChip
            label="运行时"
            value={runtimeStatusLabel(runtimeStatus).label}
            tone={runtimeStatus === 'loading' ? 'warn' : 'ok'}
          />
          <StatChip
            label="对话推理开关"
            value={slmEnabled ? (activeSlmSpec?.shortName ?? '未选模型') : '已手动停用'}
            tone={slmEnabled ? 'ok' : 'warn'}
          />
          <StatChip
            label="向量索引开关"
            value={embeddingEnabled ? (activeEmbeddingId ? (getModelSpec(activeEmbeddingId)?.shortName ?? '已启用') : '未选模型') : '已手动停用'}
            tone={embeddingEnabled ? 'ok' : 'warn'}
          />
          <StatChip
            label="累计记录"
            value={`${logs.length} 次`}
            tone="ok"
          />
        </View>

        <View style={{ gap: 3, marginBottom: 10 }}>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>
            内存常驻：{loadedSlmId ? `SLM(${getModelSpec(loadedSlmId)?.shortName ?? loadedSlmId})` : 'SLM 未驻留'} ·{' '}
            {loadedEmbId ? `向量(${getModelSpec(loadedEmbId)?.shortName ?? loadedEmbId})` : '向量 未驻留'}
            {idleReleaseAt && idleReleaseAt > Date.now()
              ? ` · 约 ${Math.max(1, Math.round((idleReleaseAt - Date.now()) / 1000))}s 后自动卸载`
              : ''}
          </Text>
          {currentTask ? (
            <Text style={[Typography.caption, { color: palette.accentPrimary }]}>
              当前任务：{currentTask}
            </Text>
          ) : null}
          {lastError ? (
            <Text style={[Typography.caption, { color: palette.statusDanger }]}>
              最近异常：{lastError}
            </Text>
          ) : null}
        </View>

        {logs.length === 0 ? (
          <View
            style={{
              padding: 10,
              borderRadius: 10,
              backgroundColor: palette.bgCanvas,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
            }}>
            <Text style={[Typography.caption, { color: palette.textTertiary }]}>
              暂无端侧执行记录，可点击下方「本机运行实测」沙盒，或等待通知过滤/灵感归类/侧边对话触发。
            </Text>
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {logs.slice(0, 15).map((item) => (
              <View
                key={item.id}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor: palette.bgCanvas,
                  borderWidth: 1,
                  borderColor: palette.borderSubtle,
                  gap: 4,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: palette.textPrimary, flex: 1 }} numberOfLines={1}>
                    {item.triggerSource} · {engineBadgeLabel(item)}
                  </Text>
                  <Text style={{ fontSize: 11, color: palette.textTertiary }}>
                    {formatRunTime(item.at)} · {item.elapsedMs}ms
                  </Text>
                </View>
                {item.inputPreview ? (
                  <Text style={{ fontSize: 11.5, color: palette.textSecondary }} numberOfLines={1}>
                    输入：{item.inputPreview}
                  </Text>
                ) : null}
                <Text
                  style={{
                    fontSize: 11.5,
                    color: item.status === 'error' ? palette.statusDanger : palette.textPrimary,
                  }}
                  numberOfLines={2}>
                  {item.status === 'error'
                    ? `失败：${item.reason ?? item.outputPreview}`
                    : item.status === 'skipped'
                      ? `已跳过：${item.reason ?? item.outputPreview}`
                      : `输出：${item.outputPreview}${item.reason ? ` (${item.reason})` : ''}`}
                </Text>
              </View>
            ))}
          </View>
        )}
      </SurfaceBlock>

      {/* Live local inference test sandbox */}
      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          <Sparkles size={15} color={palette.accentPrimary} />
          <Text style={{ fontSize: 14.5, fontWeight: '700', color: palette.textPrimary }}>
            端侧预处理实时沙盒
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {SAMPLE_TASKS.map((t) => {
            const selected = t.key === testKind;
            return (
              <Pressable
                key={t.key}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setTestKind(t.key);
                  setTestInput(t.sample);
                  setTestOutput(null);
                  setTestMeta(null);
                }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: selected ? palette.accentPrimary : palette.bgCanvas,
                  borderWidth: 1,
                  borderColor: selected ? palette.accentPrimary : palette.borderSubtle,
                }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: selected ? '#FFFFFF' : palette.textSecondary,
                  }}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          multiline
          value={testInput}
          onChangeText={setTestInput}
          placeholder="输入一条测试通知、灵感或消息…"
          placeholderTextColor={palette.textTertiary}
          style={{
            minHeight: 72,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.borderSubtle,
            backgroundColor: palette.bgCanvas,
            color: palette.textPrimary,
            padding: 10,
            fontSize: 13.5,
            textAlignVertical: 'top',
          }}
        />
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10 }}>
          <TextButton
            label={testing ? '本机推理中…' : '本机运行实测'}
            tone="accent"
            disabled={testing}
            onPress={() => void runLocalTest()}
          />
        </View>
        {testMeta ? (
          <View
            style={{
              marginTop: 10,
              padding: 10,
              borderRadius: 12,
              backgroundColor: palette.bgCanvas,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
              gap: 6,
            }}>
            <Text style={[Typography.caption, { color: palette.accentPrimary, fontWeight: '600' }]}>
              {testMeta}
            </Text>
            {testOutput ? (
              <Text
                selectable
                style={{
                  fontSize: 12.5,
                  color: palette.textPrimary,
                  fontFamily: 'monospace',
                  lineHeight: 18,
                }}>
                {testOutput}
              </Text>
            ) : null}
          </View>
        ) : null}
      </SurfaceBlock>
    </SpecPage>
  );
}

function StatChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'ok' | 'warn';
}) {
  const palette = useSpecPalette();
  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: palette.bgCanvas,
        borderWidth: 1,
        borderColor: tone === 'warn' ? palette.statusWarning : palette.borderSubtle,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
      }}>
      <Text style={{ fontSize: 11.5, color: palette.textTertiary }}>{label}</Text>
      <Text
        style={{
          fontSize: 11.5,
          fontWeight: '600',
          color: tone === 'warn' ? palette.statusWarning : palette.textPrimary,
        }}>
        {value}
      </Text>
    </View>
  );
}
