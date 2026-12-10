/**
 * Human labels for every tool the agent can call.
 *
 * The server attaches a label to `data-tool-progress`, but two paths still
 * reach the UI with a raw function name: messages persisted before a label was
 * added, and Mastra/MCP built-in tools (such as camelCase `updateWorkingMemory`
 * or `knowledge_list`). Every tool step renders through this map so a raw
 * English identifier never leaks into the transcript.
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
  run_user_workflow: '试跑自动化流程',
  run_user_skill: '运行你的技能',

  // Mastra built-in memory tools (camelCase & snake_case).
  updateWorkingMemory: '更新个人画像',
  update_working_memory: '更新个人画像',
  workingMemory: '更新个人画像',
  working_memory: '更新个人画像',
  recallMemory: '检索长期记忆',
  recall_memory: '检索长期记忆',
  searchMemory: '检索长期记忆',
  memory_search: '检索长期记忆',
  recall: '检索长期记忆',
  saveMemory: '保存记忆',
  save_memory: '保存记忆',

  // Artifacts and spaces.
  publish_artifact: '生成交互卡片',
  publish_feed: '写入简报',
  publish_itinerary: '生成行程',
  upsert_goal: '更新目标进度',
  create_idea: '记录新想法',

  // Search and knowledge (Mastra Knowledge read/write/pin tools).
  web_search: '搜索网页',
  knowledge_search: '检索个人知识库',
  searchKnowledge: '检索个人知识库',
  knowledge_read: '读取知识文档',
  readKnowledge: '读取知识文档',
  knowledge_list: '浏览知识库目录',
  listKnowledge: '浏览知识库目录',
  knowledge_page: '编辑知识文档',
  upsertKnowledge: '编辑知识文档',
  knowledge_note: '记录知识笔记',
  knowledge_pin: '置顶关键知识',
  calculate: '计算数值',

  // Location / weather / itinerary.
  resolve_location: '解析位置',
  search_nearby_places: '搜索附近地点',
  estimate_route: '估算路线',
  local_weather: '查询本地天气',
  resolve_place: '解析地点',
  plan_leg: '规划路段',
  plan_trip: '规划行程',
  save_place: '保存地点',
  list_saved_places: '读取已保存地点',
  search_along_route: '沿路线搜索',

  // Sub-agents (full names & short lane aliases used in workflow steps).
  research: '深度调研',
  builder: '构建内容',
  finance: '财务分析',
  android: '操作手机',
  researchSubAgent: '深度调研',
  'agent-researchSubAgent': '深度调研',
  'research-sub-agent': '深度调研',
  builderSubAgent: '构建内容',
  'agent-builderSubAgent': '构建内容',
  'builder-sub-agent': '构建内容',
  financeSubAgent: '财务分析',
  'agent-financeSubAgent': '财务分析',
  'finance-sub-agent': '财务分析',
  androidSubAgent: '操作手机',
  'agent-androidSubAgent': '操作手机',
  'android-sub-agent': '操作手机',
  itineraryAgent: '规划行程',
  'agent-itineraryAgent': '规划行程',
  'itinerary-agent': '规划行程',

  // Sandbox MCP. Names are namespaced by server, hence the doubled prefix.
  sandbox_sandbox_get_context: '读取沙盒环境',
  sandbox_sandbox_get_packages: '查看可用工具',
  sandbox_sandbox_load_skill: '加载技能',
  sandbox_sandbox_convert_to_markdown: '转换文档',
  sandbox_sandbox_execute_bash: '执行命令行',
  sandbox_sandbox_execute_code: '运行代码',
  sandbox_sandbox_file_operations: '读写沙盒文件',
  sandbox_sandbox_str_replace_editor: '编辑文件',
  sandbox_browser_get_text: '读取网页文本',
  sandbox_browser_get_markdown: '读取网页内容',
  sandbox_browser_get_info: '查看网页信息',
  sandbox_browser_navigate: '打开网页',
  sandbox_browser_click: '点击网页元素',
  sandbox_browser_type: '输入网页内容',
  sandbox_browser_scroll: '滚动网页',
  sandbox_browser_screenshot: '截取网页画面',
  sandbox_browser_gui_execute_action: '操作云端浏览器',
  sandbox_file_read: '读取文件',
  sandbox_file_write: '写入文件',
  sandbox_file_list: '列出文件',
  sandbox_shell_exec: '执行命令',
  sandbox_jupyter_execute: '运行数据分析',
  sandbox_markitdown_convert: '解析文档',

  // Device bridge and the individual device capabilities behind it.
  call_android_device: '调用手机能力',
  'device.get_device_status': '读取设备状态',
  'device.get_current_city': '获取当前城市',
  'device.get_precise_location': '获取精确位置',
  'device.get_location_snapshot': '获取当前位置',
  'device.get_motion_status': '读取运动状态',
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
  'device.read_clipboard': '读取剪贴板',
  'device.android_phone_use': '操作手机界面',
  'device.android_permission_status': '检查权限状态',
};

const LOWER_TOOL_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(TOOL_LABELS).map(([key, label]) => [key.toLowerCase(), label]),
);

function containsChinese(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value);
}

/**
 * True for any raw ASCII machine identifier (camelCase, PascalCase, snake_case,
 * kebab-case, dotted, or single English word such as `updateWorkingMemory` or
 * `bash`) that has no Chinese characters and should never show raw in the UI.
 */
function looksLikeIdentifier(value: string): boolean {
  return !containsChinese(value) && /^[a-z0-9._:/-]+$/i.test(value);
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

  const mapped = TOOL_LABELS[value] ?? LOWER_TOOL_LABELS[value.toLowerCase()];
  if (mapped) return mapped;

  if (!looksLikeIdentifier(value)) return value;

  const lower = value.toLowerCase();

  // Unknown Mastra / MCP / plugin tools: map by semantic family so raw English
  // identifiers never appear in the chat transcript.
  if (lower.includes('workingmemory') || lower.includes('working_memory')) return '更新个人画像';
  if (lower.includes('memory') || lower.includes('recall')) return '读写个人记忆';
  if (lower.includes('knowledge')) return '检索个人知识库';
  if (lower.includes('browser')) return '浏览器操作';
  if (lower.includes('calendar')) return '处理日程';
  if (lower.includes('weather')) return '查询天气';
  if (lower.includes('location') || lower.includes('place') || lower.includes('route') || lower.includes('trip')) {
    return '位置与行程';
  }
  if (lower.includes('contact') || lower.includes('sms') || lower.includes('call')) return '通信与联系人';
  if (lower.includes('alarm') || lower.includes('reminder') || lower.includes('timer')) return '提醒与闹钟';
  if (lower.includes('health') || lower.includes('motion')) return '读取健康与运动';
  if (lower.includes('search') || lower.includes('web') || lower.includes('fetch')) return '搜索网页';
  if (lower.includes('bash') || lower.includes('shell') || lower.includes('code') || lower.includes('exec') || lower.includes('jupyter')) {
    return '运行沙盒任务';
  }
  if (lower.includes('file') || lower.includes('editor') || lower.includes('markdown')) return '处理文件';
  if (lower.startsWith('sandbox_')) return '沙盒操作';
  if (lower.startsWith('device.')) return '调用手机能力';
  if (lower.includes('agent')) return '协同子助理';
  return '执行操作';
}
