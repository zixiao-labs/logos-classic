# Logos IDE 空间计算开发支持 - 实施指南

> 本文档详细描述在 Logos IDE 中实现空间计算（Spatial Computing）开发支持的完整技术方案。涵盖语法高亮、智能补全、空间预览面板、visionOS 构建集成及热重载桥接等核心功能。

---

## 1. 概述

### 1.1 Logos IDE 在空间计算生态中的定位

Logos IDE 作为基于 Electron 40 + Vue 3 的桌面 IDE，具备 Monaco Editor、集成终端（xterm.js + node-pty）、MDUI Material Design 组件库以及 Rust 语言分析守护进程（logos-lang），天然适合作为空间计算开发的核心工具。通过扩展现有架构，Logos 可以成为 `<script setup spatial>` 开发范式的首选 IDE。

### 1.2 三大核心职责

| 职责 | 描述 | 关联模块 |
|------|------|----------|
| **语法支持** | 识别 `<script setup spatial>`、空间模板元素、空间指令及样式属性 | Monaco Monarch 语法定义、Rust 守护进程 |
| **空间预览** | 实时预览空间组件的布局与层次结构 | 新建 SpatialPreview 面板组件 |
| **构建集成** | 与 xcodebuild 集成，支持 visionOS 模拟器构建与运行 | 主进程构建服务、底部面板扩展 |

### 1.3 现有架构参考

```
electron/main.ts            → Electron 主进程入口
electron/preload.ts          → IPC 桥接（window.electronAPI）
src/                         → Vue 3 渲染进程（Pinia 状态管理）
logos-lang/                  → Rust 语言分析守护进程
electron/extension-host/     → VS Code 扩展宿主
```

---

## 2. 语法高亮与语言支持

### 2.1 Monaco Editor 语法扩展

**目标文件**: `src/services/monaco/languageConfig.ts`

当前 Monarch 语法定义已支持 Vue SFC 的 `<template>`、`<script>`（含 `setup`、`lang="ts"`）、`<style>` 区块。需要扩展以识别 `spatial` 属性和空间专用元素。

#### 2.1.1 扩展 script 区块的 spatial 属性识别

在 `languageConfig.ts` 的 `tokenizer.root` 规则中，在现有 script 规则之前插入空间变体：

```typescript
// 文件: src/services/monaco/languageConfig.ts
// 位置: tokenizer.root 数组，在现有 script 规则之前

// === Spatial Vue script 区块 ===
// <script setup spatial lang="ts">
[/(<)(script)(\s+setup)(\s+spatial)(\s+lang=)("ts"|'ts'|"typescript"|'typescript')/,
  ['delimiter.html', 'tag.html', 'attribute.name', 'attribute.name.spatial',
   'attribute.name', { token: 'attribute.value', next: '@tsScript' }]],
// <script setup spatial>
[/(<)(script)(\s+setup)(\s+spatial)/,
  ['delimiter.html', 'tag.html', 'attribute.name',
   { token: 'attribute.name.spatial', next: '@scriptTag' }]],

// === Spatial template 区块 ===
[/(<)(template)(\s+spatial)/,
  ['delimiter.html', 'tag.html',
   { token: 'attribute.name.spatial', next: '@templateTag' }]],

// === Spatial style 区块 ===
[/(<)(style)(\s+spatial)/,
  ['delimiter.html', 'tag.html',
   { token: 'attribute.name.spatial', next: '@styleTag' }]],
```

#### 2.1.2 空间元素 token 类型

在 `tokenizer.htmlTag` 规则中添加空间元素识别：

```typescript
// 文件: src/services/monaco/languageConfig.ts
// 位置: htmlTag tokenizer 规则

htmlTag: [
  [/>/, { token: 'delimiter.html', next: '@pop' }],
  [/\/>/, { token: 'delimiter.html', next: '@pop' }],

  // === 新增：空间元素专用标签高亮 ===
  [/(?:spatial-window|spatial-volume|spatial-ornament|spatial-portal)/, 'tag.html.spatial'],
  [/(?:v-stack|h-stack|z-stack|depth-stack|tab-view|navigation-stack)/, 'tag.html.spatial.layout'],
  [/(?:glass-panel|reality-view|immersive-space|window-group)/, 'tag.html.spatial.container'],
  [/(?:model-3d|spatial-text|spatial-image|spatial-video)/, 'tag.html.spatial.media'],

  // === 新增：空间指令高亮 ===
  [/v-spatial-[\w\-]+/, 'attribute.name.spatial.directive'],

  // 现有 Vue 指令规则
  [/v-[\w\-:]+/, 'attribute.name.vue'],
  [/@[\w\-:]+/, 'attribute.name.vue'],
  [/:[\w\-]+/, 'attribute.name.vue'],
  [/#[\w\-]+/, 'attribute.name.vue'],
  [/[\w\-:]+/, 'attribute.name'],
  [/=/, 'delimiter'],
  [/"[^"]*"/, 'attribute.value'],
  [/'[^']*'/, 'attribute.value']
],
```

#### 2.1.3 空间样式属性高亮

在 `tokenizer.css` 和 `tokenizer.scss` 规则中增加空间 CSS 属性的识别：

```typescript
// 文件: src/services/monaco/languageConfig.ts
// 位置: css tokenizer 规则，在 <\/style> 规则之后

css: [
  [/<\/style>/, { token: 'tag.html', next: '@pop' }],
  // === 新增：空间 CSS 属性 ===
  [/(?:glass-background|glass-material|depth|corner-radius|hover-effect|spatial-padding|spatial-margin|z-offset|immersion-style|window-style|ornament-anchor|parallax-depth)(?=\s*:)/, 'attribute.name.spatial.css'],
  // 现有规则保持不变
  [/[\w\-]+(?=:)/, 'attribute.name'],
  // ...
],
```

#### 2.1.4 注册自定义 Token 颜色主题

新建文件 `src/services/monaco/spatialTokenTheme.ts`：

```typescript
// 文件: src/services/monaco/spatialTokenTheme.ts

import * as monaco from 'monaco-editor'

/** 空间计算 token 的自定义主题规则 */
export const spatialTokenRules: monaco.editor.ITokenThemeRule[] = [
  // spatial 属性关键字 - 使用醒目的紫色调
  { token: 'attribute.name.spatial', foreground: 'C792EA', fontStyle: 'bold' },

  // 空间元素标签
  { token: 'tag.html.spatial', foreground: 'C792EA' },
  { token: 'tag.html.spatial.layout', foreground: 'BB80B3' },
  { token: 'tag.html.spatial.container', foreground: 'D4BFDB' },
  { token: 'tag.html.spatial.media', foreground: 'E1BEE7' },

  // 空间指令
  { token: 'attribute.name.spatial.directive', foreground: 'CE93D8' },

  // 空间 CSS 属性
  { token: 'attribute.name.spatial.css', foreground: 'AB47BC' },
]

/**
 * 将空间 token 规则注入到当前编辑器主题
 * 在 initializeMonacoLanguages() 中调用
 */
export function applySpatialTokenTheme(): void {
  // 扩展默认深色主题
  monaco.editor.defineTheme('logos-dark-spatial', {
    base: 'vs-dark',
    inherit: true,
    rules: spatialTokenRules,
    colors: {}
  })
}
```

在 `languageConfig.ts` 的 `initializeMonacoLanguages()` 中调用：

```typescript
// 文件: src/services/monaco/languageConfig.ts

import { applySpatialTokenTheme } from './spatialTokenTheme'

export function initializeMonacoLanguages(): void {
  registerVueLanguage()
  ensureReactLanguagesRegistered()
  applySpatialTokenTheme()  // 新增
  console.log('[Monaco] 自定义语言支持已初始化 (Vue, JSX, TSX, Spatial)')
}
```

### 2.2 智能补全

**新建文件**: `src/services/monaco/spatialCompletionProvider.ts`

#### 2.2.1 空间元素自动补全

