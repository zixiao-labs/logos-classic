<template>
  <mdui-dialog
    :open="isOpen"
    @closed="handleClose"
    class="debug-help-dialog"
  >
    <span slot="headline">调试帮助</span>

    <div class="help-content">
      <!-- Section 1: 快速入门 -->
      <div class="section">
        <div class="section-header" @click="toggleSection('quickstart')">
          <mdui-icon-chevron-right
            :class="{ rotated: expandedSections.has('quickstart') }"
          ></mdui-icon-chevron-right>
          <span>快速入门</span>
        </div>
        <div v-if="expandedSections.has('quickstart')" class="section-content">
          <ol class="steps">
            <li>
              <strong>创建配置文件</strong>
              <p>在项目根目录下创建 <code>.logos/launch.json</code> 文件，或在调试侧边栏点击「生成配置」自动检测。也可以在配置对话框中手动添加。</p>
            </li>
            <li>
              <strong>设置断点</strong>
              <p>在编辑器中点击行号左侧的空白区域添加断点，或使用 <kbd>F9</kbd> 切换当前行断点。</p>
            </li>
            <li>
              <strong>开始调试</strong>
              <p>选择配置后点击「开始调试」按钮，或按 <kbd>F5</kbd>。程序将在断点处暂停，可查看变量、调用堆栈，单步执行代码。</p>
            </li>
          </ol>
        </div>
      </div>

      <!-- Section 2: launch.json 配置参考 -->
      <div class="section">
        <div class="section-header" @click="toggleSection('config-ref')">
          <mdui-icon-chevron-right
            :class="{ rotated: expandedSections.has('config-ref') }"
          ></mdui-icon-chevron-right>
          <span>launch.json 配置参考</span>
        </div>
        <div v-if="expandedSections.has('config-ref')" class="section-content">
          <table class="ref-table">
            <thead>
              <tr><th>字段</th><th>说明</th></tr>
            </thead>
            <tbody>
              <tr><td><code>type</code></td><td>调试器类型: node, python, go, cppdbg, lldb, chrome</td></tr>
              <tr><td><code>request</code></td><td>launch (启动程序) 或 attach (附加到进程)</td></tr>
              <tr><td><code>name</code></td><td>配置显示名称</td></tr>
              <tr><td><code>program</code></td><td>程序入口文件路径</td></tr>
              <tr><td><code>args</code></td><td>命令行参数数组</td></tr>
              <tr><td><code>cwd</code></td><td>工作目录</td></tr>
              <tr><td><code>console</code></td><td>internalConsole / integratedTerminal / externalTerminal</td></tr>
              <tr><td><code>env</code></td><td>环境变量对象</td></tr>
              <tr><td><code>runtimeExecutable</code></td><td>运行时路径 (如 npm, ts-node)</td></tr>
              <tr><td><code>runtimeArgs</code></td><td>运行时参数 (如 ["run", "dev"])</td></tr>
              <tr><td><code>stopOnEntry</code></td><td>启动后暂停在第一行</td></tr>
              <tr><td><code>sourceMaps</code></td><td>启用源码映射</td></tr>
              <tr><td><code>skipFiles</code></td><td>调试时跳过的文件模式</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Section 3: 语言专属配置 -->
      <div class="section">
        <div class="section-header" @click="toggleSection('language')">
          <mdui-icon-chevron-right
            :class="{ rotated: expandedSections.has('language') }"
          ></mdui-icon-chevron-right>
          <span>语言专属配置</span>
        </div>
        <div v-if="expandedSections.has('language')" class="section-content">
          <div class="lang-block">
            <h4>Node.js</h4>
            <ul>
              <li><code>console</code> — 输出位置: internalConsole / integratedTerminal / externalTerminal</li>
              <li><code>skipFiles</code> — 跳过文件 (如 <code>["&lt;node_internals&gt;/**"]</code>)</li>
              <li><code>runtimeExecutable</code> / <code>runtimeArgs</code> — 使用 npm 脚本: <code>"runtimeExecutable": "npm"</code>, <code>"runtimeArgs": ["run", "dev"]</code></li>
            </ul>
            <pre class="example-json">{
  "type": "node",
  "request": "launch",
  "name": "Node.js 启动",
  "program": "${workspaceFolder}/src/index.js",
  "skipFiles": ["&lt;node_internals&gt;/**"]
}</pre>
          </div>

          <div class="lang-block">
            <h4>Python</h4>
            <ul>
              <li><code>python</code> — 解释器路径 (如 <code>"python3"</code>)</li>
              <li><code>justMyCode</code> — 仅调试用户代码，跳过库代码</li>
            </ul>
            <pre class="example-json">{
  "type": "python",
  "request": "launch",
  "name": "Python 调试",
  "program": "${workspaceFolder}/main.py",
  "justMyCode": true
}</pre>
          </div>

          <div class="lang-block">
            <h4>Go</h4>
            <ul>
              <li><code>mode</code> — auto (自动) / debug (调试) / test (测试) / exec (可执行文件)</li>
              <li><code>buildFlags</code> — 构建参数 (如 <code>"-v -race"</code>)</li>
            </ul>
            <pre class="example-json">{
  "type": "go",
  "request": "launch",
  "name": "Go 调试",
  "program": "${workspaceFolder}",
  "mode": "auto"
}</pre>
          </div>

          <div class="lang-block">
            <h4>C/C++</h4>
            <ul>
              <li><code>MIMode</code> — 调试器: gdb 或 lldb</li>
              <li><code>miDebuggerPath</code> — 调试器可执行文件路径</li>
              <li><code>setupCommands</code> — GDB/LLDB 初始化命令</li>
            </ul>
            <pre class="example-json">{
  "type": "cppdbg",
  "request": "launch",
  "name": "C/C++ 调试",
  "program": "${workspaceFolder}/build/app",
  "MIMode": "gdb",
  "setupCommands": [
    { "text": "-enable-pretty-printing" }
  ]
}</pre>
          </div>

          <div class="lang-block">
            <h4>Chrome</h4>
            <ul>
              <li><code>url</code> — 要调试的网页地址</li>
              <li><code>webRoot</code> — 前端源文件根目录，用于源码映射</li>
            </ul>
            <pre class="example-json">{
  "type": "chrome",
  "request": "launch",
  "name": "Chrome 调试",
  "url": "http://localhost:3000",
  "webRoot": "${workspaceFolder}/src"
}</pre>
          </div>
        </div>
      </div>

      <!-- Section 4: 变量替换 -->
      <div class="section">
        <div class="section-header" @click="toggleSection('variables')">
          <mdui-icon-chevron-right
            :class="{ rotated: expandedSections.has('variables') }"
          ></mdui-icon-chevron-right>
          <span>变量替换</span>
        </div>
        <div v-if="expandedSections.has('variables')" class="section-content">
          <p class="section-desc">配置文件中可使用以下变量，在启动调试时自动替换为实际值：</p>
          <table class="ref-table">
            <thead>
              <tr><th>变量</th><th>说明</th></tr>
            </thead>
            <tbody>
              <tr><td><code>${"${workspaceFolder}"}</code></td><td>工作区根目录路径</td></tr>
              <tr><td><code>${"${file}"}</code></td><td>当前打开文件的完整路径</td></tr>
              <tr><td><code>${"${fileBasename}"}</code></td><td>当前文件名 (含扩展名)</td></tr>
              <tr><td><code>${"${fileBasenameNoExtension}"}</code></td><td>当前文件名 (不含扩展名)</td></tr>
              <tr><td><code>${"${fileDirname}"}</code></td><td>当前文件所在目录</td></tr>
              <tr><td><code>${"${fileExtname}"}</code></td><td>当前文件扩展名</td></tr>
              <tr><td><code>${"${relativeFile}"}</code></td><td>相对于工作区的文件路径</td></tr>
              <tr><td><code>${"${env:VAR_NAME}"}</code></td><td>系统环境变量的值</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Section 5: 运行 vs 调试 -->
      <div class="section">
        <div class="section-header" @click="toggleSection('run-vs-debug')">
          <mdui-icon-chevron-right
            :class="{ rotated: expandedSections.has('run-vs-debug') }"
          ></mdui-icon-chevron-right>
          <span>运行 vs 调试</span>
        </div>
        <div v-if="expandedSections.has('run-vs-debug')" class="section-content">
          <div class="comparison">
            <div class="comparison-card">
              <h4>
                <mdui-icon-play-arrow></mdui-icon-play-arrow>
                运行
              </h4>
              <p>在新的终端标签页中执行程序，不附加调试器。适用于快速运行和测试输出。</p>
              <ul>
                <li>程序在集成终端中运行</li>
                <li>支持标准输入/输出交互</li>
                <li>不支持断点和单步调试</li>
              </ul>
            </div>
            <div class="comparison-card">
              <h4>
                <mdui-icon-bug-report></mdui-icon-bug-report>
                调试
              </h4>
              <p>通过 DAP (Debug Adapter Protocol) 启动调试会话，完整调试功能。</p>
              <ul>
                <li>断点 — 在指定行暂停执行</li>
                <li>变量查看 — 检查局部/全局变量值</li>
                <li>单步执行 — 逐行 (F10)、进入 (F11)、跳出 (Shift+F11)</li>
                <li>监视表达式 — 实时监控表达式值</li>
                <li>调试控制台 — 在暂停时执行表达式 (REPL)</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>

    <mdui-button slot="action" variant="filled" @click="handleClose">
      关闭
    </mdui-button>
  </mdui-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import '@mdui/icons/chevron-right.js'
