# Logos 跨编辑器协作集成设计

本文档规划 Logos 如何与 Zed 及其他第三方编辑器实现跨编辑器实时结对编程，涵盖协议对接、WASM 扩展 API 扩展、账号系统集成。

---

## 一、总体架构

```
┌─────────────┐     WebSocket/JSON-RPC     ┌─────────────────┐     Protobuf/RPC     ┌──────────────┐
│  Logos IDE   │ ◄──────────────────────── │    Aefanyl      │ ──────────────────► │  Zed Collab  │
│  (Electron)  │                            │  (协作引擎)      │                     │  Server      │
└──────┬───────┘                            └────────┬────────┘                     └──────┬───────┘
       │                                             │                                     │
       │ IPC                                         │ OIDC                                │ Auth
       ▼                                             ▼                                     ▼
┌──────────────┐                            ┌─────────────────┐                    ┌──────────────┐
│ WASM 扩展     │                            │ zixiao-labs-oidc│                    │  Zed Cloud   │
│ (协作感知)    │                            │  (认证中心)      │                    │  / GitHub    │
└──────────────┘                            └─────────────────┘                    └──────────────┘
```

### 核心设计原则

1. **Aefanyl 是中间层** — Logos 不直接实现 Zed 的 Protobuf 协议，而是通过 Aefanyl 桥接
2. **Logos ↔ Aefanyl 用 WebSocket + JSON-RPC** — Electron 原生支持，开发效率高
3. **Aefanyl ↔ Zed 用 Protobuf RPC** — 直接对接 Zed collab server，完全兼容
4. **统一账号** — zixiao-labs-oidc 同时服务 Logos 和 Aefanyl，可桥接到 Zed Cloud

---

## 二、Logos 侧需要实现的模块

### 2.1 协作服务 (`electron/services/collaboration/`)

新建协作服务模块，结构如下：

```
electron/services/collaboration/
├── index.ts                    # 模块导出
├── collaborationService.ts     # 主服务类，管理会话生命周期
├── sessionManager.ts           # 会话创建/加入/离开
├── documentSync.ts             # 文档同步：接收 CRDT 操作并应用到 Monaco
├── cursorSync.ts               # 光标/选区同步：多光标装饰器渲染
├── presenceManager.ts          # 在线状态管理：协作者列表、头像、位置
├── terminalShare.ts            # 终端共享：已有 remote terminal 基础，扩展为多人可见
├── transport.ts                # WebSocket 传输层，连接 Aefanyl
├── authBridge.ts               # OIDC 认证桥接
├── ipcHandlers.ts              # IPC 注册（40+ handlers，参照 remote 模块模式）
└── types.ts                    # 类型定义
```

### 2.2 核心接口定义

```typescript
// types.ts

/** 协作会话 */
interface CollaborationSession {
  sessionId: string
  hostId: string
  projectPath: string
  collaborators: Collaborator[]
  isHost: boolean
  createdAt: number
}

/** 协作者 */
interface Collaborator {
  id: string
  displayName: string
  avatarUrl?: string
  editorName: string          // "logos" | "zed" | "other"
  replicaId: number           // CRDT 副本 ID
  cursorPosition?: CursorPosition
  isFollowing?: string        // 正在跟随的用户 ID
}

/** 光标位置 */
interface CursorPosition {
  filePath: string
  line: number
  column: number
  selections: Array<{
    startLine: number
    startColumn: number
    endLine: number
    endColumn: number
  }>
}

/** 文档操作（从 Aefanyl 接收的 CRDT 操作） */
interface DocumentOperation {
  filePath: string
  lamportTimestamp: number
  userId: string
  replicaId: number
  operation:
    | { type: 'insert'; position: number; content: string }
    | { type: 'delete'; position: number; length: number }
}

/** Aefanyl 连接配置 */
interface AefanylConnectionConfig {
  serverUrl: string            // ws://localhost:7890 或 wss://collab.example.com
  authToken: string            // OIDC access token
  projectPath: string
}
```

