import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ScidataToolError, formatError } from './config.ts'

export interface ResolvedScidataPaths {
  projectRoot: string
  workdir: string
  configPath: string
}

export interface ScidataPathRequest {
  projectRoot: string
  workdir?: string
  configPath?: string
  defaultConfigPath?: string
}

/** True when candidate is root itself or lexically beneath root. */
export function isPathInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

async function realDirectory(
  candidate: string,
  code: 'INVALID_PROJECT_ROOT' | 'INVALID_WORKDIR',
  label: string,
): Promise<string> {
  let real: string
  try {
    real = await realpath(candidate)
  } catch (error) {
    throw new ScidataToolError(code, `${label} does not exist or cannot be resolved: ${candidate} (${formatError(error)})`, { cause: error })
  }
  let info
  try {
    info = await stat(real)
  } catch (error) {
    throw new ScidataToolError(code, `${label} cannot be inspected: ${real} (${formatError(error)})`, { cause: error })
  }
  if (!info.isDirectory()) {
    throw new ScidataToolError(code, `${label} is not a directory: ${real}`)
  }
  return real
}

/**
 * Resolve and realpath-check workdir and configPath against a security boundary.
 * Lexical escapes are rejected before touching the out-of-root path, and a
 * second check after realpath rejects symlink/junction escapes.
 */
export async function resolveScidataPaths(request: ScidataPathRequest): Promise<ResolvedScidataPaths> {
  if (typeof request.projectRoot !== 'string' || request.projectRoot.trim() === '') {
    throw new ScidataToolError('INVALID_PROJECT_ROOT', 'projectRoot must be a non-empty path')
  }
  const projectRoot = await realDirectory(resolve(request.projectRoot), 'INVALID_PROJECT_ROOT', 'projectRoot')

  if (request.workdir !== undefined && (typeof request.workdir !== 'string' || request.workdir.trim() === '')) {
    throw new ScidataToolError('INVALID_WORKDIR', 'workdir must be a non-empty path when provided')
  }
  const lexicalWorkdir = request.workdir === undefined
    ? projectRoot
    : isAbsolute(request.workdir)
      ? resolve(request.workdir)
      : resolve(projectRoot, request.workdir)
  if (!isPathInside(projectRoot, lexicalWorkdir)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `workdir escapes projectRoot: ${request.workdir}`)
  }
  const workdir = await realDirectory(lexicalWorkdir, 'INVALID_WORKDIR', 'workdir')
  if (!isPathInside(projectRoot, workdir)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `workdir resolves outside projectRoot: ${request.workdir}`)
  }

  let lexicalConfig: string
  if (request.configPath !== undefined) {
    if (typeof request.configPath !== 'string' || request.configPath.trim() === '') {
      throw new ScidataToolError('INVALID_CONFIG', 'configPath must be a non-empty path when provided')
    }
    lexicalConfig = isAbsolute(request.configPath)
      ? resolve(request.configPath)
      : resolve(workdir, request.configPath)
  } else if (request.defaultConfigPath !== undefined) {
    lexicalConfig = resolve(projectRoot, request.defaultConfigPath)
  } else {
    throw new ScidataToolError('INVALID_CONFIG', 'configPath is required')
  }
  if (!isPathInside(projectRoot, lexicalConfig)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `configPath escapes projectRoot: ${request.configPath ?? request.defaultConfigPath}`)
  }

  let realConfig: string
  try {
    realConfig = await realpath(lexicalConfig)
  } catch (error) {
    throw new ScidataToolError('CONFIG_NOT_FOUND', `configPath does not exist or cannot be resolved: ${lexicalConfig} (${formatError(error)})`, { cause: error })
  }
  if (!isPathInside(projectRoot, realConfig)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `configPath resolves outside projectRoot: ${request.configPath ?? request.defaultConfigPath}`)
  }
  let configInfo
  try {
    configInfo = await stat(realConfig)
  } catch (error) {
    throw new ScidataToolError('INVALID_CONFIG', `configPath cannot be inspected: ${realConfig} (${formatError(error)})`, { cause: error })
  }
  if (!configInfo.isFile()) {
    throw new ScidataToolError('INVALID_CONFIG', `configPath is not a regular file: ${realConfig}`)
  }
  return { projectRoot, workdir, configPath: realConfig }
}