```typescript
// 文件: src/services/monaco/spatialCompletionProvider.ts

import * as monaco from 'monaco-editor'

/** 空间元素定义 */
interface SpatialElementDef {
  label: string
  insertText: string
  detail: string
  documentation: string
  requiredAttrs?: string[]
}

/** 空间窗口与容器元素 */
const SPATIAL_ELEMENTS: SpatialElementDef[] = [
  {
    label: 'spatial-window',
    insertText: '<spatial-window\n  title="${1:Window Title}"\n  :default-size="{ width: ${2:800}, height: ${3:600}, depth: ${4:0} }"\n  :style="{ glass-background: \'regular\' }"\n>\n  $0\n</spatial-window>',
    detail: '空间窗口容器',
    documentation: '定义一个 visionOS 空间窗口。支持 glass-background、depth 等空间属性。',
    requiredAttrs: ['title']
  },
  {
    label: 'spatial-volume',
    insertText: '<spatial-volume\n  :size="{ width: ${1:1}, height: ${2:1}, depth: ${3:1} }"\n>\n  $0\n</spatial-volume>',
    detail: '3D 体积容器',
    documentation: '定义一个三维体积空间，用于放置 3D 内容。单位为米。'
  },
  {
    label: 'spatial-ornament',
    insertText: '<spatial-ornament\n  anchor="${1:bottom}"\n  :offset="{ x: ${2:0}, y: ${3:-20} }"\n>\n  $0\n</spatial-ornament>',
    detail: '窗口装饰附件',
    documentation: '附着在空间窗口边缘的 UI 装饰元素（类似 visionOS ornament）。'
  },
  {
    label: 'spatial-portal',
    insertText: '<spatial-portal\n  :target-scene="\'${1:sceneName}\'"\n  :crossing-style="\'${2:automatic}\'"\n>\n  $0\n</spatial-portal>',
    detail: '空间传送门',
    documentation: '连接不同沉浸式空间场景的传送门。'
  },
  {
    label: 'immersive-space',
    insertText: '<immersive-space\n  id="${1:mainSpace}"\n  :style="\'${2:mixed}\'"\n>\n  $0\n</immersive-space>',
    detail: '沉浸式空间',
    documentation: '全沉浸式空间场景，支持 mixed / full / progressive 样式。'
  },
  {
    label: 'reality-view',
    insertText: '<reality-view\n  :scene="${1:sceneRef}"\n  :camera-controls="${2:true}"\n/>\n',
    detail: 'RealityKit 视图',
    documentation: '嵌入 RealityKit 3D 场景渲染视图。'
  },
]

/** 空间布局元素 */
const SPATIAL_LAYOUT_ELEMENTS: SpatialElementDef[] = [
  {
    label: 'v-stack',
    insertText: '<v-stack :spacing="${1:8}">\n  $0\n</v-stack>',
    detail: '垂直堆叠布局',
    documentation: '垂直方向的堆叠布局容器（对应 SwiftUI VStack）。'
  },
  {
    label: 'h-stack',
    insertText: '<h-stack :spacing="${1:8}">\n  $0\n</h-stack>',
    detail: '水平堆叠布局',
    documentation: '水平方向的堆叠布局容器（对应 SwiftUI HStack）。'
  },
  {
    label: 'z-stack',
    insertText: '<z-stack>\n  $0\n</z-stack>',
    detail: '层叠布局',
    documentation: 'Z 轴方向的层叠布局容器（对应 SwiftUI ZStack）。'
  },
  {
    label: 'depth-stack',
    insertText: '<depth-stack :spacing="${1:20}">\n  $0\n</depth-stack>',
    detail: '深度堆叠布局',
    documentation: '沿深度方向排列子元素的布局容器（visionOS 独有）。'
  },
  {
    label: 'tab-view',
    insertText: '<tab-view v-model="${1:activeTab}">\n  $0\n</tab-view>',
    detail: '标签页视图',
    documentation: '空间标签页视图容器，在空间中以侧边栏形态呈现。'
  },
  {
    label: 'navigation-stack',
    insertText: '<navigation-stack>\n  $0\n</navigation-stack>',
    detail: '导航堆栈',
    documentation: '空间导航堆栈，支持深度方向的页面推入/弹出动画。'
  },
]

/** 空间媒体元素 */
const SPATIAL_MEDIA_ELEMENTS: SpatialElementDef[] = [
  {
    label: 'model-3d',
    insertText: '<model-3d\n  src="${1:./model.usdz}"\n  :scale="${2:1}"\n  :allow-rotation="${3:true}"\n/>\n',
    detail: '3D 模型',
    documentation: '加载和显示 USDZ / glTF 3D 模型。'
  },
  {
    label: 'spatial-text',
    insertText: '<spatial-text\n  :depth="${1:2}"\n  :extrusion="${2:0.5}"\n>\n  ${3:文本内容}\n</spatial-text>',
    detail: '空间文字',
    documentation: '具有深度和挤出效果的 3D 文字元素。'
  },
  {
    label: 'spatial-video',
    insertText: '<spatial-video\n  src="${1:./video.mov}"\n  :spatial-audio="${2:true}"\n  :viewing-mode="\'${3:panoramic}\'"\n/>\n',
    detail: '空间视频',
    documentation: '支持空间音频和全景模式的视频播放器。'
  },
]

/** 所有空间元素合集 */
const ALL_SPATIAL_ELEMENTS = [
  ...SPATIAL_ELEMENTS,
  ...SPATIAL_LAYOUT_ELEMENTS,
  ...SPATIAL_MEDIA_ELEMENTS,
]

/** 空间指令 */
const SPATIAL_DIRECTIVES = [
  {
    label: 'v-spatial-drag',
    insertText: 'v-spatial-drag="${1:dragOptions}"',
    detail: '空间拖拽指令',
    documentation: '使元素支持空间拖拽交互。可配置约束轴、吸附点等。\n\n```html\n<spatial-window v-spatial-drag="{ axis: \'xy\', snap: true }">\n```'
  },
  {
    label: 'v-spatial-rotate',
    insertText: 'v-spatial-rotate="${1:rotateOptions}"',
    detail: '空间旋转指令',
    documentation: '使元素支持空间旋转手势。\n\n```html\n<model-3d v-spatial-rotate="{ sensitivity: 0.5 }" />\n```'
  },
  {
    label: 'v-spatial-scale',
    insertText: 'v-spatial-scale="${1:scaleOptions}"',
    detail: '空间缩放指令',
    documentation: '使元素支持捏合缩放手势。\n\n```html\n<spatial-volume v-spatial-scale="{ min: 0.5, max: 3.0 }">\n```'
  },
  {
    label: 'v-spatial-look',
    insertText: 'v-spatial-look="${1:lookHandler}"',
    detail: '注视交互指令',
    documentation: '响应用户的眼球注视（eye gaze）交互。\n\n```html\n<button v-spatial-look="onGazeFocus">注视我</button>\n```'
  },
  {
    label: 'v-spatial-hover',
    insertText: 'v-spatial-hover="${1:hoverHandler}"',
    detail: '空间悬停指令',
    documentation: '响应空间中的手部悬停交互（区别于传统鼠标 hover）。'
  },
  {
    label: 'v-spatial-tap',
    insertText: 'v-spatial-tap="${1:tapHandler}"',
    detail: '空间点击指令',
    documentation: '响应空间中的手部点击（indirect pinch）交互。'
  },
]

/** 空间样式属性 */
const SPATIAL_CSS_PROPERTIES = [
  { label: 'glass-background', insertText: 'glass-background: ${1:regular};', detail: '毛玻璃背景材质', documentation: '值：regular | thick | thin | ultra-thin | chromeMaterial' },
  { label: 'glass-material', insertText: 'glass-material: ${1:regular};', detail: '玻璃材质类型', documentation: '值：regular | thick | thin | ultra-thin' },
  { label: 'depth', insertText: 'depth: ${1:0}px;', detail: 'Z 轴深度偏移', documentation: '元素在 Z 轴的深度偏移量（像素或 pt）。正值向用户靠近。' },
  { label: 'z-offset', insertText: 'z-offset: ${1:0};', detail: 'Z 轴层叠偏移', documentation: '元素在 depth-stack 中的层叠偏移。' },
  { label: 'corner-radius', insertText: 'corner-radius: ${1:16}px;', detail: '圆角半径', documentation: '空间窗口和面板的圆角半径。在 visionOS 中使用连续圆角（continuous corner）。' },
  { label: 'hover-effect', insertText: 'hover-effect: ${1:highlight};', detail: '悬停效果', documentation: '值：highlight | lift | spotlight | none。空间中手部悬停时的视觉反馈。' },
  { label: 'spatial-padding', insertText: 'spatial-padding: ${1:16}px;', detail: '空间内边距', documentation: '三维方向的内边距（x/y/z 三轴）。' },
  { label: 'immersion-style', insertText: 'immersion-style: ${1:mixed};', detail: '沉浸样式', documentation: '值：mixed | full | progressive' },
  { label: 'window-style', insertText: 'window-style: ${1:automatic};', detail: '窗口样式', documentation: '值：automatic | plain | volumetric | hiddenTitleBar' },
  { label: 'ornament-anchor', insertText: 'ornament-anchor: ${1:bottom};', detail: '装饰锚点', documentation: '值：top | bottom | leading | trailing。装饰元素相对于父窗口的锚定位置。' },
  { label: 'parallax-depth', insertText: 'parallax-depth: ${1:10}px;', detail: '视差深度', documentation: '元素的视差深度效果，用于创建微妙的 3D 层次感。' },
]

/** 空间 Composable 导入建议 */
const SPATIAL_COMPOSABLES = [
  { label: 'useSpatialGesture', importPath: '@spatial/composables', detail: '空间手势 composable', documentation: '提供空间拖拽、旋转、缩放等手势的响应式绑定。\n\n```ts\nconst { isDragging, position, rotation } = useSpatialGesture(elementRef)\n```' },
  { label: 'useSpatialScene', importPath: '@spatial/composables', detail: '空间场景 composable', documentation: '管理 RealityKit 场景的加载、实体操作。\n\n```ts\nconst { scene, addEntity, removeEntity } = useSpatialScene()\n```' },
  { label: 'useSpatialAudio', importPath: '@spatial/composables', detail: '空间音频 composable', documentation: '空间音频源的管理，支持 HRTF 定位。\n\n```ts\nconst { playAt, setListenerPosition } = useSpatialAudio()\n```' },
  { label: 'useImmersiveSpace', importPath: '@spatial/composables', detail: '沉浸式空间 composable', documentation: '管理沉浸式空间的打开、关闭和状态。\n\n```ts\nconst { open, close, isPresented } = useImmersiveSpace(\'mySpace\')\n```' },
  { label: 'useHandTracking', importPath: '@spatial/composables', detail: '手部追踪 composable', documentation: '获取手部骨骼关节数据。\n\n```ts\nconst { leftHand, rightHand, isTracking } = useHandTracking()\n```' },
  { label: 'useEyeTracking', importPath: '@spatial/composables', detail: '眼球追踪 composable', documentation: '获取用户注视焦点位置。\n\n```ts\nconst { gazeTarget, isLookingAt } = useEyeTracking()\n```' },
  { label: 'useWorldAnchor', importPath: '@spatial/composables', detail: '世界锚点 composable', documentation: '在真实世界中放置持久锚点。\n\n```ts\nconst { place, remove, anchors } = useWorldAnchor()\n```' },
  { label: 'useSpatialLayout', importPath: '@spatial/composables', detail: '空间布局 composable', documentation: '程序化控制空间元素的布局参数。\n\n```ts\nconst { setDepth, setParallax, arrangeInCircle } = useSpatialLayout()\n```' },
]

/**
 * 注册 Vue 语言的空间计算补全提供者
 * 在 EditorView.vue 的 onMounted 中调用
 */
export function registerSpatialCompletionProvider(): monaco.IDisposable {
  return monaco.languages.registerCompletionItemProvider('vue', {
    triggerCharacters: ['<', ' ', ':', 'v', '-'],

    provideCompletionItems(
      model: monaco.editor.ITextModel,
      position: monaco.Position
    ): monaco.languages.CompletionList {
      const lineContent = model.getLineContent(position.lineNumber)
      const textUntilPosition = lineContent.substring(0, position.column - 1)
      const wordRange = model.getWordUntilPosition(position)
      const range = new monaco.Range(
        position.lineNumber,
        wordRange.startColumn,
        position.lineNumber,
        wordRange.endColumn
      )

      // 检查文件是否包含 spatial 属性
      const fullText = model.getValue()
      const isSpatialFile = /\bspatial\b/.test(fullText.substring(0, 500))

      const suggestions: monaco.languages.CompletionItem[] = []

      // 在 template 中触发元素补全
      if (textUntilPosition.match(/<[\w-]*$/)) {
        for (const elem of ALL_SPATIAL_ELEMENTS) {
          suggestions.push({
            label: elem.label,
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: elem.insertText,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: `[Spatial] ${elem.detail}`,
            documentation: { value: elem.documentation },
            range,
            sortText: isSpatialFile ? '0' + elem.label : '2' + elem.label,
          })
        }
      }

      // 在属性位置触发指令补全
      if (textUntilPosition.match(/\s+v-spatial/)) {
        for (const dir of SPATIAL_DIRECTIVES) {
          suggestions.push({
            label: dir.label,
            kind: monaco.languages.CompletionItemKind.Property,
            insertText: dir.insertText,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: `[Spatial] ${dir.detail}`,
            documentation: { value: dir.documentation },
            range,
          })
        }
      }

      // 在 style 区块中触发样式补全
      if (isInStyleBlock(model, position)) {
        for (const prop of SPATIAL_CSS_PROPERTIES) {
          suggestions.push({
            label: prop.label,
            kind: monaco.languages.CompletionItemKind.Property,
            insertText: prop.insertText,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: `[Spatial] ${prop.detail}`,
            documentation: { value: prop.documentation },
            range,
          })
        }
      }

      // 在 script 区块中触发 composable 导入补全
      if (isInScriptBlock(model, position)) {
        for (const comp of SPATIAL_COMPOSABLES) {
          suggestions.push({
            label: comp.label,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: comp.label,
            detail: `[Spatial] ${comp.detail}`,
            documentation: { value: `\`import { ${comp.label} } from '${comp.importPath}'\`\n\n${comp.documentation}` },
            range,
          })
        }
      }

      return { suggestions }
    }
  })
}

