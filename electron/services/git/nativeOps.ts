/**
 * Native (thunderbringer / libgit2) operations
 * All functions receive a Repository instance from repoManager.withRepo().
 */

import {
  Repository,
  Status,
  Branch,
  Commit,
  Revwalk,
  Checkout,
  Signature,
  Config,
  Diff,
  Patch,
  Blame,
  Remote,
  Merge,
  Stash,
  Tag,
  Reference
} from 'thunderbringer'
import type { CommitData, StashEntry } from 'thunderbringer'
import * as fs from 'fs'
import * as path from 'path'

import { repoManager } from './repoManager'
import {
  mapStatusEntries,
  mapBranchList,
  mapCommitData,
  mapCommitDetails,
  mapDiffDeltas,
  mapBlameHunks,
  mapBlameHunkToInline
} from './mappers'
import type {
  GitStatus,
  GitBranch,
  GitCommit,
  CommitDetailsResult,
  CommitFileResult,
  BlameInfoResult,
  InlineBlameResult,
  StashListEntry,
  GitRefResult,
  GitTagResult,
  MergeStatusResult,
  ConflictedFileResult
} from './types'
import { execGit, pushCli, pullCli, getTagsCli, getRefsCli } from './cliOps'

// ── Phase 1: Core Workflow ──────────────────────────────────────

export async function isRepo(repoPath: string): Promise<boolean> {
  try {
    await Repository.discover(repoPath)
    return true
  } catch {
    return false
  }
}

export async function init(repoPath: string): Promise<void> {
  const repo = await Repository.init(repoPath)
  repo.free()
}

export async function status(repoPath: string): Promise<GitStatus> {
  return repoManager.withRepo(repoPath, async (repo) => {
    // Get current branch
    let branch = 'HEAD'
    try {
      const cur = Branch.current(repo)
      if (cur) branch = cur.name
    } catch {
      // detached HEAD
    }

    // Get file status
    const entries = await Status.getStatus(repo)
    const { staged, unstaged } = mapStatusEntries(entries)

    // Get remote ahead/behind via CLI (thunderbringer lacks rev-list equivalent)
    let remote: { ahead: number; behind: number } | undefined
    let hasUnpushed = false
    try {
      const aheadBehind = await execGit(repoPath, 'rev-list --left-right --count HEAD...@{u}')
      const [ahead, behind] = aheadBehind.trim().split(/\s+/).map(Number)
      remote = { ahead, behind }
      hasUnpushed = ahead > 0
    } catch {
      // No upstream
    }

    return { branch, staged, unstaged, hasChanges: staged.length > 0 || unstaged.length > 0, hasUnpushed, remote }
  })
}

export async function stage(repoPath: string, filePath: string): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    const index = repo as unknown as { index(): import('thunderbringer').Index }
    // thunderbringer repos expose index through the binding
    void index
    // Use execGit for index operations that need repo.index() accessor
    return execGit(repoPath, `add "${filePath}"`).then(() => {})
  })
}

export async function unstage(repoPath: string, filePath: string): Promise<void> {
  await execGit(repoPath, `reset HEAD "${filePath}"`)
}

export async function stageAll(repoPath: string): Promise<void> {
  await execGit(repoPath, 'add -A')
}

export async function unstageAll(repoPath: string): Promise<void> {
  await execGit(repoPath, 'reset HEAD')
}

export async function commit(repoPath: string, message: string): Promise<void> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const sig = Signature._default(repo)
    const head = repo.head()
    const parents = head ? [head.oid] : []

    // Write the current index as a tree
    // We need to use CLI for this since thunderbringer doesn't expose repo.index()
    // Use git commit which handles all of this atomically
    const escapedMessage = message.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    await execGit(repoPath, `commit -m "${escapedMessage}"`)

    // Suppress unused variable warnings
    void sig
    void parents
  })
}

export async function discard(repoPath: string, filePath: string): Promise<void> {
  return repoManager.withRepo(repoPath, async (repo) => {
    // For tracked files, checkout from HEAD
    try {
      await Checkout.head(repo, { strategy: Checkout.STRATEGY_FORCE })
    } catch {
      // If checkout fails, fall back to CLI
      await execGit(repoPath, `checkout -- "${filePath}"`)
    }
  })
}

