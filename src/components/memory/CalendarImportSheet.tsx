import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sheetBackground, useSpecPalette } from '@/src/components/ui/spec';
import { DateTimeField } from '@/src/components/ui/DateTimeField';
import {
  CALENDAR_IMPORT_LIMIT,
  CALENDAR_IMPORT_MAX_CALENDARS,
  CALENDAR_IMPORT_PAGE_SIZE,
  calendarImportHorizon,
  calendarMemorySourceRefIssue,
  inspectCalendarImportReadAccess,
  listCalendarsForMemoryImport,
  prepareCalendarMemoryImport,
  readCalendarMemoryPreview,
  requestCalendarImportReadAccess,
  validateCalendarImportRange,
  type CalendarImportCalendar,
  type CalendarImportPreview,
  type CalendarImportPreviewItem,
  type CalendarMemoryDraft,
  type CalendarReadAccess,
} from '@/src/services/memoryCalendarImport';
import { Page, Radius, Typography } from '@/src/theme/tokens';

export type CalendarImportSheetProps = {
  /** Set true only after the user explicitly presses the calendar connection entry. */
  visible: boolean;
  onClose: () => void;
  /** Invoked exactly from the final cloud-save confirmation; the caller owns API/conflict handling. */
  onImport: (items: CalendarMemoryDraft[]) => Promise<void>;
};

type ReviewRow = { item: CalendarImportPreviewItem; selected: boolean; reviewed: boolean; expanded: boolean };
type Stage = 'primer' | 'calendars' | 'preview' | 'confirm';

function selectionHaptic() {
  void Haptics.selectionAsync().catch(() => undefined);
}

