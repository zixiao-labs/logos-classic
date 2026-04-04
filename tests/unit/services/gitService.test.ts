/**
 * Unit tests for the git CLI operations layer (electron/services/git/cliOps.ts)
 *
 * child_process.exec is mocked so no real git commands are run.
 * Tests cover:
 *   - execGit: correct cwd / args forwarding and error propagation
 *   - clone, showFile, logFile: argument construction
 *   - cherryPick, revert, reset: success/failure payloads
 *   - getTagsCli, getRefsCli: output parsing
 *   - getMergeStatus: detects merge / rebase states
 *   - getCommitStatsCli: stat line parsing
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { resetAllMocks } from '../../setup'

// ── Mock child_process ─────────────────────────────────────────────

/**
 * execAsync is the promisified exec used by cliOps.ts.  We intercept it by
 * mocking util.promisify to always return our mock regardless of the wrapped
 * function identity — this avoids ESM reference-equality issues.
 */
const mockExecImpl = vi.fn()

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>()
  return {
    ...actual,
    exec: vi.fn(),
  }
})

vi.mock('util', async (importOriginal) => {
  const actual = await importOriginal<typeof import('util')>()
  return {
    ...actual,
    // Replace promisify so that any call to promisify(exec) returns our mock.
    // cliOps.ts calls promisify exactly once at module load time (for exec).
    promisify: (_fn: unknown) => {
      // Return mockExecImpl for all promisify calls — cliOps only calls it
      // with exec, and no other built-in promisify usage occurs in that module.
      return mockExecImpl
    },
  }
})

// ── Helpers ────────────────────────────────────────────────────────

/** Make mockExec resolve with { stdout, stderr } */
function mockExecResolves(stdout: string, stderr = ''): void {
  mockExecImpl.mockResolvedValue({ stdout, stderr })
}

/** Make mockExec reject with an object that has a stderr field */
function mockExecRejects(stderr: string): void {
  mockExecImpl.mockRejectedValue({ stderr, message: stderr })
}

// ── Import after mocks ─────────────────────────────────────────────

import {
  execGit,
  clone,
  showFile,
  logFile,
  cherryPick,
  revert,
  reset,
  getCommitStatsCli,
  getMergeStatus,
  getTagsCli,
  getRefsCli,
  pushCli,
  pullCli,
  rebaseContinue,
  rebaseSkip,
  rebaseAbort,
} from '../../../electron/services/git/cliOps'

// ── Tests ──────────────────────────────────────────────────────────

describe('execGit', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('resolves with stdout string on success', async () => {
    mockExecResolves('main\n')
    const result = await execGit('/repo', 'branch --show-current')
    expect(result).toBe('main\n')
  })

  it('passes correct cwd and command to exec', async () => {
    mockExecResolves('')
    await execGit('/my/repo', 'status --porcelain')
    expect(mockExecImpl).toHaveBeenCalledWith(
      'git status --porcelain',
      expect.objectContaining({ cwd: '/my/repo' })
    )
  })

  it('throws with stderr message on failure', async () => {
    mockExecRejects('not a git repository')
    await expect(execGit('/not/a/repo', 'status')).rejects.toThrow('not a git repository')
  })

  it('sets maxBuffer to 10 MB', async () => {
    mockExecResolves('')
    await execGit('/repo', 'log')
    expect(mockExecImpl).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ maxBuffer: 10 * 1024 * 1024 })
    )
  })
})

// ── clone ──────────────────────────────────────────────────────────

describe('clone', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('calls exec with git clone and quoted url/path', async () => {
    mockExecResolves('')
    await clone('https://github.com/example/repo.git', '/tmp/repo')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toBe('git clone "https://github.com/example/repo.git" "/tmp/repo"')
  })

  it('propagates exec errors', async () => {
    mockExecRejects('authentication failed')
    await expect(clone('https://github.com/private/repo.git', '/tmp/repo')).rejects.toBeDefined()
  })
})

// ── showFile ───────────────────────────────────────────────────────