export async function discardAll(repoPath: string): Promise<void> {
  return repoManager.withRepo(repoPath, async (repo) => {
    // Reset tracked files
    await Checkout.head(repo, { strategy: Checkout.STRATEGY_FORCE })

    // Remove untracked files
    try {
      const entries = await Status.getStatus(repo)
      for (const entry of entries) {
        if (entry.status & Status.WT_NEW) {
          const untrackedPath = entry.indexToWorkdir?.newPath || entry.path
          if (untrackedPath) {
            const fullPath = path.join(repoPath, untrackedPath)
            try { fs.unlinkSync(fullPath) } catch { /* ignore */ }
          }
        }
      }
    } catch {
      // Fallback: use CLI
      await execGit(repoPath, 'checkout -- .')
    }
  })
}

export async function branches(repoPath: string): Promise<GitBranch[]> {
  return repoManager.withRepo(repoPath, (repo) => {
    const cur = Branch.current(repo)
    const currentName = cur?.name || ''
    const allBranches = Branch.list(repo, Branch.ALL)
    return mapBranchList(allBranches, currentName)
  })
}

export async function checkout(repoPath: string, branchName: string): Promise<void> {
  return repoManager.withRepo(repoPath, async (repo) => {
    await Checkout.branch(repo, branchName)
  })
}

export async function createBranch(repoPath: string, branchName: string, doCheckout: boolean = true): Promise<void> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const head = repo.head()
    if (!head) throw new Error('Cannot create branch: no HEAD')
    Branch.create(repo, branchName, head.oid)
    if (doCheckout) {
      await Checkout.branch(repo, branchName)
    }
  })
}

export async function deleteBranch(repoPath: string, branchName: string, _force: boolean = false): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    Branch._delete(repo, branchName)
  })
}

// ── Phase 2: Diff / Log / Blame / Config ────────────────────────

export async function diff(repoPath: string, filePath: string, staged: boolean): Promise<string> {
  return repoManager.withRepo(repoPath, async (repo) => {
    let patches
    if (staged) {
      // Staged: diff HEAD tree vs index
      const head = repo.head()
      const treeOid = head ? (await Commit.lookup(repo, head.oid)).treeOid : null
      patches = await Patch.fromTrees(repo, treeOid, null)
    } else {
      // Unstaged: diff index vs workdir
      patches = await Patch.fromWorkdir(repo)
    }

    // Filter by filePath
    const match = patches.find(p => p.newPath === filePath || p.oldPath === filePath)
    return match?.text || ''
  })
}

export async function log(repoPath: string, limit: number = 50): Promise<GitCommit[]> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const head = repo.head()
    if (!head) return []

    const oids = await Revwalk.walk(repo, {
      start: head.oid,
      sort: Revwalk.SORT_TIME,
      maxCount: limit
    })

    const commits = await Promise.all(
      oids.map(oid => Commit.lookup(repo, oid))
    )

    return commits.map(mapCommitData)
  })
}

export async function blame(repoPath: string, filePath: string): Promise<string> {
  // The original handler returns raw blame text — use CLI for compatibility
  return execGit(repoPath, `blame "${filePath}"`)
}

export async function blameStructured(repoPath: string, filePath: string): Promise<BlameInfoResult[]> {
  return repoManager.withRepo(repoPath, async (repo) => {
    try {
      const hunks = await Blame.file(repo, filePath)

      // Build commit cache for summaries
      const commitCache = new Map<string, { summary: string }>()
      const uniqueOids = new Set(hunks.map(h => h.finalCommitId).filter(id => id !== '0000000000000000000000000000000000000000'))

      await Promise.all(
        Array.from(uniqueOids).map(async (oid) => {
          try {
            const c = await Commit.lookup(repo, oid)
            commitCache.set(oid, { summary: c.summary || c.message })
          } catch { /* ignore lookup failures */ }
        })
      )

      return mapBlameHunks(hunks, commitCache)
    } catch {
      return []
    }
  })
}

export async function getConfig(repoPath: string, key: string): Promise<string | null> {
  return repoManager.withRepo(repoPath, (repo) => {
    return Config.get(repo, key)
  })
}

export async function setConfig(repoPath: string, key: string, value: string): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    Config.set(repo, key, value)
  })
}

export async function getCommit(repoPath: string, hash: string): Promise<CommitDetailsResult | null> {
  return repoManager.withRepo(repoPath, async (repo) => {
    try {
      const commitData = await Commit.lookup(repo, hash)

      // Get diff stats
      const parentOid = commitData.parents.length > 0 ? commitData.parents[0] : null
      let parentTreeOid: string | null = null
      if (parentOid) {
        const parentCommit = await Commit.lookup(repo, parentOid)
        parentTreeOid = parentCommit.treeOid
      }

      const diffResult = await Diff.treeToTree(repo, parentTreeOid, commitData.treeOid)
      return mapCommitDetails(commitData, diffResult.stats)
    } catch {
      return null
    }
  })
}

