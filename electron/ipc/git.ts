import { ipcRenderer } from 'electron'
import type { GitStatus, GitBranch, GitCommit } from '../types/git'

export const gitApi = {
  // 仓库操作
  isRepo: (repoPath: string): Promise<boolean> =>
    ipcRenderer.invoke('git:isRepo', repoPath),

  init: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:init', repoPath),

  clone: (url: string, targetPath: string): Promise<void> =>
    ipcRenderer.invoke('git:clone', url, targetPath),

  // 状态查询
  status: (repoPath: string): Promise<GitStatus> =>
    ipcRenderer.invoke('git:status', repoPath),

  // 暂存操作
  stage: (repoPath: string, filePath: string): Promise<void> =>
    ipcRenderer.invoke('git:stage', repoPath, filePath),

  unstage: (repoPath: string, filePath: string): Promise<void> =>
    ipcRenderer.invoke('git:unstage', repoPath, filePath),

  stageAll: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:stageAll', repoPath),

  unstageAll: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:unstageAll', repoPath),

  // 提交操作
  commit: (repoPath: string, message: string): Promise<void> =>
    ipcRenderer.invoke('git:commit', repoPath, message),

  // 更改操作
  discard: (repoPath: string, filePath: string): Promise<void> =>
    ipcRenderer.invoke('git:discard', repoPath, filePath),

  discardAll: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:discardAll', repoPath),

  // 分支操作
  branches: (repoPath: string): Promise<GitBranch[]> =>
    ipcRenderer.invoke('git:branches', repoPath),

  checkout: (repoPath: string, branchName: string): Promise<void> =>
    ipcRenderer.invoke('git:checkout', repoPath, branchName),

  createBranch: (repoPath: string, branchName: string, checkout?: boolean): Promise<void> =>
    ipcRenderer.invoke('git:createBranch', repoPath, branchName, checkout),

  deleteBranch: (repoPath: string, branchName: string, force?: boolean): Promise<void> =>
    ipcRenderer.invoke('git:deleteBranch', repoPath, branchName, force),

  // 差异查看
  diff: (repoPath: string, filePath: string, staged: boolean): Promise<string> =>
    ipcRenderer.invoke('git:diff', repoPath, filePath, staged),

  showFile: (repoPath: string, filePath: string, ref?: string): Promise<string> =>
    ipcRenderer.invoke('git:showFile', repoPath, filePath, ref),

  // 历史记录
  log: (repoPath: string, limit?: number): Promise<GitCommit[]> =>
    ipcRenderer.invoke('git:log', repoPath, limit),

  logFile: (repoPath: string, filePath: string, limit?: number): Promise<GitCommit[]> =>
    ipcRenderer.invoke('git:logFile', repoPath, filePath, limit),

  // 远程操作
  push: (repoPath: string, remote?: string, branch?: string): Promise<void> =>
    ipcRenderer.invoke('git:push', repoPath, remote, branch),

  pull: (repoPath: string, remote?: string, branch?: string): Promise<void> =>
    ipcRenderer.invoke('git:pull', repoPath, remote, branch),

  pullRebase: (repoPath: string, remote?: string, branch?: string): Promise<void> =>
    ipcRenderer.invoke('git:pullRebase', repoPath, remote, branch),

  remotes: (repoPath: string): Promise<string[]> =>
    ipcRenderer.invoke('git:remotes', repoPath),

  // 配置
  getConfig: (repoPath: string, key: string): Promise<string | null> =>
    ipcRenderer.invoke('git:getConfig', repoPath, key),

  setConfig: (repoPath: string, key: string, value: string): Promise<void> =>
    ipcRenderer.invoke('git:setConfig', repoPath, key, value),

  // Blame
  blame: (repoPath: string, filePath: string): Promise<string> =>
    ipcRenderer.invoke('git:blame', repoPath, filePath),

  // Stash
  stash: (repoPath: string, message?: string): Promise<void> =>
    ipcRenderer.invoke('git:stash', repoPath, message),

  stashPop: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:stashPop', repoPath),

  stashList: (repoPath: string): Promise<string[]> =>
    ipcRenderer.invoke('git:stashList', repoPath),

  // ============ GitLens 扩展 ============

  // 获取结构化 blame 信息
  blameStructured: (repoPath: string, filePath: string): Promise<Array<{
    commitHash: string
    shortHash: string
    author: string
    authorEmail: string
    authorTime: string
    summary: string
    lineNumber: number
    lineContent: string
    isUncommitted: boolean
  }>> =>
    ipcRenderer.invoke('git:blameStructured', repoPath, filePath),

  // 获取完整 commit 详情
  getCommit: (repoPath: string, hash: string): Promise<{
    hash: string
    shortHash: string
    author: { name: string; email: string; date: string }
    committer: { name: string; email: string; date: string }
    message: string
    body: string
    parents: string[]
    stats: { additions: number; deletions: number; filesChanged: number }
  } | null> =>
    ipcRenderer.invoke('git:getCommit', repoPath, hash),

  // 获取文件历史
  getFileHistory: (
    repoPath: string,
    filePath: string,
    options?: { limit?: number; skip?: number; follow?: boolean }
  ): Promise<GitCommit[]> =>
    ipcRenderer.invoke('git:getFileHistory', repoPath, filePath, options),

  // 获取行历史
  getLineHistory: (
    repoPath: string,
    filePath: string,
    startLine: number,
    endLine: number,
    options?: { limit?: number }
  ): Promise<Array<{
    hash: string
    shortHash: string
    author: string
    authorEmail: string
    date: string
    message: string
  }>> =>
    ipcRenderer.invoke('git:getLineHistory', repoPath, filePath, startLine, endLine, options),

  // 获取指定 commit 的文件内容
  getFileAtCommit: (repoPath: string, filePath: string, commitHash: string): Promise<string> =>
    ipcRenderer.invoke('git:getFileAtCommit', repoPath, filePath, commitHash),

  // 比较两个 commit
  diffCommits: (
    repoPath: string,
    fromCommit: string,
    toCommit: string,
    options?: { path?: string }
  ): Promise<string> =>
    ipcRenderer.invoke('git:diffCommits', repoPath, fromCommit, toCommit, options),

  // ============ Git Graph 扩展 ============

  // 获取 Graph 数据
  getGraph: (
    repoPath: string,
    options?: {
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
  ): Promise<{
    commits: Array<{
      hash: string
      shortHash: string
      parents: string[]
      author: { name: string; email: string; date: string }
      committer: { name: string; email: string; date: string }
      message: string
      refs: string[]
    }>
    branches: Array<{
      name: string
      type: 'branch' | 'remote-branch' | 'tag' | 'head'
      commitHash: string
      isHead?: boolean
      upstream?: string
      ahead?: number
      behind?: number
    }>
    tags: Array<{ name: string; hash: string }>
    currentBranch: string
    headCommit: string
  }> =>
    ipcRenderer.invoke('git:getGraph', repoPath, options),

  // 获取所有 refs
  getRefs: (repoPath: string): Promise<Array<{
    name: string
    type: 'branch' | 'remote-branch' | 'tag' | 'head'
    commitHash: string
    isHead?: boolean
    upstream?: string
    ahead?: number
    behind?: number
  }>> =>
    ipcRenderer.invoke('git:getRefs', repoPath),

  // 获取所有 tags
  getTags: (repoPath: string): Promise<Array<{
    name: string
    hash: string
    date?: string
    message?: string
  }>> =>
    ipcRenderer.invoke('git:getTags', repoPath),

  // Cherry-pick
  cherryPick: (
    repoPath: string,
    commitHash: string,
    options?: { noCommit?: boolean; recordOrigin?: boolean }
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:cherryPick', repoPath, commitHash, options),

  // Revert
  revert: (
    repoPath: string,
    commitHash: string,
    options?: { noCommit?: boolean; parentNumber?: number }
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:revert', repoPath, commitHash, options),

  // 创建 tag
  createTag: (
    repoPath: string,
    name: string,
    options?: { target?: string; message?: string; sign?: boolean }
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:createTag', repoPath, name, options),

  // 删除 tag
  deleteTag: (repoPath: string, name: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:deleteTag', repoPath, name),

  // Reset 操作
  reset: (
    repoPath: string,
    target: string,
    mode: 'soft' | 'mixed' | 'hard'
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:reset', repoPath, target, mode),

  // Merge 操作
  merge: (
    repoPath: string,
    branch: string,
    options?: { message?: string; noFastForward?: boolean; squash?: boolean }
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:merge', repoPath, branch, options),

  // 获取 commit 的变更文件列表
  getCommitFiles: (repoPath: string, commitHash: string): Promise<Array<{
    path: string
    oldPath?: string
    status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'
  }>> =>
    ipcRenderer.invoke('git:getCommitFiles', repoPath, commitHash),

  // 获取 commit 统计
  getCommitStats: (repoPath: string, commitHash: string): Promise<{
    additions: number
    deletions: number
    filesChanged: number
  }> =>
    ipcRenderer.invoke('git:getCommitStats', repoPath, commitHash),

  // ============ Merge Conflict Resolution ============

  // 获取合并状态
  getMergeStatus: (repoPath: string): Promise<{
    inMerge: boolean
    mergeHead?: string
    mergeMessage?: string
    conflictCount: number
    isRebaseConflict?: boolean
  }> =>
    ipcRenderer.invoke('git:getMergeStatus', repoPath),

  // 检查是否有冲突
  hasConflicts: (repoPath: string): Promise<boolean> =>
    ipcRenderer.invoke('git:hasConflicts', repoPath),

  // 获取冲突文件列表
  getConflictedFiles: (repoPath: string): Promise<Array<{
    path: string
    resolved: boolean
    conflictCount: number
  }>> =>
    ipcRenderer.invoke('git:getConflictedFiles', repoPath),

  // 获取冲突内容
  getConflictContent: (repoPath: string, filePath: string): Promise<{
    ours: string
    base: string
    theirs: string
    merged: string
  }> =>
    ipcRenderer.invoke('git:getConflictContent', repoPath, filePath),

  // 解决冲突
  resolveConflict: (repoPath: string, filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke('git:resolveConflict', repoPath, filePath, content),

  // 中止合并
  abortMerge: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:abortMerge', repoPath),

  // 继续合并
  continueMerge: (repoPath: string): Promise<void> =>
    ipcRenderer.invoke('git:continueMerge', repoPath),

  // ============ Interactive Rebase ============

  // 获取 rebase 状态
  getRebaseStatus: (repoPath: string): Promise<{
    inProgress: boolean
    currentStep: number
    totalSteps: number
    currentCommit?: string
    onto?: string
    originalBranch?: string
    hasConflicts: boolean
  }> =>
    ipcRenderer.invoke('git:getRebaseStatus', repoPath),

  // 获取可 rebase 的提交列表
  getCommitsForRebase: (repoPath: string, onto: string): Promise<Array<{
    hash: string
    shortHash: string
    message: string
    action: string
    author: string
    authorEmail: string
    date: string
  }>> =>
    ipcRenderer.invoke('git:getCommitsForRebase', repoPath, onto),

  // 开始交互式 rebase
  rebaseInteractiveStart: (repoPath: string, options: {
    onto: string
    actions: Array<{ hash: string; action: string; message?: string }>
  }): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:rebaseInteractiveStart', repoPath, options),

  // 继续 rebase
  rebaseContinue: (repoPath: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:rebaseContinue', repoPath),

  // 跳过当前提交
  rebaseSkip: (repoPath: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:rebaseSkip', repoPath),

  // 中止 rebase
  rebaseAbort: (repoPath: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('git:rebaseAbort', repoPath),

  // ============ Cherry-pick Multiple ============

  // 批量 cherry-pick
  cherryPickMultiple: (
    repoPath: string,
    commitHashes: string[],
    options?: { noCommit?: boolean; recordOrigin?: boolean }
  ): Promise<{ success: boolean; error?: string; conflictAt?: string }> =>
    ipcRenderer.invoke('git:cherryPickMultiple', repoPath, commitHashes, options),

  // Cherry-pick 预览
  cherryPickPreview: (repoPath: string, commitHash: string): Promise<{
    files: Array<{
      path: string
      oldPath?: string
      status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'
    }>
    stats: { additions: number; deletions: number; filesChanged: number }
  }> =>
    ipcRenderer.invoke('git:cherryPickPreview', repoPath, commitHash),

  // ============ Reflog ============

  // 获取 reflog 条目
  getReflog: (repoPath: string, limit?: number): Promise<Array<{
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
  }>> =>
    ipcRenderer.invoke('git:getReflog', repoPath, limit),

  // 获取特定 ref 的 reflog
  getReflogForRef: (repoPath: string, ref: string, limit?: number): Promise<Array<{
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
  }>> =>
    ipcRenderer.invoke('git:getReflogForRef', repoPath, ref, limit)
}
