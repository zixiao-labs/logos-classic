/**
 * 多工作区类型定义
 */

/** 工作区文件夹 */
export interface WorkspaceFolder {
  /** 文件夹绝对路径 */
  path: string
  /** 自定义显示名称 */
  name?: string
}

/** 工作区文件格式 (.logos-workspace.json) */
export interface WorkspaceFile {
  /** 工作区文件夹列表 */
  folders: WorkspaceFolder[]
  /** 工作区级别设置 */
  settings: Record<string, unknown>
}

/** 工作区 Store 状态 */
export interface WorkspaceState {
  /** 工作区文件路径（null 表示单文件夹模式） */
  workspaceFilePath: string | null
  /** 所有工作区文件夹 */
  folders: WorkspaceFolder[]
  /** 工作区级别设置 */
  settings: Record<string, unknown>
}