/** 辅助函数：判断光标是否在 <style> 区块内 */
function isInStyleBlock(model: monaco.editor.ITextModel, position: monaco.Position): boolean {
  const text = model.getValue()
  const offset = model.getOffsetAt(position)
  const beforeCursor = text.substring(0, offset)
  const lastStyleOpen = beforeCursor.lastIndexOf('<style')
  const lastStyleClose = beforeCursor.lastIndexOf('</style>')
  return lastStyleOpen > lastStyleClose
}

/** 辅助函数：判断光标是否在 <script> 区块内 */
function isInScriptBlock(model: monaco.editor.ITextModel, position: monaco.Position): boolean {
  const text = model.getValue()
  const offset = model.getOffsetAt(position)
  const beforeCursor = text.substring(0, offset)
  const lastScriptOpen = beforeCursor.lastIndexOf('<script')
  const lastScriptClose = beforeCursor.lastIndexOf('</script>')
  return lastScriptOpen > lastScriptClose
}
```

#### 2.2.2 在 EditorView 中注册补全提供者

```typescript
// 文件: src/views/EditorView.vue
// 在 onMounted 中，editor 创建之后

import { registerSpatialCompletionProvider } from '@/services/monaco/spatialCompletionProvider'

// ... 在 onMounted 中 ...
let spatialCompletionDisposable: monaco.IDisposable | null = null

onMounted(() => {
  // ... 现有 editor 初始化代码 ...
  spatialCompletionDisposable = registerSpatialCompletionProvider()
})

onUnmounted(() => {
  spatialCompletionDisposable?.dispose()
})
```

### 2.3 Rust 守护进程扩展

#### 2.3.1 新增 Vue 语言支持模块

当前 `logos-parser` 支持的语言列表位于 `logos-lang/crates/logos-parser/src/lib.rs` 的 `LanguageId` 枚举中。需要扩展以支持 Vue SFC。

```rust
// 文件: logos-lang/crates/logos-parser/src/lib.rs
// 扩展 LanguageId 枚举

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LanguageId {
    Python,
    Go,
    Rust,
    C,
    Cpp,
    Java,
    JavaScript,
    TypeScript,
    Vue,         // 新增
}

impl LanguageId {
    pub fn from_extension(ext: &str) -> Option<Self> {
        match ext.to_lowercase().as_str() {
            // ... 现有映射 ...
            "vue" => Some(Self::Vue),
            _ => None,
        }
    }
}
```

#### 2.3.2 新增 Vue SFC 解析器

**新建文件**: `logos-lang/crates/logos-parser/src/vue.rs`

```rust
// 文件: logos-lang/crates/logos-parser/src/vue.rs

//! Vue SFC 解析器 - 支持 spatial 属性检测

use logos_core::{Diagnostic, Range, Position};
use crate::ParseError;

/// Vue SFC 区块类型
#[derive(Debug, Clone)]
pub struct VueSfcBlock {
    pub block_type: VueBlockType,
    pub attrs: Vec<VueBlockAttr>,
    pub content_range: Range,
    pub is_spatial: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum VueBlockType {
    Template,
    Script,
    Style,
    Custom(String),
}

#[derive(Debug, Clone)]
pub struct VueBlockAttr {
    pub name: String,
    pub value: Option<String>,
}

/// 解析 Vue SFC 文件，提取区块信息
pub fn parse_vue_sfc(content: &str) -> Result<Vec<VueSfcBlock>, ParseError> {
    let mut blocks = Vec::new();
    // 使用正则或手动扫描提取 <script setup spatial ...>、<template spatial>、<style spatial> 等区块
    // 标记 is_spatial = true 的区块将触发空间语义分析
    // ... 实现略，核心逻辑为正则匹配 <(script|template|style)([^>]*)> 并检查属性
    Ok(blocks)
}

/// 检测 SFC 文件是否包含空间计算区块
pub fn has_spatial_blocks(content: &str) -> bool {
    content.contains("spatial")
        && (content.contains("<script") || content.contains("<template") || content.contains("<style"))
}

/// 验证空间模板元素的合法性
pub fn validate_spatial_template(content: &str) -> Vec<Diagnostic> {
    let mut diagnostics = Vec::new();
    // 验证空间元素嵌套规则：
    // - <spatial-volume> 只能作为 <immersive-space> 的子元素
    // - <spatial-ornament> 只能作为 <spatial-window> 的直接子元素
    // - <reality-view> 不能嵌套在 <v-stack> 等 2D 布局容器中
    // ... 实现
    diagnostics
}
```

#### 2.3.3 扩展守护进程 handler

在 `logos-lang/crates/logos-daemon/src/handlers/completion.rs` 中添加空间补全逻辑：

```rust
// 文件: logos-lang/crates/logos-daemon/src/handlers/completion.rs
// 在 handle_completion 函数中增加 Vue spatial 分支

pub fn handle_completion(state: &State, params: &Value) -> Value {
    let uri = /* 从 params 中提取 */;
    let doc = state.documents.get(&uri);

    // 如果是 .vue 文件且包含 spatial 区块，启用空间补全
    if uri.ends_with(".vue") {
        if let Some(doc) = doc {
            if logos_parser::vue::has_spatial_blocks(&doc.text) {
                // 返回空间元素、指令、composable 的补全项
                // 这里作为 Rust 端的补充，与前端 Monaco 补全形成双层保障
            }
        }
    }

    // ... 现有补全逻辑
}
```

#### 2.3.4 空间语义分析

**新建文件**: `logos-lang/crates/logos-semantic/src/spatial.rs`

```rust
// 文件: logos-lang/crates/logos-semantic/src/spatial.rs

//! 空间 Vue SFC 的语义分析
//! - 检查空间元素的属性合法性
//! - 验证 composable 的使用上下文
//! - 类型检查空间事件处理器签名

use logos_core::{Diagnostic, Severity};

/// 空间元素可接受的属性集合
pub struct SpatialElementSchema {
    pub tag_name: &'static str,
    pub required_attrs: &'static [&'static str],
    pub optional_attrs: &'static [&'static str],
    pub allowed_children: Option<&'static [&'static str]>,
}

/// 内建空间元素的 schema 定义
pub const SPATIAL_SCHEMAS: &[SpatialElementSchema] = &[
    SpatialElementSchema {
        tag_name: "spatial-window",
        required_attrs: &["title"],
        optional_attrs: &["default-size", "style", "resizable", "movable"],
        allowed_children: None, // 接受任意子元素
    },
    SpatialElementSchema {
        tag_name: "spatial-volume",
        required_attrs: &["size"],
        optional_attrs: &["alignment", "content-shape"],
        allowed_children: None,
    },
    // ... 更多元素 schema
];

/// 对空间模板进行语义级别的诊断检查
pub fn check_spatial_semantics(template_content: &str) -> Vec<Diagnostic> {
    let mut diagnostics = Vec::new();
    // 1. 检查必需属性是否缺失
    // 2. 检查属性值的类型是否匹配
    // 3. 检查嵌套规则
    diagnostics
}
```

---

## 3. 空间预览面板

### 3.1 架构设计

空间预览面板提供三种递进的预览方式：

```
                  ┌─────────────────────────────────────────┐
                  │            Logos IDE 编辑区域              │
                  │ ┌──────────────────┐ ┌────────────────┐  │
                  │ │                  │ │  Spatial       │  │
                  │ │  Monaco Editor   │ │  Preview Panel │  │
                  │ │                  │ │                │  │
                  │ │ <script setup    │ │ ┌──────────┐   │  │
                  │ │  spatial         │ │ │ 2D 线框   │   │  │
                  │ │  lang="ts">      │ │ │ 预览      │   │  │
                  │ │                  │ │ │          │   │  │
                  │ │                  │ │ │ [depth   │   │  │
                  │ │                  │ │ │  层级    │   │  │
                  │ │                  │ │ │  指示器] │   │  │
                  │ │                  │ │ └──────────┘   │  │
                  │ └──────────────────┘ └────────────────┘  │
                  │                                           │
                  │ ┌─────────────────────────────────────┐  │
                  │ │  底部面板（终端 / 输出 / 空间构建）     │  │
                  │ └─────────────────────────────────────┘  │
                  └─────────────────────────────────────────┘
```

**预览模式**:

| 模式 | 技术方案 | 优缺点 |
|------|----------|--------|
| **2D 布局预览 + 深度指示** | Canvas 2D / SVG 渲染 | 轻量、启动快；无法展示真正的 3D 效果 |
| **3D 线框预览** | WebGL (Three.js) | 可交互旋转、直观；需要额外依赖 |
| **visionOS 模拟器集成** | Xcode Simulator IPC | 最真实；依赖 macOS + Xcode，启动慢 |

推荐在 Phase 3 实现 2D 预览，Phase 6 实现 3D 线框预览。

### 3.2 实现

#### 3.2.1 Pinia Store

**新建文件**: `src/stores/spatialPreview.ts`

```typescript
// 文件: src/stores/spatialPreview.ts

import { defineStore } from 'pinia'

/** 空间预览模式 */
export type SpatialPreviewMode = '2d-layout' | '3d-wireframe' | 'simulator'

/** 空间元素节点（用于预览树） */
export interface SpatialNode {
  id: string
  tag: string
  attrs: Record<string, unknown>
  depth: number       // Z 轴深度层级
  bounds: {           // 2D 投影边界
    x: number
    y: number
    width: number
    height: number
  }
  children: SpatialNode[]
}

/** 空间预览状态 */
export interface SpatialPreviewState {
  /** 预览面板是否可见 */
  isVisible: boolean
  /** 预览模式 */
  mode: SpatialPreviewMode
  /** 当前预览的文件路径 */
  activeFilePath: string | null
  /** 文件是否包含 spatial 区块 */
  isSpatialFile: boolean
  /** 解析后的空间节点树 */
  nodeTree: SpatialNode | null
  /** 预览面板宽度 */
  panelWidth: number
  /** 是否正在编译预览 */
  isCompiling: boolean
  /** 编译错误信息 */
  compileError: string | null
  /** 选中的节点 ID（用于高亮联动） */
  selectedNodeId: string | null
  /** 3D 相机角度（3D 模式专用） */
  cameraAngle: { pitch: number; yaw: number; distance: number }
  /** visionOS 模拟器连接状态 */
  simulatorStatus: 'disconnected' | 'connecting' | 'connected' | 'error'
}

