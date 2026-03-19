/**
 * CLI fallback operations — handlers that remain on git CLI
 * because thunderbringer lacks the corresponding API.
 */

import { exec } from 'child_process'
import { promisify } from 'util'
import type {
  GitCommit,
  BlameInfoResult,
  CommitDetailsResult,
  CommitFileResult,
  LineHistoryResult,
  GraphOptions,
  GraphDataResult,
  GitRefResult,
  GitTagResult,
  MergeStatusResult,
  ConflictedFileResult,
  ConflictContentResult,
  RebaseStatusResult,
  RebaseCommitResult,
  ReflogEntryResult
} from './types'

const execAsync = promisify(exec)

// ── Core Utility ────────────────────────────────────────────────

export async function execGit(repoPath: string, args: string): Promise<string> {
  try {
    const { stdout } = await execAsync(`git ${args}`, {
      cwd: repoPath,
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024
    })
    return stdout
  } catch (error) {
    const err = error as { stderr?: string; message: string }
    throw new Error(err.stderr || err.message)
  }
}

// ── Parse Functions ─────────────────────────────────────────────

function parseLog(output: string): GitCommit[] {
  const commits: GitCommit[] = []
  const entries = output.trim().split('\n\n').filter(Boolean)

  for (const entry of entries) {
    const [hash, shortHash, author, authorEmail, date, ...messageParts] = entry.split('\n')
    commits.push({ hash, shortHash, author, authorEmail, date, message: messageParts.join('\n') })
  }

  return commits
}

function parseFileStatus(status: string): 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' {
  switch (status[0]) {
    case 'A': return 'added'
    case 'M': return 'modified'
    case 'D': return 'deleted'
    case 'R': return 'renamed'
    case 'C': return 'copied'
    default: return 'modified'
  }
}

function parseBlamePortcelain(output: string): BlameInfoResult[] {
  const results: BlameInfoResult[] = []
  const lines = output.split('\n')
  let i = 0

  while (i < lines.length) {
    const headerLine = lines[i]
    if (!headerLine) { i++; continue }

    const headerMatch = headerLine.match(/^([0-9a-f]{40})\s+(\d+)\s+(\d+)/)
    if (!headerMatch) { i++; continue }

    const commitHash = headerMatch[1]
    const lineNumber = parseInt(headerMatch[3])
    const isUncommitted = commitHash === '0000000000000000000000000000000000000000'

    let author = '', authorEmail = '', authorTime = '', summary = ''

    i++
    while (i < lines.length && !lines[i].startsWith('\t')) {
      const line = lines[i]
      if (line.startsWith('author ')) author = line.substring(7)
      else if (line.startsWith('author-mail ')) authorEmail = line.substring(12).replace(/[<>]/g, '')
      else if (line.startsWith('author-time ')) authorTime = new Date(parseInt(line.substring(12)) * 1000).toISOString()
      else if (line.startsWith('summary ')) summary = line.substring(8)
      i++
    }

    let lineContent = ''
    if (i < lines.length && lines[i].startsWith('\t')) { lineContent = lines[i].substring(1); i++ }

    results.push({ commitHash, shortHash: commitHash.substring(0, 7), author, authorEmail, authorTime, summary, lineNumber, lineContent, isUncommitted })
  }

  return results
}

