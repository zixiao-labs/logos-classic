/**
 * Type mapping functions: thunderbringer types → git service types
 */

import type { StatusEntry, BranchData, CommitData, DiffDelta, DiffStats, BlameHunk } from 'thunderbringer'
import { Status, Diff } from 'thunderbringer'
import type {
  GitFile,
  GitBranch,
  GitCommit,
  CommitDetailsResult,
  CommitFileResult,
  BlameInfoResult,
  InlineBlameResult
} from './types'

// ── Status Mapping ──────────────────────────────────────────────

export function mapStatusEntries(entries: StatusEntry[]): { staged: GitFile[]; unstaged: GitFile[] } {
  const staged: GitFile[] = []
  const unstaged: GitFile[] = []

  for (const entry of entries) {
    const s = entry.status

    // Staged (INDEX_*) changes
    if (s & Status.INDEX_NEW) {
      staged.push({ path: entry.headToIndex?.newPath || entry.path || '', status: 'added', staged: true })
    }
    if (s & Status.INDEX_MODIFIED) {
      staged.push({ path: entry.headToIndex?.newPath || entry.path || '', status: 'modified', staged: true })
    }
    if (s & Status.INDEX_DELETED) {
      staged.push({ path: entry.headToIndex?.oldPath || entry.path || '', status: 'deleted', staged: true })
    }
    if (s & Status.INDEX_RENAMED) {
      staged.push({
        path: entry.headToIndex?.newPath || entry.path || '',
        status: 'renamed',
        staged: true,
        oldPath: entry.headToIndex?.oldPath
      })
    }

    // Unstaged (WT_*) changes
    if (s & Status.WT_NEW) {
      unstaged.push({ path: entry.indexToWorkdir?.newPath || entry.path || '', status: 'untracked', staged: false })
    }
    if (s & Status.WT_MODIFIED) {
      unstaged.push({ path: entry.indexToWorkdir?.newPath || entry.path || '', status: 'modified', staged: false })
    }
    if (s & Status.WT_DELETED) {
      unstaged.push({ path: entry.indexToWorkdir?.oldPath || entry.path || '', status: 'deleted', staged: false })
    }
    if (s & Status.WT_RENAMED) {
      unstaged.push({
        path: entry.indexToWorkdir?.newPath || entry.path || '',
        status: 'renamed',
        staged: false,
        oldPath: entry.indexToWorkdir?.oldPath
      })
    }
  }

  return { staged, unstaged }
}

// ── Branch Mapping ──────────────────────────────────────────────

export function mapBranchData(data: BranchData, currentName?: string): GitBranch {
  return {
    name: data.name,
    current: data.isHead === true || data.name === currentName,
    remote: data.isRemote ? data.name : undefined
  }
}

export function mapBranchList(branches: BranchData[], currentName?: string): GitBranch[] {
  return branches.map(b => mapBranchData(b, currentName))
}

// ── Commit Mapping ──────────────────────────────────────────────

export function mapCommitData(data: CommitData): GitCommit {
  return {
    hash: data.oid,
    shortHash: data.oid.substring(0, 7),
    message: data.summary || data.message,
    author: data.author.name,
    authorEmail: data.author.email,
    date: new Date(data.author.time * 1000).toISOString()
  }
}

export function mapCommitDetails(data: CommitData, stats: DiffStats): CommitDetailsResult {
  const authorDate = new Date(data.author.time * 1000).toISOString()
  const committerDate = new Date(data.committer.time * 1000).toISOString()

  return {
    hash: data.oid,
    shortHash: data.oid.substring(0, 7),
    author: { name: data.author.name, email: data.author.email, date: authorDate },
    committer: { name: data.committer.name, email: data.committer.email, date: committerDate },
    message: data.summary || data.message,
    body: data.message,
    parents: data.parents,
    stats: {
      additions: stats.insertions,
      deletions: stats.deletions,
      filesChanged: stats.filesChanged
    }
  }
}

// ── Diff Delta Mapping ──────────────────────────────────────────

function mapDeltaStatus(status: number): CommitFileResult['status'] {
  if (status === Diff.DELTA_ADDED) return 'added'
  if (status === Diff.DELTA_DELETED) return 'deleted'
  if (status === Diff.DELTA_RENAMED) return 'renamed'
  if (status === Diff.DELTA_COPIED) return 'copied'
  return 'modified'
}

export function mapDiffDeltas(deltas: DiffDelta[]): CommitFileResult[] {
  return deltas.map(d => ({
    path: d.newFile.path || d.oldFile.path,
    oldPath: d.status === Diff.DELTA_RENAMED ? d.oldFile.path : undefined,
    status: mapDeltaStatus(d.status)
  }))
}

// ── Blame Mapping ───────────────────────────────────────────────

const ZERO_OID = '0000000000000000000000000000000000000000'

export function mapBlameHunks(
  hunks: BlameHunk[],
  commitCache: Map<string, { summary: string }>
): BlameInfoResult[] {
  const results: BlameInfoResult[] = []

  for (const hunk of hunks) {
    const isUncommitted = hunk.finalCommitId === ZERO_OID
    const cached = commitCache.get(hunk.finalCommitId)

    for (let i = 0; i < hunk.linesInHunk; i++) {
      results.push({
        commitHash: hunk.finalCommitId,
        shortHash: hunk.finalCommitId.substring(0, 7),
        author: hunk.finalSignature?.name || '',
        authorEmail: hunk.finalSignature?.email || '',
        authorTime: '', // Blame hunks don't carry timestamp — filled by caller if needed
        summary: cached?.summary || '',
        lineNumber: hunk.finalStartLineNumber + i,
        lineContent: '', // Not available from libgit2 blame
        isUncommitted
      })
    }
  }

  return results
}

export function mapBlameHunkToInline(
  hunk: BlameHunk,
  line: number,
  summary: string
): InlineBlameResult {
  const isUncommitted = hunk.finalCommitId === ZERO_OID
  return {
    line,
    commitHash: hunk.finalCommitId,
    shortHash: hunk.finalCommitId.substring(0, 7),
    author: hunk.finalSignature?.name || '',
    date: '', // Filled by caller from commit lookup
    summary,
    isUncommitted
  }
}
