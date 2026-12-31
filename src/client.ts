import * as React from 'react'
import type { AiToolInfo, AiToolsSnapshot, AppWithFavorite, Run, RunJob, RunLog, TodayResult, WorkitemRun } from './types.js'

type JsonRecord = Record<string, unknown>
const isRecord = (value: unknown): value is JsonRecord => value !== null && typeof value === 'object' && !Array.isArray(value)

const h = React.createElement
const { useState, useEffect, useRef, useMemo } = React
const PACKAGE = 'dsh-yunxiao-appstack'
const SERVICE = 'yunxiaoAppstack'
const PANEL_ID = 'dsh-yunxiao-appstack-workbench'
const BRANCHES: Record<string, string> = { 测试: 'test', 开发: 'dev', UAT: 'master', 生产: 'master', test: 'test', dev: 'dev', uat: 'master', prod: 'master' }
const ENV_TONE: Record<string, string> = { 测试: 'blue', 开发: 'teal', UAT: 'amber', 生产: 'red', test: 'blue', dev: 'teal', uat: 'amber', prod: 'red' }
const branchDefault = (name: unknown): string => {
  const key = name == null ? '' : String(name)
  return BRANCHES[key] || BRANCHES[key.toLowerCase()] || ''
}
const TERMINAL = new Set(['SUCCESS', 'FAIL', 'FAILED', 'CANCELED', 'CANCELLED'])
const ORDER_TERMINAL = new Set(['SUCCESS', 'FAILED', 'FAIL', 'CANCELED', 'CANCELLED'])
const WORKITEM_JOB_LABELS: Record<string, string> = { start: '待处理 → 处理中', finish: '处理中 → 已完成 + 登记工时' }
const WORKITEM_JOB_HINTS: Record<string, string> = { start: '把计划开始时间为今天、状态为「待处理」的工作项改为「处理中」。', finish: '把计划开始时间为今天、状态为「处理中」的工作项登记实际工时并改为「已完成」。' }
const WORKITEM_JOB_STATUS: Record<string, string> = { idle: '未执行', running: '执行中', ok: '成功', partial: '部分失败', failed: '失败', skipped: '已跳过', interrupted: '已中断' }
const WORKITEM_RUN_STATUS: Record<string, [string, string]> = { running: ['执行中', 'blue'], ok: ['成功', 'green'], partial: ['部分失败', 'amber'], failed: ['失败', 'red'], skipped: ['已跳过', 'amber'], interrupted: ['中断', 'red'] }
const WORKITEM_TRIGGER: Record<string, string> = { schedule: '定时', 'catch-up': '补跑', manual: '手动' }
const WORKITEM_ITEM_RESULT: Record<string, [string, string]> = { ok: ['成功', 'green'], failed: ['失败', 'red'], verifyFailed: ['校验失败', 'red'] }
const catchUpLabel = (catchUp?: { mode?: string; windowHours?: number } | null): string => {
  const mode = catchUp && catchUp.mode
  if (mode === 'off') return '补跑：不补跑'
  if (mode === 'window') return `补跑：${Number(catchUp?.windowHours) || 2} 小时内`
  return '补跑：当天补跑'
}
const fmtLocal = (iso?: string | number | null): string => iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : ''

interface StatusInfo {
  ok: boolean
  hasToken: boolean
  masked?: string
  writable?: boolean
  credentialStore?: boolean
  configured: boolean
  organizationId: string
  refreshedAt?: number | null
  activeRuns?: number
}

interface Snapshot {
  apps: AppWithFavorite[]
  favorites: Record<string, { count?: number }>
  runs: Run[]
  refreshedAt: number | null
  organizationId: string
}

interface EnvOption {
  name: string
  descriptiveName?: string
  state?: string
  apps?: string[]
}

interface ToastNotice {
  text: string
  bad: boolean
}

interface ConfirmTarget {
  runId: string
  appName: string
}

interface WorkitemJobPublic {
  enabled: boolean
  time: string
  lastRunDate: string
  lastStatus: string
  nextRunAt: string | null
}

interface StatusResolution {
  fetchedAt: number | null
  dynamicProjects: number
  fallbackProjects: number
  failedProjects: Array<{ projectId: string; name?: string; error: string }>
}

interface WorkitemSnapshot {
  ok: boolean
  configured: boolean
  token: { hasToken: boolean; masked?: string; writable?: boolean; credentialStore?: boolean }
  organizationId: string
  userId: string
  jobs: Record<string, WorkitemJobPublic>
  catchUp: { mode: string; windowHours: number }
  statusOverrides: Record<string, string>
  statusResolution: StatusResolution
  runs: WorkitemRun[]
}

interface ListAppsResponse {
  apps: AppWithFavorite[]
  refreshedAt: number | null
}

interface EnvironmentsResponse {
  environments: EnvOption[]
}

interface ExecuteResultItem {
  ok: boolean
  appName?: string
  error?: string
}

interface ExecuteResponse {
  ok?: boolean
  results?: ExecuteResultItem[]
  error?: string
  started?: number
  snapshot?: Run[]
}

interface SnapshotResponse {
  snapshot?: Run[]
}

interface RunWorkitemResponse {
  snapshot?: WorkitemSnapshot | null
}

interface UiWorkspaceService {
  startSession(fresh: undefined, options: { prompt: string; whenDraftExists: string }): void
}

interface SettingsModalProps {
  status: StatusInfo | null
  initialOrg: string
  onClose: () => void
  onSaved: (status: StatusInfo) => void | Promise<void>
}

interface RunDetailProps {
  run: Run
  onClose: () => void
  onSync: () => void | Promise<void>
  onLoadLog: (runId: string, job: RunJob) => void | Promise<void>
  onAskAi: () => void
  onCancel: () => void
  onRetryDeploy: () => void
  onRemove: () => void | Promise<void>
}

interface WorkitemsPanelProps {
  toast: (text: unknown, bad?: unknown) => void
  onViewChange: (view: 'release' | 'workitems') => void
}

interface WorkitemSettingsModalProps {
  snap: WorkitemSnapshot
  onClose: () => void
  onSaved: (next: WorkitemSnapshot) => void
  onResolved: (next: WorkitemSnapshot) => void
  toast: (text: unknown, bad?: unknown) => void
}

