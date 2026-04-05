/**
 * Merge Requests Review Store
 * 支持 GitHub Pull Requests 和 GitLab Merge Requests
 */

import { defineStore } from 'pinia'
import { useSettingsStore } from './settings'
import { getErrorMessage } from '@/utils'

export interface MergeRequest {
  id: number
  number: number
  title: string
  body: string
  state: 'open' | 'closed' | 'merged'
  author: string
  authorAvatar: string
  sourceBranch: string
  targetBranch: string
  createdAt: string
  updatedAt: string
  url: string
  provider: 'github' | 'gitlab'
  labels: string[]
  reviewers: string[]
  isDraft: boolean
}

export interface MRComment {
  id: number
  author: string
  authorAvatar: string
  body: string
  createdAt: string
  updatedAt: string
  filePath?: string
  line?: number
}

interface MergeReqsReviewState {
  mergeRequests: MergeRequest[]
  selectedMRId: number | null
  comments: MRComment[]
  newComment: string
  loading: boolean
  commentsLoading: boolean
  error: string | null
  provider: 'github' | 'gitlab' | null
  repoPath: string | null
  stateFilter: 'open' | 'closed' | 'all'
}

/** 将 GitHub PR 原始数据映射为统一 MergeRequest 格式 */
function mapGitHubPR(pr: Record<string, unknown>): MergeRequest {
  const user = (pr.user as Record<string, unknown>) ?? {}
  const head = (pr.head as Record<string, unknown>) ?? {}
  const base = (pr.base as Record<string, unknown>) ?? {}
  return {
    id: pr.id as number,
    number: pr.number as number,
    title: pr.title as string,
    body: (pr.body as string) ?? '',
    state: (pr.merged_at ? 'merged' : pr.state) as MergeRequest['state'],
    author: (user.login as string) ?? '',
    authorAvatar: (user.avatar_url as string) ?? '',
    sourceBranch: (head.ref as string) ?? '',
    targetBranch: (base.ref as string) ?? '',
    createdAt: pr.created_at as string,
    updatedAt: pr.updated_at as string,
    url: pr.html_url as string,
    provider: 'github',
    labels: ((pr.labels as Array<Record<string, unknown>>) ?? []).map(l => l.name as string),
    reviewers: ((pr.requested_reviewers as Array<Record<string, unknown>>) ?? []).map(
      r => r.login as string
    ),
    isDraft: (pr.draft as boolean) ?? false,
  }
}

/** 将 GitLab MR 原始数据映射为统一 MergeRequest 格式 */
function mapGitLabMR(mr: Record<string, unknown>): MergeRequest {
  const author = (mr.author as Record<string, unknown>) ?? {}
  return {
    id: mr.id as number,
    number: mr.iid as number,
    title: mr.title as string,
    body: (mr.description as string) ?? '',
    state: (mr.state === 'merged' ? 'merged' : mr.state === 'closed' ? 'closed' : 'open') as MergeRequest['state'],
    author: (author.name as string) ?? (author.username as string) ?? '',
    authorAvatar: (author.avatar_url as string) ?? '',
    sourceBranch: mr.source_branch as string,
    targetBranch: mr.target_branch as string,
    createdAt: mr.created_at as string,
    updatedAt: mr.updated_at as string,
    url: mr.web_url as string,
    provider: 'gitlab',
    labels: (mr.labels as string[]) ?? [],
    reviewers: ((mr.reviewers as Array<Record<string, unknown>>) ?? []).map(
      r => (r.name as string) ?? (r.username as string) ?? ''
    ),
    isDraft: (mr.draft as boolean) ?? (mr.work_in_progress as boolean) ?? false,
  }
}

/** 将 GitHub PR comment 映射为统一 MRComment 格式 */
function mapGitHubComment(c: Record<string, unknown>): MRComment {
  const user = (c.user as Record<string, unknown>) ?? {}
  return {
    id: c.id as number,
    author: (user.login as string) ?? '',
    authorAvatar: (user.avatar_url as string) ?? '',
    body: (c.body as string) ?? '',
    createdAt: c.created_at as string,
    updatedAt: c.updated_at as string,
    filePath: c.path as string | undefined,
    line: (c.line as number) ?? (c.original_line as number) ?? undefined,
  }
}

