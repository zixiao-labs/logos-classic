/**
 * Repository instance cache & lifecycle management
 * Uses LRU eviction with idle timeout to manage thunderbringer Repository handles.
 */

import { Repository } from 'thunderbringer'

interface CacheEntry {
  repo: Repository
  lastAccess: number
  refCount: number
}

class RepoManager {
  private cache = new Map<string, CacheEntry>()
  private maxSize = 8
  private idleTimeoutMs = 300_000    // 5 min
  private sweepIntervalMs = 60_000   // 1 min
  private sweepTimer: ReturnType<typeof setInterval> | null = null

  constructor() {
    this.sweepTimer = setInterval(() => this.sweep(), this.sweepIntervalMs)
    // Allow the process to exit even if the timer is active
    if (this.sweepTimer.unref) {
      this.sweepTimer.unref()
    }
  }

  /**
   * Primary API. Acquires a repo handle, runs fn, then releases.
   * Guaranteed release on throw.
   */
  async withRepo<T>(repoPath: string, fn: (repo: Repository) => T | Promise<T>): Promise<T> {
    const entry = await this.acquire(repoPath)
    try {
      return await fn(entry.repo)
    } finally {
      entry.refCount--
      entry.lastAccess = Date.now()
    }
  }

  /**
   * Synchronous cleanup. Frees all cached repos.
   * Called from the before-quit handler.
   */
  cleanup(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer)
      this.sweepTimer = null
    }
    for (const [, entry] of this.cache) {
      try {
        entry.repo.free()
      } catch {
        // Ignore errors during cleanup
      }
    }
    this.cache.clear()
  }

  private async acquire(repoPath: string): Promise<CacheEntry> {
    let entry = this.cache.get(repoPath)
    if (entry) {
      entry.refCount++
      entry.lastAccess = Date.now()
      return entry
    }

    // Evict if at capacity
    if (this.cache.size >= this.maxSize) {
      this.evictLRU()
    }

    const repo = await Repository.open(repoPath)
    entry = { repo, lastAccess: Date.now(), refCount: 1 }
    this.cache.set(repoPath, entry)
    return entry
  }

  private evictLRU(): void {
    let oldestKey: string | null = null
    let oldestTime = Infinity

    for (const [key, entry] of this.cache) {
      if (entry.refCount === 0 && entry.lastAccess < oldestTime) {
        oldestTime = entry.lastAccess
        oldestKey = key
      }
    }

    if (oldestKey) {
      const entry = this.cache.get(oldestKey)!
      try {
        entry.repo.free()
      } catch {
        // Ignore
      }
      this.cache.delete(oldestKey)
    }
  }

  private sweep(): void {
    const now = Date.now()
    for (const [key, entry] of this.cache) {
      if (entry.refCount === 0 && now - entry.lastAccess > this.idleTimeoutMs) {
        try {
          entry.repo.free()
        } catch {
          // Ignore
        }
        this.cache.delete(key)
      }
    }
  }
}

export const repoManager = new RepoManager()