interface AiToolsModalProps {
  onClose: () => void
  toast: (text: unknown, bad?: unknown) => void
}

    const css = `
      .yxa-page{--yxa-accent:var(--dsw-alias-brand-primary,#4f7cff);--yxa-ink:var(--dsw-alias-label-primary,#16181d);--yxa-muted:var(--dsw-alias-label-secondary,#667085);--yxa-faint:var(--dsw-alias-label-tertiary,#98a2b3);--yxa-line:var(--dsw-alias-border-l1,rgba(16,24,40,.1));--yxa-card:var(--dsw-alias-bg-layer-2,#fff);--yxa-soft:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1,#f6f7f9));--yxa-hover:var(--dsw-alias-interactive-bg-hover,rgba(16,24,40,.05));--yxa-green:var(--dsw-alias-state-success-primary,#12a150);--yxa-red:var(--dsw-alias-state-error-primary,#e5484d);--yxa-amber:var(--dsw-alias-state-warn-primary,#d97706);--yxa-blue:var(--dsw-alias-state-business-primary,#3b6cf6);box-sizing:border-box;height:100%;overflow:auto;background:var(--yxa-bg,var(--dsw-alias-bg-layer-1,#f7f8fa));color:var(--yxa-ink);font-family:var(--dsh-font-family-ui,var(--dsw-font-family-ui,system-ui),system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif);font-size:14px;line-height:1.5}
      .yxa-page *,.yxa-page *::before,.yxa-page *::after{box-sizing:border-box}
      .yxa-page button,.yxa-page input{font:inherit}
      .yxa-page button{cursor:pointer}
      .yxa-page button:disabled{cursor:not-allowed;opacity:.5}
      .yxa-shell{max-width:1380px;margin:0 auto;padding:8px 30px 36px}
      html[data-platform='darwin'] .yxa-shell{padding-top:calc(var(--dsh-frame-top-clearance,48px) + 8px)}
      .yxa-top{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:22px}
      .yxa-eyebrow{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:700;letter-spacing:.13em;color:var(--yxa-accent);text-transform:uppercase;margin-bottom:7px}
      .yxa-title{font-size:27px;line-height:1.2;letter-spacing:-.02em;font-weight:700;margin:0}
      .yxa-sub{font-size:13px;color:var(--yxa-muted);margin:7px 0 0}
      .yxa-top-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
      .yxa-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 14px;border:1px solid var(--yxa-line);border-radius:10px;background:var(--yxa-card);color:var(--yxa-ink);font-size:13px;font-weight:600;white-space:nowrap;transition:background .15s,border-color .15s,transform .1s,box-shadow .15s}
      .yxa-btn:hover:not(:disabled){background:var(--yxa-hover);border-color:color-mix(in srgb,var(--yxa-ink) 20%,transparent)}
      .yxa-btn:active:not(:disabled){transform:translateY(1px)}
      .yxa-btn.primary{background:var(--yxa-accent);border-color:var(--yxa-accent);color:#fff;box-shadow:0 4px 12px color-mix(in srgb,var(--yxa-accent) 28%,transparent)}
      .yxa-btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--yxa-accent) 88%,#000);border-color:transparent}
      .yxa-btn.danger{color:var(--yxa-red);border-color:color-mix(in srgb,var(--yxa-red) 35%,var(--yxa-line))}
      .yxa-btn.ghost{border-color:transparent;background:transparent}
      .yxa-btn.small{height:30px;padding:0 10px;font-size:12px;border-radius:8px}
      .yxa-btn.icon{width:36px;padding:0}
      .yxa-btn.small.icon{width:30px}
      .yxa-spin{animation:yxa-rotate .9s linear infinite}
      @keyframes yxa-rotate{to{transform:rotate(360deg)}}
      .yxa-status{display:inline-flex;align-items:center;gap:7px;height:34px;padding:0 11px;border-radius:999px;border:1px solid var(--yxa-line);background:var(--yxa-card);font-size:12px;color:var(--yxa-muted);max-width:270px}
      .yxa-status i{width:7px;height:7px;border-radius:50%;background:var(--yxa-faint);flex:none}
      .yxa-status.on i{background:var(--yxa-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--yxa-green) 18%,transparent)}
      .yxa-status span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .yxa-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:18px}
      .yxa-stat{display:flex;align-items:center;gap:12px;padding:14px 16px;border:1px solid var(--yxa-line);border-radius:14px;background:var(--yxa-card);min-width:0}
      .yxa-stat-ico{width:36px;height:36px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:none;background:color-mix(in srgb,var(--yxa-accent) 10%,transparent);color:var(--yxa-accent)}
      .yxa-stat:nth-child(2) .yxa-stat-ico{background:color-mix(in srgb,var(--yxa-green) 11%,transparent);color:var(--yxa-green)}
      .yxa-stat:nth-child(3) .yxa-stat-ico{background:color-mix(in srgb,var(--yxa-amber) 13%,transparent);color:var(--yxa-amber)}
      .yxa-stat b{display:block;font-size:21px;line-height:1.1;font-weight:700;font-variant-numeric:tabular-nums}
      .yxa-stat small{display:block;font-size:12px;color:var(--yxa-muted);margin-top:3px}
      .yxa-grid{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(350px,.88fr);gap:16px;align-items:start}
      .yxa-card{border:1px solid var(--yxa-line);border-radius:16px;background:var(--yxa-card);overflow:hidden;min-width:0}
      .yxa-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px 0}
      .yxa-card-title{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;margin:0}
      .yxa-count{font-size:11px;font-weight:600;color:var(--yxa-muted);padding:1px 7px;border-radius:999px;background:var(--yxa-soft)}
      .yxa-apps-tools{display:flex;align-items:center;gap:10px;padding:14px 18px 12px;flex-wrap:wrap}
      .yxa-tabs{display:inline-flex;gap:2px;padding:3px;border-radius:10px;background:var(--yxa-soft)}
      .yxa-tab{height:30px;padding:0 12px;border:0;border-radius:8px;background:transparent;color:var(--yxa-muted);font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:6px}
      .yxa-tab.active{background:var(--yxa-card);color:var(--yxa-ink);box-shadow:0 1px 4px rgba(16,24,40,.12)}
      .yxa-search{flex:1 1 170px;min-width:130px;position:relative;display:flex;align-items:center}
      .yxa-search svg{position:absolute;left:10px;color:var(--yxa-faint);pointer-events:none}
      .yxa-search input{width:100%;height:36px;padding:0 10px 0 32px;border:1px solid var(--yxa-line);border-radius:10px;background:var(--yxa-soft);color:var(--yxa-ink);outline:none;font-size:13px}
      .yxa-search input:focus{border-color:var(--yxa-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--yxa-accent) 12%,transparent);background:var(--yxa-card)}
      .yxa-search input::placeholder{color:var(--yxa-faint)}
      .yxa-apps{max-height:470px;overflow:auto;padding:2px 10px 8px;scrollbar-width:thin}
      .yxa-app{display:flex;align-items:center;gap:11px;width:100%;padding:10px 10px;margin:2px 0;border:1px solid transparent;border-radius:11px;background:transparent;text-align:left;color:var(--yxa-ink);transition:background .12s,border-color .12s}
      .yxa-app:hover{background:var(--yxa-soft)}
      .yxa-app.checked{background:color-mix(in srgb,var(--yxa-accent) 7%,transparent);border-color:color-mix(in srgb,var(--yxa-accent) 28%,transparent)}
      .yxa-check{width:18px;height:18px;border-radius:6px;border:1.5px solid color-mix(in srgb,var(--yxa-ink) 25%,transparent);display:flex;align-items:center;justify-content:center;flex:none;color:#fff;background:var(--yxa-card);transition:all .12s}
      .yxa-app.checked .yxa-check{background:var(--yxa-accent);border-color:var(--yxa-accent)}
      .yxa-app-avatar{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:none;font-weight:700;font-size:13px;color:var(--yxa-accent);background:color-mix(in srgb,var(--yxa-accent) 10%,var(--yxa-card))}
      .yxa-app[data-tone="1"] .yxa-app-avatar{color:#7c5cf5;background:color-mix(in srgb,#7c5cf5 11%,var(--yxa-card))}
      .yxa-app[data-tone="2"] .yxa-app-avatar{color:#0f9f8f;background:color-mix(in srgb,#0f9f8f 11%,var(--yxa-card))}
      .yxa-app[data-tone="3"] .yxa-app-avatar{color:#db7a16;background:color-mix(in srgb,#db7a16 12%,var(--yxa-card))}
      .yxa-app[data-tone="4"] .yxa-app-avatar{color:#d65484;background:color-mix(in srgb,#d65484 11%,var(--yxa-card))}
      .yxa-app-main{flex:1;min-width:0}
      .yxa-app-name{display:block;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .yxa-app-desc{display:block;font-size:11px;color:var(--yxa-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}
      .yxa-fav{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:600;color:var(--yxa-amber);background:color-mix(in srgb,var(--yxa-amber) 11%,transparent);white-space:nowrap;flex:none}
      .yxa-empty{padding:42px 22px;text-align:center;color:var(--yxa-muted)}
      .yxa-empty-ico{width:54px;height:54px;border-radius:16px;margin:0 auto 12px;display:flex;align-items:center;justify-content:center;background:var(--yxa-soft);color:var(--yxa-accent)}
      .yxa-empty b{display:block;color:var(--yxa-ink);font-size:14px;margin-bottom:4px}
      .yxa-empty p{font-size:12px;margin:0 auto;max-width:320px}
      .yxa-deploy{border-top:1px solid var(--yxa-line);padding:15px 18px 17px;background:var(--yxa-card)}
      .yxa-deploy-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
      .yxa-label{display:block;font-size:11px;font-weight:600;color:var(--yxa-muted);margin-bottom:5px}
      .yxa-seg{display:inline-flex;flex-wrap:wrap;gap:2px;padding:3px;border-radius:10px;background:var(--yxa-soft)}
      .yxa-seg button{height:28px;min-width:44px;padding:0 9px;border:0;border-radius:7px;background:transparent;color:var(--yxa-muted);font-size:12px;font-weight:600}
      .yxa-seg button.active{background:var(--yxa-card);color:var(--yxa-ink);box-shadow:0 1px 4px rgba(16,24,40,.12)}
      .yxa-branch{flex:1 1 120px;min-width:105px}
      .yxa-branch input{width:100%;height:34px;padding:0 10px;border:1px solid var(--yxa-line);border-radius:9px;background:var(--yxa-soft);color:var(--yxa-ink);outline:none;font-size:12px}
      .yxa-branch input:focus{border-color:var(--yxa-accent);background:var(--yxa-card)}
      .yxa-selected{display:flex;align-items:center;gap:8px;margin-top:12px;min-height:28px;flex-wrap:wrap}
      .yxa-chip{display:inline-flex;align-items:center;gap:5px;height:25px;padding:0 7px 0 9px;border-radius:7px;background:color-mix(in srgb,var(--yxa-accent) 9%,transparent);color:var(--yxa-accent);font-size:11px;font-weight:600;max-width:200px}
      .yxa-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .yxa-chip button{width:16px;height:16px;border:0;padding:0;border-radius:5px;display:flex;align-items:center;justify-content:center;background:transparent;color:inherit;flex:none}
      .yxa-chip button:hover{background:color-mix(in srgb,var(--yxa-accent) 16%,transparent)}
      .yxa-muted{color:var(--yxa-muted);font-size:12px}
      .yxa-error{display:flex;align-items:flex-start;gap:8px;margin:10px 18px 0;padding:10px 12px;border:1px solid color-mix(in srgb,var(--yxa-red) 25%,transparent);background:color-mix(in srgb,var(--yxa-red) 7%,transparent);border-radius:10px;color:var(--yxa-red);font-size:12px}
      .yxa-error button{margin-left:auto;border:0;background:transparent;color:inherit;font-weight:600;flex:none}
      .yxa-banner{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;margin:0 18px 12px;border-radius:11px;background:color-mix(in srgb,var(--yxa-amber) 9%,transparent);border:1px solid color-mix(in srgb,var(--yxa-amber) 22%,transparent);font-size:12px;color:var(--yxa-ink)}
      .yxa-banner.ok{background:color-mix(in srgb,var(--yxa-green) 8%,transparent);border-color:color-mix(in srgb,var(--yxa-green) 22%,transparent)}
      .yxa-runs{display:flex;flex-direction:column;gap:10px;padding:14px 14px 16px;max-height:650px;overflow:auto;scrollbar-width:thin}
      .yxa-run{border:1px solid var(--yxa-line);border-radius:13px;background:var(--yxa-card);padding:13px;transition:border-color .15s,box-shadow .15s}
      .yxa-run.active{box-shadow:0 0 0 1px color-mix(in srgb,var(--yxa-accent) 15%,transparent)}
      .yxa-run:hover{border-color:color-mix(in srgb,var(--yxa-ink) 18%,transparent)}
      .yxa-run-top{display:flex;align-items:flex-start;gap:9px}
      .yxa-run-name{font-weight:700;font-size:13px;flex:1;min-width:0;overflow-wrap:anywhere}
      .yxa-dot{width:8px;height:8px;border-radius:50%;background:var(--yxa-faint);margin-top:6px;flex:none}
      .yxa-dot.running{background:var(--yxa-blue);box-shadow:0 0 0 3px color-mix(in srgb,var(--yxa-blue) 16%,transparent);animation:yxa-pulse 1.8s ease-in-out infinite}
      .yxa-dot.ok{background:var(--yxa-green)}
      .yxa-dot.bad{background:var(--yxa-red)}
      .yxa-dot.amber{background:var(--yxa-amber)}
      @keyframes yxa-pulse{50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--yxa-blue) 6%,transparent)}}
      .yxa-tags{display:flex;align-items:center;gap:5px;flex-wrap:wrap;flex:none}
      .yxa-tag{display:inline-flex;align-items:center;height:21px;padding:0 7px;border-radius:6px;font-size:10px;font-weight:700;letter-spacing:.02em;white-space:nowrap;background:var(--yxa-soft);color:var(--yxa-muted)}
      .yxa-tag.blue{color:var(--yxa-blue);background:color-mix(in srgb,var(--yxa-blue) 10%,transparent)}
      .yxa-tag.teal{color:#0f8f82;background:color-mix(in srgb,#0f8f82 11%,transparent)}
      .yxa-tag.amber{color:var(--yxa-amber);background:color-mix(in srgb,var(--yxa-amber) 11%,transparent)}
      .yxa-tag.red{color:var(--yxa-red);background:color-mix(in srgb,var(--yxa-red) 10%,transparent)}
      .yxa-tag.green{color:var(--yxa-green);background:color-mix(in srgb,var(--yxa-green) 10%,transparent)}
      .yxa-run-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;color:var(--yxa-muted);font-size:11px}
      .yxa-run-jobs{display:flex;flex-wrap:wrap;gap:5px;margin-top:10px}
      .yxa-job-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;height:23px;padding:0 7px;border:1px solid var(--yxa-line);border-radius:6px;font-size:10px;color:var(--yxa-muted);background:transparent}
      .yxa-job-chip i{width:5px;height:5px;border-radius:50%;background:currentColor;flex:none}
      .yxa-job-chip.success{color:var(--yxa-green)}.yxa-job-chip.fail{color:var(--yxa-red)}.yxa-job-chip.running{color:var(--yxa-blue)}
      .yxa-order{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:10px;padding:7px 8px;border-radius:8px;background:var(--yxa-soft);font-size:11px;color:var(--yxa-muted)}
      .yxa-order b{color:var(--yxa-ink);font-weight:600}
      .yxa-run-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px}
      .yxa-link{border:0;background:transparent;padding:0;color:var(--yxa-accent);font-size:11px;font-weight:600;display:inline-flex;align-items:center;gap:4px}
      .yxa-run-error{margin-top:8px;font-size:11px;color:var(--yxa-red);overflow-wrap:anywhere}
      .yxa-welcome{border:1px dashed var(--yxa-line);border-radius:16px;background:var(--yxa-card);padding:30px 24px;display:flex;align-items:center;gap:18px}
      .yxa-welcome-art{width:68px;height:68px;border-radius:20px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;background:linear-gradient(135deg,var(--yxa-accent),#25b7d3);box-shadow:0 8px 22px color-mix(in srgb,var(--yxa-accent) 25%,transparent)}
      .yxa-welcome h2{margin:0 0 5px;font-size:17px}
      .yxa-welcome p{margin:0 0 12px;color:var(--yxa-muted);font-size:12px;max-width:560px}
      .yxa-welcome-actions{display:flex;gap:8px;flex-wrap:wrap}
      .yxa-overlay{position:fixed;inset:0;z-index:2147480000;background:rgba(15,23,42,.46);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:24px}
      .yxa-modal{width:min(520px,100%);max-height:min(82vh,760px);display:flex;flex-direction:column;border:1px solid var(--yxa-line);border-radius:18px;background:var(--yxa-card);color:var(--yxa-ink);box-shadow:0 24px 64px rgba(15,23,42,.28);overflow:hidden}
      .yxa-modal.wide{width:min(860px,100%)}
      .yxa-modal-head{display:flex;align-items:flex-start;gap:12px;padding:18px 20px 14px;border-bottom:1px solid var(--yxa-line)}
      .yxa-modal-head h3{font-size:16px;margin:0;font-weight:700;flex:1}
      .yxa-modal-head p{font-size:12px;color:var(--yxa-muted);margin:4px 0 0}
      .yxa-modal-body{padding:16px 20px;overflow:auto;display:flex;flex-direction:column;gap:12px}
      .yxa-modal-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:13px 20px;border-top:1px solid var(--yxa-line);background:var(--yxa-soft)}
      .yxa-detail{display:flex;flex-direction:column;margin-bottom:18px;border:1px solid var(--yxa-line);border-radius:18px;background:var(--yxa-card);overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,.06)}
      .yxa-field label{display:block;font-size:12px;font-weight:600;margin-bottom:5px}
      .yxa-field input{width:100%;height:38px;padding:0 11px;border:1px solid var(--yxa-line);border-radius:9px;background:var(--yxa-soft);color:var(--yxa-ink);outline:none;font-size:13px}
      .yxa-field input:focus{border-color:var(--yxa-accent);background:var(--yxa-card);box-shadow:0 0 0 3px color-mix(in srgb,var(--yxa-accent) 12%,transparent)}
      .yxa-field small{display:block;font-size:11px;color:var(--yxa-muted);margin-top:5px}
      .yxa-warn-box{display:flex;gap:9px;align-items:flex-start;padding:10px 11px;border-radius:9px;background:color-mix(in srgb,var(--yxa-amber) 9%,transparent);border:1px solid color-mix(in srgb,var(--yxa-amber) 20%,transparent);font-size:12px;color:var(--yxa-ink)}
      .yxa-confirm-list{max-height:170px;overflow:auto;border:1px solid var(--yxa-line);border-radius:10px;background:var(--yxa-soft);padding:4px 10px}
      .yxa-confirm-list div{display:flex;align-items:center;gap:7px;padding:6px 0;font-size:12px;border-bottom:1px solid var(--yxa-line)}
      .yxa-confirm-list div:last-child{border-bottom:0}
      .yxa-kv{display:grid;grid-template-columns:95px minmax(0,1fr);gap:6px 12px;font-size:12px}
      .yxa-kv dt{color:var(--yxa-muted)}
      .yxa-kv dd{margin:0;overflow-wrap:anywhere}
      .yxa-section-title{font-size:12px;font-weight:700;margin:4px 0 0;display:flex;align-items:center;gap:7px}
      .yxa-jobs{display:flex;flex-direction:column;border:1px solid var(--yxa-line);border-radius:10px;overflow:hidden}
      .yxa-job-row{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--yxa-line);font-size:12px}
      .yxa-job-row:last-child{border-bottom:0}
      .yxa-job-row .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .yxa-pre{margin:0;padding:12px;border-radius:10px;background:#0e1626;color:#d6e2f5;font-family:var(--dsh-font-family-mono,ui-monospace,Consolas,monospace);font-size:11px;line-height:1.6;overflow:auto;max-height:320px;white-space:pre-wrap;overflow-wrap:anywhere}
      .yxa-log-tabs{display:flex;gap:6px;flex-wrap:wrap}
      .yxa-toast{position:fixed;left:50%;bottom:30px;transform:translateX(-50%);z-index:2147480010;max-width:min(620px,90vw);display:flex;align-items:flex-start;gap:8px;padding:11px 14px;border-radius:12px;background:#182235;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.25);font-size:13px;line-height:1.45}
      .yxa-toast.bad{background:#7f1d1d}
      .yxa-skeleton{height:52px;border-radius:10px;background:linear-gradient(90deg,var(--yxa-soft),var(--yxa-hover),var(--yxa-soft));background-size:200% 100%;animation:yxa-shimmer 1.4s linear infinite;margin:6px 8px}
      @keyframes yxa-shimmer{to{background-position:-200% 0}}
      .yxa-viewtabs{margin:0 0 18px;align-self:flex-start}
      .yxa-wi-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}
      .yxa-wi-jobs{padding:4px 18px 10px;display:flex;flex-direction:column}
      .yxa-wi-job{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--yxa-line);flex-wrap:wrap}
      .yxa-wi-job:first-child{border-top:0}
      .yxa-wi-job-main{flex:1 1 260px;min-width:0}
      .yxa-wi-job-title{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;flex-wrap:wrap}
      .yxa-wi-job-hint{font-size:12px;color:var(--yxa-muted);margin-top:3px}
      .yxa-wi-job-meta{font-size:12px;color:var(--yxa-muted);margin-top:4px}
      .yxa-wi-switch{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--yxa-muted);cursor:pointer;user-select:none}
      .yxa-wi-switch input{width:16px;height:16px;accent-color:var(--yxa-accent);cursor:pointer}
      .yxa-wi-time{height:32px;padding:0 8px;border:1px solid var(--yxa-line);border-radius:8px;background:var(--yxa-soft);color:var(--yxa-ink);font-size:12px}
      .yxa-wi-subtabs{margin:16px 0 12px}
      .yxa-ai-list{display:flex;flex-direction:column;border:1px solid var(--yxa-line);border-radius:10px;overflow:hidden}
      .yxa-ai-tool{display:flex;align-items:flex-start;gap:10px;padding:9px 10px;border-bottom:1px solid var(--yxa-line);font-size:12px}
      .yxa-ai-tool:last-child{border-bottom:0}
      .yxa-ai-tool-main{flex:1;min-width:0}
      .yxa-ai-tool-name{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-weight:600}
      .yxa-ai-tool-name code{font-family:var(--dsh-font-family-mono,ui-monospace,Consolas,monospace);font-size:11px;font-weight:500;color:var(--yxa-muted)}
      .yxa-ai-tool-hint{font-size:11px;color:var(--yxa-muted);margin-top:2px}
      .yxa-ai-tool .yxa-wi-switch{flex:none;margin-top:1px}
      .yxa-wi-filters{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:14px 18px 6px}
      .yxa-wi-chip{height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--yxa-line);background:var(--yxa-card);color:var(--yxa-muted);font-size:12px;font-weight:600}
      .yxa-wi-chip.active{background:color-mix(in srgb,var(--yxa-accent) 12%,transparent);border-color:color-mix(in srgb,var(--yxa-accent) 40%,transparent);color:var(--yxa-accent)}
      .yxa-wi-table{padding:8px 18px 16px;overflow-x:auto}
      .yxa-wi-tr{display:grid;grid-template-columns:minmax(90px,.8fr) minmax(180px,1.6fr) minmax(80px,.6fr) minmax(130px,.9fr) minmax(64px,.5fr) minmax(130px,1fr);gap:10px;align-items:center;padding:9px 0;border-top:1px solid var(--yxa-line);font-size:12px;min-width:760px}
      .yxa-wi-tr.yxa-wi-th{border-top:0;color:var(--yxa-muted);font-weight:600}
      .yxa-wi-subject{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--yxa-ink);font-weight:600}
      .yxa-wi-run{border:1px solid var(--yxa-line);border-radius:13px;background:var(--yxa-card);padding:13px}
      .yxa-wi-run-items{display:flex;flex-direction:column;gap:6px;margin-top:8px}
      .yxa-wi-run-item{display:flex;align-items:center;gap:8px;font-size:12px;min-width:0}
      .yxa-wi-run-item-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .yxa-wi-run-item-err{color:var(--yxa-red);font-size:11px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .yxa-field select{width:100%;height:38px;padding:0 10px;border:1px solid var(--yxa-line);border-radius:9px;background:var(--yxa-soft);color:var(--yxa-ink);font-size:13px}
      .yxa-shell.is-release{display:flex;flex-direction:column;height:100%;min-height:0;padding-bottom:18px}
      .yxa-shell.is-release .yxa-grid{flex:1 1 auto;min-height:360px;grid-template-rows:minmax(0,1fr);align-items:stretch}
      .yxa-shell.is-release .yxa-card{display:flex;flex-direction:column;min-height:0}
      .yxa-shell.is-release .yxa-apps{flex:1 1 auto;min-height:120px;max-height:none}
      .yxa-shell.is-release .yxa-runs{flex:1 1 auto;min-height:120px;max-height:none}
      .yxa-shell.is-release .yxa-empty{flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center}
      @media(max-width:960px){.yxa-grid{grid-template-columns:minmax(0,1fr)}.yxa-shell{padding:8px 16px 28px}.yxa-title{font-size:23px}.yxa-shell.is-release{display:block;height:auto}.yxa-shell.is-release .yxa-grid{display:grid;grid-template-rows:auto;min-height:0}.yxa-shell.is-release .yxa-card{display:block}.yxa-shell.is-release .yxa-apps{max-height:clamp(160px,calc(100vh - 430px),340px);min-height:120px}.yxa-shell.is-release .yxa-runs{max-height:clamp(180px,calc(100vh - 300px),520px);min-height:120px}}
      @media(max-width:620px){.yxa-stats{grid-template-columns:1fr}.yxa-stat{padding:11px 13px}.yxa-top{flex-direction:column}.yxa-top-actions{justify-content:flex-start}.yxa-welcome{align-items:flex-start;padding:20px 16px}.yxa-welcome-art{width:48px;height:48px;border-radius:14px}.yxa-status{max-width:100%}}
      @media(prefers-reduced-motion:reduce){.yxa-page *{animation:none!important;transition:none!important}}
`