export const useSpatialPreviewStore = defineStore('spatialPreview', {
  state: (): SpatialPreviewState => ({
    isVisible: false,
    mode: '2d-layout',
    activeFilePath: null,
    isSpatialFile: false,
    nodeTree: null,
    panelWidth: 400,
    isCompiling: false,
    compileError: null,
    selectedNodeId: null,
    cameraAngle: { pitch: 30, yaw: -45, distance: 500 },
    simulatorStatus: 'disconnected',
  }),

  getters: {
    /** 获取当前选中的节点 */
    selectedNode(state): SpatialNode | null {
      if (!state.selectedNodeId || !state.nodeTree) return null
      return findNodeById(state.nodeTree, state.selectedNodeId)
    },

    /** 获取所有深度层级 */
    depthLevels(state): number[] {
      if (!state.nodeTree) return []
      const levels = new Set<number>()
      collectDepths(state.nodeTree, levels)
      return [...levels].sort((a, b) => a - b)
    },

    /** 是否可以使用模拟器模式 */
    canUseSimulator(): boolean {
      // 仅 macOS 且检测到 Xcode 时可用
      return navigator.platform.toLowerCase().includes('mac')
    },
  },

  actions: {
    /** 切换预览面板 */
    togglePanel() {
      this.isVisible = !this.isVisible
    },

    /** 设置预览模式 */
    setMode(mode: SpatialPreviewMode) {
      this.mode = mode
    },

    /** 更新活动文件并检测 spatial 属性 */
    async updateActiveFile(filePath: string, content: string) {
      this.activeFilePath = filePath
      this.isSpatialFile = this.detectSpatial(content)

      if (this.isSpatialFile && this.isVisible) {
        await this.compilePreview(content)
      }
    },

    /** 检测文件是否为空间 SFC */
    detectSpatial(content: string): boolean {
      // 检测 <script setup spatial>、<template spatial>、<style spatial>
      return /\bspatial\b/.test(content.substring(0, 500))
    },

    /** 编译空间预览 */
    async compilePreview(content: string) {
      this.isCompiling = true
      this.compileError = null
      try {
        // 通过 IPC 发送到主进程进行空间模板解析
        const result = await window.electronAPI.spatial.compilePreview(content)
        this.nodeTree = result.nodeTree
      } catch (error) {
        this.compileError = String(error)
        this.nodeTree = null
      } finally {
        this.isCompiling = false
      }
    },

    /** 选中节点（与编辑器联动） */
    selectNode(nodeId: string | null) {
      this.selectedNodeId = nodeId
    },

    /** 设置面板宽度 */
    setPanelWidth(width: number) {
      this.panelWidth = Math.max(250, Math.min(width, 800))
    },

    /** 更新 3D 相机角度 */
    setCameraAngle(angle: Partial<SpatialPreviewState['cameraAngle']>) {
      Object.assign(this.cameraAngle, angle)
    },
  }
})

// ===== 辅助函数 =====

function findNodeById(node: SpatialNode, id: string): SpatialNode | null {
  if (node.id === id) return node
  for (const child of node.children) {
    const found = findNodeById(child, id)
    if (found) return found
  }
  return null
}

function collectDepths(node: SpatialNode, depths: Set<number>) {
  depths.add(node.depth)
  for (const child of node.children) {
    collectDepths(child, depths)
  }
}
```

#### 3.2.2 空间预览 Vue 组件

**新建文件**: `src/components/spatial/SpatialPreview.vue`

```vue
<!-- 文件: src/components/spatial/SpatialPreview.vue -->
<script setup lang="ts">
/**
 * 空间预览面板
 * 当编辑 <script setup spatial> 文件时显示空间布局预览
 */

import { ref, watch, computed, onMounted, onUnmounted } from 'vue'
import { useSpatialPreviewStore, type SpatialNode } from '@/stores/spatialPreview'
import { useEditorStore } from '@/stores/editor'

import '@mdui/icons/view-in-ar.js'
import '@mdui/icons/grid-view.js'
import '@mdui/icons/phone-iphone.js'
import '@mdui/icons/close.js'
import '@mdui/icons/refresh.js'

const spatialStore = useSpatialPreviewStore()
const editorStore = useEditorStore()
const canvasRef = ref<HTMLCanvasElement | null>(null)
let ctx: CanvasRenderingContext2D | null = null
let animationFrameId: number | null = null

// 预览模式标签
const modeTabs = [
  { id: '2d-layout' as const, label: '2D 布局', icon: 'grid-view' },
  { id: '3d-wireframe' as const, label: '3D 线框', icon: 'view-in-ar' },
  { id: 'simulator' as const, label: '模拟器', icon: 'phone-iphone' },
]

// 深度层级颜色映射
const depthColors = [
  'rgba(103, 58, 183, 0.3)',    // 深度 0 - 紫色
  'rgba(33, 150, 243, 0.3)',     // 深度 1 - 蓝色
  'rgba(0, 150, 136, 0.3)',      // 深度 2 - 青色
  'rgba(76, 175, 80, 0.3)',      // 深度 3 - 绿色
  'rgba(255, 152, 0, 0.3)',      // 深度 4 - 橙色
]

const panelStyle = computed(() => ({
  width: `${spatialStore.panelWidth}px`,
}))

/** 渲染 2D 布局预览 */
function render2DLayout() {
  if (!ctx || !canvasRef.value || !spatialStore.nodeTree) return

  const canvas = canvasRef.value
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  // 绘制背景网格
  drawGrid(ctx, canvas.width, canvas.height)

  // 递归绘制空间节点
  renderNode(ctx, spatialStore.nodeTree, 0)
}

/** 递归绘制空间节点 */
function renderNode(ctx: CanvasRenderingContext2D, node: SpatialNode, level: number) {
  const { x, y, width, height } = node.bounds
  const color = depthColors[node.depth % depthColors.length]
  const isSelected = node.id === spatialStore.selectedNodeId

  // 绘制节点矩形
  ctx.fillStyle = color
  ctx.fillRect(x, y, width, height)

  // 深度偏移阴影效果
  if (node.depth > 0) {
    const shadowOffset = node.depth * 4
    ctx.shadowColor = 'rgba(0, 0, 0, 0.2)'
    ctx.shadowOffsetX = shadowOffset
    ctx.shadowOffsetY = shadowOffset
    ctx.shadowBlur = 8
  }

  // 边框
  ctx.strokeStyle = isSelected ? '#C792EA' : 'rgba(255, 255, 255, 0.4)'
  ctx.lineWidth = isSelected ? 2 : 1
  ctx.strokeRect(x, y, width, height)
  ctx.shadowColor = 'transparent'

  // 标签
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
  ctx.font = '11px monospace'
  ctx.fillText(`<${node.tag}>`, x + 4, y + 14)

  // 深度标记
  ctx.fillStyle = '#C792EA'
  ctx.font = '9px monospace'
  ctx.fillText(`z:${node.depth}`, x + width - 30, y + 14)

  // 递归绘制子节点
  for (const child of node.children) {
    renderNode(ctx, child, level + 1)
  }
}

/** 绘制背景网格 */
function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)'
  ctx.lineWidth = 1
  for (let x = 0; x < w; x += 20) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = 0; y < h; y += 20) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
}

/** 处理 canvas 点击以选中节点 */
function handleCanvasClick(event: MouseEvent) {
  if (!spatialStore.nodeTree || !canvasRef.value) return
  const rect = canvasRef.value.getBoundingClientRect()
  const x = event.clientX - rect.left
  const y = event.clientY - rect.top
  const hit = hitTestNode(spatialStore.nodeTree, x, y)
  spatialStore.selectNode(hit?.id ?? null)
}

/** 命中测试 */
function hitTestNode(node: SpatialNode, x: number, y: number): SpatialNode | null {
  // 从最深的子节点开始测试（后绘制的在上层）
  for (let i = node.children.length - 1; i >= 0; i--) {
    const hit = hitTestNode(node.children[i], x, y)
    if (hit) return hit
  }
  const b = node.bounds
  if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) {
    return node
  }
  return null
}

// 监听节点树变化重新渲染
watch(() => spatialStore.nodeTree, () => {
  if (spatialStore.mode === '2d-layout') {
    render2DLayout()
  }
}, { deep: true })

// 监听活动编辑器文件变化
watch(() => editorStore.activeTab, (tab) => {
  if (tab?.path) {
    spatialStore.updateActiveFile(tab.path, tab.content || '')
  }
})

onMounted(() => {
  if (canvasRef.value) {
    ctx = canvasRef.value.getContext('2d')
  }
})

onUnmounted(() => {
  if (animationFrameId) cancelAnimationFrame(animationFrameId)
})
</script>

<template>
  <div
    v-if="spatialStore.isVisible && spatialStore.isSpatialFile"
    class="spatial-preview"
    :style="panelStyle"
  >
    <!-- 头部工具栏 -->
    <div class="spatial-preview__header">
      <span class="spatial-preview__title">
        <mdui-icon-view-in-ar />
        空间预览
      </span>
      <div class="spatial-preview__modes">
        <mdui-button-icon
          v-for="mode in modeTabs"
          :key="mode.id"
          :icon="mode.icon"
          :variant="spatialStore.mode === mode.id ? 'filled' : 'standard'"
          :title="mode.label"
          :disabled="mode.id === 'simulator' && !spatialStore.canUseSimulator"
          @click="spatialStore.setMode(mode.id)"
        />
      </div>
      <mdui-button-icon
        icon="refresh"
        title="刷新预览"
        @click="spatialStore.compilePreview(editorStore.activeTab?.content || '')"
      />
      <mdui-button-icon
        icon="close"
        title="关闭预览"
        @click="spatialStore.togglePanel()"
      />
    </div>

    <!-- 预览内容区 -->
    <div class="spatial-preview__content">
      <!-- 编译中 -->
      <div v-if="spatialStore.isCompiling" class="spatial-preview__loading">
        <mdui-linear-progress />
        <span>正在编译空间布局...</span>
      </div>

      <!-- 编译错误 -->
      <div v-else-if="spatialStore.compileError" class="spatial-preview__error">
        <span>{{ spatialStore.compileError }}</span>
      </div>

      <!-- 2D 布局预览 -->
      <canvas
        v-else-if="spatialStore.mode === '2d-layout'"
        ref="canvasRef"
        class="spatial-preview__canvas"
        @click="handleCanvasClick"
      />

      <!-- 3D 线框预览（Phase 6） -->
      <div v-else-if="spatialStore.mode === '3d-wireframe'" class="spatial-preview__3d">
        <div class="spatial-preview__placeholder">
          3D 线框预览将在 Phase 6 实现
        </div>
      </div>

      <!-- 模拟器集成（需要 macOS + Xcode） -->
      <div v-else-if="spatialStore.mode === 'simulator'" class="spatial-preview__simulator">
        <div class="spatial-preview__placeholder">
          visionOS 模拟器连接状态: {{ spatialStore.simulatorStatus }}
        </div>
      </div>
    </div>

    <!-- 深度图例 -->
    <div class="spatial-preview__legend">
      <span
        v-for="(depth, index) in spatialStore.depthLevels"
        :key="depth"
        class="spatial-preview__legend-item"
      >
        <span
          class="spatial-preview__legend-swatch"
          :style="{ backgroundColor: depthColors[index % depthColors.length] }"
        />
        深度 {{ depth }}
      </span>
    </div>

    <!-- 选中节点信息 -->
    <div v-if="spatialStore.selectedNode" class="spatial-preview__inspector">
      <div class="spatial-preview__inspector-title">
        &lt;{{ spatialStore.selectedNode.tag }}&gt;
      </div>
      <div class="spatial-preview__inspector-props">
        <div v-for="(value, key) in spatialStore.selectedNode.attrs" :key="key">
          <span class="prop-name">{{ key }}:</span>
          <span class="prop-value">{{ value }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.spatial-preview {
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--mdui-color-outline-variant);
  background: var(--mdui-color-surface-container);
  overflow: hidden;
}