### 2.3 与 Monaco Editor 集成

关键技术点：

**文档同步** — Monaco 本身不支持 CRDT，需要在 `documentSync.ts` 中做转换：

```typescript
// 将远端 CRDT 操作转为 Monaco edit operations
function applyRemoteOperation(editor: IStandaloneCodeEditor, op: DocumentOperation) {
  const model = editor.getModel()
  if (!model) return

  // 标记这次编辑来自远端，避免回环广播
  isApplyingRemote = true

  if (op.operation.type === 'insert') {
    const position = model.getPositionAt(op.operation.position)
    model.pushEditOperations([], [{
      range: new Range(position.lineNumber, position.column, position.lineNumber, position.column),
      text: op.operation.content
    }], () => null)
  } else if (op.operation.type === 'delete') {
    const startPos = model.getPositionAt(op.operation.position)
    const endPos = model.getPositionAt(op.operation.position + op.operation.length)
    model.pushEditOperations([], [{
      range: new Range(startPos.lineNumber, startPos.column, endPos.lineNumber, endPos.column),
      text: ''
    }], () => null)
  }

  isApplyingRemote = false
}
```

**光标装饰器** — 用 Monaco Decorations API 渲染远端光标：

```typescript
// 每个协作者一组装饰器（光标线 + 名字标签 + 选区高亮）
function renderCollaboratorCursor(editor: IStandaloneCodeEditor, collaborator: Collaborator) {
  const decorations: IModelDeltaDecoration[] = []
  const color = getCollaboratorColor(collaborator.id)

  if (collaborator.cursorPosition) {
    // 光标线
    decorations.push({
      range: new Range(pos.line, pos.column, pos.line, pos.column),
      options: {
        className: `collaborator-cursor collaborator-${color}`,
        beforeContentClassName: `collaborator-cursor-line collaborator-${color}`,
        hoverMessage: { value: `**${collaborator.displayName}** (${collaborator.editorName})` }
      }
    })

    // 选区高亮
    for (const sel of collaborator.cursorPosition.selections) {
      decorations.push({
        range: new Range(sel.startLine, sel.startColumn, sel.endLine, sel.endColumn),
        options: {
          className: `collaborator-selection collaborator-${color}-bg`,
        }
      })
    }
  }

  return editor.deltaDecorations(previousDecorations, decorations)
}
```

### 2.4 前端状态 (`src/stores/collaboration.ts`)

```typescript
// Pinia store，参照 remote.ts 的模式
export const useCollaborationStore = defineStore('collaboration', {
  state: () => ({
    // 连接状态
    connectionState: 'disconnected' as 'disconnected' | 'connecting' | 'connected' | 'error',
    aefanylUrl: '',

    // 当前会话
    activeSession: null as CollaborationSession | null,

    // 协作者
    collaborators: [] as Collaborator[],

    // 本地用户信息
    localUser: null as { id: string; displayName: string; avatarUrl?: string } | null,

    // 跟随模式
    followingUserId: null as string | null,

    // 共享终端
    sharedTerminals: [] as Array<{ terminalId: string; ownerId: string; viewers: string[] }>,
  }),

  actions: {
    // 连接 Aefanyl
    async connect(config: AefanylConnectionConfig) { /* ... */ },
    async disconnect() { /* ... */ },

    // 会话管理
    async createSession(projectPath: string) { /* ... */ },
    async joinSession(sessionId: string) { /* ... */ },
    async leaveSession() { /* ... */ },

    // 跟随模式
    async followUser(userId: string) { /* ... */ },
    async unfollowUser() { /* ... */ },

    // 终端共享
    async shareTerminal(terminalId: string) { /* ... */ },
    async unshareTerminal(terminalId: string) { /* ... */ },
  }
})
```

### 2.5 UI 组件 (`src/components/Collaboration/`)