function parseCommitDetails(output: string): CommitDetailsResult {
  const parts = output.split('\x00')
  const metaLines = parts[0].split('\n')

  const hash = metaLines[0]
  const shortHash = metaLines[1]
  const authorName = metaLines[2]
  const authorEmail = metaLines[3]
  const authorDate = metaLines[4]
  const committerName = metaLines[5]
  const committerEmail = metaLines[6]
  const committerDate = metaLines[7]
  const parents = metaLines[8].split(' ').filter(Boolean)
  const message = metaLines[9]
  const body = metaLines.slice(10).join('\n').trim()

  const statPart = parts[1] || ''
  const statMatch = statPart.match(/(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/)
  const stats = statMatch ? {
    filesChanged: parseInt(statMatch[1]) || 0,
    additions: parseInt(statMatch[2]) || 0,
    deletions: parseInt(statMatch[3]) || 0
  } : { additions: 0, deletions: 0, filesChanged: 0 }

  return {
    hash, shortHash,
    author: { name: authorName, email: authorEmail, date: authorDate },
    committer: { name: committerName, email: committerEmail, date: committerDate },
    message, body, parents, stats
  }
}

function parseLineHistory(output: string): LineHistoryResult[] {
  const entries = output.split('\x00').filter(Boolean)
  return entries.map(entry => {
    const lines = entry.trim().split('\n')
    return { hash: lines[0] || '', shortHash: lines[1] || '', author: lines[2] || '', authorEmail: lines[3] || '', date: lines[4] || '', message: lines[5] || '' }
  })
}

function parseRefs(branchOutput: string, tagOutput: string, headHash: string, currentBranch: string): GitRefResult[] {
  const refs: GitRefResult[] = []

  branchOutput.trim().split('\n').filter(Boolean).forEach(line => {
    const [name, hash, upstream, trackShort] = line.split('|')
    const isRemote = name.startsWith('remotes/') || name.includes('/')

    let ahead: number | undefined
    let behind: number | undefined
    if (trackShort) {
      const aheadMatch = trackShort.match(/>(\d+)/)
      const behindMatch = trackShort.match(/<(\d+)/)
      if (aheadMatch) ahead = parseInt(aheadMatch[1])
      if (behindMatch) behind = parseInt(behindMatch[1])
    }

    refs.push({
      name: name.replace('remotes/', ''),
      type: isRemote ? 'remote-branch' : 'branch',
      commitHash: hash,
      isHead: name === currentBranch,
      upstream: upstream || undefined,
      ahead, behind
    })
  })

  tagOutput.trim().split('\n').filter(Boolean).forEach(line => {
    const [name, hash] = line.split('|')
    refs.push({ name, type: 'tag', commitHash: hash })
  })

  if (headHash) {
    refs.push({ name: 'HEAD', type: 'head', commitHash: headHash, isHead: true })
  }

  return refs
}

function parseGraphData(logOutput: string, branchOutput: string, tagOutput: string, headHash: string, currentBranch: string): GraphDataResult {
  const commits = logOutput.trim().split('\n').filter(Boolean).map(line => {
    const parts = line.split('|')
    return {
      hash: parts[0], shortHash: parts[0].substring(0, 7),
      parents: (parts[1] || '').split(' ').filter(Boolean),
      author: { name: parts[2], email: parts[3], date: parts[4] },
      committer: { name: parts[5], email: parts[6], date: parts[7] },
      message: parts[8], refs: (parts[9] || '').split(', ').filter(Boolean)
    }
  })

  const refs = parseRefs(branchOutput, tagOutput, headHash, currentBranch)
  const branches = refs.filter(r => r.type === 'branch' || r.type === 'remote-branch')
  const tags = refs.filter(r => r.type === 'tag').map(t => ({ name: t.name, hash: t.commitHash }))

  return { commits, branches, tags, currentBranch, headCommit: headHash }
}

function parseReflog(output: string): ReflogEntryResult[] {
  const entries: ReflogEntryResult[] = []
  const lines = output.trim().split('\n').filter(Boolean)

  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split('|')
    if (parts.length < 8) continue

    const [hash, shortHash, refSelector, action, date, relativeDate, author, authorEmail] = parts
    const indexMatch = refSelector.match(/@\{(\d+)\}/)
    const index = indexMatch ? parseInt(indexMatch[1]) : i

    const operationType = parseReflogOperationType(action)
    const { message, branch } = parseReflogMessage(action)

    entries.push({ index, hash, shortHash, operationType, action, message, date, relativeDate, author, authorEmail, branch })
  }

  return entries
}

function parseReflogOperationType(action: string): string {
  const a = action.toLowerCase()
  if (a.startsWith('commit')) return 'commit'
  if (a.startsWith('checkout')) return 'checkout'
  if (a.startsWith('reset')) return 'reset'
  if (a.startsWith('merge')) return 'merge'
  if (a.startsWith('rebase')) return 'rebase'
  if (a.startsWith('cherry-pick')) return 'cherry-pick'
  if (a.startsWith('pull')) return 'pull'
  if (a.startsWith('push')) return 'push'
  if (a.includes('stash')) return 'stash'
  if (a.startsWith('clone')) return 'clone'
  if (a.startsWith('branch')) return 'branch'
  return 'other'
}