.spatial-preview__header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--mdui-color-outline-variant);
  background: var(--mdui-color-surface-container-high);
}

.spatial-preview__title {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--mdui-color-on-surface);
  flex: 1;
}

.spatial-preview__content {
  flex: 1;
  overflow: hidden;
  position: relative;
}

.spatial-preview__canvas {
  width: 100%;
  height: 100%;
  cursor: crosshair;
}

.spatial-preview__loading,
.spatial-preview__error,
.spatial-preview__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  font-size: 12px;
  color: var(--mdui-color-on-surface-variant);
}

.spatial-preview__error {
  color: var(--mdui-color-error);
}

.spatial-preview__legend {
  display: flex;
  gap: 12px;
  padding: 4px 8px;
  border-top: 1px solid var(--mdui-color-outline-variant);
  font-size: 10px;
  color: var(--mdui-color-on-surface-variant);
}

.spatial-preview__legend-item {
  display: flex;
  align-items: center;
  gap: 4px;
}

.spatial-preview__legend-swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.spatial-preview__inspector {
  padding: 8px;
  border-top: 1px solid var(--mdui-color-outline-variant);
  background: var(--mdui-color-surface-container-low);
  font-size: 11px;
  max-height: 120px;
  overflow-y: auto;
}

.spatial-preview__inspector-title {
  font-weight: 600;
  color: #C792EA;
  margin-bottom: 4px;
}

.prop-name {
  color: var(--mdui-color-on-surface-variant);
  margin-right: 4px;
}

.prop-value {
  color: var(--mdui-color-on-surface);
}
</style>
```

#### 3.2.3 组件目录结构

```
src/components/spatial/
  ├── index.ts                      # 导出汇总
  ├── SpatialPreview.vue            # 主预览面板组件
  ├── Spatial2DRenderer.ts          # 2D Canvas 渲染逻辑（从 SpatialPreview 中提取）
  ├── Spatial3DRenderer.ts          # 3D WebGL 渲染逻辑（Phase 6）
  └── SpatialNodeInspector.vue      # 选中节点属性检查器
```

#### 3.2.4 IPC 通道定义

在 `electron/preload.ts` 中添加空间预览相关的 IPC 接口：

```typescript
// 文件: electron/preload.ts
// 在 contextBridge.exposeInMainWorld('electronAPI', { ... }) 中添加

spatial: {
  /** 编译空间 SFC 模板为预览节点树 */
  compilePreview: (content: string) =>
    ipcRenderer.invoke('spatial:compile-preview', content),

  /** 检测项目是否包含空间组件 */
  detectSpatialProject: (rootPath: string) =>
    ipcRenderer.invoke('spatial:detect-project', rootPath),

  /** 启动 visionOS 模拟器 */
  launchSimulator: () =>
    ipcRenderer.invoke('spatial:launch-simulator'),

  /** 获取模拟器状态 */
  getSimulatorStatus: () =>
    ipcRenderer.invoke('spatial:simulator-status'),

  /** 触发空间构建 */
  build: (options: { target: string; configuration: string }) =>
    ipcRenderer.invoke('spatial:build', options),

  /** 监听构建输出 */
  onBuildOutput: (callback: (data: string) => void) => {
    const handler = (_event: unknown, data: string) => callback(data)
    ipcRenderer.on('spatial:build-output', handler)
    return () => ipcRenderer.removeListener('spatial:build-output', handler)
  },

  /** 获取热重载桥接状态 */
  getHotReloadStatus: () =>
    ipcRenderer.invoke('spatial:hot-reload-status'),
},
```

#### 3.2.5 主进程空间预览服务

**新建文件**: `electron/services/spatialPreviewService.ts`

```typescript
// 文件: electron/services/spatialPreviewService.ts

import { ipcMain, BrowserWindow } from 'electron'

/** 空间节点树（简化版） */
interface SpatialNodeTree {
  id: string
  tag: string
  attrs: Record<string, unknown>
  depth: number
  bounds: { x: number; y: number; width: number; height: number }
  children: SpatialNodeTree[]
}

/**
 * 空间预览编译服务
 * 解析空间 Vue SFC 模板，生成预览用的节点树
 */
export class SpatialPreviewService {
  private getMainWindow: () => BrowserWindow | null

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
  }

  /** 注册 IPC handlers */
  registerHandlers(): void {
    ipcMain.handle('spatial:compile-preview', async (_event, content: string) => {
      return this.compilePreview(content)
    })

    ipcMain.handle('spatial:detect-project', async (_event, rootPath: string) => {
      return this.detectSpatialProject(rootPath)
    })
  }

  /** 编译 SFC 模板为预览节点树 */
  private async compilePreview(content: string): Promise<{ nodeTree: SpatialNodeTree | null }> {
    try {
      // 提取 <template> 区块内容
      const templateMatch = content.match(/<template[^>]*>([\s\S]*?)<\/template>/)
      if (!templateMatch) return { nodeTree: null }

      const templateContent = templateMatch[1]
      const nodeTree = this.parseTemplate(templateContent)
      return { nodeTree }
    } catch (error) {
      throw new Error(`空间预览编译失败: ${error}`)
    }
  }

  /** 简易模板解析器（将 HTML-like 模板转为节点树） */
  private parseTemplate(html: string): SpatialNodeTree {
    // 简化实现：使用正则解析空间元素
    // 完整实现应使用 htmlparser2 或对接 Rust 守护进程的解析能力
    const root: SpatialNodeTree = {
      id: 'root',
      tag: 'spatial-window',
      attrs: {},
      depth: 0,
      bounds: { x: 20, y: 20, width: 360, height: 500 },
      children: [],
    }
    // ... 解析逻辑
    return root
  }

  /** 检测项目是否使用空间组件 */
  private async detectSpatialProject(rootPath: string): Promise<boolean> {
    // 扫描 src/ 目录下的 .vue 文件，检测是否包含 spatial 属性
    const fs = await import('fs/promises')
    const path = await import('path')

    try {
      const srcDir = path.join(rootPath, 'src')
      const files = await this.findVueFiles(srcDir)
      for (const file of files.slice(0, 50)) { // 最多检查50个文件
        const content = await fs.readFile(file, 'utf-8')
        if (/\bspatial\b/.test(content.substring(0, 300))) {
          return true
        }
      }
      return false
    } catch {
      return false
    }
  }

  /** 递归查找 .vue 文件 */
  private async findVueFiles(dir: string): Promise<string[]> {
    const fs = await import('fs/promises')
    const path = await import('path')
    const results: string[] = []
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name)
        if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
          results.push(...await this.findVueFiles(fullPath))
        } else if (entry.isFile() && entry.name.endsWith('.vue')) {
          results.push(fullPath)
        }
      }
    } catch {
      // 忽略权限错误
    }
    return results
  }
}
```

在 `electron/main.ts` 中初始化此服务：

```typescript
// 文件: electron/main.ts
// 在应用启动逻辑中

import { SpatialPreviewService } from './services/spatialPreviewService'

// ... 在 app.whenReady() 中 ...
const spatialService = new SpatialPreviewService(() => mainWindow)
spatialService.registerHandlers()
```

---

## 4. 构建集成

### 4.1 空间项目检测

**新建文件**: `src/services/spatial/spatialProjectDetector.ts`

```typescript
// 文件: src/services/spatial/spatialProjectDetector.ts

/**
 * 空间项目检测服务
 * 检测当前打开的项目是否包含空间组件，自动启用相关功能
 */

export class SpatialProjectDetector {
  private _isSpatialProject = false
  private _detectedFiles: string[] = []

  get isSpatialProject(): boolean {
    return this._isSpatialProject
  }

  get detectedFiles(): string[] {
    return this._detectedFiles
  }

  /**
   * 扫描项目根目录，检测空间组件
   */
  async detect(rootPath: string): Promise<boolean> {
    try {
      this._isSpatialProject = await window.electronAPI.spatial.detectSpatialProject(rootPath)
      return this._isSpatialProject
    } catch {
      return false
    }
  }
}

export const spatialDetector = new SpatialProjectDetector()
```

### 4.2 visionOS 构建服务

**新建文件**: `electron/services/spatialBuildService.ts`

```typescript
// 文件: electron/services/spatialBuildService.ts

import { spawn, ChildProcess } from 'child_process'
import { ipcMain, BrowserWindow } from 'electron'
import * as path from 'path'

/** 构建目标 */
export type SpatialBuildTarget = 'visionos-simulator' | 'visionos-device'

/** 构建配置 */
export type SpatialBuildConfig = 'debug' | 'release'

/** 构建状态 */
export interface SpatialBuildStatus {
  isBuilding: boolean
  target: SpatialBuildTarget | null
  progress: number  // 0-100
  currentStep: string
  errors: string[]
  warnings: string[]
}

/**
 * visionOS 构建服务
 * 封装 xcodebuild 命令，管理构建生命周期
 */