describe('showFile', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('defaults to HEAD when no ref is given', async () => {
    mockExecResolves('file contents')
    await showFile('/repo', 'src/main.ts')
    expect(mockExecImpl).toHaveBeenCalledWith(
      'git show "HEAD:src/main.ts"',
      expect.anything()
    )
  })

  it('uses provided ref', async () => {
    mockExecResolves('old contents')
    await showFile('/repo', 'src/main.ts', 'abc1234')
    expect(mockExecImpl).toHaveBeenCalledWith(
      'git show "abc1234:src/main.ts"',
      expect.anything()
    )
  })
})

// ── logFile ────────────────────────────────────────────────────────

describe('logFile', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns empty array when stdout is empty', async () => {
    mockExecResolves('')
    const result = await logFile('/repo', 'README.md')
    expect(result).toEqual([])
  })

  it('parses a single commit entry', async () => {
    // Format: hash\nshortHash\nauthor\nauthorEmail\ndate\nsubject  (separated by blank lines)
    const entry = [
      'abc1234567890',
      'abc1234',
      'Alice',
      'alice@example.com',
      '2024-01-01T00:00:00+00:00',
      'Initial commit'
    ].join('\n')

    mockExecResolves(entry + '\n\n')
    const result = await logFile('/repo', 'README.md')
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      hash: 'abc1234567890',
      shortHash: 'abc1234',
      author: 'Alice',
      authorEmail: 'alice@example.com',
      message: 'Initial commit'
    })
  })

  it('respects the limit argument', async () => {
    mockExecResolves('')
    await logFile('/repo', 'src/index.ts', 5)
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('-n 5')
  })

  it('includes --follow flag', async () => {
    mockExecResolves('')
    await logFile('/repo', 'src/old.ts')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('--follow')
  })
})

// ── cherryPick ─────────────────────────────────────────────────────

describe('cherryPick', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns { success: true } on clean cherry-pick', async () => {
    mockExecResolves('')
    const result = await cherryPick('/repo', 'deadbeef')
    expect(result).toEqual({ success: true })
  })

  it('includes -n flag when noCommit is true', async () => {
    mockExecResolves('')
    await cherryPick('/repo', 'deadbeef', { noCommit: true })
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('-n')
  })

  it('includes -x flag when recordOrigin is true', async () => {
    mockExecResolves('')
    await cherryPick('/repo', 'deadbeef', { recordOrigin: true })
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('-x')
  })

  it('returns { success: false, error } on failure', async () => {
    mockExecRejects('CONFLICT (content): Merge conflict in foo.ts')
    const result = await cherryPick('/repo', 'deadbeef')
    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })
})

// ── revert ─────────────────────────────────────────────────────────

describe('revert', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns { success: true } on clean revert', async () => {
    mockExecResolves('')
    const result = await revert('/repo', 'deadbeef')
    expect(result).toEqual({ success: true })
  })

  it('includes -n flag when noCommit is true', async () => {
    mockExecResolves('')
    await revert('/repo', 'deadbeef', { noCommit: true })
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('-n')
  })

  it('includes -m flag when parentNumber is given', async () => {
    mockExecResolves('')
    await revert('/repo', 'deadbeef', { parentNumber: 1 })
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('-m 1')
  })

  it('returns { success: false, error } on failure', async () => {
    mockExecRejects('error: could not revert')
    const result = await revert('/repo', 'deadbeef')
    expect(result.success).toBe(false)
  })
})

// ── reset ──────────────────────────────────────────────────────────

describe('reset', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('uses --soft mode', async () => {
    mockExecResolves('')
    await reset('/repo', 'HEAD~1', 'soft')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('--soft')
  })

  it('uses --mixed mode', async () => {
    mockExecResolves('')
    await reset('/repo', 'HEAD~1', 'mixed')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('--mixed')
  })

  it('uses --hard mode', async () => {
    mockExecResolves('')
    await reset('/repo', 'HEAD~1', 'hard')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('--hard')
  })

  it('returns { success: true } on success', async () => {
    mockExecResolves('')
    expect(await reset('/repo', 'HEAD~1', 'mixed')).toEqual({ success: true })
  })

  it('returns { success: false, error } on failure', async () => {
    mockExecRejects('fatal: ambiguous argument')
    const result = await reset('/repo', 'badref', 'hard')
    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })
})