```
src/components/Collaboration/
├── CollaborationPanel.vue       # 侧边栏面板：协作者列表、会话管理
├── CollaboratorAvatar.vue       # 头像 + 状态指示器（参考 Zed 的头像栏）
├── SessionDialog.vue            # 创建/加入会话对话框
├── CollaboratorCursors.vue      # 编辑器内光标渲染逻辑
└── ShareButton.vue              # 工具栏一键共享按钮
```

使用 MDUI 组件：`<mdui-dialog>`, `<mdui-list>`, `<mdui-avatar>`, `<mdui-chip>` 等。

### 2.6 IPC API (`window.electronAPI.collaboration`)

```typescript
collaboration: {
  // 连接
  connect(config: AefanylConnectionConfig): Promise<{ success: boolean; error?: string }>
  disconnect(): Promise<void>

  // 会话
  createSession(projectPath: string): Promise<{ sessionId: string }>
  joinSession(sessionId: string): Promise<CollaborationSession>
  leaveSession(): Promise<void>
  getSessionInfo(): Promise<CollaborationSession | null>

  // 文档同步
  sendDocumentOp(filePath: string, operation: DocumentOperation): void
  onDocumentOp(callback: (op: DocumentOperation) => void): () => void

  // 光标同步
  sendCursorUpdate(position: CursorPosition): void
  onCursorUpdate(callback: (userId: string, position: CursorPosition) => void): () => void

  // 协作者
  onCollaboratorJoined(callback: (collaborator: Collaborator) => void): () => void
  onCollaboratorLeft(callback: (collaboratorId: string) => void): () => void

  // 终端共享
  shareTerminal(terminalId: string): Promise<void>
  onTerminalData(callback: (terminalId: string, data: Uint8Array) => void): () => void

  // 认证
  loginWithOidc(serverUrl: string): Promise<{ token: string; user: LocalUser }>
  getAuthStatus(): Promise<{ authenticated: boolean; user?: LocalUser }>
}
```

---

## 三、WASM 扩展协作 API 扩展

在现有 IDE Extension Standard v0.1.0 基础上，新增 `ide-extension:collaboration@0.1.0` 命名空间。

### 3.1 新增权限

```
collaboration:read      — 读取协作状态（会话信息、协作者列表）
collaboration:events    — 接收协作事件（操作、光标、加入/离开）
collaboration:write     — 发送协作操作（供高级扩展使用）
```

### 3.2 新增宿主函数

```typescript
// ide-extension:collaboration/session@0.1.0
'get-session-info'(outPtr: number): number        // 返回当前会话 JSON
'get-collaborators'(outPtr: number): number        // 返回协作者列表 JSON
'get-local-user'(outPtr: number): number           // 返回本地用户信息
'is-collaborative'(): number                       // 1 = 在协作会话中, 0 = 否

// ide-extension:collaboration/events@0.1.0
// 这些由宿主调用扩展导出的函数：
// export: on_collaborator_joined(infoPtr, infoLen)
// export: on_collaborator_left(idPtr, idLen)
// export: on_document_operation(opPtr, opLen)
// export: on_cursor_update(updatePtr, updateLen)
```

### 3.3 与 Zed 扩展 API 的对齐

| 功能 | Zed WIT (建议新增) | Logos WASM API (建议新增) |
|------|-------------------|-------------------------|
| 读取会话 | `get-session-info` | `get-session-info` |
| 协作者列表 | `get-collaborators` | `get-collaborators` |
| 加入事件 | `on-collaborator-joined` | `on_collaborator_joined` |
| 离开事件 | `on-collaborator-left` | `on_collaborator_left` |
| 缓冲区操作 | `on-buffer-operation` | `on_document_operation` |
| 光标更新 | `on-cursor-update` | `on_cursor_update` |

命名风格不同（WIT 用 kebab-case，Logos 用 snake_case）但语义对齐，允许一份扩展代码通过薄适配层同时运行在两个编辑器中。

---

## 四、认证集成

### 4.1 登录流程

