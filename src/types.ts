// Shared data model for the release workbench and workitem automation.

export interface TimerLike {
  unref?(): void
}

export interface AppInfo {
  name: string
  id: string
  description: string
}

export interface AppWithFavorite extends AppInfo {
  favoriteCount: number
}

export interface FavoriteEntry {
  count: number
  lastAt: string
}

export interface RunJob {
  id: string
  name: string
  status: string
  stageName: string
}

export interface RunLog {
  jobId: string
  name: string
  at: string
  content: string
}

export interface DeployAttempt {
  state: string
  at?: string
  sn?: string
  error?: string
  reason?: string
}

export interface DeployOrder {
  sn: string
  name?: string
  envName?: string
  state: string
  createdAt?: string
  updatedAt?: string
}

export interface RunRef {
  appName: string
  workflowSn: string
  stageSn: string
  pipelineRunId: string
}

export interface Run extends RunRef {
  id: string
  envName: string
  branch: string
  workflowName: string
  pipelineId: string | null
  status: string
  createdAt: string
  updatedAt: string
  jobs: RunJob[]
  logs: RunLog[]
  deployAttempt: DeployAttempt | null
  deployOrder: DeployOrder | null
  canceledPipeline: boolean
  canceledByUser?: boolean
  cancelAttempted?: boolean
  cancelError?: string
  lastError: string
  failureLogsCollected?: boolean
}

export interface ReleaseState {
  organizationId: string
  apps: AppInfo[]
  appsFetchedAt: number
  favorites: Record<string, FavoriteEntry>
  runs: Run[]
}

// Workitem automation state.

export type WorkitemJobKey = 'start' | 'finish'
export type CanonicalStatusKey = 'TODO' | 'IN_PROGRESS' | 'DONE'

export interface WorkitemJobSettings {
  enabled: boolean
  time: string
  lastRunDate: string
  lastStatus: string
}

export interface CatchUpSettings {
  mode: string
  windowHours: number
}

export interface ResolvedStatusType {
  typeId: string
  typeName: string
  workflowName: string
  statuses: Array<{ id: string; name: string; nameEn: string; displayName: string; key: CanonicalStatusKey | null }>
  resolved: Record<string, string>
}

export interface StatusCacheProject {
  name: string
  fetchedAt: number
  types: Record<string, ResolvedStatusType>
  error: string
}

export interface StatusCache {
  organizationId: string
  fetchedAt: number
  projects: Record<string, StatusCacheProject>
}

export interface WorkitemRunItem {
  projectId: string
  projectName: string
  workitemId: string
  serialNumber: string
  subject: string
  result: string
  error: string
  effortSkipped?: boolean
  actualTime?: number
}

export interface WorkitemRunFailedProject {
  projectId: string
  projectName: string
  error: string
}

export interface WorkitemRunCounts {
  total: number
  ok: number
  failed: number
  verifyFailed: number
}

export interface WorkitemRun {
  id: string
  job: string
  date: string
  trigger: string
  scheduledTime: string
  startedAt: string
  finishedAt: string
  status: string
  note: string
  error: string
  counts: WorkitemRunCounts
  failedProjects: WorkitemRunFailedProject[]
  items: WorkitemRunItem[]
}

export interface WorkitemState {
  organizationId: string
  userId: string
  jobs: Record<string, WorkitemJobSettings>
  catchUp: CatchUpSettings
  statusOverrides: Record<string, string>
  statusCache: StatusCache
  runs: WorkitemRun[]
}

export interface WorkitemFlow {
  label: string
  tone: string
  abnormal: boolean
}

export interface TodayCounts {
  total: number
  todo: number
  inProgress: number
  done: number
  other: number
  abnormal: number
}

export interface TodayWorkitem {
  projectId: string
  projectName: string
  workitemId: string
  serialNumber: string
  subject: string
  statusId: string
  statusName: string
  statusKey: CanonicalStatusKey | null
  planStart: string
  expectedHours: number | null
  flow?: WorkitemFlow
}

export interface TodayResult {
  ok: boolean
  date: string
  counts: TodayCounts
  items: TodayWorkitem[]
  errors: WorkitemRunFailedProject[]
}

export interface AiToolsState {
  enabled: boolean
  disabled: string[]
}

export interface AiToolInfo {
  name: string
  label: string
  group: string
  risk: boolean
  hint: string
  enabled: boolean
}

export interface AiToolsSnapshot {
  ok: true
  enabled: boolean
  tools: AiToolInfo[]
}

export interface AppState extends ReleaseState {
  version: number
  workitems: WorkitemState
  aiTools: AiToolsState
}