// ── getCommitStatsCli ──────────────────────────────────────────────

describe('getCommitStatsCli', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('parses insertions and deletions from stat output', async () => {
    const statOutput = [
      ' src/foo.ts | 10 ++++++++++',
      ' src/bar.ts |  3 ---',
      ' 2 files changed, 10 insertions(+), 3 deletions(-)',
    ].join('\n')

    mockExecResolves(statOutput)
    const result = await getCommitStatsCli('/repo', 'abc1234')
    expect(result).toEqual({ filesChanged: 2, additions: 10, deletions: 3 })
  })

  it('returns zeros when stat line does not match', async () => {
    mockExecResolves('')
    const result = await getCommitStatsCli('/repo', 'abc1234')
    expect(result).toEqual({ additions: 0, deletions: 0, filesChanged: 0 })
  })

  it('handles a commit with only additions (no deletions)', async () => {
    const statOutput = ' 1 file changed, 5 insertions(+)'
    mockExecResolves(statOutput)
    const result = await getCommitStatsCli('/repo', 'abc1234')
    expect(result.filesChanged).toBe(1)
    expect(result.additions).toBe(5)
    expect(result.deletions).toBe(0)
  })
})

// ── getMergeStatus ─────────────────────────────────────────────────

describe('getMergeStatus', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns inMerge:false when not in a merge or rebase', async () => {
    // rev-parse MERGE_HEAD fails → not in merge
    // rev-parse REBASE_HEAD also fails → not in rebase
    // status returns clean
    mockExecImpl
      .mockRejectedValueOnce({ stderr: 'unknown revision' })  // MERGE_HEAD
      .mockRejectedValueOnce({ stderr: 'unknown revision' })  // REBASE_HEAD
      .mockResolvedValueOnce({ stdout: '' })                  // status

    const result = await getMergeStatus('/repo')
    expect(result.inMerge).toBe(false)
    expect(result.conflictCount).toBe(0)
  })

  it('detects active merge and reports conflict count', async () => {
    mockExecImpl
      .mockResolvedValueOnce({ stdout: 'abc1234\n' })  // rev-parse MERGE_HEAD → in merge
      .mockResolvedValueOnce({ stdout: '' })             // cat-file MERGE_MSG
      .mockResolvedValueOnce({ stdout: 'UU src/foo.ts\nUU src/bar.ts\n' }) // status

    const result = await getMergeStatus('/repo')
    expect(result.inMerge).toBe(true)
    expect(result.isRebaseConflict).toBe(false)
    expect(result.conflictCount).toBe(2)
  })

  it('detects rebase conflict state', async () => {
    mockExecImpl
      .mockRejectedValueOnce({ stderr: 'unknown revision' }) // MERGE_HEAD → not merge
      .mockResolvedValueOnce({ stdout: 'abc\n' })            // REBASE_HEAD → in rebase
      .mockResolvedValueOnce({ stdout: 'UU conflict.ts\n' }) // status

    const result = await getMergeStatus('/repo')
    expect(result.inMerge).toBe(true)
    expect(result.isRebaseConflict).toBe(true)
    expect(result.conflictCount).toBe(1)
  })

  it('returns safe defaults when all git commands fail', async () => {
    mockExecImpl.mockRejectedValue(new Error('not a git repo'))
    const result = await getMergeStatus('/not-a-repo')
    expect(result).toMatchObject({ inMerge: false, conflictCount: 0 })
  })
})

// ── getTagsCli ─────────────────────────────────────────────────────

