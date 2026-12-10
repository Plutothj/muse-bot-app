export type AgentRunState = 'idle' | 'thinking' | 'working' | 'waiting_approval';

export interface AgentStatus {
  state: AgentRunState;
  statusText: string;
  activeTaskCount: number;
  pendingApprovalCount: number;
}

export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high';
export type ModelTierTag = 'fast' | 'standard' | 'heavy' | 'vision';

export interface CloudModelEntry {
  id: string;
  label: string;
  description: string;
  tier: ModelTierTag;
  supportsThinking: boolean;
  supportsVision: boolean;
  visionSupport?: 'supported' | 'unsupported' | 'unknown';
  costHint: string;
  isPreset: boolean;
  providerId?: string;
  available?: boolean;
}

export interface ModelProviderEntry {
  id: string;
  label: string;
  baseUrl: string;
  configured: boolean;
  models: CloudModelEntry[];
  updatedAt: string | null;
}

export interface ModelPreference {
  mode: 'auto' | 'manual';
  modelId: string | null;
  thinkingLevel: ThinkingLevel;
}

export interface ReasoningPayload {
  id: string;
  text: string;
  status: 'thinking' | 'done';
  durationMs?: number;
}

export type MessageKind =
  | 'text'
  | 'reasoning'
  | 'tool_progress'
  | 'browser_live'
  | 'approval_request'
  | 'artifact_card'
  | 'proactive_notice'
  | 'a2ui_surface'
  | 'parallel_plan'
  | 'workflow_proposal'
  // Zero-risk interaction cards, deliberately distinct from `approval_request`:
  // they must never look like an approval, or the confirm tap stops carrying
  // weight when it actually matters.
  | 'choice_card'
  | 'input_card'
  | 'takeover_card'
  | 'undo_receipt'
  // A local guidance card shown when a device tool needs a permission grant.
  // Never sent by the server; the app appends it when a tool fails.
  | 'permission_card';

/**
 * Lifecycle shared by every interactive card.
 *
 * `superseded` is the important one: a pending choice the user ignored and then
 * typed past. Hiding it loses what was asked; leaving it live lets a stale
 * option be tapped after the conversation moved on.
 */
export type CardLifecycleStatus =
  | 'pending'
  | 'submitting'
  | 'resolved'
  | 'rejected'
  | 'expired'
  | 'superseded';

export type ChoiceCardOption = {
  id: string;
  label: string;
  description?: string;
  badge?: string;
};

export type InputFieldType =
  | 'text'
  | 'single_select'
  | 'multi_select'
  | 'slider'
  | 'toggle'
  | 'datetime';

export type InputFieldSpec = {
  name: string;
  label: string;
  type: InputFieldType;
  required: boolean;
  placeholder?: string;
  defaultValue?: unknown;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
};

export type InputCardPayload = {
  interactionId: string;
  threadId: string;
  title: string;
  subtitle?: string;
  submitLabel: string;
  fields: InputFieldSpec[];
  status: CardLifecycleStatus;
  resolvedSummary?: string;
  createdAt: string;
};

export type TakeoverCardPayload = {
  interactionId: string;
  threadId: string;
  title: string;
  reason: string;
  targetApp?: string;
  resumeHint?: string;
  status: CardLifecycleStatus;
  createdAt: string;
};

export type ChoiceCardPayload = {
  interactionId: string;
  threadId: string;
  title: string;
  subtitle?: string;
  mode: 'single' | 'multi';
  allowFreeText: boolean;
  options: ChoiceCardOption[];
  status: CardLifecycleStatus;
  /** Single-line receipt shown once the card collapses. */
  resolvedSummary?: string;
  createdAt: string;
};

export type PlanStepStatus =
  | 'pending'
  | 'running'
  | 'waiting_approval'
  | 'done'
  | 'failed'
  | 'cancelled';

export type PlanAgent = 'research' | 'builder' | 'finance' | 'android';

export interface PlanTaskNode {
  taskId: string;
  title: string;
  assignedAgent: PlanAgent;
  status: PlanStepStatus;
  dependsOn?: string[];
  progressText?: string;
  durationMs?: number;
  artifactId?: string;
  error?: string;
}

export interface ParallelPlanState {
  planId: string;
  threadId: string;
  goalSummary: string;
  tasks: PlanTaskNode[];
  updatedAt: string;
}

export type WorkflowTrigger =
  | { type: 'cron'; cronExpr: string; humanLabel: string }
  | { type: 'context_event'; eventType: string; condition?: string; humanLabel: string }
  | { type: 'manual'; humanLabel: string };

export interface WorkflowStepDef {
  stepId: string;
  label: string;
  agentOrTool: string;
  requiresApproval?: boolean;
  prompt?: string;
}

export type WorkflowOutputSurface = 'feed' | 'chat_proactive' | 'artifact';

export interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger: WorkflowTrigger;
  steps: WorkflowStepDef[];
  outputSurface: WorkflowOutputSurface;
  lastRunAt?: string;
  lastRunStatus?: 'success' | 'failed' | 'waiting_approval' | 'running' | 'cancelled';
  nextRunAt?: string;
  timezone?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalPayload {
  approvalId: string;
  actionType: 'send_email' | 'calendar_write' | 'external_post' | 'other';
  serviceName: string;
  title: string;
  riskLevel: 'medium' | 'high';
  details: Array<{ label: string; value: string }>;
  allowedScopes: Array<'once' | 'task' | 'always'>;
  selectedScope: 'once' | 'task' | 'always';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  /** True when drafted autonomously by the Proactive Brain (not requested in chat). */
  proactiveOrigin?: boolean;
  /** Short explanation of why the Proactive Brain proposed this action. */
  proactiveReason?: string;
}

export interface BrowserLivePayload {
  sessionId: string;
  url: string;
  domain: string;
  stepCaption: string;
  previewImageUrl?: string;
  isLive: boolean;
}

export interface ArtifactRef {
  id: string;
  title: string;
  type: 'interactive_web' | 'spreadsheet' | 'document' | 'pdf' | 'media';
  summary: string;
  updatedAt: string;
  htmlContent?: string;
  fileUrl?: string;
  goalId?: string;
}

export type PermissionCardPayload = {
  permission:
    | 'post_notifications'
    | 'location'
    | 'calendar'
    | 'battery'
    | 'motion'
    | 'health'
    | 'notification_listener'
    | 'notifications' // legacy alias for notification_listener
    | 'usage'
    | 'contacts'
    | 'microphone'
    | 'camera'
    | 'accessibility'
    | 'comms'
    | 'call_log'
    | 'photos';
  title: string;
  reason: string;
  status: 'pending' | 'granted' | 'dismissed';
  /** Persisted replay outcome so scrolling away never resets the card. */
  resultText?: string;
  /**
   * The exact call that failed on a missing grant. Only read-only tools are
   * replayed automatically: a write would skip the approval the original turn never got.
   */
  retry?: { tool: string; args: Record<string, unknown>; requiresUserConfirm?: boolean };
  createdAt: string;
};

export interface ChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'agent' | 'system';
  kind: MessageKind;
  content?: string;
  createdAt: string;
  /**
   * Assistant message this row belongs to. Tool progress is persisted as its own
   * row, but it must render *before* the reply that produced it: the server
   * stamps the assistant row when the turn starts, while the pill is created
   * when the tool call arrives, so a plain timestamp sort can put the pill below
   * the reply it belongs to. The transcript re-anchors by this id instead.
   */
  parentMessageId?: string;
  isStreaming?: boolean;
  isProactive?: boolean;
  proactiveSource?: string;
  proactiveDedupTopic?: string;
  deliveryState?: 'queued' | 'sent' | 'failed';
  toolSteps?: Array<{
    id: string;
    label: string;
    status: 'running' | 'done' | 'error';
    /** Wall-clock cost, filled in when the step settles. */
    durationMs?: number;
    /** Epoch ms the step started, used to measure durationMs on completion. */
    startedAt?: number;
  }>;
  approval?: ApprovalPayload;
  browserLive?: BrowserLivePayload;
  artifact?: ArtifactRef;
  a2uiSurfaceId?: string;
  /** File names shown as chips under a user bubble. */
  attachmentNames?: string[];
  /**
   * Local image URIs for the attachment grid. Names alone forced the bubble to
   * render every photo as a text chip, which is what made shared screenshots
   * unreadable in the transcript.
   */
  attachmentUris?: string[];
  plan?: ParallelPlanState;
  workflow?: WorkflowRecord;
  choice?: ChoiceCardPayload;
  input?: InputCardPayload;
  takeover?: TakeoverCardPayload;
  permission?: PermissionCardPayload;
  reasoning?: ReasoningPayload;
}

export interface IdeaCard {
  id: string;
  title: string;
  description: string;
  category: 'daily' | 'productivity' | 'finance' | 'health' | 'shopping';
  isDaily?: boolean;
  contextHint: string;
  promptToRun: string;
  /** Set for ideas captured on this device; server ideas may not carry one. */
  createdAt?: string;
}

export interface GoalItem {
  id: string;
  title: string;
  progress: number;
  status: 'active' | 'needs_input' | 'completed';
  scheduleLabel?: string;
  steps: Array<{ id: string; text: string; done: boolean }>;
  linkedArtifactIds: string[];
  linkedThreadId?: string;
}

export interface FeedEdition {
  id: string;
  title: string;
  editionLabel: string;
  summaryBullets: string[];
  isRead: boolean;
  createdAt: string;
}

export interface ActivityEntry {
  id: string;
  label: string;
  detail: string;
  at: string;
  status: 'running' | 'done' | 'error' | 'waiting';
}

export interface PermissionGrant {
  id: string;
  service: string;
  scope: string;
  duration: string;
}