export class SpatialBuildService {
  private buildProcess: ChildProcess | null = null
  private getMainWindow: () => BrowserWindow | null
  private status: SpatialBuildStatus = {
    isBuilding: false,
    target: null,
    progress: 0,
    currentStep: '',
    errors: [],
    warnings: [],
  }

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
  }

  /** 注册 IPC handlers */
  registerHandlers(): void {
    ipcMain.handle('spatial:build', async (_event, options) => {
      return this.startBuild(options.target, options.configuration)
    })

    ipcMain.handle('spatial:build-cancel', async () => {
      return this.cancelBuild()
    })

    ipcMain.handle('spatial:launch-simulator', async () => {
      return this.launchSimulator()
    })

    ipcMain.handle('spatial:simulator-status', async () => {
      return this.getSimulatorStatus()
    })
  }

  /** 启动构建 */
  async startBuild(
    target: SpatialBuildTarget = 'visionos-simulator',
    configuration: SpatialBuildConfig = 'debug'
  ): Promise<{ success: boolean; error?: string }> {
    if (this.buildProcess) {
      return { success: false, error: '构建正在进行中' }
    }

    this.status = {
      isBuilding: true,
      target,
      progress: 0,
      currentStep: '准备构建...',
      errors: [],
      warnings: [],
    }

    const destination = target === 'visionos-simulator'
      ? 'platform=visionOS Simulator,name=Apple Vision Pro'
      : 'generic/platform=visionOS'

    const args = [
      '-scheme', 'SpatialApp',
      '-destination', destination,
      '-configuration', configuration === 'debug' ? 'Debug' : 'Release',
      'build',
    ]

    return new Promise((resolve) => {
      this.buildProcess = spawn('xcodebuild', args, {
        cwd: process.cwd(),
        env: { ...process.env },
      })

      this.buildProcess.stdout?.on('data', (data: Buffer) => {
        const output = data.toString()
        this.parseBuildOutput(output)
        this.sendToRenderer('spatial:build-output', output)
      })

      this.buildProcess.stderr?.on('data', (data: Buffer) => {
        const output = data.toString()
        this.parseBuildErrors(output)
        this.sendToRenderer('spatial:build-output', output)
      })

      this.buildProcess.on('exit', (code) => {
        this.buildProcess = null
        this.status.isBuilding = false

        if (code === 0) {
          this.status.progress = 100
          this.status.currentStep = '构建完成'
          resolve({ success: true })
        } else {
          this.status.currentStep = `构建失败 (exit code: ${code})`
          resolve({ success: false, error: `xcodebuild 退出码: ${code}` })
        }
      })

      this.buildProcess.on('error', (error) => {
        this.buildProcess = null
        this.status.isBuilding = false
        this.status.currentStep = '构建失败'

        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          resolve({ success: false, error: '未找到 xcodebuild。请确保已安装 Xcode Command Line Tools。' })
        } else {
          resolve({ success: false, error: error.message })
        }
      })
    })
  }

  /** 取消构建 */
  cancelBuild(): void {
    if (this.buildProcess) {
      this.buildProcess.kill('SIGTERM')
      this.buildProcess = null
      this.status.isBuilding = false
      this.status.currentStep = '构建已取消'
    }
  }

  /** 解析构建输出，提取进度 */
  private parseBuildOutput(output: string): void {
    // 解析 xcodebuild 输出中的编译进度
    if (output.includes('Compiling')) {
      this.status.currentStep = output.trim().split('\n')[0] || ''
      this.status.progress = Math.min(this.status.progress + 2, 90)
    }
    if (output.includes('Linking')) {
      this.status.currentStep = '链接中...'
      this.status.progress = 90
    }
    if (output.includes('BUILD SUCCEEDED')) {
      this.status.progress = 100
    }
  }

  /** 解析构建错误 */
  private parseBuildErrors(output: string): void {
    if (output.includes('error:')) {
      this.status.errors.push(output.trim())
    }
    if (output.includes('warning:')) {
      this.status.warnings.push(output.trim())
    }
  }

  /** 启动 visionOS 模拟器 */
  async launchSimulator(): Promise<{ success: boolean; error?: string }> {
    return new Promise((resolve) => {
      const simProcess = spawn('open', [
        '-a', 'Simulator',
        '--args', '-CurrentDeviceUDID', 'booted'
      ])

      simProcess.on('exit', (code) => {
        resolve({ success: code === 0, error: code !== 0 ? `启动失败: exit ${code}` : undefined })
      })

      simProcess.on('error', (error) => {
        resolve({ success: false, error: error.message })
      })
    })
  }

  /** 获取模拟器连接状态 */
  async getSimulatorStatus(): Promise<{ status: string; devices: string[] }> {
    return new Promise((resolve) => {
      const proc = spawn('xcrun', ['simctl', 'list', 'devices', 'visionOS', '-j'])
      let output = ''

      proc.stdout?.on('data', (data) => { output += data.toString() })
      proc.on('exit', () => {
        try {
          const json = JSON.parse(output)
          const devices: string[] = []
          for (const runtime of Object.values(json.devices || {})) {
            for (const device of runtime as Array<{ name: string; state: string }>) {
              if (device.state === 'Booted') {
                devices.push(device.name)
              }
            }
          }
          resolve({ status: devices.length > 0 ? 'connected' : 'disconnected', devices })
        } catch {
          resolve({ status: 'error', devices: [] })
        }
      })

      proc.on('error', () => {
        resolve({ status: 'error', devices: [] })
      })
    })
  }

  /** 向渲染进程发送消息 */
  private sendToRenderer(channel: string, data: unknown): void {
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  }
}
```

### 4.3 底部面板扩展 - 空间构建面板

在 `src/stores/bottomPanel.ts` 中扩展标签页类型：

```typescript
// 文件: src/stores/bottomPanel.ts
// 修改 BottomPanelTab 类型

export type BottomPanelTab = 'terminal' | 'output' | 'problems' | 'debug-console' | 'lsp-status' | 'spatial-build'
```

**新建文件**: `src/components/BottomPanel/SpatialBuildPanel.vue`

```vue
<!-- 文件: src/components/BottomPanel/SpatialBuildPanel.vue -->
<script setup lang="ts">
/**
 * 空间构建面板
 * 显示 xcodebuild 输出、构建进度和错误信息
 */

import { ref, onMounted, onUnmounted } from 'vue'
import '@mdui/icons/build.js'
import '@mdui/icons/stop.js'
import '@mdui/icons/play-arrow.js'
import '@mdui/icons/phone-iphone.js'

const buildOutput = ref<string[]>([])
const isBuilding = ref(false)
const buildTarget = ref<'visionos-simulator' | 'visionos-device'>('visionos-simulator')
const buildConfig = ref<'debug' | 'release'>('debug')
let unsubscribe: (() => void) | null = null

async function startBuild() {
  buildOutput.value = []
  isBuilding.value = true
  const result = await window.electronAPI.spatial.build({
    target: buildTarget.value,
    configuration: buildConfig.value,
  })
  isBuilding.value = false
  if (!result.success) {
    buildOutput.value.push(`\n=== 构建失败: ${result.error} ===`)
  }
}

function cancelBuild() {
  // IPC 取消构建
}

async function launchSimulator() {
  await window.electronAPI.spatial.launchSimulator()
}

onMounted(() => {
  unsubscribe = window.electronAPI.spatial.onBuildOutput((data: string) => {
    buildOutput.value.push(data)
  })
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>

<template>
  <div class="spatial-build-panel">
    <!-- 工具栏 -->
    <div class="spatial-build-panel__toolbar">
      <mdui-segmented-button-group>
        <mdui-segmented-button
          :selected="buildTarget === 'visionos-simulator'"
          @click="buildTarget = 'visionos-simulator'"
        >
          模拟器
        </mdui-segmented-button>
        <mdui-segmented-button
          :selected="buildTarget === 'visionos-device'"
          @click="buildTarget = 'visionos-device'"
        >
          设备
        </mdui-segmented-button>
      </mdui-segmented-button-group>

      <mdui-segmented-button-group>
        <mdui-segmented-button
          :selected="buildConfig === 'debug'"
          @click="buildConfig = 'debug'"
        >
          Debug
        </mdui-segmented-button>
        <mdui-segmented-button
          :selected="buildConfig === 'release'"
          @click="buildConfig = 'release'"
        >
          Release
        </mdui-segmented-button>
      </mdui-segmented-button-group>

      <mdui-button
        v-if="!isBuilding"
        variant="filled"
        icon="play-arrow"
        @click="startBuild"
      >
        构建
      </mdui-button>
      <mdui-button
        v-else
        variant="outlined"
        icon="stop"
        @click="cancelBuild"
      >
        取消
      </mdui-button>

      <mdui-button-icon
        icon="phone-iphone"
        title="启动 visionOS 模拟器"
        @click="launchSimulator"
      />
    </div>

    <!-- 构建输出 -->
    <div class="spatial-build-panel__output">
      <pre><code v-for="(line, i) in buildOutput" :key="i">{{ line }}</code></pre>
    </div>
  </div>
</template>

<style scoped>
.spatial-build-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.spatial-build-panel__toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--mdui-color-outline-variant);
}

.spatial-build-panel__output {
  flex: 1;
  overflow: auto;
  padding: 8px;
  font-family: 'SF Mono', 'Cascadia Code', monospace;
  font-size: 12px;
  background: var(--mdui-color-surface);
  color: var(--mdui-color-on-surface);
}

