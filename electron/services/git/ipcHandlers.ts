/**
 * Unified IPC handler registration for all git operations.
 * Routes to nativeOps (thunderbringer) or cliOps (git CLI) as appropriate.
 */

import { ipcMain } from 'electron'
import * as native from './nativeOps'
import * as cli from './cliOps'
import { Stash } from 'thunderbringer'

export function registerGitHandlers(): void {
  // ── Phase 1: Core Workflow (native) ─────────────────────────

  ipcMain.handle('git:isRepo', (_, repoPath: string) =>
    native.isRepo(repoPath))

  ipcMain.handle('git:init', (_, repoPath: string) =>
    native.init(repoPath))

  ipcMain.handle('git:status', (_, repoPath: string) =>
    native.status(repoPath))

  ipcMain.handle('git:stage', (_, repoPath: string, filePath: string) =>
    native.stage(repoPath, filePath))

  ipcMain.handle('git:unstage', (_, repoPath: string, filePath: string) =>
    native.unstage(repoPath, filePath))

  ipcMain.handle('git:stageAll', (_, repoPath: string) =>
    native.stageAll(repoPath))

  ipcMain.handle('git:unstageAll', (_, repoPath: string) =>
    native.unstageAll(repoPath))

  ipcMain.handle('git:commit', (_, repoPath: string, message: string) =>
    native.commit(repoPath, message))

  ipcMain.handle('git:discard', (_, repoPath: string, filePath: string) =>
    native.discard(repoPath, filePath))

  ipcMain.handle('git:discardAll', (_, repoPath: string) =>
    native.discardAll(repoPath))

  ipcMain.handle('git:branches', (_, repoPath: string) =>
    native.branches(repoPath))

  ipcMain.handle('git:checkout', (_, repoPath: string, branchName: string) =>
    native.checkout(repoPath, branchName))

  ipcMain.handle('git:createBranch', (_, repoPath: string, branchName: string, checkout: boolean = true) =>
    native.createBranch(repoPath, branchName, checkout))

  ipcMain.handle('git:deleteBranch', (_, repoPath: string, branchName: string, force: boolean = false) =>
    native.deleteBranch(repoPath, branchName, force))

  // ── Phase 2: Diff / Log / Blame / Config (native) ──────────

  ipcMain.handle('git:diff', (_, repoPath: string, filePath: string, staged: boolean) =>
    native.diff(repoPath, filePath, staged))

  ipcMain.handle('git:log', (_, repoPath: string, limit: number = 50) =>
    native.log(repoPath, limit))

  ipcMain.handle('git:blame', (_, repoPath: string, filePath: string) =>
    native.blame(repoPath, filePath))

  ipcMain.handle('git:blameStructured', (_, repoPath: string, filePath: string) =>
    native.blameStructured(repoPath, filePath))

  ipcMain.handle('git:getConfig', (_, repoPath: string, key: string) =>
    native.getConfig(repoPath, key))

  ipcMain.handle('git:setConfig', (_, repoPath: string, key: string, value: string) =>
    native.setConfig(repoPath, key, value))

  ipcMain.handle('git:getCommit', (_, repoPath: string, hash: string) =>
    native.getCommit(repoPath, hash))

  ipcMain.handle('git:getCommitFiles', (_, repoPath: string, commitHash: string) =>
    native.getCommitFiles(repoPath, commitHash))

  ipcMain.handle('git:getCommitStats', (_, repoPath: string, commitHash: string) =>
    native.getCommitStats(repoPath, commitHash))

  ipcMain.handle('git:hasConflicts', (_, repoPath: string) =>
    native.hasConflicts(repoPath))

  // ── Phase 3: Remote / Stash / Tags / Merge / Refs (native) ─

  ipcMain.handle('git:remotes', (_, repoPath: string) =>
    native.remotes(repoPath))

  ipcMain.handle('git:push', (_, repoPath: string, remote: string = 'origin', branch?: string) =>
    native.push(repoPath, remote, branch))

  ipcMain.handle('git:pull', (_, repoPath: string, remote: string = 'origin', branch?: string) =>
    native.pull(repoPath, remote, branch))

  ipcMain.handle('git:stash', (_, repoPath: string, message?: string) =>
    native.stashSave(repoPath, message))

  ipcMain.handle('git:stashPop', (_, repoPath: string) =>
    native.stashPop(repoPath))

  ipcMain.handle('git:stashList', (_, repoPath: string) =>
    native.stashList(repoPath))

  ipcMain.handle('git:merge', (_, repoPath: string, branch: string, options?: { message?: string; noFastForward?: boolean; squash?: boolean }) =>
    native.merge(repoPath, branch, options))

  ipcMain.handle('git:createTag', (_, repoPath: string, name: string, options?: { target?: string; message?: string; sign?: boolean }) =>
    native.createTag(repoPath, name, options))

  ipcMain.handle('git:deleteTag', (_, repoPath: string, name: string) =>
    native.deleteTag(repoPath, name))

  ipcMain.handle('git:getTags', (_, repoPath: string) =>
    native.getTags(repoPath))

  ipcMain.handle('git:getRefs', (_, repoPath: string) =>
    native.getRefs(repoPath))

  // ── Phase 4: New Features (native) ──────────────────────────

  ipcMain.handle('git:stashApply', (_, repoPath: string, index?: number) =>
    native.stashApply(repoPath, index))

  ipcMain.handle('git:stashDrop', (_, repoPath: string, index?: number) =>
    native.stashDrop(repoPath, index))

  ipcMain.handle('git:stashSave', (_, repoPath: string, message?: string, flags?: number) =>
    native.stashSave(repoPath, message, flags ?? Stash.DEFAULT))

  ipcMain.handle('git:blameLines', (_, repoPath: string, filePath: string, startLine: number, endLine: number) =>
    native.blameLines(repoPath, filePath, startLine, endLine))

  // ── CLI-only Handlers ───────────────────────────────────────

  ipcMain.handle('git:clone', (_, url: string, targetPath: string) =>
    cli.clone(url, targetPath))

  ipcMain.handle('git:showFile', (_, repoPath: string, filePath: string, ref: string = 'HEAD') =>
    cli.showFile(repoPath, filePath, ref))

  ipcMain.handle('git:logFile', (_, repoPath: string, filePath: string, limit: number = 20) =>
    cli.logFile(repoPath, filePath, limit))

  ipcMain.handle('git:pullRebase', (_, repoPath: string, remote: string = 'origin', branch?: string) =>
    cli.pullRebase(repoPath, remote, branch))

  ipcMain.handle('git:getFileHistory', (_, repoPath: string, filePath: string, options?: { limit?: number; skip?: number; follow?: boolean }) =>
    cli.getFileHistory(repoPath, filePath, options))

  ipcMain.handle('git:getLineHistory', (_, repoPath: string, filePath: string, startLine: number, endLine: number, options?: { limit?: number }) =>
    cli.getLineHistory(repoPath, filePath, startLine, endLine, options))

  ipcMain.handle('git:getFileAtCommit', (_, repoPath: string, filePath: string, commitHash: string) =>
    cli.getFileAtCommit(repoPath, filePath, commitHash))

  ipcMain.handle('git:diffCommits', (_, repoPath: string, fromCommit: string, toCommit: string, options?: { path?: string }) =>
    native.diffCommits(repoPath, fromCommit, toCommit, options))

  ipcMain.handle('git:getGraph', (_, repoPath: string, options?: Parameters<typeof cli.getGraph>[1]) =>
    cli.getGraph(repoPath, options))

  ipcMain.handle('git:cherryPick', (_, repoPath: string, commitHash: string, options?: { noCommit?: boolean; recordOrigin?: boolean }) =>
    cli.cherryPick(repoPath, commitHash, options))

  ipcMain.handle('git:revert', (_, repoPath: string, commitHash: string, options?: { noCommit?: boolean; parentNumber?: number }) =>
    cli.revert(repoPath, commitHash, options))

  ipcMain.handle('git:reset', (_, repoPath: string, target: string, mode: 'soft' | 'mixed' | 'hard') =>
    cli.reset(repoPath, target, mode))

  ipcMain.handle('git:getMergeStatus', (_, repoPath: string) =>
    native.getMergeStatus(repoPath))

  ipcMain.handle('git:getConflictedFiles', (_, repoPath: string) =>
    native.getConflictedFiles(repoPath))

  ipcMain.handle('git:getConflictContent', (_, repoPath: string, filePath: string) =>
    cli.getConflictContent(repoPath, filePath))

  ipcMain.handle('git:resolveConflict', (_, repoPath: string, filePath: string, content: string) =>
    cli.resolveConflict(repoPath, filePath, content))

  ipcMain.handle('git:abortMerge', (_, repoPath: string) =>
    cli.abortMerge(repoPath))

  ipcMain.handle('git:continueMerge', (_, repoPath: string) =>
    cli.continueMerge(repoPath))

  ipcMain.handle('git:getRebaseStatus', (_, repoPath: string) =>
    cli.getRebaseStatus(repoPath))

  ipcMain.handle('git:getCommitsForRebase', (_, repoPath: string, onto: string) =>
    cli.getCommitsForRebase(repoPath, onto))

  ipcMain.handle('git:rebaseInteractiveStart', (_, repoPath: string, options: Parameters<typeof cli.rebaseInteractiveStart>[1]) =>
    cli.rebaseInteractiveStart(repoPath, options))

  ipcMain.handle('git:rebaseContinue', (_, repoPath: string) =>
    cli.rebaseContinue(repoPath))

  ipcMain.handle('git:rebaseSkip', (_, repoPath: string) =>
    cli.rebaseSkip(repoPath))

  ipcMain.handle('git:rebaseAbort', (_, repoPath: string) =>
    cli.rebaseAbort(repoPath))

  ipcMain.handle('git:cherryPickMultiple', (_, repoPath: string, commitHashes: string[], options?: { noCommit?: boolean; recordOrigin?: boolean }) =>
    cli.cherryPickMultiple(repoPath, commitHashes, options))

  ipcMain.handle('git:cherryPickPreview', (_, repoPath: string, commitHash: string) =>
    native.cherryPickPreview(repoPath, commitHash))

  ipcMain.handle('git:getReflog', (_, repoPath: string, limit: number = 100) =>
    cli.getReflog(repoPath, limit))

  ipcMain.handle('git:getReflogForRef', (_, repoPath: string, ref: string, limit: number = 100) =>
    cli.getReflogForRef(repoPath, ref, limit))
}