const Svg = (size: number, children: React.ReactNode) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, children)
const Ic: Record<string, (s?: number) => React.ReactElement> = {
  cloud: s => Svg(s || 18, [h('path', { key: 'a', d: 'M17.5 19H8a5 5 0 0 1-.9-9.92A6.5 6.5 0 0 1 19.8 10.4 4.3 4.3 0 0 1 17.5 19Z' }), h('path', { key: 'b', d: 'M12 12v6m0 0-2.5-2.5M12 18l2.5-2.5' })]),
  refresh: s => Svg(s || 16, [h('path', { key: 'a', d: 'M20 11a8 8 0 0 0-14.9-3M4 4v5h5M4 13a8 8 0 0 0 14.9 3M20 20v-5h-5' })]),
  search: s => Svg(s || 15, [h('circle', { key: 'a', cx: 11, cy: 11, r: 7 }), h('path', { key: 'b', d: 'm20 20-4-4' })]),
  settings: s => Svg(s || 16, [h('path', { key: 'a', d: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z' }), h('path', { key: 'b', d: 'M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 8.96 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.59 15 1.7 1.7 0 0 0 3 14H3v-4h.08A1.7 1.7 0 0 0 4.6 8.96a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.59 1.7 1.7 0 0 0 10 3V3h4v.08A1.7 1.7 0 0 0 15.04 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.41 9 1.7 1.7 0 0 0 21 10h.01v4H21a1.7 1.7 0 0 0-1.6 1Z' })]),
  check: s => Svg(s || 12, [h('path', { key: 'a', strokeWidth: 2.6, d: 'm5 12 4.5 4.5L19 7' })]),
  x: s => Svg(s || 16, [h('path', { key: 'a', d: 'M18 6 6 18M6 6l12 12' })]),
  play: s => Svg(s || 15, [h('path', { key: 'a', d: 'm8 5 11 7-11 7V5Z' })]),
  apps: s => Svg(s || 18, [h('rect', { key: 'a', x: 3, y: 3, width: 7, height: 7, rx: 2 }), h('rect', { key: 'b', x: 14, y: 3, width: 7, height: 7, rx: 2 }), h('rect', { key: 'c', x: 3, y: 14, width: 7, height: 7, rx: 2 }), h('rect', { key: 'd', x: 14, y: 14, width: 7, height: 7, rx: 2 })]),
  selected: s => Svg(s || 18, [h('path', { key: 'a', d: 'm3 12 5 5L21 4' }), h('path', { key: 'b', d: 'M21 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h9' })]),
  activity: s => Svg(s || 18, [h('path', { key: 'a', d: 'M3 12h4l2.5-7 5 14 2.5-7h4' })]),
  star: s => Svg(s || 12, [h('path', { key: 'a', fill: 'currentColor', stroke: 'none', d: 'm12 2.6 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L2.9 9.2l6.3-.9L12 2.6Z' })]),
  chevron: s => Svg(s || 14, [h('path', { key: 'a', d: 'm9 6 6 6-6 6' })]),
  alert: s => Svg(s || 15, [h('path', { key: 'a', d: 'm12 3 9.5 16.5h-19L12 3Z' }), h('path', { key: 'b', d: 'M12 9v5M12 17h.01' })]),
  clock: s => Svg(s || 13, [h('circle', { key: 'a', cx: 12, cy: 12, r: 9 }), h('path', { key: 'b', d: 'M12 7v5l3 2' })]),
  trash: s => Svg(s || 14, [h('path', { key: 'a', d: 'M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7M10 11v6M14 11v6' })]),
  terminal: s => Svg(s || 14, [h('path', { key: 'a', d: 'm4 7 5 5-5 5M12 17h8' })]),
  spark: s => Svg(s || 14, [h('path', { key: 'a', d: 'M12 3.2l1.9 4.9 4.9 1.9-4.9 1.9L12 16.8l-1.9-4.9L5.2 10l4.9-1.9L12 3.2Z' }), h('path', { key: 'b', d: 'M18.6 15.4l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8.8-1.9Z' })]),
}

const STATUS: Record<string, [string, string]> = {
  SUCCESS: ['成功', 'ok'], FAIL: ['失败', 'bad'], FAILED: ['失败', 'bad'], CANCELED: ['已取消', 'amber'], CANCELLED: ['已取消', 'amber'],
  RUNNING: ['运行中', 'running'], QUEUED: ['排队中', 'amber'], PENDING: ['等待中', 'amber'], INIT: ['待执行', 'amber'], CREATING: ['创建中', 'amber'], UNKNOWN: ['待同步', ''],
}
const statusInfo = (value: unknown): [string, string] => STATUS[String(value || 'UNKNOWN').toUpperCase()] || [String(value || '未知'), '']
const norm = (value: unknown): string => String(value || 'UNKNOWN').toUpperCase()
const isSettled = (run: Run): boolean => TERMINAL.has(norm(run.status)) && (!run.deployOrder || ORDER_TERMINAL.has(norm(run.deployOrder.state)))
const canRetryDeployOrder = (run: Run | null | undefined): boolean => Boolean(run && !run.deployOrder?.sn && run.deployAttempt && ['failed', 'skipped'].includes(run.deployAttempt.state))
const rel = (iso: string | number): string => {
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return '刚刚'
  const diff = Math.max(0, Date.now() - t)
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}
const shortId = (value: unknown, size = 10): string => { const s = String(value || ''); return s.length > size * 2 ? `${s.slice(0, size)}…${s.slice(-4)}` : s }
const initial = (name: unknown): string => String(name || '?').trim().charAt(0).toUpperCase() || '?'
const tone = (name: unknown): number => { let n = 0; for (const c of String(name)) n = (n + c.charCodeAt(0)) % 5; return n }
const jobTone = (status: unknown): string => { const s = norm(status); if (s === 'SUCCESS') return 'success'; if (s === 'RUNNING') return 'running'; if (s === 'FAIL' || s === 'FAILED') return 'fail'; return '' }
const asError = (err: unknown): string => {
  const message = isRecord(err) && typeof err.message === 'string' ? err.message : ''
  return String(message || err || '操作失败')
}
const safeMessage = (value: unknown): string => { const s = String(value || ''); return s.length > 400 ? `${s.slice(0, 400)}…` : s }
// Build the prompt for "问问 AI": run metadata, failed jobs and clipped logs.
function buildAskPrompt(run: Run): string {
  const r = run
  const lines: string[] = ['云效 AppStack 发布失败，请帮我分析失败原因并给出排查与修复建议。', '', '## 基本信息']
  lines.push(`- 应用：${r.appName || '-'}`)
  lines.push(`- 目标环境：${r.envName || '-'}`)
  lines.push(`- 发布分支：${r.branch || '-'}`)
  lines.push(`- 发布流程：${r.workflowName || '-'}（workflowSn: ${r.workflowSn || '-'} / stageSn: ${r.stageSn || '-'}）`)
  lines.push(`- 流水线运行 ID：${r.pipelineRunId || '-'}`)
  lines.push(`- 运行状态：${r.status || '-'}`)
  if (r.createdAt) lines.push(`- 创建时间：${r.createdAt}`)
  if (r.updatedAt) lines.push(`- 最近更新：${r.updatedAt}`)
  const jobs = Array.isArray(r.jobs) ? r.jobs : []
  if (jobs.length) {
    lines.push('', '## 阶段任务')
    for (const job of jobs.slice(0, 30)) lines.push(`- [${job.status || 'UNKNOWN'}] ${job.name || job.id || '未命名任务'}${job.stageName ? `（${job.stageName}）` : ''}`)
  }
  const problems: string[] = []
  if (r.lastError) problems.push(`- 最近错误：${r.lastError}`)
  if (r.cancelError) problems.push(`- 取消失败：${r.cancelError}`)
  if (r.deployAttempt && (r.deployAttempt.error || ['failed', 'skipped'].includes(r.deployAttempt.state))) problems.push(`- 自动创建部署单：${r.deployAttempt.state}${r.deployAttempt.error ? `（${r.deployAttempt.error}）` : ''}`)
  if (r.deployOrder) problems.push(`- 部署单：${r.deployOrder.sn || '-'}（状态 ${r.deployOrder.state || '-'}，环境 ${r.deployOrder.envName || '-'}）`)
  if (problems.length) lines.push('', '## 错误与部署单', ...problems)
  const logs = Array.isArray(r.logs) ? r.logs : []
  if (logs.length) {
    lines.push('', '## 日志')
    const maxLogChars = 6000
    let budget = 12000
    const picked: Array<{ log: RunLog; text: string }> = []
    for (let i = logs.length - 1; i >= 0 && budget > 0; i--) {
      const log = logs[i]
      const content = String((log && log.content) || '')
      if (!content) continue
      const limit = Math.min(maxLogChars, budget)
      const text = content.length > limit ? `${content.slice(0, limit)}\n…（已截断，共 ${content.length} 字符）` : content
      picked.unshift({ log, text })
      budget -= Math.min(content.length, limit)
    }
    for (const item of picked) {
      const log = item.log
      const meta = [log.jobId ? `jobId: ${log.jobId}` : '', log.at || '', `${String(log.content || '').length} 字符`].filter(Boolean).join('，')
      lines.push(`### 日志：${log.name || log.jobId || '未命名任务'}（${meta}）`, '```text', item.text, '```')
    }
  }
  lines.push('', '请结合以上信息定位失败阶段与根因，并给出具体的修复建议；如果信息不足，请告诉我还需要补充什么。')
  return lines.join('\n')
}

const METHODS = ['status', 'saveSettings', 'listApps', 'listEnvironments', 'getSnapshot', 'syncNow', 'execute', 'getJobLog', 'cancelRun', 'removeRun', 'retryDeployOrder', 'workitemSnapshot', 'saveWorkitemSettings', 'previewTodayWorkitems', 'runWorkitemJob', 'resolveWorkitemStatuses', 'aiToolsSnapshot', 'saveAiToolSettings']
const jsonObjectSchema = () => ({
  parse: (v: unknown): JsonRecord => { if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('云效服务返回格式非法'); return v as JsonRecord },
  safeParse: (v: unknown) => { try { return { success: true, data: jsonObjectSchema().parse(v) } } catch (error) { return { success: false, error } } },
})
const codec = (typeSymbol: string) => ({ mode: 'strict', typeSymbol, create: jsonObjectSchema })
const descriptor = (method: string) => ({
  id: `${PACKAGE}#${SERVICE}/${method}`, service: SERVICE, namespace: SERVICE, method,
  invocation: { kind: 'direct' },
  parameters: [{ name: 'args', wire: 'args', source: 'json', codec: codec(`${PACKAGE}#Args`) }],
  result: codec(`${PACKAGE}#Result`),
})
const CONTRIBUTION = { package: PACKAGE, descriptors: METHODS.map(descriptor) }

interface RemoteService {
  $mount(contribution: unknown): Promise<() => void>
}

interface SlotsService {
  inject(name: string, callback: () => unknown): void
  register(options: JsonRecord, component: unknown): unknown
}

interface ClientContext {
  get(name: string): unknown
  effect(factory: () => () => void, label: string): void
}

type RemoteMethod = (payload: JsonRecord) => Promise<unknown>
type RemoteApi = Record<string, RemoteMethod | undefined>

async function apply(ctx: ClientContext) {
  const slots = ctx.get('slots') as SlotsService | undefined
  const remote = ctx.get('remote') as RemoteService | undefined
  if (!slots || !remote || typeof remote.$mount !== 'function') return
  const unmount = await remote.$mount(CONTRIBUTION)
  ctx.effect(() => () => { try { unmount() } catch (err) { /* ignore */ } }, `${PACKAGE}: remote contribution`)
  const api = (ctx.get('remote:' + SERVICE) ?? ctx.get('remote.' + SERVICE)) as RemoteApi | undefined
  if (!api) return
  const remoteApi: RemoteApi = api
  const style = document.createElement('style')
  style.id = `${PACKAGE}-style`
  style.textContent = css
  document.head.appendChild(style)
  ctx.effect(() => () => { try { style.remove() } catch (err) { /* ignore */ } }, `${PACKAGE}: style`)

  async function callRaw<T = JsonRecord>(method: string, payload: JsonRecord = {}): Promise<T> {
    const handler = remoteApi[method]
    if (typeof handler !== 'function') throw new Error('云效服务调用失败')
    const result: unknown = await handler(payload)
    if (!isRecord(result)) throw new Error('云效服务无响应')
    if (result.ok !== true) {
      const errorValue = result.error
      const detail = typeof errorValue === 'string' ? errorValue : (isRecord(errorValue) && typeof errorValue.message === 'string' ? errorValue.message : '')
      throw new Error(detail || '云效服务调用失败')
    }
    return result.value as T
  }
  async function call<T = JsonRecord>(method: string, payload: JsonRecord = {}): Promise<T> {
    const value = await callRaw<T>(method, payload)
    if (isRecord(value) && value.ok === false) {
      const errorValue = value.error
      throw new Error(typeof errorValue === 'string' && errorValue ? errorValue : '云效操作失败')
    }
    return value
  }

  interface IconButtonProps {
    title: string
    icon: React.ReactNode
    spin?: boolean
    onClick?: () => void
    disabled?: boolean
    className?: string
  }
  interface IconProps {
    name: string
    size?: number
  }
  interface TagProps {
    tone?: string
    children?: React.ReactNode
  }
  function IconButton(props: IconButtonProps) {
    return h('button', { type: 'button', title: props.title, 'aria-label': props.title, className: `yxa-btn icon ${props.className || ''}`, onClick: props.onClick, disabled: props.disabled },
      h('span', { className: props.spin ? 'yxa-spin' : '', style: { display: 'flex' } }, props.icon))
  }
  function Icon(props: IconProps) { const draw = Ic[props.name] || Ic.cloud; return h('span', { style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, draw(props.size)) }
  function Tag(props: TagProps) { return h('span', { className: `yxa-tag ${props.tone || ''}` }, props.children) }
  function ViewTabs(props: { view: 'release' | 'workitems'; onChange: (view: 'release' | 'workitems') => void }) {
    return h('div', { className: 'yxa-viewtabs yxa-tabs', role: 'tablist', 'aria-label': '工作台视图' },
      h('button', { type: 'button', role: 'tab', 'aria-selected': props.view === 'release', className: `yxa-tab ${props.view === 'release' ? 'active' : ''}`, onClick: () => props.onChange('release') }, '应用发布'),
      h('button', { type: 'button', role: 'tab', 'aria-selected': props.view === 'workitems', className: `yxa-tab ${props.view === 'workitems' ? 'active' : ''}`, onClick: () => props.onChange('workitems') }, '任务流转')
    )
  }
  function PageHeader(props: { title: string; sub: string; actions?: React.ReactNode }) {
    return h('header', { className: 'yxa-top' },
      h('div', null,
        h('div', { className: 'yxa-eyebrow' }, h(Icon, { name: 'cloud', size: 15 }), 'YUNXIAO'),
        h('h1', { className: 'yxa-title' }, props.title),
        h('p', { className: 'yxa-sub' }, props.sub)
      ),
      props.actions ? h('div', { className: 'yxa-top-actions' }, props.actions) : null
    )
  }

  function Workbench() {
    const [status, setStatus] = useState<StatusInfo | null>(null)
    const [snap, setSnap] = useState<Snapshot>({ apps: [], favorites: {}, runs: [], refreshedAt: null, organizationId: '' })
    const [tab, setTab] = useState<'all' | 'favorite'>('all')
    const [search, setSearch] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [envName, setEnvName] = useState('')
    const [envOptions, setEnvOptions] = useState<EnvOption[]>([])
    const [envLoading, setEnvLoading] = useState(false)
    const [envError, setEnvError] = useState('')
    const [envReload, setEnvReload] = useState(0)
    const [branch, setBranch] = useState('')
    const [loading, setLoading] = useState(true)
    const [refreshing, setRefreshing] = useState(false)
    const [syncing, setSyncing] = useState(false)
    const [deploying, setDeploying] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState<ToastNotice | null>(null)
    const [confirmDeploy, setConfirmDeploy] = useState(false)
    const [settingsOpen, setSettingsOpen] = useState(false)
    const [aiToolsOpen, setAiToolsOpen] = useState(false)
    const [view, setView] = useState<'release' | 'workitems'>('release')
    const [detailId, setDetailId] = useState<string | null>(null)
    const [cancelTarget, setCancelTarget] = useState<ConfirmTarget | null>(null)
    const [retryTarget, setRetryTarget] = useState<ConfirmTarget | null>(null)
    const [refreshKey, setRefreshKey] = useState(0)
    const mounted = useRef(true)
    const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const toast = (text: unknown, bad?: unknown) => {
      setNotice({ text: String(text), bad: Boolean(bad) })
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
      noticeTimer.current = setTimeout(() => { if (mounted.current) setNotice(null) }, 5000)
    }
    useEffect(() => () => { mounted.current = false; if (noticeTimer.current) clearTimeout(noticeTimer.current) }, [])
    const applyStatus = (st: StatusInfo | null) => {
      if (!mounted.current || !st) return
      setStatus(st)
      if (st.organizationId && !snap.organizationId) setSnap(prev => ({ ...prev, organizationId: st.organizationId }))
    }
    const applySnapshot = (next: Partial<Snapshot> | null) => { if (mounted.current && next) setSnap(prev => ({ ...prev, ...next })) }

    const loadApps = async (force: boolean) => {
      const res = await call<ListAppsResponse>('listApps', { force: Boolean(force) })
      applySnapshot({ apps: res.apps || [], refreshedAt: res.refreshedAt || null })
      setError('')
      return res
    }
    const refreshApps = async () => {
      if (refreshing) return
      setRefreshing(true); setError('')
      try { await loadApps(true); toast('应用列表已刷新') }
      catch (err) { setError(asError(err)) }
      finally { if (mounted.current) setRefreshing(false) }
    }
    useEffect(() => {
      let alive = true
      ;(async () => {
        try {
          const [st, sn] = await Promise.all([call<StatusInfo>('status'), call<Snapshot>('getSnapshot', { limit: 50 })])
          if (!alive) return
          setStatus(st); setSnap(sn)
          if (st.hasToken) { try { await loadApps(false) } catch (err) { if (alive) setError(asError(err)) } }
          else { if (alive) setSettingsOpen(true) }
        } catch (err) { if (alive) setError(asError(err)) }
        finally { if (alive) setLoading(false) }
      })()
      return () => { alive = false }
    }, [refreshKey])
    useEffect(() => {
      if (!status || !status.hasToken) return
      const timer = setInterval(async () => {
        try { const next = await call<Snapshot>('syncNow'); if (mounted.current) applySnapshot(next) } catch (err) { /* polling errors stay non-modal */ }
      }, 3500)
      return () => clearInterval(timer)
    }, [status && status.hasToken])
    useEffect(() => {
      if (!selected.length) { setEnvOptions([]); setEnvName(''); setEnvError(''); setEnvLoading(false); return }
      let alive = true
      setEnvLoading(true); setEnvError('')
      ;(async () => {
        try {
          const res = await call<EnvironmentsResponse>('listEnvironments', { apps: selected })
          if (!alive) return
          const list: EnvOption[] = Array.isArray(res.environments) ? res.environments : []
          setEnvOptions(list)
          setEnvName(prev => list.some(env => env.name === prev) ? prev : ((list[0] && list[0].name) || ''))
        } catch (err) {
          if (!alive) return
          setEnvOptions([]); setEnvName(''); setEnvError(asError(err))
        } finally { if (alive) setEnvLoading(false) }
      })()
      return () => { alive = false }
    }, [selected, envReload])
    useEffect(() => {
      if (!detailId) return
      const el = typeof document !== 'undefined' ? document.getElementById('yxa-detail') : null
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, [detailId])
    useEffect(() => {
      if (!detailId) return
      const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && !cancelTarget && !retryTarget && !confirmDeploy && !settingsOpen && !aiToolsOpen) setDetailId(null) }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [detailId, cancelTarget, retryTarget, confirmDeploy, settingsOpen, aiToolsOpen])

    const apps = snap.apps || []
    const favorites = snap.favorites || {}
    const runs = snap.runs || []
    const activeCount = runs.filter(run => !isSettled(run)).length
    const filtered = useMemo(() => {
      const q = search.trim().toLowerCase()
      return apps.filter(app => {
        if (tab === 'favorite' && !(Number(favorites[app.name]?.count ? favorites[app.name].count : app.favoriteCount) > 0)) return false
        if (!q) return true
        return `${app.name} ${app.description || ''}`.toLowerCase().includes(q)
      }).slice().sort((a, b) => {
        const ac = Number(a.favoriteCount || 0), bc = Number(b.favoriteCount || 0)
        if (bc !== ac) return bc - ac
        return String(a.name).localeCompare(String(b.name), 'zh-CN')
      })
    }, [apps, favorites, tab, search])
    const toggle = (name: string) => setSelected(prev => prev.includes(name) ? prev.filter(x => x !== name) : [...prev, name])
    const removeSelected = (name: string) => setSelected(prev => prev.filter(x => x !== name))
    const envDefaultBranch = branchDefault(envName)
    const effectiveBranch = branch.trim() || envDefaultBranch
    const detailRun = detailId ? runs.find(run => run.id === detailId) : null

    const submitDeploy = async () => {
      if (deploying || !selected.length) return
      setDeploying(true)
      try {
        const res = await callRaw<ExecuteResponse>('execute', { apps: selected, envName, branch: branch.trim() })
        if (!res.ok && !res.results) throw new Error(res.error || '发布触发失败')
        const results: ExecuteResultItem[] = Array.isArray(res.results) ? res.results : []
        const started = results.filter(item => item.ok).length
        const failed = results.filter(item => !item.ok)
        applySnapshot({ runs: res.snapshot || snap.runs })
        setConfirmDeploy(false)
        if ((res.started ?? 0) > 0 || started > 0) setSelected([])
        if (failed.length) {
          toast(`已启动 ${started || res.started || 0} 个，${failed.length} 个未启动：${failed.map(item => `${item.appName}（${item.error}）`).join('；')}`, true)
        } else if (res.ok) toast(`已触发 ${res.started || started} 个应用的发布，正在跟踪流水线`)
        else toast(safeMessage(res.error || '未能启动任何发布'), true)
      } catch (err) { setConfirmDeploy(false); toast(asError(err), true) }
      finally { if (mounted.current) setDeploying(false) }
    }
    const syncNow = async () => {
      if (syncing) return
      setSyncing(true)
      try { applySnapshot(await call<Snapshot>('syncNow')); } catch (err) { toast(asError(err), true) }
      finally { if (mounted.current) setSyncing(false) }
    }
    const doCancel = async () => {
      if (!cancelTarget) return
      try { const res = await call<SnapshotResponse>('cancelRun', { runId: cancelTarget.runId }); applySnapshot({ runs: res.snapshot || [] }); setCancelTarget(null); setDetailId(null); toast('已提交取消，等待云效确认状态') }
      catch (err) { setCancelTarget(null); toast(asError(err), true) }
    }
    const doRetryDeploy = async () => {
      if (!retryTarget) return
      try { const res = await call<SnapshotResponse>('retryDeployOrder', { runId: retryTarget.runId }); applySnapshot({ runs: res.snapshot || [] }); setRetryTarget(null); toast('已提交补建部署单') }
      catch (err) { setRetryTarget(null); toast(asError(err), true) }
    }
    const loadLog = async (runId: string, job: RunJob) => {
      try { await call('getJobLog', { runId, jobId: job.id, name: job.name }); applySnapshot({ runs: (await call<Snapshot>('getSnapshot', { limit: 50 })).runs }); toast(`已拉取 ${job.name || '任务'} 的日志`) }
      catch (err) { toast(asError(err), true) }
    }
    const askAiAboutRun = (run: Run) => {
      try {
        const uiWorkspace = ctx.get('uiWorkspace') as UiWorkspaceService | undefined
        if (!uiWorkspace || typeof uiWorkspace.startSession !== 'function') throw new Error('当前 DSH 版本不支持新建会话')
        uiWorkspace.startSession(undefined, { prompt: buildAskPrompt(run), whenDraftExists: 'append' })
        toast('已新建会话，失败上下文已放入编辑区，可修改后发送')
      } catch (err) { toast(asError(err), true) }
    }
    const removeRun = async (runId: string) => {
      try { await call('removeRun', { runId }); setDetailId(null); applySnapshot({ runs: (await call<Snapshot>('getSnapshot', { limit: 50 })).runs }); toast('已移除运行记录') }
      catch (err) { toast(asError(err), true) }
    }
    const openSettings = () => setSettingsOpen(true)
    const configured = Boolean(status && status.hasToken)

    return h('div', { className: 'yxa-page' },
      h('div', { className: view === 'release' && !detailId ? 'yxa-shell is-release' : 'yxa-shell' },
        view === 'workitems'
          ? h(WorkitemsPanel, { toast, onViewChange: setView })
          : h(React.Fragment, null,
        h(PageHeader, {
          title: '应用发布工作台',
          sub: '批量触发云效发布，自动跟进流水线、部署单与构建日志。',
          actions: h(React.Fragment, null,
            h('div', { className: `yxa-status ${configured ? 'on' : ''}`, title: status && status.organizationId ? `组织 ${status.organizationId}` : '尚未配置' },
              h('i', null), h('span', null, configured ? `已配置令牌 · ${shortId((status && status.organizationId) || snap.organizationId, 6)}` : '等待配置凭证')),
            h('button', { type: 'button', className: 'yxa-btn', title: '刷新应用列表', disabled: !configured || refreshing, onClick: refreshApps },
              h('span', { className: refreshing ? 'yxa-spin' : '', style: { display: 'flex' } }, h(Icon, { name: 'refresh', size: 15 })),
              refreshing ? '刷新中…' : '刷新'),
            h('button', { type: 'button', className: 'yxa-btn', title: '控制向模型开放哪些 AI 工具', onClick: () => setAiToolsOpen(true) }, h(Icon, { name: 'spark', size: 15 }), 'AI 工具'),
            h('button', { type: 'button', className: 'yxa-btn', onClick: openSettings }, h(Icon, { name: 'settings', size: 15 }), '设置')
          )
        }),
        h(ViewTabs, { view, onChange: setView }),
        h('section', { className: 'yxa-stats' },
          h('div', { className: 'yxa-stat' }, h('div', { className: 'yxa-stat-ico' }, h(Icon, { name: 'apps', size: 18 })), h('div', null, h('b', null, String(apps.length)), h('small', null, '可见应用'))),
          h('div', { className: 'yxa-stat' }, h('div', { className: 'yxa-stat-ico' }, h(Icon, { name: 'selected', size: 18 })), h('div', null, h('b', null, String(selected.length)), h('small', null, '本次已选应用'))),
          h('div', { className: 'yxa-stat' }, h('div', { className: 'yxa-stat-ico' }, h(Icon, { name: 'activity', size: 18 })), h('div', null, h('b', null, String(activeCount)), h('small', null, '正在进行的发布')))
        ),
        detailRun ? h(RunDetail, { run: detailRun, onClose: () => setDetailId(null), onSync: async () => { const next = await call('syncNow'); applySnapshot(next); toast('已同步') }, onLoadLog: loadLog, onAskAi: () => askAiAboutRun(detailRun), onCancel: () => { setDetailId(null); setCancelTarget({ runId: detailRun.id, appName: detailRun.appName }) }, onRetryDeploy: () => setRetryTarget({ runId: detailRun.id, appName: detailRun.appName }), onRemove: () => removeRun(detailRun.id) }) : null,
        !configured && !loading
          ? h('div', { className: 'yxa-welcome' },
              h('div', { className: 'yxa-welcome-art' }, h(Icon, { name: 'cloud', size: 32 })),
              h('div', null,
                h('h2', null, '连接你的云效组织'),
                h('p', null, '访问令牌只写入 DSH 凭据存储，不会出现在页面、对话或运行记录中。配置后即可选择应用并启动发布。'),
                h('div', { className: 'yxa-welcome-actions' },
                  h('button', { type: 'button', className: 'yxa-btn primary', onClick: openSettings }, h(Icon, { name: 'settings', size: 15 }), '配置云效凭证')
                )
              )
            )
          : h('div', { className: 'yxa-grid' },
              h('section', { className: 'yxa-card' },
                h('div', { className: 'yxa-card-head' },
                  h('h2', { className: 'yxa-card-title' }, '选择应用', h('span', { className: 'yxa-count' }, String(apps.length))),
                  snap.refreshedAt ? h('span', { className: 'yxa-muted', title: new Date(snap.refreshedAt).toLocaleString('zh-CN') }, `更新于 ${rel(snap.refreshedAt)}`) : null
                ),
                h('div', { className: 'yxa-apps-tools' },
                  h('div', { className: 'yxa-tabs', role: 'tablist' },
                    h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'all', className: `yxa-tab ${tab === 'all' ? 'active' : ''}`, onClick: () => setTab('all') }, '全部 ', h('span', { className: 'yxa-count' }, String(apps.length))),
                    h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'favorite', className: `yxa-tab ${tab === 'favorite' ? 'active' : ''}`, onClick: () => setTab('favorite') }, h(Icon, { name: 'star', size: 11 }), '常用 ', h('span', { className: 'yxa-count' }, String(apps.filter(app => Number(app.favoriteCount || 0) > 0).length)))
                  ),
                  h('div', { className: 'yxa-search' }, h(Icon, { name: 'search', size: 15 }), h('input', { type: 'search', value: search, 'aria-label': '搜索应用', placeholder: '搜索服务名…', onChange: ev => setSearch(ev.target.value) }))
                ),
                error ? h('div', { className: 'yxa-error', role: 'alert' }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, safeMessage(error)), h('button', { type: 'button', onClick: () => { setError(''); refreshApps() } }, '重试')) : null,
                configured && snap.refreshedAt && apps.length === 0 && !loading && !refreshing ? h('div', { className: 'yxa-banner' }, '当前组织没有可见应用，或应用列表为空。', h('button', { type: 'button', className: 'yxa-link', onClick: refreshApps }, '重新拉取')) : null,
                loading || (refreshing && !apps.length)
                  ? h('div', { className: 'yxa-apps' }, [0, 1, 2, 3, 4].map(i => h('div', { key: i, className: 'yxa-skeleton' })))
                  : filtered.length === 0
                    ? h('div', { className: 'yxa-empty' },
                        h('div', { className: 'yxa-empty-ico' }, h(Icon, { name: tab === 'favorite' ? 'star' : 'search', size: 24 })),
                        h('b', null, search ? '没有匹配的应用' : (tab === 'favorite' ? '还没有常用应用' : '暂无应用')),
                        h('p', null, search ? '换个关键词试试，或清空搜索查看全部应用。' : (tab === 'favorite' ? '成功触发过发布的应用会自动出现在这里，并按发布次数排序。' : '点击右上角刷新，从云效 AppStack 拉取当前组织的应用。')),
                        search ? h('button', { type: 'button', className: 'yxa-btn small', style: { marginTop: 12 }, onClick: () => setSearch('') }, '清空搜索') : null
                      )
                    : h('div', { className: 'yxa-apps', role: 'group', 'aria-label': '应用列表' }, filtered.map(app =>
                        h('button', { key: app.name, type: 'button', title: app.description || app.name, 'data-tone': String(tone(app.name)), className: `yxa-app ${selected.includes(app.name) ? 'checked' : ''}`, 'aria-pressed': selected.includes(app.name), onClick: () => toggle(app.name) },
                          h('span', { className: 'yxa-check' }, selected.includes(app.name) ? h(Icon, { name: 'check', size: 12 }) : null),
                          h('span', { className: 'yxa-app-avatar' }, initial(app.name)),
                          h('span', { className: 'yxa-app-main' }, h('span', { className: 'yxa-app-name' }, app.name), app.description ? h('span', { className: 'yxa-app-desc' }, app.description) : null),
                          Number(app.favoriteCount || 0) > 0 ? h('span', { className: 'yxa-fav', title: '成功启动次数' }, h(Icon, { name: 'star', size: 11 }), `常用 ×${app.favoriteCount}`) : null
                        )
                      )),
                h('div', { className: 'yxa-deploy' },
                  h('div', { className: 'yxa-deploy-row' },
                    h('div', null, h('span', { className: 'yxa-label' }, '目标环境'),
                      envLoading
                        ? h('span', { className: 'yxa-muted' }, '正在读取所选应用的环境…')
                        : envError
                          ? h('span', { style: { fontSize: 12, color: 'var(--yxa-red)' } }, `环境加载失败：${safeMessage(envError)} `, h('button', { type: 'button', className: 'yxa-link', onClick: () => setEnvReload(n => n + 1) }, '重试'))
                          : !selected.length
                            ? h('span', { className: 'yxa-muted' }, '勾选应用后自动读取可用环境')
                            : !envOptions.length
                              ? h('span', { className: 'yxa-muted' }, '所选应用没有共同的可发布环境')
                              : h('div', { className: 'yxa-seg', role: 'group', 'aria-label': '目标环境' }, envOptions.map(env => h('button', { key: env.name, type: 'button', title: env.descriptiveName && env.descriptiveName !== env.name ? env.descriptiveName : env.name, className: envName === env.name ? 'active' : '', 'aria-pressed': envName === env.name, onClick: () => setEnvName(env.name) }, env.name)))),
                    h('div', { className: 'yxa-branch' }, h('label', { className: 'yxa-label', htmlFor: 'yxa-branch-input' }, '发布分支'), h('input', { id: 'yxa-branch-input', value: branch, placeholder: envDefaultBranch ? `留空跟随默认：${envDefaultBranch}` : '留空使用流程默认分支', onChange: ev => setBranch(ev.target.value), spellCheck: false, autoComplete: 'off' })),
                    h('div', { style: { marginLeft: 'auto', alignSelf: 'flex-end' } }, h('button', { type: 'button', className: 'yxa-btn primary', disabled: !selected.length || !envName || deploying || !configured, onClick: () => setConfirmDeploy(true) }, h(Icon, { name: 'play', size: 14 }), `发布选中应用${selected.length ? ` (${selected.length})` : ''}`))
                  ),
                  h('div', { className: 'yxa-selected' },
                    selected.length === 0
                      ? h('span', { className: 'yxa-muted' }, '未选择应用。勾选应用后会自动读取其可用环境，再选择目标环境和分支。')
                      : [selected.map(name => h('span', { key: name, className: 'yxa-chip', title: name }, h('span', null, name), h('button', { type: 'button', 'aria-label': `移除 ${name}`, onClick: () => removeSelected(name) }, h(Icon, { name: 'x', size: 11 })))), selected.length > 1 ? h('button', { type: 'button', className: 'yxa-link', onClick: () => setSelected([]) }, '清空') : null]
                  )
                )
              ),
              h('section', { className: 'yxa-card' },
                h('div', { className: 'yxa-card-head', style: { paddingBottom: 0 } },
                  h('h2', { className: 'yxa-card-title' }, '发布动态', activeCount > 0 ? h('span', { className: 'yxa-tag blue' }, `${activeCount} 进行中`) : null),
                  h('div', { style: { display: 'flex', gap: 6 } }, h(IconButton, { title: '立即同步运行状态', icon: h(Icon, { name: 'refresh', size: 15 }), spin: syncing, onClick: syncNow, disabled: syncing || !configured, className: 'small ghost' }))
                ),
                runs.length === 0
                  ? h('div', { className: 'yxa-empty', style: { padding: '46px 24px 52px' } },
                      h('div', { className: 'yxa-empty-ico' }, h(Icon, { name: 'activity', size: 26 })),
                      h('b', null, '还没有发布记录'),
                      h('p', null, '在左侧勾选应用、确认环境和分支后发起发布。流水线启动后，这里会显示阶段任务、部署单和失败日志。')
                    )
                  : h('div', { className: 'yxa-runs' }, runs.map(run => {
                      const si = statusInfo(run.status)
                      const done = isSettled(run)
                      const order = run.deployOrder
                      return h('article', { key: run.id, className: `yxa-run ${!done ? 'active' : ''}` },
                        h('div', { className: 'yxa-run-top' },
                          h('span', { className: `yxa-dot ${si[1]}` }),
                          h('div', { className: 'yxa-run-name' }, run.appName),
                          h('div', { className: 'yxa-tags' },
                            h(Tag, { tone: ENV_TONE[run.envName] || '' }, run.envName),
                            h(Tag, { tone: si[1] === 'ok' ? 'green' : si[1] === 'bad' ? 'red' : (si[1] === 'running' ? 'blue' : 'amber') }, si[0])
                          )
                        ),
                        h('div', { className: 'yxa-run-meta' },
                          h('span', { title: run.branch }, `分支 ${run.branch}`),
                          h('span', null, '·'),
                          h('span', { title: `流水线运行 ID：${run.pipelineRunId}` }, `运行 ${shortId(run.pipelineRunId, 7)}`),
                          h('span', null, '·'),
                          h('span', { title: new Date(run.createdAt).toLocaleString('zh-CN') }, rel(run.createdAt))
                        ),
                        (run.jobs || []).length ? h('div', { className: 'yxa-run-jobs' }, run.jobs.slice(0, 5).map((job, i) => h('span', { key: `${job.id || job.name}_${i}`, className: `yxa-job-chip ${jobTone(job.status)}`, title: `${job.stageName || ''} / ${job.name || ''} · ${statusInfo(job.status)[0]}` }, h('i', null), shortId(job.name || job.id || '任务', 9))), run.jobs.length > 5 ? h('span', { className: 'yxa-muted', style: { alignSelf: 'center', fontSize: 10 } }, `+${run.jobs.length - 5}`) : null) : null,
                        order ? h('div', { className: 'yxa-order' }, h(Icon, { name: 'cloud', size: 13 }), '部署单 ', h('b', null, shortId(order.sn, 8)), h(Tag, { tone: ORDER_TERMINAL.has(norm(order.state)) ? (norm(order.state) === 'SUCCESS' ? 'green' : 'red') : 'amber' }, statusInfo(order.state)[0]), run.canceledPipeline ? h('span', { style: { marginLeft: 'auto', fontSize: 10 } }, '流水线已收尾') : null) : null,
                        !order && run.deployAttempt && ['skipped', 'failed'].includes(run.deployAttempt.state) ? h('div', { className: 'yxa-order', role: 'alert' }, h(Icon, { name: 'alert', size: 13 }), h('span', { style: { flex: 1 } }, run.deployAttempt.reason || run.deployAttempt.error || '自动创建部署单失败'), canRetryDeployOrder(run) ? h('button', { type: 'button', className: 'yxa-btn small', onClick: () => setRetryTarget({ runId: run.id, appName: run.appName }) }, '补建部署单') : null) : null,
                        run.lastError ? h('div', { className: 'yxa-run-error' }, safeMessage(run.lastError)) : null,
                        run.cancelError ? h('div', { className: 'yxa-run-error' }, safeMessage(run.cancelError)) : null,
                        h('div', { className: 'yxa-run-actions' },
                          h('button', { type: 'button', className: 'yxa-link', onClick: () => setDetailId(prev => prev === run.id ? null : run.id) }, detailId === run.id ? '收起详情' : '查看详情与日志 ', detailId === run.id ? null : h(Icon, { name: 'chevron', size: 12 })),
                          !TERMINAL.has(norm(run.status)) ? h('button', { type: 'button', className: 'yxa-btn small danger', onClick: () => setCancelTarget({ runId: run.id, appName: run.appName }) }, '取消流水线') : h('span', { className: 'yxa-muted', style: { fontSize: 10 } }, '已结束')
                        )
                      )
                    }))
              )
            )
          )
      ),
      confirmDeploy ? h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': '确认发布', onMouseDown: (ev: React.MouseEvent<HTMLDivElement>) => { if (ev.target === ev.currentTarget && !deploying) setConfirmDeploy(false) } },
        h('div', { className: 'yxa-modal' },
          h('div', { className: 'yxa-modal-head' }, h('div', { style: { width: 34, height: 34, borderRadius: 10, background: 'color-mix(in srgb, var(--yxa-accent) 12%, transparent)', color: 'var(--yxa-accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, h(Icon, { name: 'play', size: 16 })), h('div', { style: { flex: 1 } }, h('h3', null, '确认触发云效发布'), h('p', null, '请核对应用、环境和分支，确认后将立即调用云效接口。'))),
          h('div', { className: 'yxa-modal-body' },
            h('dl', { className: 'yxa-kv' }, h('dt', null, '目标环境'), h('dd', null, h(Tag, { tone: ENV_TONE[envName] || '' }, envName)), h('dt', null, '发布分支'), h('dd', null, effectiveBranch ? h('span', null, h('code', null, effectiveBranch), branch.trim() ? '（手动填写）' : '（跟随环境默认）') : '流程配置的默认分支'), h('dt', null, '应用数量'), h('dd', null, `${selected.length} 个`)),
            h('div', { className: 'yxa-confirm-list' }, selected.map(name => h('div', { key: name }, h(Icon, { name: 'check', size: 12 }), name))),
            h('div', { className: 'yxa-warn-box' }, h(Icon, { name: 'alert', size: 15 }), h('div', null, '发布动作会真实更新云效环境。每个应用按流程配置的部署环境（ENV_NAME）或流程名称匹配目标环境的第一个发布流程；找不到流程的应用会被跳过并回报，不会回退到其它环境。')),
            h('div', { className: 'yxa-muted' }, '启动后插件会每 8 秒同步状态；检测到 AppStack 提示时按原项目规则自动创建部署单，并在部署单终态后收尾流水线。')
          ),
          h('div', { className: 'yxa-modal-foot' }, h('button', { type: 'button', className: 'yxa-btn', disabled: deploying, onClick: () => setConfirmDeploy(false) }, '返回检查'), h('button', { type: 'button', className: 'yxa-btn primary', disabled: deploying, onClick: submitDeploy }, deploying ? '正在触发…' : '确认发布'))
        )
      ) : null,
      cancelTarget ? h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': '确认取消流水线', onMouseDown: (ev: React.MouseEvent<HTMLDivElement>) => { if (ev.target === ev.currentTarget) setCancelTarget(null) } },
        h('div', { className: 'yxa-modal', style: { width: 'min(440px, 100%)' } },
          h('div', { className: 'yxa-modal-head' }, h('h3', null, '取消这次发布？')),
          h('div', { className: 'yxa-modal-body' }, h('p', { style: { margin: 0, fontSize: 13 } }, `将请求云效取消「${cancelTarget.appName}」正在运行的流水线。已完成的阶段不会回滚，正在执行的部署也可能需要到云效确认。`)),
          h('div', { className: 'yxa-modal-foot' }, h('button', { type: 'button', className: 'yxa-btn', onClick: () => setCancelTarget(null) }, '暂不取消'), h('button', { type: 'button', className: 'yxa-btn danger', onClick: doCancel }, '确认取消'))
        )
      ) : null,
      retryTarget ? h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': '确认补建部署单', onMouseDown: (ev: React.MouseEvent<HTMLDivElement>) => { if (ev.target === ev.currentTarget) setRetryTarget(null) } },
        h('div', { className: 'yxa-modal', style: { width: 'min(440px, 100%)' } },
          h('div', { className: 'yxa-modal-head' }, h('h3', null, '补建部署单？')),
          h('div', { className: 'yxa-modal-body' }, h('p', { style: { margin: 0, fontSize: 13 } }, `将按「${retryTarget.appName}」这次运行中 AppStack 部署任务的环境与参数，创建一张真实的部署单并触发部署。同一个运行只会创建一次。`)),
          h('div', { className: 'yxa-modal-foot' }, h('button', { type: 'button', className: 'yxa-btn', onClick: () => setRetryTarget(null) }, '暂不补建'), h('button', { type: 'button', className: 'yxa-btn primary', onClick: doRetryDeploy }, '确认补建'))
        )
      ) : null,
      settingsOpen ? h(SettingsModal, { status, initialOrg: (status && status.organizationId) || snap.organizationId, onClose: () => setSettingsOpen(false), onSaved: async (st: StatusInfo) => { setSettingsOpen(false); setStatus(st); setRefreshKey(k => k + 1); toast('设置已保存，正在拉取应用列表') } }) : null,
      aiToolsOpen ? h(AiToolsModal, { onClose: () => setAiToolsOpen(false), toast }) : null,
      notice ? h('div', { className: `yxa-toast ${notice.bad ? 'bad' : ''}`, role: 'status' }, h(Icon, { name: notice.bad ? 'alert' : 'check', size: 15 }), h('span', null, notice.text), h('button', { type: 'button', className: 'yxa-link', style: { color: 'inherit', marginLeft: 6, opacity: .75 }, 'aria-label': '关闭提示', onClick: () => setNotice(null) }, h(Icon, { name: 'x', size: 14 }))) : null
    )
  }

  function SettingsModal(props: SettingsModalProps) {
    const st: Partial<StatusInfo> = props.status || {}
    const [org, setOrg] = useState<string>(props.initialOrg || '')
    const [token, setToken] = useState('')
    const [show, setShow] = useState(false)
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState('')
    const save = async () => {
      if (busy) return
      if (!org.trim()) { setErr('组织 ID 不能为空'); return }
      if (!st.hasToken && !token.trim()) { setErr('首次配置需要填写云效访问令牌'); return }
      setBusy(true); setErr('')
      try {
        const next = await call<StatusInfo>('saveSettings', { organizationId: org.trim(), token: token.trim() || undefined })
        setToken('')
        await props.onSaved(next)
      } catch (error) { setErr(asError(error)); setBusy(false) }
    }
    const clearToken = async () => {
      if (busy) return
      setBusy(true); setErr('')
      try { await call('saveSettings', { clearToken: true }); setToken(''); props.onSaved(await call<StatusInfo>('status')) }
      catch (error) { setErr(asError(error)); setBusy(false) }
    }
    return h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': '云效凭证设置', onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) props.onClose() } },
      h('div', { className: 'yxa-modal' },
        h('div', { className: 'yxa-modal-head' },
          h('div', { style: { width: 34, height: 34, borderRadius: 10, background: 'var(--yxa-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, h(Icon, { name: 'settings', size: 17 })),
          h('div', { style: { flex: 1 } }, h('h3', null, '云效连接设置'), h('p', null, '访问令牌由 DSH 凭据服务保管，页面只显示掩码。'))
        ),
        h('div', { className: 'yxa-modal-body' },
          h('div', { className: 'yxa-field' },
            h('label', { htmlFor: 'yxa-org' }, '组织 ID'),
            h('input', { id: 'yxa-org', value: org, placeholder: '云效组织 ID', onChange: ev => setOrg(ev.target.value), spellCheck: false, autoComplete: 'off' }),
            h('small', null, '在云效组织设置中查看；留空不会保存，插件不内置任何组织 ID。')
          ),
          h('div', { className: 'yxa-field' },
            h('label', { htmlFor: 'yxa-token' }, '访问令牌'),
            h('div', { style: { position: 'relative' } },
              h('input', { id: 'yxa-token', type: show ? 'text' : 'password', value: token, placeholder: st.hasToken ? `已保存${st.masked ? `（${st.masked}）` : ''}，留空保持不变` : '粘贴云效个人访问令牌', onChange: ev => setToken(ev.target.value), spellCheck: false, autoComplete: 'new-password', style: { paddingRight: 56 } }),
              h('button', { type: 'button', className: 'yxa-link', style: { position: 'absolute', right: 10, top: 12 }, onClick: () => setShow(v => !v) }, show ? '隐藏' : '显示')
            ),
            h('small', null, '令牌不会写入运行记录，也不会通过接口回传给页面或 AI。')
          ),
          h('div', { className: st.hasToken ? 'yxa-banner ok' : 'yxa-banner', style: { margin: 0 } },
            h(Icon, { name: st.hasToken ? 'check' : 'alert', size: 15 }),
            h('span', { style: { flex: 1 } }, st.hasToken ? '访问令牌已配置，可随时替换。' : '尚未配置访问令牌。'),
            st.hasToken ? h('button', { type: 'button', className: 'yxa-link', onClick: clearToken, disabled: busy }, '清除已保存令牌') : null
          ),
          st.hasToken && !st.writable ? h('div', { className: 'yxa-warn-box' }, h(Icon, { name: 'alert', size: 15 }), '当前令牌来自只读来源（例如环境变量），无法在此替换；清除或修改环境变量后可在此保存新令牌。') : null,
          err ? h('div', { className: 'yxa-error', role: 'alert', style: { margin: 0 } }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, err)) : null
        ),
        h('div', { className: 'yxa-modal-foot' },
          h('button', { type: 'button', className: 'yxa-btn', disabled: busy, onClick: props.onClose }, '取消'),
          h('button', { type: 'button', className: 'yxa-btn primary', disabled: busy, onClick: save }, busy ? '保存中…' : '保存设置')
        )
      )
    )
  }

  function RunDetail(props: RunDetailProps) {
    const run = props.run
    const [busyJob, setBusyJob] = useState('')
    const [err, setErr] = useState('')
    const si = statusInfo(run.status)
    const done = isSettled(run)
    const logs: RunLog[] = run.logs || []
    const canAskAi = logs.length > 0 && (['FAIL', 'FAILED'].includes(norm(run.status)) || Boolean(run.lastError))
    const pull = async (job: RunJob) => {
      if (busyJob) return
      setBusyJob(String(job.id || job.name)); setErr('')
      try { await props.onLoadLog(run.id, job) } catch (error) { setErr(asError(error)) }
      finally { setBusyJob('') }
    }
    return h('section', { className: 'yxa-card yxa-detail', id: 'yxa-detail', 'aria-label': '发布运行详情' },
        h('div', { className: 'yxa-modal-head' },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, h('h3', { style: { margin: 0 } }, run.appName), h(Tag, { tone: ENV_TONE[run.envName] || '' }, run.envName), h(Tag, { tone: si[1] === 'ok' ? 'green' : si[1] === 'bad' ? 'red' : 'amber' }, si[0])),
            h('p', null, `${run.workflowName || '发布流程'} · ${new Date(run.createdAt).toLocaleString('zh-CN')}`)
          ),
          h(IconButton, { title: '关闭详情', icon: h(Icon, { name: 'x', size: 16 }), onClick: props.onClose, className: 'small ghost' })
        ),
        h('div', { className: 'yxa-modal-body' },
          err ? h('div', { className: 'yxa-error', role: 'alert', style: { margin: 0 } }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1 } }, err)) : null,
          run.lastError ? h('div', { className: 'yxa-error', style: { margin: 0 } }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, run.lastError)) : null,
          run.cancelError ? h('div', { className: 'yxa-error', style: { margin: 0 } }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, run.cancelError)) : null,
          h('dl', { className: 'yxa-kv' },
            h('dt', null, '发布分支'), h('dd', null, h('code', null, run.branch)),
            h('dt', null, '流水线运行 ID'), h('dd', null, h('code', { style: { userSelect: 'all' } }, run.pipelineRunId)),
            h('dt', null, '流程 / 阶段'), h('dd', null, `${run.workflowName || run.workflowSn || '-'} / ${run.stageSn || '-'}`),
            h('dt', null, '最近更新'), h('dd', null, new Date(run.updatedAt || run.createdAt).toLocaleString('zh-CN'))
          ),
          h('div', { className: 'yxa-section-title' }, '阶段任务', h('span', { className: 'yxa-count' }, String((run.jobs || []).length))),
          (run.jobs || []).length
            ? h('div', { className: 'yxa-jobs' }, run.jobs.map((job, index) => {
                const js = statusInfo(job.status)
                return h('div', { key: `${job.id || job.name}_${index}`, className: 'yxa-job-row' },
                  h('span', { className: `yxa-dot ${js[1]}`, style: { marginTop: 0 } }),
                  h('span', { className: 'name', title: `${job.stageName || ''} / ${job.name || ''}` }, job.name || job.id || '未命名任务', job.stageName ? h('span', { className: 'yxa-muted', style: { marginLeft: 6 } }, job.stageName) : null),
                  h(Tag, { tone: js[1] === 'ok' ? 'green' : js[1] === 'bad' ? 'red' : js[1] === 'running' ? 'blue' : '' }, js[0]),
                  job.id ? h('button', { type: 'button', className: 'yxa-btn small ghost', disabled: Boolean(busyJob), onClick: () => pull(job) }, h(Icon, { name: 'terminal', size: 12 }), busyJob === String(job.id || job.name) ? '拉取中…' : '拉取日志') : null
                )
              }))
            : h('div', { className: 'yxa-muted' }, '等待云效返回阶段任务；点击右上角同步可立即刷新。'),
          run.deployOrder ? h('div', { className: 'yxa-order', style: { marginTop: 0 } },
            h(Icon, { name: 'cloud', size: 14 }),
            h('span', null, '自动部署单 ', h('b', null, run.deployOrder.name || run.deployOrder.sn), ' · ', h('code', null, run.deployOrder.sn), ' · ', run.deployOrder.envName),
            h(Tag, { tone: ORDER_TERMINAL.has(norm(run.deployOrder.state)) ? (norm(run.deployOrder.state) === 'SUCCESS' ? 'green' : 'red') : 'amber' }, statusInfo(run.deployOrder.state)[0]),
            run.canceledPipeline ? h('span', { style: { marginLeft: 'auto' } }, '流水线已提交取消') : null
          ) : run.deployAttempt ? h('div', { className: 'yxa-order', style: { marginTop: 0 } }, h(Icon, { name: 'cloud', size: 14 }), h('span', { style: { flex: 1 } }, `创建部署单：${run.deployAttempt.state}${run.deployAttempt.error ? ` · ${run.deployAttempt.error}` : ''}`), canRetryDeployOrder(run) ? h('button', { type: 'button', className: 'yxa-btn small', onClick: props.onRetryDeploy }, '补建部署单') : null) : h('div', { className: 'yxa-muted' }, '尚未触发自动部署单；检测到 AppStack 部署提示后会自动创建。'),
          h('div', { className: 'yxa-section-title' }, '任务日志', h('span', { className: 'yxa-count' }, String(logs.length))),
          logs.length
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, logs.map(log => h('div', { key: log.jobId }, h('div', { className: 'yxa-muted', style: { marginBottom: 5 } }, `${log.name || log.jobId} · ${new Date(log.at).toLocaleTimeString('zh-CN')} · ${log.content.length} 字符`), h('pre', { className: 'yxa-pre', tabIndex: 0 }, log.content || '（空日志）'))))
            : h('div', { className: 'yxa-muted' }, '还没有日志。构建失败时会自动拉取失败构建任务的日志，也可以在上方点击「拉取日志」。')
        ),
        h('div', { className: 'yxa-modal-foot' },
          done ? h('button', { type: 'button', className: 'yxa-btn ghost', style: { marginRight: 'auto', color: 'var(--yxa-red)' }, onClick: props.onRemove }, h(Icon, { name: 'trash', size: 13 }), '移除记录') : h('span', { style: { marginRight: 'auto' } }),
          canAskAi ? h('button', { type: 'button', className: 'yxa-btn primary', onClick: props.onAskAi, title: '新建会话并把失败上下文放进编辑区' }, h(Icon, { name: 'spark', size: 14 }), '问问 AI') : null,
          h('button', { type: 'button', className: 'yxa-btn', onClick: props.onSync }, h(Icon, { name: 'refresh', size: 14 }), '同步状态'),
          !TERMINAL.has(norm(run.status)) ? h('button', { type: 'button', className: 'yxa-btn danger', onClick: props.onCancel }, '取消流水线') : null,
          h('button', { type: 'button', className: 'yxa-btn', onClick: props.onClose }, '收起详情')
        )
    )
  }

  function WorkitemsPanel(props: WorkitemsPanelProps) {
    const { toast } = props
    const [snap, setSnap] = useState<WorkitemSnapshot | null>(null)
    const [today, setToday] = useState<TodayResult | null>(null)
    const [tab, setTab] = useState<'today' | 'runs'>('today')
    const [filter, setFilter] = useState('all')
    const [loading, setLoading] = useState(true)
    const [todayLoading, setTodayLoading] = useState(false)
    const [err, setErr] = useState('')
    const [settingsOpen, setSettingsOpen] = useState(false)
    const [aiToolsOpen, setAiToolsOpen] = useState(false)
    const [confirmRun, setConfirmRun] = useState<string | null>(null)
    const [busy, setBusy] = useState('')
    const mounted = useRef(true)
    useEffect(() => () => { mounted.current = false }, [])

    const applySnap = (next: WorkitemSnapshot | null) => { if (mounted.current && next) setSnap(next) }
    const loadToday = async (fresh: boolean) => {
      setTodayLoading(true); setErr('')
      try {
        const res = await call<TodayResult>('previewTodayWorkitems', { fresh: Boolean(fresh) })
        if (mounted.current) setToday(res)
      } catch (error) { if (mounted.current) setErr(asError(error)) }
      finally { if (mounted.current) setTodayLoading(false) }
    }
    const reload = async () => {
      try {
        const next = await call<WorkitemSnapshot>('workitemSnapshot')
        applySnap(next)
        if (next.configured) await loadToday(true)
      } catch (error) { if (mounted.current) setErr(asError(error)) }
    }
    useEffect(() => {
      let alive = true
      ;(async () => {
        try {
          const next = await call<WorkitemSnapshot>('workitemSnapshot')
          if (!alive) return
          setSnap(next)
          setLoading(false)
          if (next.configured) loadToday(false)
        } catch (error) { if (alive) { setErr(asError(error)); setLoading(false) } }
      })()
      return () => { alive = false }
    }, [])
    const save = async (payload: JsonRecord) => {
      if (busy) return
      setBusy('save')
      try {
        const next = await call<WorkitemSnapshot>('saveWorkitemSettings', payload)
        applySnap(next)
        toast('设置已保存')
        if (next.configured) loadToday(true)
      } catch (error) {
        toast(asError(error), true)
        try { applySnap(await call<WorkitemSnapshot>('workitemSnapshot')) } catch (e) { /* ignore */ }
      } finally { if (mounted.current) setBusy('') }
    }
    const runNow = async (job: string) => {
      if (busy) return
      setBusy(`run:${job}`); setErr('')
      try {
        const res = await call<RunWorkitemResponse>('runWorkitemJob', { job })
        applySnap(res.snapshot || null)
        setConfirmRun(null)
        toast('已执行，可在运行记录查看结果')
        loadToday(true)
      } catch (error) { setConfirmRun(null); toast(asError(error), true) }
      finally { if (mounted.current) setBusy('') }
    }

    const token: WorkitemSnapshot['token'] = (snap && snap.token) || { hasToken: false }
    const configured = Boolean(snap && snap.configured)
    const jobs = (snap && snap.jobs) || {}
    const runs = snap && Array.isArray(snap.runs) ? snap.runs : []
    const counts = (today && today.counts) || { total: 0, todo: 0, inProgress: 0, done: 0, other: 0, abnormal: 0 }
    const allItems = today && Array.isArray(today.items) ? today.items : []
    const items = allItems.filter(item => {
      if (filter === 'all') return true
      if (filter === 'abnormal') return Boolean(item.flow && item.flow.abnormal)
      return item.statusKey === filter
    })
    const filters: Array<[string, string, number]> = [['all', '全部', counts.total], ['TODO', '待处理', counts.todo], ['IN_PROGRESS', '处理中', counts.inProgress], ['DONE', '已完成', counts.done], ['abnormal', '异常', counts.abnormal]]

    const settingsModal = settingsOpen && snap ? h(WorkitemSettingsModal, {
      snap,
      onClose: () => setSettingsOpen(false),
      onSaved: (next: WorkitemSnapshot) => { setSettingsOpen(false); applySnap(next); toast('任务流转设置已保存'); if (next.configured) loadToday(true) },
      onResolved: (next: WorkitemSnapshot) => applySnap(next),
      toast,
    }) : null

    const confirmModal = confirmRun ? h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': '确认执行任务流转', onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) setConfirmRun(null) } },
      h('div', { className: 'yxa-modal', style: { width: 'min(440px, 100%)' } },
        h('div', { className: 'yxa-modal-head' }, h('h3', null, '立即执行这次流转？')),
        h('div', { className: 'yxa-modal-body' }, h('p', { style: { margin: 0, fontSize: 13 } }, `将立即执行「${WORKITEM_JOB_LABELS[confirmRun] || confirmRun}」：遍历全部项目，对计划开始时间为今天的工作项调用云效接口修改状态${confirmRun === 'finish' ? '并登记实际工时' : ''}。手动执行不检查节假日，也不会改变下次自动执行时间。`)),
        h('div', { className: 'yxa-modal-foot' }, h('button', { type: 'button', className: 'yxa-btn', disabled: busy === `run:${confirmRun}`, onClick: () => setConfirmRun(null) }, '暂不执行'), h('button', { type: 'button', className: 'yxa-btn primary', disabled: busy === `run:${confirmRun}`, onClick: () => runNow(confirmRun) }, busy === `run:${confirmRun}` ? '执行中…' : '确认执行'))
      )
    ) : null

    const header = h(React.Fragment, null,
      h(PageHeader, {
        title: '任务流转',
        sub: '按计划时间自动流转当天工作项，查看今日任务与运行记录。',
        actions: snap ? h(React.Fragment, null,
          h('div', { className: `yxa-status ${token.hasToken ? 'on' : ''}`, title: snap.organizationId ? `组织 ${snap.organizationId}` : '尚未配置' },
            h('i', null), h('span', null, token.hasToken ? `已配置令牌 · ${token.masked || ''}` : '等待配置令牌')),
          h('button', { type: 'button', className: 'yxa-btn', title: '控制向模型开放哪些 AI 工具', onClick: () => setAiToolsOpen(true) }, h(Icon, { name: 'spark', size: 15 }), 'AI 工具'),
          h('button', { type: 'button', className: 'yxa-btn', onClick: () => setSettingsOpen(true) }, h(Icon, { name: 'settings', size: 15 }), '设置')
        ) : null
      }),
      h(ViewTabs, { view: 'workitems', onChange: props.onViewChange })
    )

    let body: React.ReactNode
    if (loading) body = h('div', { className: 'yxa-empty' }, '正在读取任务流转配置…')
    else if (!snap) body = err
      ? h('div', { className: 'yxa-error', role: 'alert' }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1 } }, safeMessage(err)), h('button', { type: 'button', onClick: reload }, '重试'))
      : h('div', { className: 'yxa-empty' }, '暂无数据')
    else body = h(React.Fragment, null,
      h('div', { className: 'yxa-wi-toolbar' },
        snap.organizationId ? h('span', { className: 'yxa-muted', style: { fontSize: 12 } }, `组织 ${shortId(snap.organizationId, 6)}${snap.userId ? ` · 用户 ${shortId(snap.userId, 6)}` : ''}`) : null,
        h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8 } },
          h('button', { type: 'button', className: 'yxa-btn small', disabled: todayLoading || !configured, onClick: () => loadToday(true) }, h(Icon, { name: 'refresh', size: 13 }), todayLoading ? '刷新中…' : '刷新')
        )
      ),
      err ? h('div', { className: 'yxa-error', role: 'alert' }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, safeMessage(err)), h('button', { type: 'button', onClick: () => { setErr(''); reload() } }, '重试')) : null,
      !configured
        ? h('div', { className: 'yxa-welcome' },
            h('div', { className: 'yxa-welcome-art' }, h(Icon, { name: 'cloud', size: 32 })),
            h('div', null,
              h('h2', null, '配置任务流转'),
              h('p', null, '任务流转使用独立的一套配置：工作项所属组织的组织 ID、用户 ID 和访问令牌。访问令牌只写入 DSH 凭据存储，不会出现在页面、对话或运行记录中。'),
              h('div', { className: 'yxa-welcome-actions' },
                h('button', { type: 'button', className: 'yxa-btn primary', onClick: () => setSettingsOpen(true) }, h(Icon, { name: 'settings', size: 15 }), '配置任务流转')
              )
            )
          )
        : h(React.Fragment, null,
            h('section', { className: 'yxa-card' },
              h('div', { className: 'yxa-card-head' },
                h('h2', { className: 'yxa-card-title' }, '自动任务'),
                h('span', { className: `yxa-tag ${(snap.catchUp && snap.catchUp.mode) === 'off' ? 'amber' : ''}` }, catchUpLabel(snap.catchUp))
              ),
              h('div', { className: 'yxa-wi-jobs' }, ['start', 'finish'].map(key => {
                const job = jobs[key] || {}
                return h('div', { key, className: 'yxa-wi-job' },
                  h('div', { className: 'yxa-wi-job-main' },
                    h('div', { className: 'yxa-wi-job-title' }, WORKITEM_JOB_LABELS[key], h('span', { className: 'yxa-tag' }, WORKITEM_JOB_STATUS[job.lastStatus] || job.lastStatus || '未执行')),
                    h('div', { className: 'yxa-wi-job-hint' }, WORKITEM_JOB_HINTS[key]),
                    h('div', { className: 'yxa-wi-job-meta' }, job.enabled ? (job.nextRunAt ? `下次执行：${fmtLocal(job.nextRunAt)}` : '已启用') : '已关闭')
                  ),
                  h('label', { className: 'yxa-wi-switch' },
                    h('input', { type: 'checkbox', role: 'switch', 'aria-checked': Boolean(job.enabled), 'aria-label': `${WORKITEM_JOB_LABELS[key]} 自动流转开关`, checked: Boolean(job.enabled), disabled: busy === 'save', onChange: ev => save({ jobs: { [key]: { enabled: ev.target.checked } } }) }),
                    h('span', null, job.enabled ? '已开启' : '已关闭')
                  ),
                  h('input', { type: 'time', className: 'yxa-wi-time', value: job.time || '', 'aria-label': `${WORKITEM_JOB_LABELS[key]} 执行时间`, disabled: busy === 'save', onChange: ev => { if (ev.target.value) save({ jobs: { [key]: { time: ev.target.value } } }) } }),
                  h('button', { type: 'button', className: 'yxa-btn small', disabled: busy === `run:${key}`, onClick: () => setConfirmRun(key) }, h(Icon, { name: 'play', size: 12 }), busy === `run:${key}` ? '执行中…' : '立即执行')
                )
              }))
            ),
            h('div', { className: 'yxa-wi-subtabs yxa-tabs', role: 'tablist', 'aria-label': '任务流转视图' },
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'today', className: `yxa-tab ${tab === 'today' ? 'active' : ''}`, onClick: () => setTab('today') }, '今日任务 ', h('span', { className: 'yxa-count' }, String(counts.total || 0))),
              h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'runs', className: `yxa-tab ${tab === 'runs' ? 'active' : ''}`, onClick: () => setTab('runs') }, '运行记录 ', h('span', { className: 'yxa-count' }, String(runs.length)))
            ),
            tab === 'today'
              ? h('section', { className: 'yxa-card' },
                  h('div', { className: 'yxa-wi-filters' },
                    filters.map(([key, label, value]) => h('button', { key, type: 'button', className: `yxa-wi-chip ${filter === key ? 'active' : ''}`, 'aria-pressed': filter === key, onClick: () => setFilter(key) }, `${label} `, h('b', null, String(value || 0)))),
                    today && today.date ? h('span', { className: 'yxa-muted', style: { marginLeft: 'auto', fontSize: 12 } }, `口径：计划开始时间 = ${today.date} · 负责人为配置的用户`) : null
                  ),
                  today && (today.errors || []).length ? h('div', { className: 'yxa-warn-box' }, h(Icon, { name: 'alert', size: 15 }), h('div', null, '部分项目查询失败：', today.errors.map(entry => `${entry.projectName || entry.projectId}（${entry.error}）`).join('；'))) : null,
                  todayLoading && !today
                    ? h('div', { className: 'yxa-empty' }, '正在读取今日任务…')
                    : !today
                      ? h('div', { className: 'yxa-empty' }, h('b', null, '尚未读取今日任务'), h('p', null, '点击右上角「刷新」从云效拉取。'))
                      : items.length === 0
                        ? h('div', { className: 'yxa-empty' }, h('div', { className: 'yxa-empty-ico' }, h(Icon, { name: 'activity', size: 24 })), h('b', null, filter === 'all' ? '今天没有符合条件的工作项' : '当前筛选下没有工作项'), h('p', null, '口径：负责人为配置的用户、计划开始时间为今天，跨全部项目。'))
                        : h('div', { className: 'yxa-wi-table' },
                            h('div', { className: 'yxa-wi-tr yxa-wi-th' }, ['项目', '任务', '当前状态', '计划开始时间', '预计工时', '今日流转结果'].map(label => h('span', { key: label }, label))),
                            items.map(item => h('div', { key: `${item.projectId}_${item.workitemId}`, className: 'yxa-wi-tr' },
                              h('span', { title: item.projectName }, item.projectName || '-'),
                              h('span', { title: item.subject }, h('span', { className: 'yxa-wi-subject' }, item.subject || item.workitemId), item.serialNumber ? h('small', { className: 'yxa-muted' }, item.serialNumber) : null),
                              h('span', null, h('span', { className: 'yxa-tag' }, item.statusName || '-')),
                              h('span', { className: 'yxa-muted' }, item.planStart || '-'),
                              h('span', { className: 'yxa-muted' }, item.expectedHours == null ? '-' : `${item.expectedHours}h`),
                              h('span', null, h('span', { className: `yxa-tag ${item.flow && item.flow.tone ? item.flow.tone : ''}`, title: item.flow && item.flow.label }, (item.flow && item.flow.label) || '-'))
                            ))
                          )
                )
              : h('section', { className: 'yxa-card' },
                  runs.length === 0
                    ? h('div', { className: 'yxa-empty' }, h('div', { className: 'yxa-empty-ico' }, h(Icon, { name: 'activity', size: 24 })), h('b', null, '还没有运行记录'), h('p', null, '自动任务到点执行或点击「立即执行」后，这里会显示结果。'))
                    : h('div', { className: 'yxa-runs' }, runs.map(run => {
                        const si = WORKITEM_RUN_STATUS[run.status] || [run.status || '未知', '']
                        const c = run.counts || {}
                        const runItems = Array.isArray(run.items) ? run.items : []
                        return h('article', { key: run.id, className: 'yxa-wi-run' },
                          h('div', { className: 'yxa-run-top' },
                            h('div', { className: 'yxa-run-name' }, `${run.date || ''} ${run.scheduledTime || ''} · ${WORKITEM_JOB_LABELS[run.job] || run.job}`),
                            h('div', { className: 'yxa-tags' },
                              h('span', { className: 'yxa-tag' }, WORKITEM_TRIGGER[run.trigger] || run.trigger || ''),
                              h('span', { className: `yxa-tag ${si[1]}` }, si[0])
                            )
                          ),
                          h('div', { className: 'yxa-run-meta' },
                            h('span', null, `共 ${c.total ?? 0} 项`), h('span', null, '·'),
                            h('span', null, `成功 ${c.ok ?? 0}`), h('span', null, '·'),
                            h('span', null, `失败 ${c.failed ?? 0}`), h('span', null, '·'),
                            h('span', null, `校验失败 ${c.verifyFailed ?? 0}`),
                            run.finishedAt ? h('span', { title: fmtLocal(run.finishedAt) }, `· 完成于 ${new Date(run.finishedAt).toLocaleTimeString('zh-CN')}`) : null
                          ),
                          run.note ? h('div', { className: 'yxa-muted', style: { fontSize: 12, marginTop: 4 } }, run.note) : null,
                          run.error ? h('div', { className: 'yxa-run-error' }, safeMessage(run.error)) : null,
                          (run.failedProjects || []).length ? h('div', { className: 'yxa-run-error' }, `项目查询失败：${run.failedProjects.map(entry => `${entry.projectName || entry.projectId}（${entry.error}）`).join('；')}`) : null,
                          runItems.length ? h('div', { className: 'yxa-wi-run-items' }, runItems.map((entry, index) => {
                            const ri = WORKITEM_ITEM_RESULT[entry.result] || [entry.result || '', '']
                            return h('div', { key: `${entry.workitemId}_${index}`, className: 'yxa-wi-run-item' },
                              h('span', { className: 'yxa-wi-run-item-name', title: `${entry.projectName || ''} / ${entry.subject || ''}` }, `${entry.projectName || ''} · ${entry.subject || entry.workitemId}`),
                              entry.result === 'ok' && entry.actualTime ? h('span', { className: 'yxa-muted', style: { fontSize: 11 } }, `工时 ${entry.actualTime}h`) : null,
                              entry.result === 'ok' && entry.effortSkipped ? h('span', { className: 'yxa-muted', style: { fontSize: 11 } }, '工时今日已登记') : null,
                              entry.error ? h('span', { className: 'yxa-wi-run-item-err', title: entry.error }, safeMessage(entry.error)) : null,
                              h('span', { className: `yxa-tag ${ri[1]}` }, ri[0])
                            )
                          })) : null
                        )
                      }))
                )
          )
    )

    const aiToolsModal = aiToolsOpen ? h(AiToolsModal, { onClose: () => setAiToolsOpen(false), toast }) : null

    return h(React.Fragment, null,
      header,
      h('div', { className: 'yxa-wi' }, body),
      settingsModal,
      aiToolsModal,
      confirmModal
    )
  }

  function WorkitemSettingsModal(props: WorkitemSettingsModalProps) {
    const snap: Partial<WorkitemSnapshot> = props.snap || {}
    const tokenSt: { hasToken?: boolean; masked?: string } = snap.token || {}
    const [org, setOrg] = useState<string>(snap.organizationId || '')
    const [userId, setUserId] = useState<string>(snap.userId || '')
    const [token, setToken] = useState('')
    const [show, setShow] = useState(false)
    const [catchMode, setCatchMode] = useState((snap.catchUp && snap.catchUp.mode) || 'sameDay')
    const [windowHours, setWindowHours] = useState(String((snap.catchUp && snap.catchUp.windowHours) || 2))
    const [overrides, setOverrides] = useState<Record<string, string>>(() => {
      const src = snap.statusOverrides || {}
      return { TODO: src.TODO || '', IN_PROGRESS: src.IN_PROGRESS || '', DONE: src.DONE || '' }
    })
    const [resolution, setResolution] = useState<StatusResolution | null>(snap.statusResolution || null)
    const [busy, setBusy] = useState(false)
    const [resolving, setResolving] = useState(false)
    const [err, setErr] = useState('')
    const save = async () => {
      if (busy) return
      if (!org.trim()) { setErr('组织 ID 不能为空'); return }
      if (!userId.trim()) { setErr('用户 ID 不能为空'); return }
      if (!tokenSt.hasToken && !token.trim()) { setErr('首次配置需要填写工作项访问令牌'); return }
      const hours = Number(windowHours)
      if (catchMode === 'window' && (!Number.isFinite(hours) || hours < 0.5 || hours > 24)) { setErr('补跑窗口应为 0.5–24 小时'); return }
      setBusy(true); setErr('')
      try {
        const next = await call<WorkitemSnapshot>('saveWorkitemSettings', {
          organizationId: org.trim(), userId: userId.trim(), token: token.trim() || undefined,
          catchUp: { mode: catchMode, windowHours: hours },
          statusOverrides: { TODO: overrides.TODO.trim(), IN_PROGRESS: overrides.IN_PROGRESS.trim(), DONE: overrides.DONE.trim() },
        })
        setToken('')
        props.onSaved(next)
      } catch (error) { setErr(asError(error)); setBusy(false) }
    }
    const clearToken = async () => {
      if (busy) return
      setBusy(true); setErr('')
      try { const next = await call<WorkitemSnapshot>('saveWorkitemSettings', { clearToken: true }); setToken(''); props.onSaved(next) }
      catch (error) { setErr(asError(error)); setBusy(false) }
    }
    const resolveStatuses = async () => {
      if (resolving) return
      setResolving(true); setErr('')
      try {
        const next = await call<WorkitemSnapshot>('resolveWorkitemStatuses')
        setResolution(next.statusResolution || null)
        props.onResolved(next)
        props.toast('状态 ID 已重新解析')
      } catch (error) { setErr(asError(error)) }
      finally { setResolving(false) }
    }
    const sr: Partial<StatusResolution> = resolution || {}
    const failedProjects = Array.isArray(sr.failedProjects) ? sr.failedProjects : []
    return h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': '任务流转设置', onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) props.onClose() } },
      h('div', { className: 'yxa-modal' },
        h('div', { className: 'yxa-modal-head' },
          h('div', { style: { width: 34, height: 34, borderRadius: 10, background: 'var(--yxa-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, h(Icon, { name: 'settings', size: 17 })),
          h('div', { style: { flex: 1 } }, h('h3', null, '任务流转设置'), h('p', null, '工作项自动化使用独立配置，与 AppStack 发布互不影响。'))
        ),
        h('div', { className: 'yxa-modal-body' },
          h('div', { className: 'yxa-field' },
            h('label', { htmlFor: 'yxa-wi-org' }, '组织 ID'),
            h('input', { id: 'yxa-wi-org', value: org, placeholder: '工作项所属组织的组织 ID', onChange: ev => setOrg(ev.target.value), spellCheck: false, autoComplete: 'off' }),
            h('small', null, '可以和「应用发布」的组织不同；插件不内置任何组织 ID。')
          ),
          h('div', { className: 'yxa-field' },
            h('label', { htmlFor: 'yxa-wi-user' }, '用户 ID'),
            h('input', { id: 'yxa-wi-user', value: userId, placeholder: '云效用户 ID', onChange: ev => setUserId(ev.target.value), spellCheck: false, autoComplete: 'off' }),
            h('small', null, '只处理该用户负责的工作项。')
          ),
          h('div', { className: 'yxa-field' },
            h('label', { htmlFor: 'yxa-wi-token' }, '工作项访问令牌'),
            h('div', { style: { position: 'relative' } },
              h('input', { id: 'yxa-wi-token', type: show ? 'text' : 'password', value: token, placeholder: tokenSt.hasToken ? `已保存${tokenSt.masked ? `（${tokenSt.masked}）` : ''}，留空保持不变` : '粘贴工作项所属组织的云效访问令牌', onChange: ev => setToken(ev.target.value), spellCheck: false, autoComplete: 'new-password', style: { paddingRight: 56 } }),
              h('button', { type: 'button', className: 'yxa-link', style: { position: 'absolute', right: 10, top: 12 }, onClick: () => setShow(v => !v) }, show ? '隐藏' : '显示')
            ),
            h('small', null, '令牌保存在 DSH 凭据存储（YUNXIAO_WORKITEM_ACCESS_TOKEN），不会回传给页面或 AI。')
          ),
          h('div', { className: tokenSt.hasToken ? 'yxa-banner ok' : 'yxa-banner', style: { margin: 0 } },
            h(Icon, { name: tokenSt.hasToken ? 'check' : 'alert', size: 15 }),
            h('span', { style: { flex: 1 } }, tokenSt.hasToken ? '工作项访问令牌已配置，可随时替换。' : '尚未配置工作项访问令牌。'),
            tokenSt.hasToken ? h('button', { type: 'button', className: 'yxa-link', onClick: clearToken, disabled: busy }, '清除已保存令牌') : null
          ),
          h('div', { className: 'yxa-field' },
            h('label', { htmlFor: 'yxa-wi-catch' }, '错过后的补跑策略'),
            h('select', { id: 'yxa-wi-catch', value: catchMode, onChange: (ev: React.ChangeEvent<HTMLSelectElement>) => setCatchMode(ev.target.value) },
              h('option', { value: 'off' }, '不补跑（只到点后 2 分钟内触发）'),
              h('option', { value: 'sameDay' }, '当天补跑（默认）'),
              h('option', { value: 'window' }, '限时补跑（计划时间后 N 小时内）')
            ),
            catchMode === 'window' ? h('div', { style: { marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 } },
              h('input', { type: 'number', min: 0.5, max: 24, step: 0.5, value: windowHours, style: { width: 100 }, 'aria-label': '补跑窗口小时数', onChange: ev => setWindowHours(ev.target.value) }),
              h('span', { className: 'yxa-muted', style: { fontSize: 12 } }, '小时（0.5–24）')
            ) : null
          ),
          h('div', { className: 'yxa-field' },
            h('label', null, '状态 ID 覆盖（可选）'),
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 } },
              [['TODO', '待处理', '100005'], ['IN_PROGRESS', '处理中', '100010'], ['DONE', '已完成', '100014']].map(([key, label, placeholder]) => h('input', { key, value: overrides[key], placeholder: `默认 ${placeholder}`, 'aria-label': `${label}状态 ID`, onChange: ev => setOverrides(prev => ({ ...prev, [key]: ev.target.value })), spellCheck: false, autoComplete: 'off' }))
            ),
            h('small', null, '留空时优先使用按项目工作流动态解析的状态 ID，解析不到再用默认值。')
          ),
          h('div', { className: 'yxa-banner', style: { margin: 0, flexDirection: 'column', alignItems: 'stretch', gap: 6 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h(Icon, { name: 'clock', size: 15 }),
              h('span', { style: { flex: 1 } }, `状态解析：已动态解析 ${sr.dynamicProjects || 0} 个项目，使用默认值 ${sr.fallbackProjects || 0} 个${sr.fetchedAt ? `（${fmtLocal(sr.fetchedAt)}）` : '（尚未解析）'}`),
              h('button', { type: 'button', className: 'yxa-btn small', disabled: resolving, onClick: resolveStatuses }, resolving ? '解析中…' : '重新解析状态 ID')
            ),
            failedProjects.length ? h('small', { className: 'yxa-muted' }, failedProjects.map(entry => `${entry.name || entry.projectId}：${entry.error}`).join('；')) : null
          ),
          err ? h('div', { className: 'yxa-error', role: 'alert', style: { margin: 0 } }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, err)) : null
        ),
        h('div', { className: 'yxa-modal-foot' },
          h('button', { type: 'button', className: 'yxa-btn', disabled: busy, onClick: props.onClose }, '取消'),
          h('button', { type: 'button', className: 'yxa-btn primary', disabled: busy, onClick: save }, busy ? '保存中…' : '保存设置')
        )
      )
    )
  }

  function AiToolsModal(props: AiToolsModalProps) {
    const [snap, setSnap] = useState<AiToolsSnapshot | null>(null)
    const [busy, setBusy] = useState('')
    const [err, setErr] = useState('')
    const mounted = useRef(true)
    useEffect(() => () => { mounted.current = false }, [])
    useEffect(() => {
      let alive = true
      ;(async () => {
        try {
          const next = await call<AiToolsSnapshot>('aiToolsSnapshot')
          if (alive) setSnap(next)
        } catch (error) { if (alive) setErr(asError(error)) }
      })()
      return () => { alive = false }
    }, [])
    const save = async (key: string, payload: JsonRecord, text: string) => {
      if (busy) return
      setBusy(key); setErr('')
      try {
        const next = await call<AiToolsSnapshot>('saveAiToolSettings', payload)
        if (mounted.current) setSnap(next)
        props.toast(text)
      } catch (error) {
        if (mounted.current) setErr(asError(error))
        try { const current = await call<AiToolsSnapshot>('aiToolsSnapshot'); if (mounted.current) setSnap(current) } catch (e) { /* ignore */ }
      } finally { if (mounted.current) setBusy('') }
    }
    const tools: AiToolInfo[] = snap && Array.isArray(snap.tools) ? snap.tools : []
    const groups: string[] = []
    for (const tool of tools) if (!groups.includes(tool.group)) groups.push(tool.group)
    const masterEnabled = Boolean(snap && snap.enabled)
    const activeCount = tools.filter(tool => tool.enabled).length
    const toggleMaster = (next: boolean) => save('master', { enabled: next }, next ? '已开启全部 AI 工具' : '已停用全部 AI 工具')
    const toggleTool = (tool: AiToolInfo, next: boolean) => save(tool.name, { tools: { [tool.name]: next } }, `${next ? '已开启' : '已停用'} ${tool.name}`)
    return h('div', { className: 'yxa-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': 'AI 工具开关', onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) props.onClose() } },
      h('div', { className: 'yxa-modal', style: { width: 'min(620px, 100%)' } },
        h('div', { className: 'yxa-modal-head' },
          h('div', { style: { width: 34, height: 34, borderRadius: 10, background: 'var(--yxa-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' } }, h(Icon, { name: 'spark', size: 17 })),
          h('div', { style: { flex: 1 } }, h('h3', null, 'AI 工具开关'), h('p', null, '控制向 DSH 模型注册的 yunxiao_* 工具，切换后立即生效。'))
        ),
        h('div', { className: 'yxa-modal-body' },
          h('div', { className: 'yxa-banner', style: { margin: 0, alignItems: 'center' } },
            h(Icon, { name: 'spark', size: 15 }),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('b', null, '全部 AI 工具'),
              h('div', { className: 'yxa-muted', style: { marginTop: 2 } }, snap ? `当前启用 ${activeCount} / ${tools.length} 个；停用后模型不再看到该工具，也无法调用。` : '正在读取配置…')
            ),
            h('label', { className: 'yxa-wi-switch' },
              h('input', { type: 'checkbox', role: 'switch', 'aria-checked': masterEnabled, 'aria-label': '全部 AI 工具开关', checked: masterEnabled, disabled: !snap || busy === 'master', onChange: ev => toggleMaster(ev.target.checked) }),
              h('span', null, masterEnabled ? '已开启' : '已停用')
            )
          ),
          snap && !masterEnabled ? h('div', { className: 'yxa-warn-box' }, h(Icon, { name: 'alert', size: 15 }), '总开关已关闭，单个工具开关暂不可调整；重新开启后恢复各工具原有设置。') : null,
          groups.length ? groups.map(group => {
            const list = tools.filter(tool => tool.group === group)
            return h(React.Fragment, { key: group },
              h('div', { className: 'yxa-section-title' }, group, h('span', { className: 'yxa-count' }, `${list.filter(tool => tool.enabled).length}/${list.length}`)),
              h('div', { className: 'yxa-ai-list' }, list.map(tool =>
                h('div', { key: tool.name, className: 'yxa-ai-tool' },
                  h('div', { className: 'yxa-ai-tool-main' },
                    h('div', { className: 'yxa-ai-tool-name' }, tool.label, h('code', null, tool.name), tool.risk ? h('span', { className: 'yxa-tag amber' }, '写操作') : null),
                    h('div', { className: 'yxa-ai-tool-hint' }, tool.hint)
                  ),
                  h('label', { className: 'yxa-wi-switch' },
                    h('input', { type: 'checkbox', role: 'switch', 'aria-checked': Boolean(tool.enabled), 'aria-label': `${tool.name} 开关`, checked: Boolean(tool.enabled), disabled: !snap || busy === tool.name || !masterEnabled, onChange: ev => toggleTool(tool, ev.target.checked) }),
                    h('span', null, tool.enabled ? '已开启' : '已停用')
                  )
                )
              ))
            )
          }) : (snap ? h('div', { className: 'yxa-empty', style: { padding: '24px 12px' } }, '暂无可配置的 AI 工具') : null),
          err ? h('div', { className: 'yxa-error', role: 'alert', style: { margin: 0 } }, h(Icon, { name: 'alert', size: 15 }), h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, err)) : null
        ),
        h('div', { className: 'yxa-modal-foot' },
          h('button', { type: 'button', className: 'yxa-btn primary', disabled: Boolean(busy), onClick: props.onClose }, '完成')
        )
      )
    )
  }

  // Match the DSH product icon style: 16-grid, 1px non-scaling currentColor stroke, no plate.
  function SidebarMark({ size }: { size?: number }) {
    const edge = size || 18
    return h('svg', { width: edge, height: edge, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { vectorEffect: 'non-scaling-stroke', d: 'M11.667 12.667H6a4.667 4.667 0 1 1 4.473-6h1.193a3 3 0 1 1 0 6Z' }),
      h('path', { vectorEffect: 'non-scaling-stroke', d: 'M8 14V8.8' }),
      h('path', { vectorEffect: 'non-scaling-stroke', d: 'M5.9 10.6 8 8.8l2.1 1.8' }))
  }

  slots.inject('main', () => slots.register({ name: 'main', key: PANEL_ID }, Workbench))
  slots.inject('sidebar.panellist', () => slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 35, label: () => '云效发布' }, SidebarMark))
}


export const inject = ['remote']
export { apply }
