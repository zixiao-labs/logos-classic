import { app, Menu, BrowserWindow, type MenuItemConstructorOptions } from 'electron'

/**
 * 通过命令 ID 调度到渲染进程，由 src/config/commands.ts 中的命令定义负责执行。
 */
function dispatch(window: BrowserWindow | null, commandId: string) {
  window?.webContents.send('menu:command', commandId)
}

function cmd(
  window: BrowserWindow | null,
  label: string,
  commandId: string,
  accelerator?: string
): MenuItemConstructorOptions {
  return {
    label,
    accelerator,
    click: () => dispatch(window, commandId)
  }
}

/**
 * 构建并应用原生应用菜单。该菜单镜像了渲染进程命令面板中的命令，菜单项通过
 * `menu:command` IPC 事件携带命令 ID，由渲染进程通过 commandMap 调用。
 */
export function buildAppMenu(window: BrowserWindow | null): void {
  const isMac = process.platform === 'darwin'

  const fileMenu: MenuItemConstructorOptions = {
    label: '文件',
    submenu: [
      cmd(window, '新建文件', 'file.newFile', 'CmdOrCtrl+N'),
      cmd(window, '打开文件夹...', 'file.openFolder', 'CmdOrCtrl+O'),
      cmd(window, '添加文件夹到工作区...', 'workspace.addFolder'),
      cmd(window, '另存为工作区...', 'workspace.saveAs'),
      { type: 'separator' },
      cmd(window, '保存', 'file.save', 'CmdOrCtrl+S'),
      cmd(window, '全部保存', 'file.saveAll', 'CmdOrCtrl+Shift+S'),
      { type: 'separator' },
      cmd(window, '关闭标签页', 'file.closeTab', 'CmdOrCtrl+W'),
      cmd(window, '关闭所有标签页', 'file.closeAllTabs'),
      { type: 'separator' },
      cmd(window, '设置', 'view.openSettings', 'CmdOrCtrl+,'),
      ...(isMac
        ? []
        : ([{ type: 'separator' }, { role: 'quit', label: '退出' }] as MenuItemConstructorOptions[]))
    ]
  }

  const editMenu: MenuItemConstructorOptions = {
    label: '编辑',
    submenu: [
      cmd(window, '撤销', 'edit.undo', 'CmdOrCtrl+Z'),
      cmd(window, '重做', 'edit.redo', 'CmdOrCtrl+Shift+Z'),
      { type: 'separator' },
      cmd(window, '剪切', 'edit.cut', 'CmdOrCtrl+X'),
      cmd(window, '复制', 'edit.copy', 'CmdOrCtrl+C'),
      cmd(window, '粘贴', 'edit.paste', 'CmdOrCtrl+V'),
      { type: 'separator' },
      cmd(window, '查找', 'edit.find', 'CmdOrCtrl+F'),
      cmd(window, '替换', 'edit.replace', 'CmdOrCtrl+H')
    ]
  }

  const selectionMenu: MenuItemConstructorOptions = {
    label: '选择',
    submenu: [
      cmd(window, '全选', 'selection.selectAll', 'CmdOrCtrl+A'),
      { type: 'separator' },
      cmd(window, '展开选区', 'selection.expandSelection', 'CmdOrCtrl+Shift+Right'),
      cmd(window, '缩小选区', 'selection.shrinkSelection', 'CmdOrCtrl+Shift+Left')
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: '视图',
    submenu: [
      cmd(window, '命令面板', 'workbench.action.showCommands', 'CmdOrCtrl+Shift+P'),
      cmd(window, '快速打开', 'workbench.action.quickOpen', 'CmdOrCtrl+P'),
      { type: 'separator' },
      cmd(window, '切换侧边栏', 'view.toggleSidebar', 'CmdOrCtrl+B'),
      cmd(window, '切换终端', 'view.toggleTerminal', 'Ctrl+`'),
      { type: 'separator' },
      cmd(window, '切换深浅色主题', 'view.toggleTheme'),
      { type: 'separator' },
      cmd(window, '放大', 'view.zoomIn', 'CmdOrCtrl+='),
      cmd(window, '缩小', 'view.zoomOut', 'CmdOrCtrl+-'),
      cmd(window, '重置缩放', 'view.resetZoom', 'CmdOrCtrl+0'),
      { type: 'separator' },
      {
        label: '智能系统',
        submenu: [
          cmd(window, '重新加载智能索引', 'intelligence.reloadIndex'),
          cmd(window, '使用外部语言服务器重新加载', 'intelligence.reloadWithExternalLSP')
        ]
      },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '切换全屏' },
      { role: 'toggleDevTools', label: '开发者工具' }
    ]
  }

  const goMenu: MenuItemConstructorOptions = {
    label: '转到',
    submenu: [
      cmd(window, '转到文件...', 'workbench.action.quickOpen', 'CmdOrCtrl+P'),
      cmd(window, '转到行...', 'go.goToLine', 'Ctrl+G'),
      cmd(window, '转到符号...', 'go.goToSymbol', 'CmdOrCtrl+Shift+O'),
      { type: 'separator' },
      cmd(window, '下一个标签页', 'view.nextTab', 'Ctrl+Tab'),
      cmd(window, '上一个标签页', 'view.prevTab', 'Ctrl+Shift+Tab')
    ]
  }

  const runMenu: MenuItemConstructorOptions = {
    label: '运行',
    submenu: [
      cmd(window, '开始调试', 'run.startDebugging', 'F5'),
      cmd(window, '停止调试', 'run.stopDebugging', 'Shift+F5'),
      { type: 'separator' },
      cmd(window, '继续', 'run.continue', 'F5'),
      cmd(window, '单步跳过', 'run.stepOver', 'F10'),
      cmd(window, '单步进入', 'run.stepInto', 'F11'),
      cmd(window, '单步跳出', 'run.stepOut', 'Shift+F11')
    ]
  }

  const terminalMenu: MenuItemConstructorOptions = {
    label: '终端',
    submenu: [
      cmd(window, '新建终端', 'terminal.new', 'Ctrl+Shift+`'),
      cmd(window, '切换终端面板', 'view.toggleTerminal', 'Ctrl+`')
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    label: '帮助',
    submenu: [
      cmd(window, '关于 Logos', 'help.about'),
      cmd(window, '发送反馈', 'help.feedback'),
      { type: 'separator' },
      cmd(window, 'DevOps', 'view.openDevOps', 'CmdOrCtrl+Shift+D')
    ]
  }

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about', label: '关于 Logos' },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 Logos' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 Logos' }
      ]
    })
  }

  template.push(
    fileMenu,
    editMenu,
    selectionMenu,
    viewMenu,
    goMenu,
    runMenu,
    terminalMenu,
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        ...(isMac
          ? ([
              { type: 'separator' },
              { role: 'front', label: '前置全部窗口' }
            ] as MenuItemConstructorOptions[])
          : ([{ role: 'close', label: '关闭' }] as MenuItemConstructorOptions[]))
      ]
    },
    helpMenu
  )

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