.spatial-build-panel__output code {
  display: block;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
```

在 `src/components/BottomPanel/BottomPanel.vue` 中注册此面板：

```typescript
// 文件: src/components/BottomPanel/BottomPanel.vue
// 在 tabs 数组中添加

import SpatialBuildPanel from './SpatialBuildPanel.vue'

// 在 tabs 常量中添加
{ id: 'spatial-build', label: '空间构建', icon: 'view-in-ar' }
```

### 4.4 热重载桥接

**新建文件**: `electron/services/spatialHotReloadBridge.ts`

```typescript
// 文件: electron/services/spatialHotReloadBridge.ts

import { FSWatcher, watch } from 'fs'
import { BrowserWindow } from 'electron'
import * as path from 'path'

/**
 * 空间热重载桥接服务
 * 监听 .vue 文件变更，同时触发：
 * 1. Vite HMR（JS 侧） - 由 Vite dev server 自动处理
 * 2. Swift 重编译（原生侧） - 通过 xcodebuild 增量构建
 */
export class SpatialHotReloadBridge {
  private watcher: FSWatcher | null = null
  private getMainWindow: () => BrowserWindow | null
  private debounceTimer: NodeJS.Timeout | null = null
  private isActive = false
  private pendingFiles: Set<string> = new Set()

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
  }

  /** 启动热重载桥接 */
  start(projectRoot: string): void {
    if (this.watcher) this.stop()

    const srcDir = path.join(projectRoot, 'src')
    this.isActive = true

    this.watcher = watch(srcDir, { recursive: true }, (eventType, filename) => {
      if (!filename || !filename.endsWith('.vue')) return

      const fullPath = path.join(srcDir, filename)
      this.pendingFiles.add(fullPath)

      // 500ms 防抖
      if (this.debounceTimer) clearTimeout(this.debounceTimer)
      this.debounceTimer = setTimeout(() => {
        this.handleFileChanges([...this.pendingFiles])
        this.pendingFiles.clear()
      }, 500)
    })

    this.sendStatus('active')
  }

  /** 处理文件变更 */
  private async handleFileChanges(files: string[]): Promise<void> {
    // 检查变更文件是否包含 spatial 区块
    const fs = await import('fs/promises')
    const spatialFiles: string[] = []

    for (const file of files) {
      try {
        const content = await fs.readFile(file, 'utf-8')
        if (/\bspatial\b/.test(content.substring(0, 500))) {
          spatialFiles.push(file)
        }
      } catch {
        // 忽略读取错误
      }
    }

    if (spatialFiles.length > 0) {
      // 通知渲染进程
      this.sendToRenderer('spatial:hot-reload-trigger', {
        files: spatialFiles,
        timestamp: Date.now(),
      })

      // 触发 Swift 侧增量重编译
      await this.triggerSwiftRecompile(spatialFiles)
    }
  }

  /** 触发 Swift 侧增量重编译 */
  private async triggerSwiftRecompile(files: string[]): Promise<void> {
    const { spawn } = await import('child_process')

    this.sendStatus('recompiling')

    const proc = spawn('xcodebuild', [
      '-scheme', 'SpatialApp',
      '-destination', 'platform=visionOS Simulator,name=Apple Vision Pro',
      '-configuration', 'Debug',
      'build',
      // 增量构建标志
      'ONLY_ACTIVE_ARCH=YES',
      'BUILD_DIR=build/incremental',
    ])

    proc.on('exit', (code) => {
      this.sendStatus(code === 0 ? 'active' : 'error')
      if (code === 0) {
        this.sendToRenderer('spatial:hot-reload-complete', {
          files,
          timestamp: Date.now(),
        })
      }
    })

    proc.on('error', () => {
      this.sendStatus('error')
    })
  }

  /** 停止监听 */
  stop(): void {
    if (this.watcher) {
      this.watcher.close()
      this.watcher = null
    }
    this.isActive = false
    this.sendStatus('inactive')
  }

  /** 发送桥接状态到渲染进程 */
  private sendStatus(status: string): void {
    this.sendToRenderer('spatial:bridge-status', { status })
  }

  /** 向渲染进程发送消息 */
  private sendToRenderer(channel: string, data: unknown): void {
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  }
}
```

---

## 5. 扩展 API

### 5.1 VS Code 扩展 API 空间扩展

在 `electron/extension-host/vscode-api-stub.ts` 中暴露空间 API 命名空间：

```typescript
// 文件: electron/extension-host/vscode-api-stub.ts
// 在导出对象中添加 spatial 命名空间

export const spatial = {
  /**
   * 注册自定义空间组件
   * 扩展可以提供额外的空间 UI 组件
   */
  registerSpatialComponent(
    tagName: string,
    schema: {
      attributes: Record<string, { type: string; required?: boolean; default?: unknown }>
      allowedChildren?: string[]
      documentation?: string
    }
  ): Disposable {
    // 通过 IPC 将组件 schema 发送给补全提供者
    notifyMain('spatial:registerComponent', { tagName, schema })
    return new Disposable(() => {
      notifyMain('spatial:unregisterComponent', { tagName })
    })
  },

  /**
   * 注册空间预览渲染器
   * 允许扩展提供自定义的预览渲染逻辑
   */
  registerPreviewRenderer(
    elementTag: string,
    renderer: {
      render(node: unknown, context: unknown): void
    }
  ): Disposable {
    // ...
    return new Disposable(() => {})
  },

  /**
   * 获取当前活跃的空间场景信息
   */
  getActiveSpatialScene(): Thenable<{
    nodes: Array<{ tag: string; depth: number }>
    isSpatialFile: boolean
  } | null> {
    return requestMain('spatial:getActiveScene')
  },
}
```

### 5.2 WASM 扩展的空间 API

在 WASM 扩展标准（参考 `docs/WASM_EXTENSION_STANDARD.md`）中添加空间计算 API：

```typescript
// 新增 WASM 扩展导入接口（概念设计）

/** 供 WASM 扩展使用的空间 API */
interface SpatialWasmImports {
  /** 查询当前文件是否为空间 SFC */
  'spatial.isSpatialFile': (fileUri: i32, fileUriLen: i32) => i32
  /** 获取空间节点树的 JSON 表示 */
  'spatial.getNodeTree': (bufPtr: i32, bufLen: i32) => i32
  /** 注册自定义空间验证规则 */
  'spatial.registerValidator': (callbackId: i32) => void
}
```

---

## 6. UI 变更

### 6.1 文件图标扩展

**修改文件**: `src/utils/fileIcons.ts`

在 `getFileIcon` 函数中添加空间文件检测逻辑：

```typescript
// 文件: src/utils/fileIcons.ts
// 注意：实际的空间文件检测需要读取文件内容
// 图标层面可以通过文件名约定来区分，例如 *.spatial.vue

export function getFileIcon(filename: string, isDirectory: boolean, isExpanded: boolean): string {
  // ... 现有逻辑 ...

  // 空间 Vue 组件 - 约定命名 *.spatial.vue
  if (filename.endsWith('.spatial.vue')) {
    return 'view_in_ar'  // MDUI 的 3D 图标
  }

  // ... 其余逻辑 ...
}
```

需要在 `src/components/FileExplorer/FileIcon.vue` 中导入对应图标：

```typescript
// 文件: src/components/FileExplorer/FileIcon.vue
import '@mdui/icons/view-in-ar.js'
```

### 6.2 编辑器标签页空间标记

在编辑器标签页中显示 spatial 标记。修改 `src/views/EditorView.vue` 的标签栏区域：

```vue
<!-- 在标签页标签旁边显示空间标记 -->
<span
  v-if="tab.isSpatial"
  class="tab-spatial-badge"
  title="Spatial Component"
>
  S
</span>
```

对应 CSS：

```css
.tab-spatial-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  background: rgba(199, 146, 234, 0.3);
  color: #C792EA;
  font-size: 9px;
  font-weight: 700;
  margin-left: 4px;
}
```

需要在 `src/types/editor.ts` 中扩展 `EditorTab` 类型：

```typescript
// 文件: src/types/editor.ts

export interface EditorTab {
  // ... 现有字段 ...
  /** 是否是空间 SFC 组件 */
  isSpatial?: boolean
}
```

并在 `src/stores/editor.ts` 的 `openFile` action 中检测：

```typescript
// 文件: src/stores/editor.ts
// 在 openFile action 中

const isSpatial = content.includes('spatial') && path.endsWith('.vue')

const tab: EditorTab = {
  // ... 现有字段 ...
  isSpatial,
}
```

### 6.3 工具栏构建目标选择器

**新建文件**: `src/components/StatusBar/SpatialBuildTarget.vue`

```vue
<!-- 文件: src/components/StatusBar/SpatialBuildTarget.vue -->
<script setup lang="ts">
/**
 * 状态栏空间构建目标选择器
 * 显示当前构建目标（Web / visionOS），点击切换
 */

import { ref } from 'vue'
import '@mdui/icons/web.js'
import '@mdui/icons/view-in-ar.js'

const targets = [
  { id: 'web', label: 'Web', icon: 'web' },
  { id: 'visionos', label: 'visionOS', icon: 'view-in-ar' },
] as const

const activeTarget = ref<'web' | 'visionos'>('web')

function switchTarget(target: 'web' | 'visionos') {
  activeTarget.value = target
}
</script>

<template>
  <div class="build-target-selector">
    <mdui-button-icon
      v-for="target in targets"
      :key="target.id"
      :icon="target.icon"
      :variant="activeTarget === target.id ? 'filled' : 'standard'"
      :title="`构建目标: ${target.label}`"
      @click="switchTarget(target.id)"
    />
    <span class="build-target-label">{{ activeTarget === 'web' ? 'Web' : 'visionOS' }}</span>
  </div>
</template>

<style scoped>
.build-target-selector {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 8px;
}

.build-target-label {
  font-size: 11px;
  color: var(--mdui-color-on-surface-variant);
  margin-left: 4px;
}
</style>
```

在 `src/components/StatusBar/index.ts` 中导出：

```typescript
// 文件: src/components/StatusBar/index.ts

export { default as IntelligenceModeIndicator } from './IntelligenceModeIndicator.vue'
export { default as GitOperationIndicator } from './GitOperationIndicator.vue'
export { default as SpatialBuildTarget } from './SpatialBuildTarget.vue'  // 新增
```

### 6.4 空间预览面板切换按钮

在编辑器工具栏中添加空间预览切换按钮。在 `src/views/EditorView.vue` 的模板中：

```vue
<!-- 在编辑器工具栏右侧 -->
<mdui-button-icon
  v-if="spatialPreviewStore.isSpatialFile"
  icon="view-in-ar"
  :variant="spatialPreviewStore.isVisible ? 'filled' : 'standard'"
  title="切换空间预览面板"
  @click="spatialPreviewStore.togglePanel()"