describe('getTagsCli', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns empty array when there are no tags', async () => {
    mockExecResolves('')
    const result = await getTagsCli('/repo')
    expect(result).toEqual([])
  })

  it('parses tag entries from output', async () => {
    const output = 'v1.0.0|abc1234|2024-01-01 00:00:00 +0000|Release 1.0.0\nv0.9.0|def5678|2023-12-01 00:00:00 +0000|Beta\n'
    mockExecResolves(output)
    const result = await getTagsCli('/repo')
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({ name: 'v1.0.0', hash: 'abc1234', message: 'Release 1.0.0' })
    expect(result[1]).toMatchObject({ name: 'v0.9.0', hash: 'def5678', message: 'Beta' })
  })
})

// ── getRefsCli ─────────────────────────────────────────────────────

describe('getRefsCli', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns refs including branches and tags', async () => {
    // branch -a output: name|hash|upstream|trackshort
    const branchOutput = 'main|abc1234|origin/main|=\nfeature/x|def5678||\n'
    // tag output: name|hash
    const tagOutput = 'v1.0.0|aaa0001\n'
    const headOutput = 'abc1234\n'
    const currentBranchOutput = 'main\n'

    mockExecImpl
      .mockResolvedValueOnce({ stdout: branchOutput })        // branch -a
      .mockResolvedValueOnce({ stdout: tagOutput })           // tag
      .mockResolvedValueOnce({ stdout: headOutput })          // rev-parse HEAD
      .mockResolvedValueOnce({ stdout: currentBranchOutput }) // branch --show-current

    const result = await getRefsCli('/repo')

    const names = result.map(r => r.name)
    expect(names).toContain('main')
    expect(names).toContain('feature/x')
    expect(names).toContain('v1.0.0')
    expect(names).toContain('HEAD')
  })

  it('marks the current branch as isHead', async () => {
    const branchOutput = 'main|abc1234||\n'
    const tagOutput = ''
    const headOutput = 'abc1234\n'
    const currentBranchOutput = 'main\n'

    mockExecImpl
      .mockResolvedValueOnce({ stdout: branchOutput })
      .mockResolvedValueOnce({ stdout: tagOutput })
      .mockResolvedValueOnce({ stdout: headOutput })
      .mockResolvedValueOnce({ stdout: currentBranchOutput })

    const result = await getRefsCli('/repo')
    const mainRef = result.find(r => r.name === 'main')
    expect(mainRef?.isHead).toBe(true)
  })
})

// ── pushCli / pullCli ──────────────────────────────────────────────

describe('pushCli', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('runs git push with remote', async () => {
    mockExecResolves('')
    await pushCli('/repo', 'origin')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('push "origin"')
  })

  it('includes branch when provided', async () => {
    mockExecResolves('')
    await pushCli('/repo', 'origin', 'feature/x')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('"feature/x"')
  })
})

describe('pullCli', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('runs git pull with remote', async () => {
    mockExecResolves('')
    await pullCli('/repo', 'origin')
    const cmd = mockExecImpl.mock.calls[0][0] as string
    expect(cmd).toContain('pull "origin"')
  })
})

// ── rebase helpers ─────────────────────────────────────────────────

describe('rebaseContinue', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns { success: true } when rebase continues cleanly', async () => {
    mockExecResolves('')
    expect(await rebaseContinue('/repo')).toEqual({ success: true })
  })

  it('returns { success: false, error } on failure (non-conflict)', async () => {
    mockExecRejects('fatal: no rebase in progress')
    const result = await rebaseContinue('/repo')
    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })
})

describe('rebaseSkip', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns { success: true } on success', async () => {
    mockExecResolves('')
    expect(await rebaseSkip('/repo')).toEqual({ success: true })
  })

  it('returns { success: false } on failure', async () => {
    mockExecRejects('fatal: no rebase in progress')
    const result = await rebaseSkip('/repo')
    expect(result.success).toBe(false)
  })
})

describe('rebaseAbort', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  it('returns { success: true } on success', async () => {
    mockExecResolves('')
    expect(await rebaseAbort('/repo')).toEqual({ success: true })
  })

  it('returns { success: false } on failure', async () => {
    mockExecRejects('fatal: no rebase in progress')
    const result = await rebaseAbort('/repo')
    expect(result.success).toBe(false)
  })
})
