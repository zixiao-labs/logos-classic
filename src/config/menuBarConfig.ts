/**
 * 菜单栏配置
 * 声明式定义所有菜单项
 */

export interface MenuItem {
  id: string
  label: string
  shortcut?: string
  commandId?: string
  action?: () => void
  submenu?: MenuItem[]
  separator?: boolean
  when?: () => boolean
}

export interface MenuBarMenu {
  id: string
  label: string
  items: MenuItem[]
}

/**
 * Build a menu-bar configuration using the provided runtime dependencies.
 *
 * Produces an array of top-level menus and their items where each item's command/action and conditional visibility are bound to the provided dependencies.
 *
 * @param deps - Runtime dependencies used to bind commands and determine conditional visibility:
 *  - `commands`: map of command id to handler
 *  - `hasActiveTab`: returns `true` when an active editor/tab exists
 *  - `hasDirtyTabs`: returns `true` when any open tab has unsaved changes
 *  - `isDebugging`: returns `true` when a debug session is active
 * @returns An array of top-level menu definitions (`MenuBarMenu[]`).
 */
export function createMenuBarConfig(deps: {
  commands: Map<string, () => void>
  hasActiveTab: () => boolean
  hasDirtyTabs: () => boolean
  isDebugging: () => boolean
}): MenuBarMenu[] {
  const cmd = (id: string) => deps.commands.get(id)

  return [
    {
      id: 'file',
      label: '文件',
      items: [
        { id: 'file.newFile', label: '新建文件', shortcut: 'Cmd+N', commandId: 'file.newFile', action: cmd('file.newFile') },
        { id: 'file.openFolder', label: '打开文件夹...', shortcut: 'Cmd+O', commandId: 'file.openFolder', action: cmd('file.openFolder') },
        { id: 'workspace.addFolder', label: '添加文件夹到工作区...', commandId: 'workspace.addFolder', action: cmd('workspace.addFolder') },
        { id: 'workspace.saveAs', label: '另存为工作区...', commandId: 'workspace.saveAs', action: cmd('workspace.saveAs') },
        { id: 'sep1', label: '', separator: true },
        { id: 'file.save', label: '保存', shortcut: 'Cmd+S', commandId: 'file.save', action: cmd('file.save'), when: deps.hasActiveTab },
        { id: 'file.saveAll', label: '全部保存', shortcut: 'Cmd+Shift+S', commandId: 'file.saveAll', action: cmd('file.saveAll'), when: deps.hasDirtyTabs },
        { id: 'sep2', label: '', separator: true },
        { id: 'file.closeTab', label: '关闭标签页', shortcut: 'Cmd+W', commandId: 'file.closeTab', action: cmd('file.closeTab'), when: deps.hasActiveTab },
        { id: 'file.closeAllTabs', label: '关闭所有标签页', shortcut: 'Cmd+K Cmd+W', commandId: 'file.closeAllTabs', action: cmd('file.closeAllTabs') },
        { id: 'sep3', label: '', separator: true },
        { id: 'view.openSettings', label: '设置', shortcut: 'Cmd+,', commandId: 'view.openSettings', action: cmd('view.openSettings') },
      ]
    },
    {
      id: 'edit',
      label: '编辑',
      items: [
        { id: 'edit.undo', label: '撤销', shortcut: 'Cmd+Z', commandId: 'edit.undo', action: cmd('edit.undo') },
        { id: 'edit.redo', label: '重做', shortcut: 'Cmd+Shift+Z', commandId: 'edit.redo', action: cmd('edit.redo') },
        { id: 'sep1', label: '', separator: true },
        { id: 'edit.cut', label: '剪切', shortcut: 'Cmd+X', commandId: 'edit.cut', action: cmd('edit.cut') },
        { id: 'edit.copy', label: '复制', shortcut: 'Cmd+C', commandId: 'edit.copy', action: cmd('edit.copy') },
        { id: 'edit.paste', label: '粘贴', shortcut: 'Cmd+V', commandId: 'edit.paste', action: cmd('edit.paste') },
        { id: 'sep2', label: '', separator: true },
        { id: 'edit.find', label: '查找', shortcut: 'Cmd+F', commandId: 'edit.find', action: cmd('edit.find') },
        { id: 'edit.replace', label: '替换', shortcut: 'Cmd+H', commandId: 'edit.replace', action: cmd('edit.replace') },
      ]
    },
    {
      id: 'selection',
      label: '选择',
      items: [
        { id: 'selection.selectAll', label: '全选', shortcut: 'Cmd+A', commandId: 'selection.selectAll', action: cmd('selection.selectAll') },
        { id: 'sep1', label: '', separator: true },
        { id: 'selection.expandSelection', label: '展开选区', shortcut: 'Cmd+Shift+→', commandId: 'selection.expandSelection', action: cmd('selection.expandSelection') },
        { id: 'selection.shrinkSelection', label: '缩小选区', shortcut: 'Cmd+Shift+←', commandId: 'selection.shrinkSelection', action: cmd('selection.shrinkSelection') },
      ]
    },
    {
      id: 'view',
      label: '视图',
      items: [
        { id: 'workbench.action.showCommands', label: '命令面板', shortcut: 'Cmd+Shift+P', commandId: 'workbench.action.showCommands', action: cmd('workbench.action.showCommands') },
        { id: 'workbench.action.quickOpen', label: '快速打开', shortcut: 'Cmd+P', commandId: 'workbench.action.quickOpen', action: cmd('workbench.action.quickOpen') },
        { id: 'sep1', label: '', separator: true },
        { id: 'view.toggleSidebar', label: '切换侧边栏', shortcut: 'Cmd+B', commandId: 'view.toggleSidebar', action: cmd('view.toggleSidebar') },
        { id: 'view.toggleTerminal', label: '切换终端', shortcut: 'Ctrl+`', commandId: 'view.toggleTerminal', action: cmd('view.toggleTerminal') },
        { id: 'sep2', label: '', separator: true },
        { id: 'view.toggleTheme', label: '切换深浅色主题', shortcut: 'Cmd+K Cmd+T', commandId: 'view.toggleTheme', action: cmd('view.toggleTheme') },
        { id: 'sep3', label: '', separator: true },
        { id: 'view.zoomIn', label: '放大', shortcut: 'Cmd+=', commandId: 'view.zoomIn', action: cmd('view.zoomIn') },
        { id: 'view.zoomOut', label: '缩小', shortcut: 'Cmd+-', commandId: 'view.zoomOut', action: cmd('view.zoomOut') },
        { id: 'view.resetZoom', label: '重置缩放', shortcut: 'Cmd+0', commandId: 'view.resetZoom', action: cmd('view.resetZoom') },
        { id: 'sep4', label: '', separator: true },
        {
          id: 'view.intelligence',
          label: '智能系统',
          submenu: [
            { id: 'intelligence.reloadIndex', label: '重新加载智能索引', commandId: 'intelligence.reloadIndex', action: cmd('intelligence.reloadIndex') },
            { id: 'intelligence.reloadWithExternalLSP', label: '使用外部语言服务器重新加载', commandId: 'intelligence.reloadWithExternalLSP', action: cmd('intelligence.reloadWithExternalLSP') },
          ]
        },
      ]
    },
    {
      id: 'go',
      label: '转到',
      items: [
        { id: 'workbench.action.quickOpen', label: '转到文件...', shortcut: 'Cmd+P', commandId: 'workbench.action.quickOpen', action: cmd('workbench.action.quickOpen') },
        { id: 'go.goToLine', label: '转到行...', shortcut: 'Ctrl+G', commandId: 'go.goToLine', action: cmd('go.goToLine') },
        { id: 'go.goToSymbol', label: '转到符号...', shortcut: 'Cmd+Shift+O', commandId: 'go.goToSymbol', action: cmd('go.goToSymbol') },
        { id: 'sep1', label: '', separator: true },
        { id: 'view.nextTab', label: '下一个标签页', shortcut: 'Ctrl+Tab', commandId: 'view.nextTab', action: cmd('view.nextTab') },
        { id: 'view.prevTab', label: '上一个标签页', shortcut: 'Ctrl+Shift+Tab', commandId: 'view.prevTab', action: cmd('view.prevTab') },
      ]
    },
    {
      id: 'run',
      label: '运行',
      items: [
        { id: 'run.startDebugging', label: '开始调试', shortcut: 'F5', commandId: 'run.startDebugging', action: cmd('run.startDebugging') },
        { id: 'run.stopDebugging', label: '停止调试', shortcut: 'Shift+F5', commandId: 'run.stopDebugging', action: cmd('run.stopDebugging'), when: deps.isDebugging },
        { id: 'sep1', label: '', separator: true },
        { id: 'run.continue', label: '继续', shortcut: 'F5', commandId: 'run.continue', action: cmd('run.continue'), when: deps.isDebugging },
        { id: 'run.stepOver', label: '单步跳过', shortcut: 'F10', commandId: 'run.stepOver', action: cmd('run.stepOver'), when: deps.isDebugging },
        { id: 'run.stepInto', label: '单步进入', shortcut: 'F11', commandId: 'run.stepInto', action: cmd('run.stepInto'), when: deps.isDebugging },
        { id: 'run.stepOut', label: '单步跳出', shortcut: 'Shift+F11', commandId: 'run.stepOut', action: cmd('run.stepOut'), when: deps.isDebugging },
      ]
    },
    {
      id: 'terminal',
      label: '终端',
      items: [
        { id: 'terminal.new', label: '新建终端', shortcut: 'Ctrl+Shift+`', commandId: 'terminal.new', action: cmd('terminal.new') },
        { id: 'view.toggleTerminal', label: '切换终端面板', shortcut: 'Ctrl+`', commandId: 'view.toggleTerminal', action: cmd('view.toggleTerminal') },
      ]
    },
    {
      id: 'help',
      label: '帮助',
      items: [
        { id: 'help.about', label: '关于 Logos', commandId: 'help.about', action: cmd('help.about') },
        { id: 'help.feedback', label: '发送反馈', commandId: 'help.feedback', action: cmd('help.feedback') },
        { id: 'sep1', label: '', separator: true },
        { id: 'view.openDevOps', label: 'DevOps', shortcut: 'Cmd+Shift+D', commandId: 'view.openDevOps', action: cmd('view.openDevOps') },
      ]
    },
  ]
}