function Action({ label, onPress, disabled = false, primary = false, testID }: {
  label: string; onPress: () => void; disabled?: boolean; primary?: boolean; testID?: string;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => { selectionHaptic(); onPress(); }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.action, {
        backgroundColor: primary ? palette.accentPrimary : palette.bgSubtle,
        opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
      }]}>
      <Text style={[styles.actionLabel, { color: primary ? palette.bubbleUserText : palette.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

function Checkbox({ label, checked, onChange, disabled = false, hint, testID }: {
  label: string; checked: boolean; onChange: () => void; disabled?: boolean; hint?: string; testID?: string;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => { selectionHaptic(); onChange(); }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.checkboxRow, { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}>
      <View style={[styles.checkbox, { borderColor: checked ? palette.accentPrimary : palette.borderStrong, backgroundColor: checked ? palette.accentPrimary : palette.bgCanvas }]}>
        {checked ? <Check size={17} color={palette.bubbleUserText} accessible={false} /> : null}
      </View>
      <Text style={[styles.body, styles.flex, { color: palette.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, value, onChange, placeholder, maxLength, disabled = false, picker = false }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string; maxLength?: number; disabled?: boolean; picker?: boolean;
}) {
  const palette = useSpecPalette();
  return (
    <View style={styles.field}>
      <Text style={[styles.caption, { color: palette.textSecondary }]}>{label}</Text>
      {picker ? (
        <DateTimeField accessibilityLabel={label} mode="date" value={value} disabled={disabled} placeholder={placeholder ?? '选择日期'} onChange={onChange} />
      ) : (
        <BottomSheetTextInput
          accessibilityLabel={label}
          accessibilityState={{ disabled }}
          value={value}
          editable={!disabled}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={palette.textTertiary}
          maxLength={maxLength}
          autoCorrect={false}
          autoCapitalize="none"
          style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderStrong, backgroundColor: palette.bgCanvas }]}
        />
      )}
    </View>
  );
}

/** Local selection and review only. No calendar write method, background sync, or memory API is used. */
export function CalendarImportSheet({ visible, onClose, onImport }: CalendarImportSheetProps) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const modalRef = useRef<BottomSheetModal>(null);
  const scrollRef = useRef<ComponentRef<typeof BottomSheetScrollView>>(null);
  const sessionRef = useRef(0);
  const busyRef = useRef(false);
  const submittingRef = useRef(false);
  const completedRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [stage, setStage] = useState<Stage>('primer');
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [access, setAccess] = useState<CalendarReadAccess | null>(null);
  const [calendars, setCalendars] = useState<CalendarImportCalendar[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [horizon, setHorizon] = useState(() => calendarImportHorizon());
  const [range, setRange] = useState(() => calendarImportHorizon());
  const [preview, setPreview] = useState<CalendarImportPreview | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [page, setPage] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    sessionRef.current += 1;
    if (!visible) {
      modalRef.current?.dismiss();
      return;
    }
    const futureYear = calendarImportHorizon();
    busyRef.current = false;
    submittingRef.current = false;
    completedRef.current = false;
    setStage('primer');
    setBusy(false);
    setSubmitting(false);
    setAccess(null);
    setCalendars([]);
    setSelectedIds([]);
    setHorizon(futureYear);
    setRange(futureYear);
    setPreview(null);
    setRows([]);
    setPage(0);
    setFeedback(null);
    modalRef.current?.present();
    return () => { sessionRef.current += 1; };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!submittingRef.current) {
        sessionRef.current += 1;
        modalRef.current?.dismiss();
      }
      return true;
    });
    return () => listener.remove();
  }, [visible]);

  function goTo(next: Stage) {
    Keyboard.dismiss();
    setStage(next);
    setFeedback(null);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  function close() {
    if (submittingRef.current) return;
    sessionRef.current += 1;
    Keyboard.dismiss();
    modalRef.current?.dismiss();
  }

  async function connect(request: boolean) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    const session = sessionRef.current;
    const isCurrent = () => visibleRef.current && sessionRef.current === session;
    try {
      const result = request
        ? await requestCalendarImportReadAccess({ primerAccepted: true })
        : await inspectCalendarImportReadAccess();
      if (!isCurrent()) return;
      setAccess(result);
      if (result.status !== 'granted') return;
      const choices = await listCalendarsForMemoryImport();
      if (!isCurrent()) return;
      setCalendars(choices);
      goTo('calendars');
    } catch (error) {
      if (isCurrent()) setFeedback(error instanceof Error ? error.message : '无法读取系统日历，请检查权限后重试');
    } finally {
      if (isCurrent()) { busyRef.current = false; setBusy(false); }
    }
  }

  function toggleCalendar(id: string) {
    if (busyRef.current) return;
    if (!selectedIds.includes(id) && selectedIds.length >= CALENDAR_IMPORT_MAX_CALENDARS) {
      setFeedback(`每次最多选择 ${CALENDAR_IMPORT_MAX_CALENDARS} 个日历，可分批预览`);
      return;
    }
    setSelectedIds((previous) => previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]);
    setPreview(null);
    setFeedback(null);
  }

  async function loadPreview() {
    if (busyRef.current) return;
    try { validateCalendarImportRange(range, horizon); }
    catch (error) { setFeedback(error instanceof Error ? error.message : '请核对日期范围'); return; }
    if (!selectedIds.length) { setFeedback('请先选择要预览的日历'); return; }
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    setPreview(null);
    const session = sessionRef.current;
    const isCurrent = () => visibleRef.current && sessionRef.current === session;
    try {
      const result = await readCalendarMemoryPreview({
        calendars: calendars.filter((calendar) => selectedIds.includes(calendar.id)), range,
        isCancelled: () => !isCurrent(),
      });
      if (!isCurrent()) return;
      setPreview(result);
      if (result.status === 'limit') {
        setFeedback(`这个范围至少有 ${result.occurrenceCount} 个日历 occurrence，超过 ${result.limit} 项上限。本次未展示或勾选任何部分结果；请缩小日期范围或减少日历后重新预览。`);
        return;
      }
      setRows(result.items.map((item) => ({ item, selected: false, reviewed: false, expanded: false })));
      setPage(0);
      goTo('preview');
    } catch (error) {
      if (isCurrent()) setFeedback(error instanceof Error ? error.message : '日历预览失败，请重新检查权限或缩小范围');
    } finally {
      if (isCurrent()) { busyRef.current = false; setBusy(false); }
    }
  }

  function editItem(id: string, patch: Partial<CalendarMemoryDraft>) {
    setRows((previous) => previous.map((row) => row.item.id === id
      ? { ...row, reviewed: false, item: { ...row.item, draft: { ...row.item.draft, ...patch } } }
      : row));
    setFeedback(null);
  }

  const selected = rows.filter((row) => row.selected);
  const allReviewed = selected.length > 0 && selected.every((row) => row.reviewed);
  const pageCount = Math.max(1, Math.ceil(rows.length / CALENDAR_IMPORT_PAGE_SIZE));
  const pageRows = rows.slice(page * CALENDAR_IMPORT_PAGE_SIZE, (page + 1) * CALENDAR_IMPORT_PAGE_SIZE);

  function reviewSelection() {
    if (!allReviewed) { setFeedback('请逐条核对已选项目的日期、人物、重复规则、时区和提醒，再勾选核对完成'); return; }
    try {
      prepareCalendarMemoryImport(selected.map((row) => row.item));
      goTo('confirm');
    } catch (error) { setFeedback(error instanceof Error ? error.message : '请核对已选日期'); }
  }

  async function submit() {
    if (submittingRef.current || completedRef.current || !allReviewed || stage !== 'confirm') return;
    let items: CalendarMemoryDraft[];
    try { items = prepareCalendarMemoryImport(selected.map((row) => row.item)); }
    catch (error) { setFeedback(error instanceof Error ? error.message : '请返回核对日期'); return; }
    // Lock synchronously, before React renders, to prevent double submissions.
    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(null);
    const session = sessionRef.current;
    try {
      await onImport(items);
      completedRef.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      if (visibleRef.current && sessionRef.current === session) modalRef.current?.dismiss();
    } catch (error) {
      if (visibleRef.current && sessionRef.current === session) {
        setFeedback(error instanceof Error ? error.message : '保存未完成，已核对内容仍保留，可以重试');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      }
    } finally {
      if (sessionRef.current === session) { submittingRef.current = false; setSubmitting(false); }
    }
  }

  function changePage(next: number) {
    setPage(next);
    Keyboard.dismiss();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  const pagination = rows.length > 0 ? (
    <View style={styles.section}>
      <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: palette.textSecondary }]}>
        第 {page + 1} / {pageCount} 页 · 本页第 {page * CALENDAR_IMPORT_PAGE_SIZE + 1}–{Math.min(rows.length, (page + 1) * CALENDAR_IMPORT_PAGE_SIZE)} 项 · 已选 {selected.length} 项
      </Text>
      {pageCount > 1 ? <View style={styles.wrap}>
        <Action label="上一页" disabled={page === 0} onPress={() => changePage(page - 1)} />
        <Action label="下一页" disabled={page + 1 >= pageCount} onPress={() => changePage(page + 1)} />
      </View> : null}
    </View>
  ) : null;

  return (
    <BottomSheetModal
      ref={modalRef}
      snapPoints={['90%']}
      enableDynamicSizing={false}
      enablePanDownToClose={!submitting}
      enableDismissOnClose={!submitting}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      enableBlurKeyboardOnGesture
      android_keyboardInputMode="adjustResize"
      backgroundStyle={sheetBackground(palette)}
      handleIndicatorStyle={{ backgroundColor: palette.borderStrong }}
      backdropComponent={(props) => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior={submitting ? 'none' : 'close'} />}
      onDismiss={() => {
        sessionRef.current += 1;
        busyRef.current = false;
        if (visibleRef.current) onClose();
      }}>
      <BottomSheetScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 20) + 24 }]}
        accessibilityViewIsModal>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.heading, styles.flex, { color: palette.textPrimary }]}>从日历选择重要日期</Text>
          <Action label="关闭" onPress={close} disabled={submitting} />
        </View>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>说明与授权 → 选择日历 → 本地逐条核对 → 确认云端保存</Text>

        {feedback ? <Text testID="calendar-import-feedback" accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[styles.notice, styles.body, { color: palette.statusWarning, backgroundColor: palette.statusWarnSoft }]}>{feedback}</Text> : null}
        {busy ? <View accessibilityLiveRegion="polite" style={styles.busy}>
          <ActivityIndicator color={palette.accentPrimary} />
          <Text style={[styles.body, { color: palette.textSecondary }]}>{stage === 'calendars' ? '正在本地读取所选日历…' : '正在检查日历读取权限…'}</Text>
        </View> : null}

        {stage === 'primer' ? <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.textPrimary }]}>先了解本次连接</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>你可以选择日历，在本机预览未来一年的事件，再逐条核对要记住的日期。日历不会自动连接为后台同步来源。</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>Android 只申请「读取日历」。iOS 将可读取的权限称为「完全访问」；仅允许添加事件的权限无法导入。Muse 在本流程只读取，不新增、修改或删除系统日历事件。</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>原始日历、备注、地点和参会者不会上传。只有你勾选并最终确认的标题、人物、日期、重复方式、时区、提醒偏好及最少来源标识，才会交给云端保存。</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>事件不会自动当作生日。未完整支持的重复规则只允许保存单次；人物默认留空，提醒默认关闭，且不会复制系统闹钟。</Text>
          {access ? <Text accessibilityLiveRegion="polite" style={[styles.body, { color: palette.textSecondary }]}>{access.message}</Text> : null}
          {access?.status !== 'unavailable' && (access?.status !== 'blocked' && !(access?.status === 'writeOnly' && !access.canAskAgain)) ?
            <Action testID="calendar-import-connect" label={access ? '已阅读，重新申请读取权限' : '已阅读说明，连接并申请读取权限'} primary disabled={busy} onPress={() => { void connect(true); }} /> : null}
          {access && access.status !== 'unavailable' ? <>
            <Action label="前往系统设置" disabled={busy} onPress={() => { void Linking.openSettings().catch(() => setFeedback('无法打开系统设置，请手动前往设置中的 Muse 日历权限')); }} />
            <Action label="已返回，重新检查读取权限" disabled={busy} onPress={() => { void connect(false); }} />
          </> : null}
          <Action label="暂不连接" onPress={close} disabled={busy} />
        </View> : null}

        {stage === 'calendars' ? <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.textPrimary }]}>选择日历和日期范围</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>最多选择 {CALENDAR_IMPORT_MAX_CALENDARS} 个日历；每次最多预览 {CALENDAR_IMPORT_LIMIT} 个 occurrence。同一重复事件的不同发生日期将分别列出。超过上限会要求缩小范围，不会悄悄截断。</Text>
          {calendars.length === 0 ? <>
            <Text style={[styles.body, { color: palette.textSecondary }]}>设备上没有可读取的事件日历。可取消并手动添加日期，或在系统日历同步后重新检查。</Text>
            <Action label="重新检查日历" disabled={busy} onPress={() => { void connect(false); }} />
          </> : calendars.map((calendar) => <Checkbox key={calendar.id} label={calendar.title} checked={selectedIds.includes(calendar.id)} disabled={busy} onChange={() => toggleCalendar(calendar.id)} />)}
          <Field picker label="开始日期（包含）" value={range.startDate} disabled={busy} onChange={(startDate) => { setRange((current) => ({ ...current, startDate })); setPreview(null); }} />
          <Field picker label="结束日期（不含当天）" value={range.endDate} disabled={busy} onChange={(endDate) => { setRange((current) => ({ ...current, endDate })); setPreview(null); }} />
          <Text style={[styles.caption, { color: palette.textSecondary }]}>可选范围 {horizon.startDate} 至 {horizon.endDate}。事件按其本地日期过滤；全天事件保留本地日历日期。</Text>
          <Action label="恢复未来一年范围" disabled={busy} onPress={() => { setRange(horizon); setPreview(null); setFeedback(null); }} />
          {preview?.status === 'limit' ? <Text style={[styles.body, { color: palette.statusWarning }]}>请将结束日期调近，例如先核对一个月；也可以减少所选日历，再分批导入。</Text> : null}
          <Action label="仅在本机预览所选事件" primary disabled={busy || !selectedIds.length} onPress={() => { void loadPreview(); }} testID="calendar-import-preview" />
          <Action label="返回权限说明" disabled={busy} onPress={() => goTo('primer')} />
        </View> : null}

        {stage === 'preview' ? <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.textPrimary }]}>本地预览 · 尚未上传</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>共 {rows.length} 项，按日期排序，每页 {CALENDAR_IMPORT_PAGE_SIZE} 项。请选择项目展开核对；每次编辑都会取消该项「核对完成」。没有批量全选。</Text>
          {preview?.skippedCount ? <Text style={[styles.body, { color: palette.statusWarning }]}>有 {preview.skippedCount} 条系统返回记录缺少有效日期或稳定来源，未纳入可选项目。请在系统日历检查，或手动添加。</Text> : null}
          {preview?.duplicateCount ? <Text style={[styles.caption, { color: palette.textSecondary }]}>已合并重复返回的相同 occurrence；不同发生日期保留为独立项目。</Text> : null}
          {!rows.length ? <Text style={[styles.body, { color: palette.textSecondary }]}>所选范围没有可安全导入的事件。可以更换日历或范围，也可以手动添加日期。</Text> : null}
          {pagination}
          {pageRows.map((row) => {
            const item = row.item;
            const value = item.draft;
            const sourceRefIssue = calendarMemorySourceRefIssue(item, value.repeat);
            return <View key={item.id} style={[styles.reviewCard, { borderColor: palette.borderSubtle, backgroundColor: palette.bgSurface }]}>
              <Checkbox
                label={`${value.title} · ${value.date}`}
                checked={row.selected}
                disabled={Boolean(sourceRefIssue) && !row.selected}
                hint={sourceRefIssue ?? '选择后展开核对。此操作不会上传。'}
                onChange={() => setRows((previous) => previous.map((candidate) => candidate.item.id === item.id ? { ...candidate, selected: !candidate.selected, reviewed: false, expanded: true } : candidate))}
              />
              <Text style={[styles.caption, { color: palette.textSecondary }]}>{item.calendarTitle} · {item.allDay ? '全天日期' : '日程所在时区的日期'} · 公历</Text>
              {sourceRefIssue ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.caption, { color: palette.statusWarning }]}>{sourceRefIssue}</Text> : null}
              <Text style={[styles.caption, { color: item.recurrence.kind === 'unsupported' ? palette.statusWarning : palette.textSecondary }]}>{item.recurrence.message}</Text>
              <Action label={row.expanded ? '收起核对字段' : '展开日期、人物与提醒'} onPress={() => setRows((previous) => previous.map((candidate) => candidate.item.id === item.id ? { ...candidate, expanded: !candidate.expanded } : candidate))} />
              {row.expanded ? <View style={styles.section}>
                {item.warnings.map((warning) => <Text key={warning} style={[styles.caption, { color: palette.statusWarning }]}>{warning}</Text>)}
                <Field label="日期名称（不自动推断生日）" value={value.title} maxLength={200} onChange={(title) => editItem(item.id, { title })} />
                <Field label="关联人物（可留空，不读取参会者）" value={value.person} maxLength={120} placeholder="例如：妈妈；无关联人物可留空" onChange={(person) => editItem(item.id, { person })} />
                <Field picker label="公历日期" value={value.date} onChange={(date) => editItem(item.id, { date })} />
                <Field label="记忆使用的 IANA 时区" value={value.timeZone} maxLength={100} placeholder="Asia/Shanghai" onChange={(timeZone) => editItem(item.id, { timeZone })} />
                <Checkbox label="仅保存这一次" checked={value.repeat === 'once'} onChange={() => editItem(item.id, { repeat: 'once' })} />
                {item.recurrence.kind === 'yearly' ? <Checkbox label="我确认按每年同月同日保存（同一系列只选一项）" checked={value.repeat === 'yearly'} onChange={() => editItem(item.id, { repeat: 'yearly' })} /> : null}
                <View style={styles.switchRow}>
                  <Text style={[styles.body, styles.flex, { color: palette.textPrimary }]}>开启此日期的 Muse 提醒</Text>
                  <Switch
                    accessibilityLabel={`${value.title}，开启 Muse 提醒`}
                    value={value.remind}
                    trackColor={{ false: palette.borderStrong, true: palette.accentPrimary }}
                    thumbColor={palette.bubbleUserText}
                    onValueChange={(remind) => { selectionHaptic(); editItem(item.id, { remind }); }}
                  />
                </View>
                <Text style={[styles.caption, { color: palette.textSecondary }]}>只保存提醒偏好，不复制原日历闹钟。2 月 29 日等特殊日期请核对；年度提醒的闰年处理由记忆服务决定。</Text>
                <Checkbox
                  label="我已核对本项的日期、人物、重复方式、时区与提醒"
                  checked={row.reviewed}
                  disabled={!row.selected || Boolean(sourceRefIssue)}
                  onChange={() => setRows((previous) => previous.map((candidate) => candidate.item.id === item.id ? { ...candidate, reviewed: !candidate.reviewed } : candidate))}
                />
              </View> : null}
            </View>;
          })}
          {pageCount > 1 ? pagination : null}
          <Action label={`查看 ${selected.length} 项保存清单`} primary disabled={!allReviewed} onPress={reviewSelection} testID="calendar-import-review" />
          <Action label="更换日历或缩小范围" onPress={() => goTo('calendars')} />
        </View> : null}

        {stage === 'confirm' ? <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.textPrimary }]}>确认保存 {selected.length} 项到云端</Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>将上传以下已核对内容，以及用于避免重复导入的日历 ID、事件 ID 和 occurrence 标识。原日历、备注、地点和参会者不会上传，也不会修改系统事件。</Text>
          {selected.map(({ item }) => <View key={item.id} style={[styles.reviewCard, { borderColor: palette.borderSubtle }]}>
            <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>{item.draft.title}</Text>
            <Text style={[styles.body, { color: palette.textSecondary }]}>{item.draft.person ? `人物：${item.draft.person}` : '人物：无关联人物'}</Text>
            <Text style={[styles.body, { color: palette.textSecondary }]}>{item.draft.date} · 公历 · {item.draft.repeat === 'yearly' ? '每年同月同日' : '仅此一次'}</Text>
            <Text style={[styles.body, { color: palette.textSecondary }]}>{item.draft.timeZone} · 提醒{item.draft.remind ? '开启' : '关闭'}</Text>
          </View>)}
          <Action label={submitting ? '正在保存，请稍候…' : `确认将 ${selected.length} 项保存到云端`} primary disabled={submitting} onPress={() => { void submit(); }} testID="calendar-import-confirm" />
          <Action label="返回逐条核对" disabled={submitting} onPress={() => goTo('preview')} />
          {submitting ? <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: palette.textSecondary }]}>正在提交已确认的保存清单，完成后会关闭本页。</Text> : null}
        </View> : null}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Page.gutter, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heading: { ...Typography.sectionTitle },
  sectionTitle: { ...Typography.sectionTitle },
  body: { ...Typography.bodyChat },
  caption: { ...Typography.caption },
  flex: { flex: 1, minWidth: 0 },
  section: { gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { ...Typography.cardTitle, textAlign: 'center', flexShrink: 1 },
  checkboxRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  checkbox: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  field: { gap: 6 },
  input: { ...Typography.bodyChat, minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.sm, paddingHorizontal: 12, paddingVertical: 12 },
  reviewCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.card, padding: 14, gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  notice: { padding: 12, borderRadius: Radius.sm },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