export async function getCommitFiles(repoPath: string, commitHash: string): Promise<CommitFileResult[]> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const commitData = await Commit.lookup(repo, commitHash)
    const parentOid = commitData.parents.length > 0 ? commitData.parents[0] : null
    let parentTreeOid: string | null = null
    if (parentOid) {
      const parentCommit = await Commit.lookup(repo, parentOid)
      parentTreeOid = parentCommit.treeOid
    }

    const diffResult = await Diff.treeToTree(repo, parentTreeOid, commitData.treeOid)
    return mapDiffDeltas(diffResult.deltas)
  })
}

export async function getCommitStats(repoPath: string, commitHash: string): Promise<{ additions: number; deletions: number; filesChanged: number }> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const commitData = await Commit.lookup(repo, commitHash)
    const parentOid = commitData.parents.length > 0 ? commitData.parents[0] : null
    let parentTreeOid: string | null = null
    if (parentOid) {
      const parentCommit = await Commit.lookup(repo, parentOid)
      parentTreeOid = parentCommit.treeOid
    }

    const diffResult = await Diff.treeToTree(repo, parentTreeOid, commitData.treeOid)
    return {
      additions: diffResult.stats.insertions,
      deletions: diffResult.stats.deletions,
      filesChanged: diffResult.stats.filesChanged
    }
  })
}

export async function hasConflicts(repoPath: string): Promise<boolean> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const entries = await Status.getStatus(repo)
    return entries.some(e => (e.status & Status.CONFLICTED) !== 0)
  })
}

// ── Phase 3: Remote / Stash / Tags / Merge / Refs ───────────────

export async function remotes(repoPath: string): Promise<string[]> {
  return repoManager.withRepo(repoPath, (repo) => {
    return Remote.list(repo)
  })
}

export async function push(repoPath: string, remote: string = 'origin', branch?: string): Promise<void> {
  try {
    return await repoManager.withRepo(repoPath, async (repo) => {
      const head = repo.head()
      const refspec = branch || (head ? head.name : 'HEAD')
      await Remote.push(repo, remote, [`refs/heads/${refspec}:refs/heads/${refspec}`])
    })
  } catch {
    // Credential failure → fall back to CLI
    await pushCli(repoPath, remote, branch)
  }
}

export async function pull(repoPath: string, remote: string = 'origin', branch?: string): Promise<void> {
  try {
    return await repoManager.withRepo(repoPath, async (repo) => {
      // Fetch
      await Remote.fetch(repo, remote)

      // Determine the remote branch ref
      const head = repo.head()
      const localBranch = branch || (head ? head.name.replace('refs/heads/', '') : 'main')
      const remoteRef = `refs/remotes/${remote}/${localBranch}`
      const ref = Reference.resolve(repo, remoteRef)
      if (!ref || !ref.target) throw new Error(`Cannot resolve ${remoteRef}`)

      // Merge analysis
      const analysis = await Merge.analysis(repo, ref.target)
      if (analysis.isUpToDate) return

      if (analysis.isFastForward) {
        // Fast-forward: update branch ref + checkout
        Reference.create(repo, `refs/heads/${localBranch}`, ref.target, true)
        await Checkout.head(repo, { strategy: Checkout.STRATEGY_FORCE })
      } else if (analysis.isNormal) {
        await Merge.merge(repo, ref.target)
      }
    })
  } catch {
    // Credential failure or other issue → fall back to CLI
    await pullCli(repoPath, remote, branch)
  }
}

export async function stashSave(repoPath: string, message?: string, flags?: number): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    const stasher = Signature._default(repo)
    Stash.save(repo, stasher, message, flags)
  })
}

export async function stashPop(repoPath: string, index?: number): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    Stash.pop(repo, index)
  })
}

export async function stashApply(repoPath: string, index?: number): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    Stash.apply(repo, index)
  })
}

export async function stashDrop(repoPath: string, index?: number): Promise<void> {
  return repoManager.withRepo(repoPath, (repo) => {
    Stash.drop(repo, index)
  })
}

export async function stashList(repoPath: string): Promise<StashListEntry[]> {
  return repoManager.withRepo(repoPath, (repo) => {
    const entries: StashEntry[] = Stash.list(repo)
    return entries.map(e => ({ index: e.index, message: e.message, oid: e.oid }))
  })
}