import '@mdui/icons/play-arrow.js'
import '@mdui/icons/bug-report.js'

const isOpen = ref(false)
const expandedSections = ref<Set<string>>(new Set(['quickstart']))

function toggleSection(section: string) {
  if (expandedSections.value.has(section)) {
    expandedSections.value.delete(section)
  } else {
    expandedSections.value.add(section)
  }
}

function open() {
  isOpen.value = true
}

function handleClose() {
  isOpen.value = false
}

defineExpose({ open })
</script>

<style scoped>
.debug-help-dialog {
  --mdui-dialog-max-width: 680px;
  --mdui-dialog-min-width: 500px;
}

.help-content {
  max-height: 500px;
  overflow-y: auto;
}

.section {
  border-bottom: 1px solid var(--mdui-color-outline-variant);
}

.section:last-child {
  border-bottom: none;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 8px;
  cursor: pointer;
  user-select: none;
  font-size: 14px;
  font-weight: 500;
  color: var(--mdui-color-on-surface);
}

.section-header:hover {
  background: var(--mdui-color-surface-container-high);
  border-radius: 8px;
}

.section-header mdui-icon-chevron-right {
  font-size: 20px;
  transition: transform 0.2s;
  color: var(--mdui-color-on-surface-variant);
}

.section-header mdui-icon-chevron-right.rotated {
  transform: rotate(90deg);
}

