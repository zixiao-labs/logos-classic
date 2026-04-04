/**
 * Merge Requests Review Store unit tests
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useMergeReqsReviewStore, type MergeRequest, type MRComment } from '@/stores/mergereqstreview'
import { useSettingsStore } from '@/stores/settings'
import { mockElectronAPI, resetAllMocks } from '../../setup'

// Extend mockElectronAPI with github and gitlab mocks
const mockGithub = {
  listPRs: vi.fn(),
  listPRComments: vi.fn(),
  createPRComment: vi.fn(),
}
const mockGitlab = {
  listMergeRequests: vi.fn(),
}

Object.defineProperty(window, 'electronAPI', {
  value: {
    ...mockElectronAPI,
    github: mockGithub,
    gitlab: mockGitlab,
  },
  writable: true,
})

/** Build a minimal raw GitHub PR object */
function makeRawGitHubPR(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    number: 42,
    title: 'Test PR',
    body: 'PR body',
    state: 'open',
    merged_at: null,
    user: { login: 'alice', avatar_url: 'https://example.com/alice.png' },
    head: { ref: 'feature-branch' },
    base: { ref: 'main' },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    html_url: 'https://github.com/org/repo/pull/42',
    labels: [{ name: 'bug' }, { name: 'enhancement' }],
    requested_reviewers: [{ login: 'bob' }],
    draft: false,
    ...overrides,
  }
}

/** Build a minimal raw GitLab MR object */
function makeRawGitLabMR(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 101,
    iid: 7,
    title: 'Test MR',
    description: 'MR description',
    state: 'opened',
    author: { name: 'Carol', username: 'carol', avatar_url: 'https://example.com/carol.png' },
    source_branch: 'feature',
    target_branch: 'main',
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-02T00:00:00Z',
    web_url: 'https://gitlab.com/org/repo/-/merge_requests/7',
    labels: ['needs-review'],
    reviewers: [{ name: 'Dave', username: 'dave' }],
    draft: false,
    work_in_progress: false,
    ...overrides,
  }
}

/** Build a raw GitHub comment object */
function makeRawGitHubComment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 500,
    user: { login: 'alice', avatar_url: 'https://example.com/alice.png' },
    body: 'Looks good!',
    created_at: '2026-01-03T00:00:00Z',
    updated_at: '2026-01-03T00:00:00Z',
    path: 'src/foo.ts',
    line: 10,
    ...overrides,
  }
}

