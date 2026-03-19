/**
 * Git service type definitions
 * Migrated from gitService.ts + new types for enhanced stash & inline blame
 */

// ── Core Types ──────────────────────────────────────────────────

export type GitFileStatus = 'modified' | 'added' | 'deleted' | 'untracked' | 'renamed' | 'copied'

export interface GitFile {
  path: string
  status: GitFileStatus
  staged: boolean
  oldPath?: string
}

export interface GitBranch {
  name: string
  current: boolean
  remote?: string
  upstream?: string
  ahead?: number
  behind?: number
}

export interface GitCommit {
  hash: string
  shortHash: string
  message: string
  author: string
  authorEmail: string
  date: string
}

export interface GitStatus {
  branch: string
  staged: GitFile[]
  unstaged: GitFile[]
  hasChanges: boolean
  hasUnpushed: boolean
  remote?: {
    ahead: number
    behind: number
  }
}

// ── Blame Types ─────────────────────────────────────────────────

export interface BlameInfoResult {
  commitHash: string
  shortHash: string
  author: string
  authorEmail: string
  authorTime: string
  summary: string
  lineNumber: number
  lineContent: string
  isUncommitted: boolean
}

export interface InlineBlameResult {
  line: number
  commitHash: string
  shortHash: string
  author: string
  date: string
  summary: string
  isUncommitted: boolean
}

// ── Commit Detail Types ─────────────────────────────────────────

export interface CommitDetailsResult {
  hash: string
  shortHash: string
  author: { name: string; email: string; date: string }
  committer: { name: string; email: string; date: string }
  message: string
  body: string
  parents: string[]
  stats: { additions: number; deletions: number; filesChanged: number }
}

export interface CommitFileResult {
  path: string
  oldPath?: string
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'
}

export interface LineHistoryResult {
  hash: string
  shortHash: string
  author: string
  authorEmail: string
  date: string
  message: string
}

// ── Graph Types ─────────────────────────────────────────────────

export interface GraphOptions {
  limit?: number
  skip?: number
  branches?: string[]
  includeRemotes?: boolean
  search?: string
  author?: string
  since?: Date
  until?: Date
  path?: string
}

export interface GraphDataResult {
  commits: Array<{
    hash: string
    shortHash: string
    parents: string[]
    author: { name: string; email: string; date: string }
    committer: { name: string; email: string; date: string }
    message: string
    refs: string[]
  }>
  branches: GitRefResult[]
  tags: GitTagResult[]
  currentBranch: string
  headCommit: string
}

// ── Ref / Tag Types ─────────────────────────────────────────────

export interface GitRefResult {
  name: string
  type: 'branch' | 'remote-branch' | 'tag' | 'head'
  commitHash: string
  isHead?: boolean
  upstream?: string
  ahead?: number
  behind?: number
}

export interface GitTagResult {
  name: string
  hash: string
  date?: string
  message?: string
}

// ── Merge / Conflict Types ──────────────────────────────────────

export interface MergeStatusResult {
  inMerge: boolean
  mergeHead?: string
  mergeMessage?: string
  conflictCount: number
  isRebaseConflict?: boolean
}

export interface ConflictedFileResult {
  path: string
  resolved: boolean
  conflictCount: number
}

export interface ConflictContentResult {
  ours: string
  base: string
  theirs: string
  merged: string
}

// ── Rebase Types ────────────────────────────────────────────────

export interface RebaseStatusResult {
  inProgress: boolean
  currentStep: number
  totalSteps: number
  currentCommit?: string
  onto?: string
  originalBranch?: string
  hasConflicts: boolean
}

export interface RebaseCommitResult {
  hash: string
  shortHash: string
  message: string
  action: string
  author: string
  authorEmail: string
  date: string
}

// ── Reflog Types ────────────────────────────────────────────────

export interface ReflogEntryResult {
  index: number
  hash: string
  shortHash: string
  operationType: string
  action: string
  message: string
  date: string
  relativeDate: string
  author: string
  authorEmail: string
  previousHash?: string
  isOrphaned?: boolean
  branch?: string
}

// ── Stash Types (enhanced) ──────────────────────────────────────

export interface StashListEntry {
  index: number
  message: string
  oid: string
}
