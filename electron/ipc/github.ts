import { ipcRenderer } from 'electron'

export const githubApi = {
  // OAuth Device Flow
  deviceFlowStart: (clientId: string, scopes?: string[]): Promise<{
    deviceCode: string
    userCode: string
    verificationUri: string
    verificationUriComplete?: string
    expiresIn: number
    interval: number
  }> => ipcRenderer.invoke('github:deviceFlowStart', clientId, scopes),

  deviceFlowPoll: (clientId: string, deviceCode: string): Promise<{
    status: 'authorized' | 'pending' | 'slow_down' | 'expired' | 'denied' | 'error'
    accessToken?: string
    tokenType?: string
    scope?: string
    error?: string
    errorDescription?: string
    errorUri?: string
  }> => ipcRenderer.invoke('github:deviceFlowPoll', clientId, deviceCode),

  // 获取仓库信息
  getRepoInfo: (repoPath: string): Promise<{ owner: string; repo: string } | null> =>
    ipcRenderer.invoke('github:getRepoInfo', repoPath),

  // 获取 workflows
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getWorkflows: (repoPath: string, token?: string): Promise<any[]> =>
    ipcRenderer.invoke('github:getWorkflows', repoPath, token),

  // 获取 workflow runs
  getWorkflowRuns: (
    repoPath: string,
    token?: string,
    workflowId?: number,
    perPage?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('github:getWorkflowRuns', repoPath, token, workflowId, perPage),

  // 获取 workflow jobs
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getWorkflowJobs: (repoPath: string, runId: number, token?: string): Promise<any[]> =>
    ipcRenderer.invoke('github:getWorkflowJobs', repoPath, runId, token),

  // 触发 workflow
  triggerWorkflow: (
    repoPath: string,
    workflowId: number | string,
    ref?: string,
    inputs?: Record<string, string>,
    token?: string
  ): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('github:triggerWorkflow', repoPath, workflowId, ref, inputs, token),

  // 取消 workflow run
  cancelWorkflowRun: (repoPath: string, runId: number, token?: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('github:cancelWorkflowRun', repoPath, runId, token),

  // 重新运行 workflow
  rerunWorkflow: (repoPath: string, runId: number, token?: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('github:rerunWorkflow', repoPath, runId, token),

  // 获取日志 URL
  getWorkflowRunLogsUrl: (
    repoPath: string,
    runId: number,
    token?: string
  ): Promise<{ url: string; token: string }> =>
    ipcRenderer.invoke('github:getWorkflowRunLogsUrl', repoPath, runId, token),

  // ============ Pull Requests ============
  listPRs: (
    repoPath: string,
    token?: string,
    state?: 'open' | 'closed' | 'all',
    perPage?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('github:listPRs', repoPath, token, state, perPage),

  createPR: (
    repoPath: string,
    title: string,
    body: string,
    head: string,
    base: string,
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> =>
    ipcRenderer.invoke('github:createPR', repoPath, title, body, head, base, token),

  // ============ Issues ============
  listIssues: (
    repoPath: string,
    token?: string,
    state?: 'open' | 'closed' | 'all',
    perPage?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('github:listIssues', repoPath, token, state, perPage),

  createIssue: (
    repoPath: string,
    title: string,
    body: string,
    labels?: string[],
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> =>
    ipcRenderer.invoke('github:createIssue', repoPath, title, body, labels, token),

  // ============ PR Comments ============
  listPRComments: (
    repoPath: string,
    prNumber: number,
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any[]> =>
    ipcRenderer.invoke('github:listPRComments', repoPath, prNumber, token),

  createPRComment: (
    repoPath: string,
    prNumber: number,
    body: string,
    token?: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> =>
    ipcRenderer.invoke('github:createPRComment', repoPath, prNumber, body, token)
}