.section-content {
  padding: 0 8px 16px 32px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--mdui-color-on-surface-variant);
}

.section-desc {
  margin: 0 0 12px 0;
}

.steps {
  padding-left: 20px;
  margin: 0;
}

.steps li {
  margin-bottom: 12px;
}

.steps li strong {
  color: var(--mdui-color-on-surface);
}

.steps li p {
  margin: 4px 0 0 0;
}

code {
  padding: 1px 6px;
  background: var(--mdui-color-surface-container-highest);
  border-radius: 4px;
  font-size: 12px;
  font-family: 'JetBrains Mono', monospace;
}

kbd {
  padding: 2px 6px;
  background: var(--mdui-color-surface-container-high);
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 4px;
  font-size: 11px;
  font-family: inherit;
}

.ref-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.ref-table th {
  text-align: left;
  padding: 6px 8px;
  background: var(--mdui-color-surface-container);
  color: var(--mdui-color-on-surface);
  font-weight: 500;
  border-bottom: 1px solid var(--mdui-color-outline-variant);
}

.ref-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--mdui-color-outline-variant);
  vertical-align: top;
}

.ref-table tr:last-child td {
  border-bottom: none;
}

.lang-block {
  margin-bottom: 16px;
}

.lang-block h4 {
  margin: 0 0 8px 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--mdui-color-on-surface);
}

.lang-block ul {
  padding-left: 20px;
  margin: 0 0 8px 0;
}

.lang-block li {
  margin-bottom: 4px;
}

.example-json {
  padding: 8px 12px;
  background: var(--mdui-color-surface-container);
  border-radius: 8px;
  font-size: 11px;
  font-family: 'JetBrains Mono', monospace;
  overflow-x: auto;
  line-height: 1.5;
  margin: 0;
}

.comparison {
  display: flex;
  gap: 12px;
}

.comparison-card {
  flex: 1;
  padding: 12px;
  border: 1px solid var(--mdui-color-outline-variant);
  border-radius: 8px;
}

.comparison-card h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px 0;
  font-size: 14px;
  color: var(--mdui-color-on-surface);
}

.comparison-card h4 mdui-icon-play-arrow,
.comparison-card h4 mdui-icon-bug-report {
  font-size: 20px;
  color: var(--mdui-color-primary);
}

.comparison-card p {
  margin: 0 0 8px 0;
}

.comparison-card ul {
  padding-left: 20px;
  margin: 0;
}

.comparison-card li {
  margin-bottom: 4px;
}
</style>
