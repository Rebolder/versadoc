export type Role = 'READER' | 'AUTHOR' | 'ADMIN';
export type VersionStatus = 'DRAFT' | 'PUBLISHED' | 'REPLACED';
export type ChangeKind = 'MAJOR' | 'MINOR';
export type AnswerStatus = 'ANSWER' | 'REFUSAL' | 'FRAGMENTS_ONLY';
export type AssistantProgressPhase = 'WAITING' | 'VALIDATING' | 'SEARCHING' | 'PREPARING' | 'GENERATING' | 'VERIFYING' | 'COMPLETE';

export interface ProblemError {
  field?: string;
  message?: string;
}

export interface Problem {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
  errors?: ProblemError[];
}

export interface TokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
}

export interface Membership {
  workspaceId: number;
  workspace: string;
  description?: string | null;
  roles: Role[];
}

export interface UserInfo {
  userId: number;
  email: string;
  fullName: string;
  active: boolean;
  systemAdmin: boolean;
  memberships: Membership[];
}

export interface DocumentItem {
  documentId: number;
  title: string;
  type: string;
  workspace: string;
  workspaceId: number;
  version: string;
  status: VersionStatus;
  publishedAt: string | null;
}

export interface DocumentPage {
  items: DocumentItem[];
  page: number;
  totalElements: number;
}

export interface VersionSummary {
  versionId: number;
  number: string;
  status: VersionStatus;
  author: string;
  createdAt: string;
  publishedAt?: string | null;
  replacedAt?: string | null;
  changeNote?: string | null;
}

export interface VersionFull extends VersionSummary {
  text: string;
  contentHash: string;
  hasSourceFile: boolean;
}

export interface DocumentCard {
  documentId: number;
  title: string;
  type: string;
  workspaceId: number;
  owner: string;
  createdAt: string;
  current: VersionSummary | null;
}

export interface SectionChange {
  section: string;
  change: 'ADDED' | 'REMOVED' | 'CHANGED';
  before: string | null;
  after: string | null;
}

export interface VersionSaved {
  version: VersionSummary;
  changes: SectionChange[];
}

export interface ChangeSummary {
  versionId: number;
  summary: string;
  changes: SectionChange[];
}

export interface Citation {
  n: number;
  documentId: number;
  document: string;
  version: string;
  section: string | null;
  score: number;
  excerpt: string;
}

export interface AnswerResponse {
  messageId?: number;
  sessionId?: number;
  status: AnswerStatus;
  text: string;
  citations?: Citation[];
}

export interface AssistantProgressResponse {
  phase: AssistantProgressPhase;
}

export interface DraftResponse {
  status: AnswerStatus;
  text: string;
  citations?: Citation[];
}

export interface SessionSummary {
  sessionId: number;
  createdAt: string;
  firstQuestion: string | null;
}

export interface ChatMessage {
  messageId: number;
  role: 'user' | 'assistant';
  content: string;
  isRefusal?: boolean;
  rating?: 1 | -1 | null;
  createdAt: string;
  citations?: Citation[];
}

export interface DocumentType {
  typeId: number;
  name: string;
  description?: string | null;
}

export interface Workspace {
  workspaceId: number;
  name: string;
  description?: string | null;
}

export interface AuditRecord {
  createdAt: string;
  actor: string;
  action: string;
  entityType: string;
  entityId?: number | null;
  details?: Record<string, unknown>;
}

export interface ActivityRow {
  workspace: string;
  author: string;
  versionsSaved: number;
  versionsPublished: number;
}

export interface RagSettings {
  embeddingModel: string;
  dimension: number;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  minScore: number;
  contextLimit: number;
  questionLimit: number;
}

export interface SummaryReport {
  versions: { status: VersionStatus; versions: number; documents: number }[];
  assistant: {
    questions: number;
    answers: number;
    refusals: number;
    refusalPercent: number | null;
  };
}