/>
```

---

## 7. 新增文件清单

以下是所有需要创建的新文件及需修改的现有文件汇总：

### 新文件

| 文件路径 | 用途 | 阶段 |
|----------|------|------|
| `src/services/monaco/spatialTokenTheme.ts` | 空间 token 自定义颜色主题 | Phase 1 |
| `src/services/monaco/spatialCompletionProvider.ts` | Monaco 空间补全提供者 | Phase 2 |
| `src/stores/spatialPreview.ts` | 空间预览 Pinia store | Phase 3 |
| `src/components/spatial/index.ts` | 空间组件导出 | Phase 3 |
| `src/components/spatial/SpatialPreview.vue` | 空间预览面板主组件 | Phase 3 |
| `src/components/spatial/Spatial2DRenderer.ts` | 2D Canvas 渲染逻辑 | Phase 3 |
| `src/components/spatial/Spatial3DRenderer.ts` | 3D WebGL 渲染器 | Phase 6 |
| `src/components/spatial/SpatialNodeInspector.vue` | 空间节点属性检查器 | Phase 3 |
| `src/services/spatial/spatialProjectDetector.ts` | 空间项目检测服务 | Phase 4 |
| `src/components/BottomPanel/SpatialBuildPanel.vue` | 空间构建面板组件 | Phase 4 |
| `src/components/StatusBar/SpatialBuildTarget.vue` | 状态栏构建目标选择器 | Phase 4 |
| `electron/services/spatialPreviewService.ts` | 主进程空间预览编译服务 | Phase 3 |
| `electron/services/spatialBuildService.ts` | 主进程 xcodebuild 构建服务 | Phase 4 |
| `electron/services/spatialHotReloadBridge.ts` | 热重载桥接服务 | Phase 5 |
| `logos-lang/crates/logos-parser/src/vue.rs` | Rust Vue SFC 解析器 | Phase 1 |
| `logos-lang/crates/logos-semantic/src/spatial.rs` | Rust 空间语义分析 | Phase 2 |

### 修改文件

| 文件路径 | 修改内容 | 阶段 |
|----------|----------|------|
| `src/services/monaco/languageConfig.ts` | 添加 spatial 属性识别规则，调用 `applySpatialTokenTheme()` | Phase 1 |
| `src/views/EditorView.vue` | 注册空间补全提供者，添加空间预览按钮 | Phase 2-3 |
| `src/stores/editor.ts` | `EditorTab` 添加 `isSpatial` 字段 | Phase 1 |
| `src/stores/bottomPanel.ts` | `BottomPanelTab` 类型添加 `'spatial-build'` | Phase 4 |
| `src/components/BottomPanel/BottomPanel.vue` | 注册空间构建面板标签页 | Phase 4 |
| `src/components/FileExplorer/FileIcon.vue` | 导入 `view-in-ar` 图标 | Phase 1 |
| `src/utils/fileIcons.ts` | 添加 `.spatial.vue` 文件图标映射 | Phase 1 |
| `src/components/StatusBar/index.ts` | 导出 `SpatialBuildTarget` 组件 | Phase 4 |
| `electron/preload.ts` | 添加 `spatial` IPC 通道 | Phase 3 |
| `electron/main.ts` | 初始化空间预览服务和构建服务 | Phase 3-4 |
| `electron/extension-host/vscode-api-stub.ts` | 添加 `spatial` 命名空间 API | Phase 4 |
| `logos-lang/crates/logos-parser/src/lib.rs` | `LanguageId` 添加 `Vue` 变体 | Phase 1 |
| `logos-lang/crates/logos-daemon/src/handlers/completion.rs` | 添加空间补全逻辑 | Phase 2 |

---

## 8. 开发阶段规划

### Phase 1: 语法高亮（1 周）

**目标**: 在 Monaco Editor 中正确高亮 `<script setup spatial>` 及空间元素。

**任务清单**:
- [ ] 修改 `src/services/monaco/languageConfig.ts` - 添加 spatial 属性 tokenizer 规则
- [ ] 创建 `src/services/monaco/spatialTokenTheme.ts` - 自定义主题颜色
- [ ] 修改 `src/utils/fileIcons.ts` - 空间文件图标
- [ ] 修改 `src/stores/editor.ts` - `isSpatial` 标签页标记
- [ ] 创建 `logos-lang/crates/logos-parser/src/vue.rs` - Rust SFC 解析器（基础版）
- [ ] 修改 `logos-lang/crates/logos-parser/src/lib.rs` - 注册 Vue 语言

**验收标准**: 打开含 `<script setup spatial>` 的 `.vue` 文件时，`spatial` 关键字、空间元素标签、空间指令均有区别于普通元素的高亮颜色。

### Phase 2: 智能补全（1 周）

**目标**: 输入 `<` 或 `v-spatial-` 时弹出空间元素/指令补全列表。

**任务清单**:
- [ ] 创建 `src/services/monaco/spatialCompletionProvider.ts` - 完整实现
- [ ] 修改 `src/views/EditorView.vue` - 注册补全提供者
- [ ] 创建 `logos-lang/crates/logos-semantic/src/spatial.rs` - 空间语义检查
- [ ] 扩展 `logos-lang/crates/logos-daemon/src/handlers/completion.rs` - Rust 侧补全

**验收标准**: 在 spatial SFC 文件中，输入 `<spatial-` 触发元素补全，输入 `v-spatial-` 触发指令补全，在 `<style>` 中输入 `glass-` 触发样式属性补全，在 `<script>` 中输入 `useSpatial` 触发 composable 补全。

### Phase 3: 2D 空间预览（2 周）

**目标**: 在编辑器右侧面板显示空间组件的 2D 布局预览。

**任务清单**:
- [ ] 创建 `src/stores/spatialPreview.ts` - 状态管理
- [ ] 创建 `src/components/spatial/SpatialPreview.vue` - 主组件
- [ ] 创建 `src/components/spatial/Spatial2DRenderer.ts` - Canvas 渲染
- [ ] 创建 `src/components/spatial/SpatialNodeInspector.vue` - 节点检查器
- [ ] 修改 `electron/preload.ts` - 添加 spatial IPC 通道
- [ ] 创建 `electron/services/spatialPreviewService.ts` - 主进程编译服务
- [ ] 修改 `electron/main.ts` - 初始化空间预览服务

**验收标准**: 打开空间 SFC 文件时，右侧面板自动出现 2D 预览；节点可点击选中并在检查器中显示属性；深度层级通过颜色和阴影区分。

### Phase 4: 构建集成（2 周）

**目标**: 从 Logos IDE 内直接触发 visionOS 构建和模拟器运行。

**任务清单**:
- [ ] 创建 `src/services/spatial/spatialProjectDetector.ts` - 项目检测
- [ ] 创建 `electron/services/spatialBuildService.ts` - xcodebuild 封装
- [ ] 创建 `src/components/BottomPanel/SpatialBuildPanel.vue` - 构建面板
- [ ] 修改 `src/stores/bottomPanel.ts` - 添加 'spatial-build' 标签
- [ ] 修改 `src/components/BottomPanel/BottomPanel.vue` - 注册面板
- [ ] 创建 `src/components/StatusBar/SpatialBuildTarget.vue` - 目标选择器
- [ ] 修改 `src/components/StatusBar/index.ts` - 导出新组件
- [ ] 修改 `electron/extension-host/vscode-api-stub.ts` - 空间扩展 API

**验收标准**: 底部面板出现"空间构建"标签页，可选择模拟器/设备、Debug/Release 配置；点击构建按钮启动 xcodebuild 并实时显示输出；状态栏显示构建目标选择器。

### Phase 5: 热重载桥接（1 周）

**目标**: 空间 .vue 文件修改后，同时触发 JS HMR 和 Swift 增量重编译。

**任务清单**:
- [ ] 创建 `electron/services/spatialHotReloadBridge.ts` - 完整实现
- [ ] 在 `electron/main.ts` 中初始化桥接服务
- [ ] 在状态栏添加桥接状态指示器（active / recompiling / error）
- [ ] 实现 500ms 防抖避免频繁构建

**验收标准**: 修改空间 .vue 文件后，编辑器内的预览自动刷新；模拟器中的应用在数秒内反映代码变更；状态栏实时显示桥接状态。

### Phase 6: 3D 线框预览（3 周，延伸目标）

**目标**: 将 2D 预览升级为可交互的 3D 线框视图。

**任务清单**:
- [ ] 创建 `src/components/spatial/Spatial3DRenderer.ts` - Three.js 渲染器
- [ ] 将 SpatialNode 映射为 Three.js 几何体
- [ ] 实现轨道相机控制（旋转、缩放、平移）
- [ ] 深度层级立体可视化
- [ ] 空间手势的可视化预览（拖拽范围、旋转轴等）
- [ ] 可选：添加 `three` 依赖到 `package.json`

**验收标准**: 预览面板切换到 3D 模式后，空间元素以半透明线框盒子形态在 3D 空间中呈现；可用鼠标旋转查看不同角度；深度层级在 Z 轴方向明确可见。

---

## 9. 依赖管理

### 新增 npm 依赖

| 包名 | 用途 | 阶段 | 是否可选 |
|------|------|------|----------|
| `three` | 3D 线框预览的 WebGL 渲染 | Phase 6 | 是 - 仅在启用 3D 预览时需要 |
| `@types/three` | Three.js TypeScript 类型 | Phase 6 | 是 |
| `htmlparser2` | HTML 模板解析（用于空间预览编译） | Phase 3 | 推荐 - 也可用简单正则替代 |

### Rust 依赖（Cargo.toml）

```toml
# logos-lang/crates/logos-parser/Cargo.toml
[dependencies]
# 现有依赖保持不变
tree-sitter = "..."
# 可选：用于 Vue SFC 解析
regex = "1"
```

---

## 10. 测试策略

### 单元测试

```
tests/
  services/
    monaco/
      spatialCompletionProvider.test.ts   # 补全逻辑测试
      spatialTokenTheme.test.ts           # 主题规则验证
    spatial/
      spatialProjectDetector.test.ts      # 项目检测测试
  stores/
    spatialPreview.test.ts               # Pinia store 状态测试
  components/
    spatial/
      SpatialPreview.test.ts             # 组件渲染测试
```

### Rust 测试

```rust
// logos-lang/crates/logos-parser/src/vue.rs
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_spatial_blocks() {
        let content = r#"<script setup spatial lang="ts">
            import { useSpatialScene } from '@spatial/composables'
        </script>"#;
        assert!(has_spatial_blocks(content));
    }

    #[test]
    fn test_non_spatial_file() {
        let content = r#"<script setup lang="ts">
            import { ref } from 'vue'
        </script>"#;
        assert!(!has_spatial_blocks(content));
    }
}
```

### 集成测试

- 打开一个包含 `<script setup spatial>` 的 `.vue` 文件，验证语法高亮正确
- 在空间模板中输入 `<spatial-`，验证补全列表包含所有空间元素
- 修改空间文件后，验证预览面板自动更新
- 在 macOS 环境下，验证 xcodebuild 集成正常工作

---

## 11. 附录：IPC 通道汇总

| 通道名 | 方向 | 用途 |
|--------|------|------|
| `spatial:compile-preview` | renderer -> main | 编译空间模板为预览节点树 |
| `spatial:detect-project` | renderer -> main | 检测项目是否包含空间组件 |
| `spatial:build` | renderer -> main | 启动 xcodebuild 构建 |
| `spatial:build-cancel` | renderer -> main | 取消正在进行的构建 |
| `spatial:build-output` | main -> renderer | 构建输出流 |
| `spatial:launch-simulator` | renderer -> main | 启动 visionOS 模拟器 |
| `spatial:simulator-status` | renderer -> main | 查询模拟器状态 |
| `spatial:hot-reload-status` | renderer -> main | 查询热重载桥接状态 |
| `spatial:hot-reload-trigger` | main -> renderer | 通知热重载已触发 |
| `spatial:hot-reload-complete` | main -> renderer | 通知热重载完成 |
| `spatial:bridge-status` | main -> renderer | 桥接状态变更通知 |
| `spatial:registerComponent` | ext-host -> main | 扩展注册自定义空间组件 |
| `spatial:unregisterComponent` | ext-host -> main | 扩展注销自定义空间组件 |
| `spatial:getActiveScene` | ext-host -> main | 扩展查询当前空间场景 |
