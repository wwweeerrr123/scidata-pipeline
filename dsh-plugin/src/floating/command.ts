/**
 * `/scidata-floating [open|close|status|refresh]` — host command that drives
 * the system-level floating data panel window. Read-only with respect to data:
 * it only starts/stops the window host and asks the detached loopback server
 * to re-read `scidata-audit/v1` artifacts.
 */
import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { FloatingHostOptions } from './host.ts'
import type { FloatingStatusPayload } from './types.ts'

export const FLOATING_COMMAND_NAME = 'scidata-floating'
export const FLOATING_RESULT_PREFIX = 'SCIDATA_FLOATING_RESULT '

export interface FloatingCommandOptions extends Omit<FloatingHostOptions, 'env'> {
  readonly env?: NodeJS.ProcessEnv
}

/** Compact human summary printed above the machine-readable result line. */
export function formatFloatingStatus(status: FloatingStatusPayload, action: string): string {
  const lines: string[] = []
  const okMark = status.ok ? '✓' : '✗'
  lines.push(`${okMark} SciData 系统浮窗 · ${action} · 插件 ${status.version}`)
  lines.push(`  ${status.message}`)
  lines.push(`  原生窗口：${status.supported ? (status.windowRunning ? `运行中 (pid ${status.windowPid})` : '未运行') : '当前平台不支持'} · 回环服务：${status.running ? `运行中 (pid ${status.serverPid})` : '未运行'}`)
  if (status.url) lines.push(`  地址：${status.url}`)
  if (status.bounds) lines.push(`  位置：x=${status.bounds.x} y=${status.bounds.y} ${status.bounds.width}×${status.bounds.height} · 置顶=${status.topmost ? '是' : '否'} · 折叠=${status.collapsed ? '是' : '否'} · 最大化=${status.maximized ? '是' : '否'}`)
  if (status.liveCheckedAt) lines.push(`  只读审计最近核验：${status.liveCheckedAt}${status.revision !== null ? ` · 修订 ${status.revision}` : ''}`)
  lines.push(`  状态目录：${status.stateDir}`)
  return lines.join('\n')
}

export function floatingResultLine(status: FloatingStatusPayload): string {
  return `${FLOATING_RESULT_PREFIX}${JSON.stringify(status)}`
}

/** Read the canonical session workspace directory without assuming optional runtime shapes. */
export function invocationWorkspaceDir(invocation: unknown): string | null {
  try {
    const agent = (invocation as { agent?: { session?: { header?: { cwd?: unknown } } } } | null)?.agent
    const cwd = agent?.session?.header?.cwd
    return typeof cwd === 'string' && cwd.trim() !== '' ? cwd.trim() : null
  } catch {
    return null
  }
}

/** 0.3.22: read the DSH conversation session id (isolates data panel per conversation). */
export function invocationSessionId(invocation: unknown): string | null {
  try {
    const session = (invocation as {
      agent?: { session?: { id?: unknown; header?: { id?: unknown } } }
    } | null)?.agent?.session
    const id = session?.id ?? session?.header?.id
    return typeof id === 'string' && id.trim() !== '' ? id.trim() : null
  } catch {
    return null
  }
}

/** 0.3.22: read the DSH session creation time (epoch ms or ISO) for current-conversation file scoping. */
export function invocationSessionCreatedAt(invocation: unknown): number | string | null {
  try {
    const session = (invocation as {
      agent?: { session?: { createdAt?: unknown; header?: { createdAt?: unknown } } }
    } | null)?.agent?.session
    const value = session?.header?.createdAt ?? session?.createdAt
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    if (typeof value === 'string' && value.trim() !== '') {
      const asNumber = Number(value)
      if (Number.isFinite(asNumber) && asNumber > 0) return asNumber
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
    return null
  } catch {
    return null
  }
}

/**
 * Build the `/scidata-floating` command. The host orchestration module is
 * imported lazily on first use so registering the command costs nothing at
 * plugin load time.
 */
export function createFloatingCommand(options: FloatingCommandOptions = {}): CommandDefinition {
  return {
    name: FLOATING_COMMAND_NAME,
    description: 'System-level floating SciData data panel (read-only audit): open | close | status | refresh. Never modifies data.',
    input: {
      hint: 'open (default) — open/reuse the floating window · close · status · refresh (read-only re-read)',
    },
    recordInput: false,
    handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
      const host = await import('./host.ts')
      const parsed = host.parseFloatingCommand(invocation.rawInput ?? '')
      if (!parsed) {
        return { kind: 'error', text: `Unknown scidata-floating mode "${(invocation.rawInput ?? '').trim()}" (expected: open | close | status | refresh)` }
      }
      try {
        // 0.3.16: the DSH session header carries the user's workspace cwd
        // (e.g. C:\Users\...\Deepseek_2); pass it so the host can locate the
        // actual scidata-pipeline checkout / CSV files instead of the profile dir.
        const sessionCwd = invocationWorkspaceDir(invocation)
        const sessionId = invocationSessionId(invocation)
        const sessionCreatedAt = invocationSessionCreatedAt(invocation)
        const hostOptions: FloatingHostOptions = {
          ...options,
          ...(sessionCwd && !options.workspaceDir ? { workspaceDir: sessionCwd } : {}),
          ...(sessionId && !options.sessionId ? { sessionId } : {}),
          ...(sessionCreatedAt !== null && options.sessionCreatedAt === undefined ? { sessionCreatedAt } : {}),
        }
        let status: FloatingStatusPayload
        if (parsed.mode === 'open') status = await host.openFloatingWindow(hostOptions)
        else if (parsed.mode === 'close') status = await host.closeFloatingWindow(hostOptions)
        else if (parsed.mode === 'refresh') status = await host.refreshFloatingWindow(hostOptions)
        else status = await host.getFloatingStatus(hostOptions)
        const text = `${formatFloatingStatus(status, parsed.mode)}\n${floatingResultLine(status)}`
        return { kind: status.ok ? 'success' : 'error', text }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return { kind: 'error', text: `scidata-floating ${parsed.mode} failed: ${message}` }
      }
    },
  }
}