```
用户点击 "开始协作"
    │
    ▼
Logos 打开 OIDC 登录页 (BrowserWindow)
    │  redirect_uri = logos://auth/callback
    ▼
zixiao-labs-oidc 验证 → 返回 authorization code
    │
    ▼
Logos 用 code 换取 access_token + id_token
    │
    ▼
Logos 将 token 传给 Aefanyl 建立 WebSocket 连接
    │
    ▼
Aefanyl 验证 token (向 OIDC introspection endpoint 校验)
    │
    ▼
连接建立，可以创建/加入协作会话
```

### 4.2 Token 管理

- 使用 Electron `safeStorage` 加密存储 refresh_token（与远程开发模块一致）
- access_token 存内存，过期自动用 refresh_token 刷新
- Token 格式：标准 JWT（OIDC 规范）

### 4.3 Zed 用户桥接

当 Aefanyl 需要连接 Zed collab server 时：
- Aefanyl 作为 service account 向 Zed Cloud 认证（或自建 collab server 用 OIDC）
- Logos 用户在 Zed 侧显示为 `{displayName} (via Logos)`

---

## 五、实施阶段

### Phase 1：基础设施（2-3 周）

- [ ] zixiao-labs-oidc 搭建完成（见独立文档）
- [ ] Aefanyl 基本框架 + WebSocket 服务端（见独立文档）
- [ ] Logos `collaboration/transport.ts` + `authBridge.ts`
- [ ] Logos OIDC 登录 UI (`SessionDialog.vue`)

### Phase 2：文档同步（3-4 周）

- [ ] Aefanyl CRDT 引擎实现
- [ ] Logos `documentSync.ts` — 远端操作应用到 Monaco
- [ ] Logos 本地编辑捕获 → CRDT 操作序列化 → 发送
- [ ] 冲突解决测试（并发编辑场景）

### Phase 3：实时体验（2-3 周）

- [ ] Logos `cursorSync.ts` + `CollaboratorCursors.vue`
- [ ] Logos `presenceManager.ts` + `CollaborationPanel.vue`
- [ ] 跟随模式（Follow Mode）
- [ ] 终端共享

### Phase 4：Zed 互通（3-4 周）

- [ ] Aefanyl Protobuf RPC 客户端 — 对接 Zed collab server
- [ ] 协议翻译层（Zed Protobuf ↔ Aefanyl JSON-RPC）
- [ ] Zed 用户身份映射
- [ ] 端到端测试：Logos ↔ Aefanyl ↔ Zed 三方联调

### Phase 5：WASM 扩展 API（2 周）

- [ ] 实现 `ide-extension:collaboration@0.1.0` 宿主函数
- [ ] 示例扩展：协作感知的 lint 扩展
- [ ] 向 Zed 提交 collaboration.wit 提案

---

## 六、依赖关系

```
zixiao-labs-oidc ──► Aefanyl ──► Logos collaborationService
                          │
                          └──► Zed collab server (Phase 4)
```

- Logos 协作模块依赖 Aefanyl 运行
- Aefanyl 依赖 zixiao-labs-oidc 做认证
- Zed 互通是 Phase 4，前三个阶段可以 Logos ↔ Logos 先跑通

---

## 七、与现有模块的关系

| 现有模块 | 关系 |
|---------|------|
| `electron/services/remote/` | 协作模块复用 `safeStorage` 凭证管理逻辑和 WebSocket 连接模式 |
| `src/stores/remote.ts` | `collaboration.ts` 参照相同的 store 设计模式 |
| `electron/services/wasmExtensionService.ts` | 扩展协作 API 在此注册新的宿主函数 |
| `electron/services/terminalService.ts` | 终端共享复用现有 PTY 管理 |
| `electron/extension-host/rpc-protocol.ts` | 可复用 JSON-RPC 协议层 |
| `docs/plans/collaboration-and-apple-native.md` | 本文档是该规划的**具体实施方案**，聚焦跨编辑器协作 |