export const useMergeReqsReviewStore = defineStore('mergereqstreview', {
  state: (): MergeReqsReviewState => ({
    mergeRequests: [],
    selectedMRId: null,
    comments: [],
    newComment: '',
    loading: false,
    commentsLoading: false,
    error: null,
    provider: null,
    repoPath: null,
    stateFilter: 'open',
  }),

  getters: {
    selectedMR(state): MergeRequest | null {
      if (state.selectedMRId === null) return null
      return state.mergeRequests.find(mr => mr.id === state.selectedMRId) ?? null
    },
  },

  actions: {
    /** 加载指定仓库的 MR/PR 列表 */
    async fetchMergeRequests(repoPath: string): Promise<void> {
      const settingsStore = useSettingsStore()
      this.loading = true
      this.error = null
      this.repoPath = repoPath
      this.selectedMRId = null
      this.comments = []

      try {
        const provider = settingsStore.devops.provider
        this.provider = (provider === 'none' ? null : provider) ?? null

        if (provider === 'github') {
          const token = settingsStore.devops.githubToken || undefined
          const raw = await window.electronAPI.github.listPRs(
            repoPath,
            token,
            this.stateFilter,
            50
          )
          this.mergeRequests = raw.map(pr => mapGitHubPR(pr as Record<string, unknown>))
        } else if (provider === 'gitlab') {
          const baseUrl = settingsStore.devops.gitlabUrl || 'https://gitlab.com'
          const token = settingsStore.devops.gitlabToken || undefined
          const raw = await window.electronAPI.gitlab.listMergeRequests(
            repoPath,
            baseUrl,
            token,
            this.stateFilter,
            50
          )
          this.mergeRequests = raw.map(mr => mapGitLabMR(mr as Record<string, unknown>))
        } else {
          this.mergeRequests = []
        }
      } catch (error) {
        this.error = getErrorMessage(error)
      } finally {
        this.loading = false
      }
    },

    /** 选中指定 MR 并自动加载评论 */
    async selectMR(id: number): Promise<void> {
      this.selectedMRId = id
      const mr = this.mergeRequests.find(m => m.id === id)
      if (mr) {
        await this.fetchComments(mr.number)
      }
    },

    /** 加载指定 MR 的评论列表 */
    async fetchComments(mrNumber: number): Promise<void> {
      if (!this.repoPath || !this.provider) return

      const settingsStore = useSettingsStore()
      this.commentsLoading = true

      try {
        if (this.provider === 'github') {
          const token = settingsStore.devops.githubToken || undefined
          const raw = await window.electronAPI.github.listPRComments(
            this.repoPath,
            mrNumber,
            token
          )
          this.comments = raw.map(c => mapGitHubComment(c as Record<string, unknown>))
        } else {
          // GitLab comment API 待扩展
          this.comments = []
        }
      } catch (error) {
        console.error('[MergeReqsReview] fetchComments failed:', getErrorMessage(error))
        this.comments = []
      } finally {
        this.commentsLoading = false
      }
    },

    /** 提交新评论 */
    async submitComment(mrNumber: number, body: string): Promise<void> {
      if (!this.repoPath || !this.provider || !body.trim()) return

      const settingsStore = useSettingsStore()

      try {
        if (this.provider === 'github') {
          const token = settingsStore.devops.githubToken || undefined
          await window.electronAPI.github.createPRComment(this.repoPath, mrNumber, body, token)
        }
        this.newComment = ''
        await this.fetchComments(mrNumber)
      } catch (error) {
        this.error = getErrorMessage(error)
      }
    },

    /** 切换状态过滤器（open/closed/all）并重新加载 */
    async setStateFilter(filter: 'open' | 'closed' | 'all'): Promise<void> {
      this.stateFilter = filter
      if (this.repoPath) {
        await this.fetchMergeRequests(this.repoPath)
      }
    },

    /** 重置 store 状态 */
    reset(): void {
      this.mergeRequests = []
      this.selectedMRId = null
      this.comments = []
      this.newComment = ''
      this.loading = false
      this.commentsLoading = false
      this.error = null
      this.provider = null
      this.repoPath = null
      this.stateFilter = 'open'
    },
  },
})