export async function merge(
  repoPath: string,
  branchName: string,
  options?: { message?: string; noFastForward?: boolean; squash?: boolean }
): Promise<{ success: boolean; error?: string }> {
  // Squash merge requires CLI
  if (options?.squash) {
    try {
      const squashFlag = '--squash'
      const messageFlag = options?.message ? `-m "${options.message}"` : ''
      await execGit(repoPath, `merge ${squashFlag} ${messageFlag} "${branchName}"`)
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  }

  try {
    return await repoManager.withRepo(repoPath, async (repo) => {
      // Resolve branch to oid
      const branchData = Branch.lookup(repo, branchName)
      if (!branchData || !branchData.oid) throw new Error(`Branch not found: ${branchName}`)

      const analysis = await Merge.analysis(repo, branchData.oid)

      if (analysis.isUpToDate) return { success: true }

      if (analysis.isFastForward && !options?.noFastForward) {
        // Fast-forward
        const head = repo.head()
        if (head) {
          Reference.create(repo, head.name, branchData.oid, true)
          await Checkout.head(repo, { strategy: Checkout.STRATEGY_FORCE })
        }
        return { success: true }
      }

      // Normal merge
      await Merge.merge(repo, branchData.oid)
      return { success: true }
    })
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createTag(
  repoPath: string,
  name: string,
  options?: { target?: string; message?: string; sign?: boolean }
): Promise<{ success: boolean; error?: string }> {
  try {
    return await repoManager.withRepo(repoPath, async (repo) => {
      const head = repo.head()
      const targetOid = options?.target || (head ? head.oid : '')
      if (!targetOid) throw new Error('No target for tag')

      if (options?.message) {
        // Signed tags require CLI
        if (options.sign) {
          await execGit(repoPath, `tag -s -m "${options.message}" "${name}" "${targetOid}"`)
        } else {
          const tagger = Signature._default(repo)
          Tag.create(repo, name, targetOid, tagger, options.message)
        }
      } else {
        Tag.createLightweight(repo, name, targetOid)
      }

      return { success: true }
    })
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function deleteTag(repoPath: string, name: string): Promise<{ success: boolean; error?: string }> {
  try {
    return await repoManager.withRepo(repoPath, (repo) => {
      Tag._delete(repo, name)
      return { success: true }
    })
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

export async function getTags(repoPath: string): Promise<GitTagResult[]> {
  try {
    return await repoManager.withRepo(repoPath, async (repo) => {
      const tagNames = Tag.list(repo)
      const results: GitTagResult[] = []

      for (const name of tagNames) {
        // Resolve tag to commit hash
        const ref = Reference.lookup(repo, `refs/tags/${name}`)
        const hash = ref?.target || ''
        results.push({ name, hash })
      }

      return results
    })
  } catch {
    // Fallback to CLI for richer tag info (date, message)
    return getTagsCli(repoPath)
  }
}

export async function getRefs(repoPath: string): Promise<GitRefResult[]> {
  try {
    return await repoManager.withRepo(repoPath, (repo) => {
      const refNames = Reference.list(repo)
      const refs: GitRefResult[] = []
      const cur = Branch.current(repo)
      const currentName = cur?.name || ''

      for (const refName of refNames) {
        const ref = Reference.lookup(repo, refName)
        if (!ref) continue

        // Resolve to direct ref
        const resolved = Reference.resolve(repo, refName)
        const commitHash = resolved?.target || ref.target || ''

        if (ref.isBranch) {
          refs.push({
            name: ref.shorthand || refName.replace('refs/heads/', ''),
            type: 'branch',
            commitHash,
            isHead: (ref.shorthand || refName.replace('refs/heads/', '')) === currentName
          })
        } else if (ref.isRemote) {
          refs.push({
            name: ref.shorthand || refName.replace('refs/remotes/', ''),
            type: 'remote-branch',
            commitHash
          })
        } else if (ref.isTag) {
          refs.push({
            name: ref.shorthand || refName.replace('refs/tags/', ''),
            type: 'tag',
            commitHash
          })
        }
      }

      // Add HEAD
      const head = repo.head()
      if (head) {
        refs.push({ name: 'HEAD', type: 'head', commitHash: head.oid, isHead: true })
      }

      return refs
    })
  } catch {
    return getRefsCli(repoPath)
  }
}

// ── Phase 4: New Features ───────────────────────────────────────

export async function blameLines(
  repoPath: string,
  filePath: string,
  startLine: number,
  endLine: number
): Promise<InlineBlameResult[]> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const results: InlineBlameResult[] = []
    const commitCache = new Map<string, CommitData>()
    const ZERO_OID = '0000000000000000000000000000000000000000'

    for (let line = startLine; line <= endLine; line++) {
      const hunk = Blame.getHunkByLine(repo, filePath, line)
      if (!hunk) continue

      let summary = ''
      let date = ''

      if (hunk.finalCommitId !== ZERO_OID) {
        let commitData = commitCache.get(hunk.finalCommitId)
        if (!commitData) {
          try {
            commitData = await Commit.lookup(repo, hunk.finalCommitId)
            commitCache.set(hunk.finalCommitId, commitData)
          } catch { /* ignore */ }
        }
        if (commitData) {
          summary = commitData.summary || commitData.message
          date = new Date(commitData.author.time * 1000).toISOString()
        }
      }

      const inline = mapBlameHunkToInline(hunk, line, summary)
      inline.date = date
      results.push(inline)
    }

    return results
  })
}

// ── Phase 5: Migrated from CLI ──────────────────────────────────

export async function diffCommits(
  repoPath: string,
  fromCommit: string,
  toCommit: string,
  options?: { path?: string }
): Promise<string> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const fromData = await Commit.lookup(repo, fromCommit)
    const toData = await Commit.lookup(repo, toCommit)
    const patches = await Patch.fromTrees(repo, fromData.treeOid, toData.treeOid)

    if (options?.path) {
      const match = patches.find(p => p.newPath === options.path || p.oldPath === options.path)
      return match?.text || ''
    }

    return patches.map(p => p.text).join('')
  })
}

export async function cherryPickPreview(
  repoPath: string,
  commitHash: string
): Promise<{ files: CommitFileResult[]; stats: { additions: number; deletions: number; filesChanged: number } }> {
  const [files, stats] = await Promise.all([
    getCommitFiles(repoPath, commitHash),
    getCommitStats(repoPath, commitHash)
  ])
  return { files, stats }
}

export async function getMergeStatus(repoPath: string): Promise<MergeStatusResult> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const state = repo.state()
    // libgit2 GIT_REPOSITORY_STATE values:
    // 0 = NONE, 1 = MERGE, 2 = REVERT, 3 = REVERT_SEQUENCE,
    // 4 = CHERRYPICK, 5 = CHERRYPICK_SEQUENCE, 6 = BISECT,
    // 7 = REBASE, 8 = REBASE_INTERACTIVE, 9 = REBASE_MERGE
    const isMergeState = state === 1
    const isRebaseState = state >= 7 && state <= 9
    const inMerge = isMergeState || isRebaseState

    let mergeHead: string | undefined
    let mergeMessage: string | undefined

    if (isMergeState) {
      const gitDir = path.join(repoPath, '.git')
      try { mergeHead = fs.readFileSync(path.join(gitDir, 'MERGE_HEAD'), 'utf-8').trim() } catch { /* empty */ }
      try { mergeMessage = fs.readFileSync(path.join(gitDir, 'MERGE_MSG'), 'utf-8').trim() } catch { /* empty */ }
    }

    let conflictCount = 0
    if (inMerge) {
      const entries = await Status.getStatus(repo)
      conflictCount = entries.filter(e => (e.status & Status.CONFLICTED) !== 0).length
    }

    return { inMerge, mergeHead, mergeMessage, conflictCount, isRebaseConflict: isRebaseState }
  })
}

export async function getConflictedFiles(repoPath: string): Promise<ConflictedFileResult[]> {
  return repoManager.withRepo(repoPath, async (repo) => {
    const entries = await Status.getStatus(repo)
    const conflictedFiles: ConflictedFileResult[] = []

    for (const entry of entries) {
      if ((entry.status & Status.CONFLICTED) === 0) continue

      const filePath = entry.path || entry.indexToWorkdir?.newPath || entry.headToIndex?.newPath || ''
      let conflictCount = 0
      try {
        const fullPath = path.join(repoPath, filePath)
        const fileContent = fs.readFileSync(fullPath, 'utf-8')
        const matches = fileContent.match(/^<<<<<<<.*$/gm)
        conflictCount = matches ? matches.length : 0
      } catch { conflictCount = 1 }

      conflictedFiles.push({ path: filePath, resolved: conflictCount === 0, conflictCount })
    }

    return conflictedFiles
  })
}
