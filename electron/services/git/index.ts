/**
 * Git service — barrel exports
 */

export { registerGitHandlers } from './ipcHandlers'
export { repoManager } from './repoManager'

import { repoManager as _repoManager } from './repoManager'

/**
 * Synchronous cleanup — frees all cached Repository handles.
 * Call from the before-quit handler.
 */
export function cleanupGitRepos(): void {
  _repoManager.cleanup()
}
