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
  | 'a2ui_surface';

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
  toolSteps?: Array<{ id: string; label: string; status: 'running' | 'done' | 'error' }>;
  approval?: ApprovalPayload;
  browserLive?: BrowserLivePayload;
  artifact?: ArtifactRef;
  /** Surface id for `kind: 'a2ui_surface'`; the payload lives in useA2UIStore. */
  a2uiSurfaceId?: string;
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
