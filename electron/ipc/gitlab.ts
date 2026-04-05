import { ipcRenderer } from 'electron'

export const gitlabApi = {
  // 获取项目信息
  getProjectInfo: (repoPath: string, baseUrl: string): Promise<{ projectPath: string } | null> =>
    ipcRenderer.invoke('gitlab:getProjectInfo', repoPath, baseUrl),

  // 获取 pipelines
  getPipelines: (
    repoPath: string,
    baseUrl: string,
    token?: string,
    perPage?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('gitlab:getPipelines', repoPath, baseUrl, token, perPage),

  // 获取 pipeline jobs
  getPipelineJobs: (
    repoPath: string,
    baseUrl: string,
    pipelineId: number,
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('gitlab:getPipelineJobs', repoPath, baseUrl, pipelineId, token),

  // 触发 pipeline
  triggerPipeline: (
    repoPath: string,
    baseUrl: string,
    ref?: string,
    token?: string,
    variables?: Array<{ key: string; value: string }>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> =>
    ipcRenderer.invoke('gitlab:triggerPipeline', repoPath, baseUrl, ref, token, variables),

  // 取消 pipeline
  cancelPipeline: (
    repoPath: string,
    baseUrl: string,
    pipelineId: number,
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> =>
    ipcRenderer.invoke('gitlab:cancelPipeline', repoPath, baseUrl, pipelineId, token),

  // 重试 pipeline
  retryPipeline: (
    repoPath: string,
    baseUrl: string,
    pipelineId: number,
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> =>
    ipcRenderer.invoke('gitlab:retryPipeline', repoPath, baseUrl, pipelineId, token),

  // 获取 job 日志
  getJobLog: (
    repoPath: string,
    baseUrl: string,
    jobId: number,
    token?: string
  ): Promise<string> =>
    ipcRenderer.invoke('gitlab:getJobLog', repoPath, baseUrl, jobId, token),

  // ============ Merge Requests ============
  listMergeRequests: (
    repoPath: string,
    baseUrl: string,
    token?: string,
    state?: 'opened' | 'closed' | 'merged' | 'all',
    perPage?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('gitlab:listMergeRequests', repoPath, baseUrl, token, state, perPage)
}