function parseReflogMessage(action: string): { message: string; branch?: string } {
  const checkoutMatch = action.match(/checkout: moving from (\S+) to (\S+)/)
  if (checkoutMatch) return { message: `Switched from ${checkoutMatch[1]} to ${checkoutMatch[2]}`, branch: checkoutMatch[2] }

  const commitMatch = action.match(/^commit(?:\s*\(.*?\))?:\s*(.*)/)
  if (commitMatch) return { message: commitMatch[1] }

  const resetMatch = action.match(/reset: moving to (.*)/)
  if (resetMatch) return { message: `Reset to ${resetMatch[1]}` }

  const mergeMatch = action.match(/merge (\S+):/)
  if (mergeMatch) return { message: `Merged ${mergeMatch[1]}`, branch: mergeMatch[1] }

  return { message: action }
}

// ── CLI-only Handler Implementations ────────────────────────────

export async function clone(url: string, targetPath: string): Promise<void> {
  await execAsync(`git clone "${url}" "${targetPath}"`)
}

export async function showFile(repoPath: string, filePath: string, ref: string = 'HEAD'): Promise<string> {
  return await execGit(repoPath, `show "${ref}:${filePath}"`)
}

export async function logFile(repoPath: string, filePath: string, limit: number = 20): Promise<GitCommit[]> {
  const format = '%H%n%h%n%an%n%ae%n%ci%n%s'
  const output = await execGit(repoPath, `log --format="${format}" -n ${limit} --follow -- "${filePath}"`)
  return parseLog(output)
}

export async function pullRebase(repoPath: string, remote: string = 'origin', branch?: string): Promise<void> {
  const branchArg = branch ? ` "${branch}"` : ''
  await execGit(repoPath, `pull --rebase "${remote}"${branchArg}`)
}

export async function getCommitCli(repoPath: string, hash: string): Promise<CommitDetailsResult | null> {
  try {
    const format = '%H%n%h%n%an%n%ae%n%ai%n%cn%n%ce%n%ci%n%P%n%s%n%b%x00'
    const output = await execGit(repoPath, `show --format="${format}" --stat --stat-width=1000 "${hash}"`)
    return parseCommitDetails(output)
  } catch {
    return null
  }
}

export async function blameStructuredCli(repoPath: string, filePath: string): Promise<BlameInfoResult[]> {
  try {
    const output = await execGit(repoPath, `blame --porcelain "${filePath}"`)
    return parseBlamePortcelain(output)
  } catch {
    return []
  }
}

export async function getFileHistory(
  repoPath: string, filePath: string,
  options?: { limit?: number; skip?: number; follow?: boolean }
): Promise<GitCommit[]> {
  const limit = options?.limit || 50
  const skip = options?.skip || 0
  const followFlag = options?.follow !== false ? '--follow' : ''
  const format = '%H%n%h%n%an%n%ae%n%ci%n%s'
  const output = await execGit(repoPath, `log --format="${format}" -n ${limit} --skip=${skip} ${followFlag} -- "${filePath}"`)
  return parseLog(output)
}

export async function getLineHistory(
  repoPath: string, filePath: string, startLine: number, endLine: number,
  options?: { limit?: number }
): Promise<LineHistoryResult[]> {
  try {
    const limit = options?.limit || 20
    const output = await execGit(repoPath, `log -L ${startLine},${endLine}:"${filePath}" -n ${limit} --no-patch --format="%H%n%h%n%an%n%ae%n%ci%n%s%x00"`)
    return parseLineHistory(output)
  } catch {
    return []
  }
}

export async function getFileAtCommit(repoPath: string, filePath: string, commitHash: string): Promise<string> {
  return await execGit(repoPath, `show "${commitHash}:${filePath}"`)
}

export async function diffCommits(
  repoPath: string, fromCommit: string, toCommit: string,
  options?: { path?: string }
): Promise<string> {
  const pathArg = options?.path ? `-- "${options.path}"` : ''
  return await execGit(repoPath, `diff "${fromCommit}" "${toCommit}" ${pathArg}`)
}

