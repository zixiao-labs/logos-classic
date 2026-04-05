import { ipcRenderer } from 'electron'
import type { CommitAnalysis } from '../types/intelligence'

export const pkgApi = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scanDependencies: (projectRoot: string): Promise<any[]> =>
    ipcRenderer.invoke('pkg:scanDependencies', projectRoot),
  updateDependency: (projectRoot: string, packageName: string): Promise<void> =>
    ipcRenderer.invoke('pkg:updateDependency', projectRoot, packageName),
  updateAll: (projectRoot: string): Promise<void> =>
    ipcRenderer.invoke('pkg:updateAll', projectRoot)
}

export const commitAnalysisApi = {
  // 分析指定提交
  analyze: (repoPath: string, commitHash: string): Promise<CommitAnalysis> =>
    ipcRenderer.invoke('commitAnalysis:analyze', repoPath, commitHash),

  // 分析暂存区变更
  analyzeStaged: (repoPath: string): Promise<CommitAnalysis> =>
    ipcRenderer.invoke('commitAnalysis:analyzeStaged', repoPath),

  // 获取提交差异
  getCommitDiff: (repoPath: string, commitHash: string): Promise<string> =>
    ipcRenderer.invoke('commitAnalysis:getCommitDiff', repoPath, commitHash),

  // 获取指定提交时的文件内容
  getFileAtCommit: (repoPath: string, commitHash: string, filePath: string): Promise<string> =>
    ipcRenderer.invoke('commitAnalysis:getFileAtCommit', repoPath, commitHash, filePath),

  // 分析提交范围
  analyzeRange: (repoPath: string, fromHash: string, toHash: string): Promise<CommitAnalysis[]> =>
    ipcRenderer.invoke('commitAnalysis:analyzeRange', repoPath, fromHash, toHash)
}
