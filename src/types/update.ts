export type UpdateStatus = 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
export type PlatformKey = 'darwin-x64' | 'darwin-arm64' | 'win32-x64' | 'linux-x64'

export interface DeltaEntry {
  url: string
  size: number
  sha256: string
}

export interface PlatformPackage {
  url: string
  size: number
  sha256: string
  delta?: Record<string, DeltaEntry>  // keyed by fromVersion
}

export interface ReleaseFlags {
  mandatory: boolean
  rollout: number
}

export interface UpdateManifest {
  version: string
  releaseDate: string
  releaseNotes: string
  platforms: Partial<Record<PlatformKey, PlatformPackage>>
  minimumVersion?: string
  flags?: ReleaseFlags
}

export interface AvailableUpdate {
  version: string
  releaseDate: string
  releaseNotes: string
  mandatory: boolean
  hasDelta: boolean
  deltaSize?: number
  fullSize?: number
}

export interface DownloadProgress {
  total: number
  delta: number
  transferred: number
  percent: number
  bytesPerSecond: number
}

export interface UpdateStoreState {
  status: UpdateStatus
  availableUpdate: AvailableUpdate | null
  progress: DownloadProgress | null
  error: string | null
  lastChecked: number | null
  dismissed: boolean
}