export async function getGraph(repoPath: string, options?: GraphOptions): Promise<GraphDataResult> {
  const limit = options?.limit || 500
  const skip = options?.skip || 0
  const branchFilter = options?.branches?.length ? options.branches.map(b => `"${b}"`).join(' ') : '--all'
  const authorFilter = options?.author ? `--author="${options.author}"` : ''
  const sinceFilter = options?.since ? `--since="${options.since.toISOString()}"` : ''
  const untilFilter = options?.until ? `--until="${options.until.toISOString()}"` : ''
  const pathFilter = options?.path ? `-- "${options.path}"` : ''
  const searchFilter = options?.search ? `--grep="${options.search}"` : ''

  const format = '%H|%P|%an|%ae|%ai|%cn|%ce|%ci|%s|%D'
  const logArgs = [
    `log`, `--format="${format}"`, `-n ${limit}`, `--skip=${skip}`,
    branchFilter, authorFilter, sinceFilter, untilFilter, searchFilter, pathFilter
  ].filter(Boolean).join(' ')

  const [logOutput, branchOutput, tagOutput, headOutput] = await Promise.all([
    execGit(repoPath, logArgs),
    execGit(repoPath, 'branch -a --format="%(refname:short)|%(objectname)|%(upstream:short)|%(upstream:trackshort)"'),
    execGit(repoPath, 'tag --format="%(refname:short)|%(objectname)"'),
    execGit(repoPath, 'rev-parse HEAD').catch(() => '')
  ])

  const currentBranch = await execGit(repoPath, 'branch --show-current').then(s => s.trim()).catch(() => '')
  return parseGraphData(logOutput, branchOutput, tagOutput, headOutput.trim(), currentBranch)
}

