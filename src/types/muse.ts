export type AgentRunState = 'idle' | 'thinking' | 'working' | 'waiting_approval';

export interface AgentStatus {
  state: AgentRunState;
  statusText: string;
  activeTaskCount: number;
  pendingApprovalCount: number;
}

export type MessageKind =
  | 'text'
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
  | 'undo_receipt';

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

export interface ChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'agent' | 'system';
  kind: MessageKind;
  content?: string;
  createdAt: string;
  isStreaming?: boolean;
  isProactive?: boolean;
  proactiveSource?: string;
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
}

export interface IdeaCard {
  id: string;
  title: string;
  description: string;
  category: 'daily' | 'productivity' | 'finance' | 'health' | 'shopping';
  isDaily?: boolean;
  contextHint: string;
  promptToRun: string;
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
