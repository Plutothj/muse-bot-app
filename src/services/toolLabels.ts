/**
 * Human labels for every tool the agent can call.
 *
 * The server attaches a label to `data-tool-progress`, but two paths still
 * reach the UI with a raw function name: messages persisted before a label was
 * added, and MCP tools whose names Mastra passes through untouched. Every tool
 * step renders through this map, so a `resolve_location`-style identifier never
 * leaks into the transcript.
 */
const TOOL_LABELS: Record<string, string> = {
  // Conversation / orchestration.
  tool: '执行操作',
  request_user_approval: '等待你的审批',
  request_user_input: '等待你补充信息',
  ask_user_choice: '等待你选择',
  request_human_takeover: '请求人工接管',
  dispatch_parallel_plan: '并行推进任务',
  propose_user_workflow: '创建自动化流程',
  run_user_skill: '运行你的技能',

  // Artifacts and spaces.
  publish_artifact: '生成 Artifact',
  publish_feed: '写入简报',
  publish_itinerary: '生成行程',
  upsert_goal: '更新目标进度',
  create_idea: '记录新想法',

  // Search and knowledge.
  web_search: '搜索网页',
  knowledge_search: '检索个人知识库',
  knowledge_read: '读取知识文档',

  // Location / weather / itinerary.
  resolve_location: '解析位置',
  search_nearby_places: '搜索附近地点',
  estimate_route: '估算路线',
  local_weather: '读取本地天气',
  'get-weather': '查询天气',
  'fetch-weather': '查询天气',
  resolve_place: '解析地点',
  plan_leg: '规划路段',
  plan_trip: '规划行程',
  save_place: '保存地点',
  list_saved_places: '读取已保存地点',
  search_along_route: '沿路线搜索',

  // Sandbox MCP. Names are namespaced by server, hence the doubled prefix.
  sandbox_sandbox_get_context: '读取沙盒环境',
  sandbox_sandbox_get_packages: '查看可用工具',
  sandbox_sandbox_load_skill: '加载技能',
  sandbox_sandbox_convert_to_markdown: '转换文档',
  sandbox_browser_get_text: '读取网页文本',
  sandbox_browser_get_markdown: '读取网页内容',
  sandbox_browser_get_info: '查看网页信息',

  // Device bridge and the individual device capabilities behind it.
  call_android_device: '调用手机能力',
  'device.get_device_status': '读取设备状态',
  'device.get_current_city': '获取当前城市',
  'device.get_precise_location': '获取精确位置',
  'device.location_diagnostics': '定位诊断',
  'device.read_health_summary': '读取健康摘要',
  'device.schedule_local_reminder': '设置本地提醒',
  'device.open_deep_link': '打开应用链接',
  'device.speak_briefing': '播报简报',
  'device.update_live_activity': '更新实时活动',
  'device.save_parking_pin': '保存停车位置',
  'device.create_shopping_checklist': '创建购物清单',
  'device.toggle_checklist_item': '勾选清单项',
  'device.calendar_list_events': '读取日程',
  'device.calendar_upsert_event': '更新日程',
  'device.calendar_delete_event': '删除日程',
  'device.set_alarm_or_timer': '设置闹钟',
  'device.search_contact': '搜索联系人',
  'device.send_sms': '发送短信',
  'device.place_call': '拨打电话',
  'device.reply_notification': '回复通知',
  'device.get_usage_summary': '读取使用时长',
  'device.read_call_log': '读取通话记录',
  'device.list_installed_apps': '读取应用列表',
  'device.read_recent_screenshot': '识别最近截图',
  'device.android_phone_use': '操作手机界面',
  'device.android_permission_status': '检查权限状态',
};

/** True for snake_case / kebab-case / dotted machine identifiers. */
function looksLikeIdentifier(value: string): boolean {
  return /^[a-z0-9]+(?:[._-][a-z0-9]+)+$/i.test(value);
}

/**
 * Maps a tool name (or an already-human label) to what the pill should show.
 *
 * Already-Chinese labels pass through untouched, so re-rendering a persisted
 * step cannot double-translate it.
 */
export function humanizeToolLabel(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '执行操作';

  const mapped = TOOL_LABELS[value] ?? TOOL_LABELS[value.toLowerCase()];
  if (mapped) return mapped;

  if (!looksLikeIdentifier(value)) return value;

  // Unknown MCP / plugin tools: name the family rather than the function.
  if (value.startsWith('sandbox_browser_')) return '浏览器操作';
  if (value.startsWith('sandbox_sandbox_')) return '沙盒操作';
  if (value.startsWith('knowledge_')) return '检索知识库';
  if (value.startsWith('device.')) return '调用手机能力';
  return '执行操作';
}