describe('MergeReqsReview Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetAllMocks()
    vi.clearAllMocks()
    mockGithub.listPRs.mockReset()
    mockGithub.listPRComments.mockReset()
    mockGithub.createPRComment.mockReset()
    mockGitlab.listMergeRequests.mockReset()
  })

  describe('Initial state', () => {
    it('has correct default values', () => {
      const store = useMergeReqsReviewStore()

      expect(store.mergeRequests).toEqual([])
      expect(store.selectedMRId).toBeNull()
      expect(store.comments).toEqual([])
      expect(store.newComment).toBe('')
      expect(store.loading).toBe(false)
      expect(store.commentsLoading).toBe(false)
      expect(store.error).toBeNull()
      expect(store.provider).toBeNull()
      expect(store.repoPath).toBeNull()
      expect(store.stateFilter).toBe('open')
    })

    it('selectedMR getter returns null when no selection', () => {
      const store = useMergeReqsReviewStore()
      expect(store.selectedMR).toBeNull()
    })
  })

  describe('fetchMergeRequests – GitHub', () => {
    it('fetches and maps GitHub PRs correctly', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      settingsStore.devops.githubToken = 'ghp_test123'

      const rawPR = makeRawGitHubPR()
      mockGithub.listPRs.mockResolvedValue([rawPR])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(mockGithub.listPRs).toHaveBeenCalledWith('/repo', 'ghp_test123', 'open', 50)
      expect(store.mergeRequests).toHaveLength(1)

      const mr = store.mergeRequests[0]
      expect(mr.id).toBe(1)
      expect(mr.number).toBe(42)
      expect(mr.title).toBe('Test PR')
      expect(mr.state).toBe('open')
      expect(mr.author).toBe('alice')
      expect(mr.sourceBranch).toBe('feature-branch')
      expect(mr.targetBranch).toBe('main')
      expect(mr.provider).toBe('github')
      expect(mr.labels).toEqual(['bug', 'enhancement'])
      expect(mr.reviewers).toEqual(['bob'])
      expect(mr.isDraft).toBe(false)
    })

    it('maps merged_at to "merged" state', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'

      mockGithub.listPRs.mockResolvedValue([
        makeRawGitHubPR({ merged_at: '2026-01-05T00:00:00Z', state: 'closed' }),
      ])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(store.mergeRequests[0].state).toBe('merged')
    })

    it('sets repoPath, clears selectedMRId and comments on fetch', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRs.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      store.selectedMRId = 999
      store.comments = [{ id: 1, author: 'x', authorAvatar: '', body: 'y', createdAt: '', updatedAt: '' }]

      await store.fetchMergeRequests('/myrepo')

      expect(store.repoPath).toBe('/myrepo')
      expect(store.selectedMRId).toBeNull()
      expect(store.comments).toEqual([])
    })

    it('sets loading to false after successful fetch', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRs.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(store.loading).toBe(false)
    })

    it('sets error and stops loading on fetch failure', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRs.mockRejectedValue(new Error('network error'))

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(store.error).toBe('network error')
      expect(store.loading).toBe(false)
    })

    it('uses empty token when githubToken is not set', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      settingsStore.devops.githubToken = ''
      mockGithub.listPRs.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(mockGithub.listPRs).toHaveBeenCalledWith('/repo', undefined, 'open', 50)
    })
  })

  describe('fetchMergeRequests – GitLab', () => {
    it('fetches and maps GitLab MRs correctly', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'gitlab'
      settingsStore.devops.gitlabToken = 'glpat_test'
      settingsStore.devops.gitlabUrl = 'https://gitlab.example.com'

      const rawMR = makeRawGitLabMR()
      mockGitlab.listMergeRequests.mockResolvedValue([rawMR])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(mockGitlab.listMergeRequests).toHaveBeenCalledWith(
        '/repo',
        'https://gitlab.example.com',
        'glpat_test',
        'open',
        50
      )

      expect(store.mergeRequests).toHaveLength(1)
      const mr = store.mergeRequests[0]
      expect(mr.id).toBe(101)
      expect(mr.number).toBe(7)
      expect(mr.title).toBe('Test MR')
      expect(mr.state).toBe('open')
      expect(mr.author).toBe('Carol')
      expect(mr.sourceBranch).toBe('feature')
      expect(mr.targetBranch).toBe('main')
      expect(mr.provider).toBe('gitlab')
      expect(mr.labels).toEqual(['needs-review'])
      expect(mr.reviewers).toEqual(['Dave'])
    })

    it('maps GitLab "merged" state correctly', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'gitlab'
      mockGitlab.listMergeRequests.mockResolvedValue([makeRawGitLabMR({ state: 'merged' })])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(store.mergeRequests[0].state).toBe('merged')
    })

    it('maps GitLab "closed" state correctly', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'gitlab'
      mockGitlab.listMergeRequests.mockResolvedValue([makeRawGitLabMR({ state: 'closed' })])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(store.mergeRequests[0].state).toBe('closed')
    })

    it('falls back to default gitlabUrl when not set', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'gitlab'
      settingsStore.devops.gitlabUrl = ''
      settingsStore.devops.gitlabToken = ''
      mockGitlab.listMergeRequests.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(mockGitlab.listMergeRequests).toHaveBeenCalledWith(
        '/repo',
        'https://gitlab.com',
        undefined,
        'open',
        50
      )
    })
  })

  describe('fetchMergeRequests – no provider', () => {
    it('sets empty mergeRequests when provider is none', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'none'

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')

      expect(store.mergeRequests).toEqual([])
      expect(store.loading).toBe(false)
      expect(store.error).toBeNull()
    })
  })

  describe('selectMR', () => {
    it('sets selectedMRId and fetches comments', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRComments.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'
      store.mergeRequests = [
        {
          id: 1, number: 42, title: 'PR', body: '', state: 'open',
          author: 'alice', authorAvatar: '', sourceBranch: 'feat', targetBranch: 'main',
          createdAt: '', updatedAt: '', url: '', provider: 'github',
          labels: [], reviewers: [], isDraft: false,
        },
      ]

      await store.selectMR(1)

      expect(store.selectedMRId).toBe(1)
      expect(mockGithub.listPRComments).toHaveBeenCalledWith('/repo', 42, undefined)
    })

    it('selectedMR getter returns the selected MR', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRComments.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'
      const mr: MergeRequest = {
        id: 1, number: 42, title: 'PR', body: '', state: 'open',
        author: 'alice', authorAvatar: '', sourceBranch: 'feat', targetBranch: 'main',
        createdAt: '', updatedAt: '', url: '', provider: 'github',
        labels: [], reviewers: [], isDraft: false,
      }
      store.mergeRequests = [mr]

      await store.selectMR(1)

      expect(store.selectedMR).not.toBeNull()
      expect(store.selectedMR!.id).toBe(1)
    })

    it('does not crash when selecting unknown id', async () => {
      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'
      store.mergeRequests = []

      await store.selectMR(999)

      expect(store.selectedMRId).toBe(999)
      expect(mockGithub.listPRComments).not.toHaveBeenCalled()
    })
  })

  describe('fetchComments', () => {
    it('fetches and maps GitHub comments', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.githubToken = 'ghp_abc'

      const rawComment = makeRawGitHubComment()
      mockGithub.listPRComments.mockResolvedValue([rawComment])

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'

      await store.fetchComments(42)

      expect(mockGithub.listPRComments).toHaveBeenCalledWith('/repo', 42, 'ghp_abc')
      expect(store.comments).toHaveLength(1)

      const comment = store.comments[0]
      expect(comment.id).toBe(500)
      expect(comment.author).toBe('alice')
      expect(comment.body).toBe('Looks good!')
      expect(comment.filePath).toBe('src/foo.ts')
      expect(comment.line).toBe(10)
    })

    it('sets commentsLoading to false after fetch', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRComments.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'

      await store.fetchComments(42)

      expect(store.commentsLoading).toBe(false)
    })

    it('returns empty comments for GitLab (not yet implemented)', async () => {
      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'gitlab'

      await store.fetchComments(7)

      expect(store.comments).toEqual([])
      expect(store.commentsLoading).toBe(false)
    })

    it('sets comments to empty on fetch error without propagating', async () => {
      mockGithub.listPRComments.mockRejectedValue(new Error('forbidden'))

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'

      await store.fetchComments(42)

      expect(store.comments).toEqual([])
      expect(store.commentsLoading).toBe(false)
      // Error is logged but NOT set on store.error
      expect(store.error).toBeNull()
    })

    it('does nothing when repoPath or provider is missing', async () => {
      const store = useMergeReqsReviewStore()
      store.repoPath = null
      store.provider = null

      await store.fetchComments(42)

      expect(mockGithub.listPRComments).not.toHaveBeenCalled()
    })
  })

  describe('submitComment', () => {
    it('submits a GitHub comment and refreshes comments', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.githubToken = 'ghp_abc'

      mockGithub.createPRComment.mockResolvedValue({})
      mockGithub.listPRComments.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'
      store.newComment = 'draft'

      await store.submitComment(42, 'Great work!')

      expect(mockGithub.createPRComment).toHaveBeenCalledWith('/repo', 42, 'Great work!', 'ghp_abc')
      expect(store.newComment).toBe('')
      expect(mockGithub.listPRComments).toHaveBeenCalled()
    })

    it('does not submit when body is empty or whitespace', async () => {
      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'

      await store.submitComment(42, '   ')

      expect(mockGithub.createPRComment).not.toHaveBeenCalled()
    })

    it('does not submit when repoPath or provider is missing', async () => {
      const store = useMergeReqsReviewStore()
      store.repoPath = null
      store.provider = null

      await store.submitComment(42, 'hello')

      expect(mockGithub.createPRComment).not.toHaveBeenCalled()
    })

    it('sets error on submitComment failure', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.githubToken = ''
      mockGithub.createPRComment.mockRejectedValue(new Error('unauthorized'))

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'
      store.provider = 'github'

      await store.submitComment(42, 'Hi')

      expect(store.error).toBe('unauthorized')
    })
  })

  describe('setStateFilter', () => {
    it('updates stateFilter and re-fetches when repoPath is set', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRs.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      store.repoPath = '/repo'

      await store.setStateFilter('closed')

      expect(store.stateFilter).toBe('closed')
      expect(mockGithub.listPRs).toHaveBeenCalledWith('/repo', undefined, 'closed', 50)
    })

    it('updates stateFilter without fetching when no repoPath', async () => {
      const store = useMergeReqsReviewStore()
      store.repoPath = null

      await store.setStateFilter('all')

      expect(store.stateFilter).toBe('all')
      expect(mockGithub.listPRs).not.toHaveBeenCalled()
    })
  })

  describe('reset', () => {
    it('resets all state to defaults', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRs.mockResolvedValue([makeRawGitHubPR()])
      mockGithub.listPRComments.mockResolvedValue([makeRawGitHubComment()])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')
      await store.selectMR(1)

      store.newComment = 'draft text'
      store.error = 'some error'

      store.reset()

      expect(store.mergeRequests).toEqual([])
      expect(store.selectedMRId).toBeNull()
      expect(store.comments).toEqual([])
      expect(store.newComment).toBe('')
      expect(store.loading).toBe(false)
      expect(store.commentsLoading).toBe(false)
      expect(store.error).toBeNull()
      expect(store.provider).toBeNull()
      expect(store.repoPath).toBeNull()
      expect(store.stateFilter).toBe('open')
    })

    it('selectedMR returns null after reset', async () => {
      const settingsStore = useSettingsStore()
      settingsStore.devops.provider = 'github'
      mockGithub.listPRs.mockResolvedValue([makeRawGitHubPR()])
      mockGithub.listPRComments.mockResolvedValue([])

      const store = useMergeReqsReviewStore()
      await store.fetchMergeRequests('/repo')
      await store.selectMR(1)
      store.reset()

      expect(store.selectedMR).toBeNull()
    })
  })
})