export async function cherryPick(
  repoPath: string, commitHash: string,
  options?: { noCommit?: boolean; recordOrigin?: boolean }
): Promise<{ success: boolean; error?: string }> {
  try {
    const noCommitFlag = options?.noCommit ? '-n' : ''
    const originFlag = options?.recordOrigin ? '-x' : ''
    await execGit(repoPath, `cherry-pick ${noCommitFlag} ${originFlag} "${commitHash}"`)
    return { success: true }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function revert(
  repoPath: string, commitHash: string,
  options?: { noCommit?: boolean; parentNumber?: number }
): Promise<{ success: boolean; error?: string }> {
  try {
    const noCommitFlag = options?.noCommit ? '-n' : ''
    const parentFlag = options?.parentNumber ? `-m ${options.parentNumber}` : ''
    await execGit(repoPath, `revert ${noCommitFlag} ${parentFlag} "${commitHash}"`)
    return { success: true }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function reset(
  repoPath: string, target: string, mode: 'soft' | 'mixed' | 'hard'
): Promise<{ success: boolean; error?: string }> {
  try {
    await execGit(repoPath, `reset --${mode} "${target}"`)
    return { success: true }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function getCommitFilesCli(repoPath: string, commitHash: string): Promise<CommitFileResult[]> {
  const output = await execGit(repoPath, `diff-tree --no-commit-id --name-status -r "${commitHash}"`)
  return output.trim().split('\n').filter(Boolean).map(line => {
    const parts = line.split('\t')
    const status = parts[0]
    let path = parts[1]
    let oldPath: string | undefined
    if (status.startsWith('R')) { oldPath = parts[1]; path = parts[2] }
    return { path, oldPath, status: parseFileStatus(status) }
  })
}

export async function getCommitStatsCli(repoPath: string, commitHash: string): Promise<{ additions: number; deletions: number; filesChanged: number }> {
  const output = await execGit(repoPath, `diff-tree --no-commit-id --stat --stat-width=1000 -r "${commitHash}"`)
  const lines = output.trim().split('\n')
  const lastLine = lines[lines.length - 1] || ''
  const match = lastLine.match(/(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/)
  if (match) {
    return { filesChanged: parseInt(match[1]) || 0, additions: parseInt(match[2]) || 0, deletions: parseInt(match[3]) || 0 }
  }
  return { additions: 0, deletions: 0, filesChanged: 0 }
}

export async function getMergeStatus(repoPath: string): Promise<MergeStatusResult> {
  try {
    let inMerge = false
    let mergeHead: string | undefined
    let mergeMessage: string | undefined
    let isRebaseConflict = false

    try {
      mergeHead = (await execGit(repoPath, 'rev-parse MERGE_HEAD')).trim()
      inMerge = true
    } catch {
      try {
        await execGit(repoPath, 'rev-parse --verify REBASE_HEAD')
        isRebaseConflict = true
        inMerge = true
      } catch { /* not in merge or rebase */ }
    }

    if (inMerge && !isRebaseConflict) {
      try { mergeMessage = (await execGit(repoPath, 'cat-file -p MERGE_MSG')).trim() } catch { /* empty */ }
    }

    let conflictCount = 0
    try {
      const statusOutput = await execGit(repoPath, 'status --porcelain=v1')
      conflictCount = statusOutput.trim().split('\n').filter(Boolean)
        .filter(line => line.startsWith('UU') || line.startsWith('AA') || line.startsWith('DD')).length
    } catch { /* empty */ }

    return { inMerge, mergeHead, mergeMessage, conflictCount, isRebaseConflict }
  } catch {
    return { inMerge: false, conflictCount: 0 }
  }
}

export async function getConflictedFiles(repoPath: string): Promise<ConflictedFileResult[]> {
  try {
    const statusOutput = await execGit(repoPath, 'status --porcelain=v1')
    const lines = statusOutput.trim().split('\n').filter(Boolean)
    const conflictedFiles: ConflictedFileResult[] = []

    for (const line of lines) {
      if (line.startsWith('UU') || line.startsWith('AA') || line.startsWith('DD')) {
        const filePath = line.slice(3)
        let conflictCount = 0
        try {
          await execGit(repoPath, `show :1:"${filePath}"`)
          const fs = require('fs')
          const fileContent = fs.readFileSync(`${repoPath}/${filePath}`, 'utf-8')
          const matches = fileContent.match(/^<<<<<<<.*$/gm)
          conflictCount = matches ? matches.length : 0
        } catch { conflictCount = 1 }
        conflictedFiles.push({ path: filePath, resolved: conflictCount === 0, conflictCount })
      }
    }
    return conflictedFiles
  } catch {
    return []
  }
}

export async function getConflictContent(repoPath: string, filePath: string): Promise<ConflictContentResult> {
  let ours = '', base = '', theirs = '', merged = ''
  try {
    try { base = await execGit(repoPath, `show ":1:${filePath}"`) } catch { /* empty */ }
    try { ours = await execGit(repoPath, `show ":2:${filePath}"`) } catch { /* empty */ }
    try { theirs = await execGit(repoPath, `show ":3:${filePath}"`) } catch { /* empty */ }
    try {
      const fs = require('fs')
      merged = fs.readFileSync(`${repoPath}/${filePath}`, 'utf-8')
    } catch { /* empty */ }
    return { ours, base, theirs, merged }
  } catch {
    return { ours: '', base: '', theirs: '', merged: '' }
  }
}

export async function resolveConflict(repoPath: string, filePath: string, content: string): Promise<void> {
  const fs = require('fs')
  const path = require('path')
  fs.writeFileSync(path.join(repoPath, filePath), content, 'utf-8')
  await execGit(repoPath, `add "${filePath}"`)
}

export async function abortMerge(repoPath: string): Promise<void> {
  try { await execGit(repoPath, 'merge --abort') }
  catch { try { await execGit(repoPath, 'rebase --abort') } catch { await execGit(repoPath, 'reset --merge') } }
}

export async function continueMerge(repoPath: string): Promise<void> {
  const statusOutput = await execGit(repoPath, 'status --porcelain=v1')
  const hasConflicts = statusOutput.trim().split('\n').filter(Boolean)
    .some(line => line.startsWith('UU') || line.startsWith('AA') || line.startsWith('DD'))
  if (hasConflicts) throw new Error('There are still unresolved conflicts')

  try {
    await execGit(repoPath, 'rev-parse --verify REBASE_HEAD')
    await execGit(repoPath, 'rebase --continue')
  } catch {
    await execGit(repoPath, 'commit --no-edit')
  }
}

export async function getRebaseStatus(repoPath: string): Promise<RebaseStatusResult> {
  const fs = require('fs')
  const path = require('path')
  const gitDir = path.join(repoPath, '.git')
  const rebaseDir = fs.existsSync(path.join(gitDir, 'rebase-merge'))
    ? path.join(gitDir, 'rebase-merge')
    : fs.existsSync(path.join(gitDir, 'rebase-apply'))
      ? path.join(gitDir, 'rebase-apply') : null

  if (!rebaseDir) return { inProgress: false, currentStep: 0, totalSteps: 0, hasConflicts: false }

  let currentStep = 0, totalSteps = 0
  let currentCommit: string | undefined, onto: string | undefined, originalBranch: string | undefined

  try {
    if (fs.existsSync(path.join(rebaseDir, 'msgnum'))) currentStep = parseInt(fs.readFileSync(path.join(rebaseDir, 'msgnum'), 'utf-8').trim())
    if (fs.existsSync(path.join(rebaseDir, 'end'))) totalSteps = parseInt(fs.readFileSync(path.join(rebaseDir, 'end'), 'utf-8').trim())
    if (fs.existsSync(path.join(rebaseDir, 'onto'))) onto = fs.readFileSync(path.join(rebaseDir, 'onto'), 'utf-8').trim()
    if (fs.existsSync(path.join(rebaseDir, 'head-name'))) originalBranch = fs.readFileSync(path.join(rebaseDir, 'head-name'), 'utf-8').trim().replace('refs/heads/', '')
    if (fs.existsSync(path.join(rebaseDir, 'stopped-sha'))) currentCommit = fs.readFileSync(path.join(rebaseDir, 'stopped-sha'), 'utf-8').trim()
  } catch { /* ignore read errors */ }

  let hasConflicts = false
  try {
    const statusOutput = await execGit(repoPath, 'status --porcelain=v1')
    hasConflicts = statusOutput.trim().split('\n').filter(Boolean)
      .some(line => line.startsWith('UU') || line.startsWith('AA') || line.startsWith('DD'))
  } catch { /* ignore */ }

  return { inProgress: true, currentStep, totalSteps, currentCommit, onto, originalBranch, hasConflicts }
}

export async function getCommitsForRebase(repoPath: string, onto: string): Promise<RebaseCommitResult[]> {
  try {
    const format = '%H%n%h%n%s%n%an%n%ae%n%ci'
    const output = await execGit(repoPath, `log --format="${format}" --reverse "${onto}..HEAD"`)
    const commits: RebaseCommitResult[] = []
    const lines = output.trim().split('\n').filter(Boolean)
    for (let i = 0; i + 5 < lines.length; i += 6) {
      commits.push({ hash: lines[i], shortHash: lines[i + 1], message: lines[i + 2], author: lines[i + 3], authorEmail: lines[i + 4], date: lines[i + 5], action: 'pick' })
    }
    return commits
  } catch { return [] }
}

export async function rebaseInteractiveStart(
  repoPath: string,
  options: { onto: string; actions: Array<{ hash: string; action: string; message?: string }> }
): Promise<{ success: boolean; error?: string }> {
  const fs = require('fs')
  const path = require('path')
  const os = require('os')

  try {
    const todoContent = options.actions.map(a => `${a.action === 'drop' ? 'drop' : a.action} ${a.hash} ${a.message || ''}`).join('\n')
    const todoPath = path.join(os.tmpdir(), `git-rebase-todo-${Date.now()}`)
    fs.writeFileSync(todoPath, todoContent)
    const editorScript = path.join(os.tmpdir(), `git-rebase-editor-${Date.now()}.sh`)
    fs.writeFileSync(editorScript, `#!/bin/sh\ncat "${todoPath}" > "$1"\n`, { mode: 0o755 })

    try {
      await execAsync(`GIT_SEQUENCE_EDITOR="${editorScript}" git rebase -i "${options.onto}"`, { cwd: repoPath, encoding: 'utf-8' })
      try { fs.unlinkSync(todoPath); fs.unlinkSync(editorScript) } catch { /* empty */ }
      return { success: true }
    } catch (error) {
      try { fs.unlinkSync(todoPath); fs.unlinkSync(editorScript) } catch { /* empty */ }
      const err = error as { stderr?: string; message: string }
      if (err.stderr?.includes('CONFLICT') || err.message?.includes('CONFLICT')) return { success: true }
      return { success: false, error: err.stderr || err.message }
    }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function rebaseContinue(repoPath: string): Promise<{ success: boolean; error?: string }> {
  try {
    await execGit(repoPath, 'rebase --continue')
    return { success: true }
  } catch (error) {
    const err = error as Error
    if (err.message?.includes('CONFLICT')) return { success: true }
    return { success: false, error: err.message }
  }
}

export async function rebaseSkip(repoPath: string): Promise<{ success: boolean; error?: string }> {
  try { await execGit(repoPath, 'rebase --skip'); return { success: true } }
  catch (error) { return { success: false, error: (error as Error).message } }
}

export async function rebaseAbort(repoPath: string): Promise<{ success: boolean; error?: string }> {
  try { await execGit(repoPath, 'rebase --abort'); return { success: true } }
  catch (error) { return { success: false, error: (error as Error).message } }
}

export async function cherryPickMultiple(
  repoPath: string, commitHashes: string[],
  options?: { noCommit?: boolean; recordOrigin?: boolean }
): Promise<{ success: boolean; error?: string; conflictAt?: string }> {
  try {
    const noCommitFlag = options?.noCommit ? '-n' : ''
    const originFlag = options?.recordOrigin ? '-x' : ''
    for (const hash of commitHashes) {
      try {
        await execGit(repoPath, `cherry-pick ${noCommitFlag} ${originFlag} "${hash}"`)
      } catch (error) {
        if ((error as Error).message?.includes('CONFLICT')) return { success: false, error: 'Conflict during cherry-pick', conflictAt: hash }
        throw error
      }
    }
    return { success: true }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function cherryPickPreview(repoPath: string, commitHash: string): Promise<{ files: CommitFileResult[]; stats: { additions: number; deletions: number; filesChanged: number } }> {
  const files = await getCommitFilesCli(repoPath, commitHash)
  const stats = await getCommitStatsCli(repoPath, commitHash)
  return { files, stats }
}

export async function getReflog(repoPath: string, limit: number = 100): Promise<ReflogEntryResult[]> {
  try {
    const format = '%H|%h|%gd|%gs|%ci|%cr|%an|%ae'
    const output = await execGit(repoPath, `reflog --format="${format}" -n ${limit}`)
    return parseReflog(output)
  } catch { return [] }
}

export async function getReflogForRef(repoPath: string, ref: string, limit: number = 100): Promise<ReflogEntryResult[]> {
  try {
    const format = '%H|%h|%gd|%gs|%ci|%cr|%an|%ae'
    const output = await execGit(repoPath, `reflog show "${ref}" --format="${format}" -n ${limit}`)
    return parseReflog(output)
  } catch { return [] }
}

/** CLI fallback for push — used when native push fails (credential issues) */
export async function pushCli(repoPath: string, remote: string = 'origin', branch?: string): Promise<void> {
  const branchArg = branch ? ` "${branch}"` : ''
  await execGit(repoPath, `push "${remote}"${branchArg}`)
}

/** CLI fallback for pull — used when native pull fails (credential issues) */
export async function pullCli(repoPath: string, remote: string = 'origin', branch?: string): Promise<void> {
  const branchArg = branch ? ` "${branch}"` : ''
  await execGit(repoPath, `pull "${remote}"${branchArg}`)
}

/** CLI fallback for getTags */
export async function getTagsCli(repoPath: string): Promise<GitTagResult[]> {
  const output = await execGit(repoPath, 'tag --format="%(refname:short)|%(objectname)|%(creatordate:iso)|%(subject)" --sort=-creatordate')
  return output.trim().split('\n').filter(Boolean).map(line => {
    const [name, hash, date, message] = line.split('|')
    return { name, hash, date, message: message || '' }
  })
}

/** CLI fallback for getRefs */
export async function getRefsCli(repoPath: string): Promise<GitRefResult[]> {
  const [branchOutput, tagOutput, headOutput] = await Promise.all([
    execGit(repoPath, 'branch -a --format="%(refname:short)|%(objectname)|%(upstream:short)|%(upstream:trackshort)"'),
    execGit(repoPath, 'tag --format="%(refname:short)|%(objectname)"'),
    execGit(repoPath, 'rev-parse HEAD').catch(() => '')
  ])
  const currentBranch = await execGit(repoPath, 'branch --show-current').then(s => s.trim()).catch(() => '')
  return parseRefs(branchOutput, tagOutput, headOutput.trim(), currentBranch)
}
