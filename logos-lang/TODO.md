# Logos Daemon — 待实现功能 (Technical Debt)

本文档记录了 Rust daemon (`logos-lang/`) 中已有框架但尚未完整实现的功能。
这些功能的骨架代码已经存在，但内部逻辑需要完善。

---

## 1. Call Graph — Callee 名称解析

**文件**: `crates/logos-index/src/indexer.rs` (line ~89-114)

**现状**: 调用图的 `callee` 字段是占位符 (`callee: caller_scope.id`)，即 callee = caller，没有真正解析被调用函数的 SymbolId。

**需要**:
- 根据 `call.callee_name` 在符号表中查找对应的 `SymbolId`
- 支持跨文件符号查找（当前只在同一文件的 `result.symbols` 中查找）
- 处理限定名（如 `module.function()`、`this.method()` 等）
- 考虑重载和多态情况

**影响范围**: Call Hierarchy (incomingCalls / outgoingCalls)、Impact Analysis

---

## 2. 控制流图 (CFG)

**现状**: 完全没有实现。

**需要**:
- 函数级基本块 (Basic Block) 分析
- 控制流边（顺序、分支、循环、异常）
- 支持 `if/else`、`for/while`、`try/catch`、`match/switch`
- 可用于死代码检测、循环复杂度分析

**建议位置**: `crates/logos-semantic/src/cfg.rs` (新建)

---

## 3. 数据流分析

**现状**: 没有实现。

**需要**:
- 变量定义-使用链 (def-use chains)
- 活跃变量分析 (liveness analysis)
- 可达性分析 (reaching definitions)
- 用于更精确的未使用变量检测和重构安全性验证

**建议位置**: `crates/logos-semantic/src/dataflow.rs` (新建)
**依赖**: CFG (上面第2项)

---

## 4. 类型推断集成

**文件**: `crates/logos-semantic/src/type_infer.rs`

**现状**: 类型推断框架已有（TypeEnv、TypeConstraint、InferenceResult），
但从未在索引流程中调用。`ProjectIndexer::index_file()` 不运行类型推断。

**需要**:
- 在 `index_file()` 中调用类型推断
- 将推断结果存入 ProjectIndex
- 用于增强 hover 信息（显示推断类型）
- 用于增强补全（基于类型过滤）

---

## 5. 未使用符号检测 — 基于作用域的分析

**文件**: `crates/logos-semantic/src/unused.rs`

**现状**: 使用启发式的全文本搜索（`content.matches(&symbol.name).count()`）判断符号是否被使用。
这会导致同名符号的误报/漏报。

**需要**:
- 基于作用域的引用追踪（而非简单的文本匹配）
- 区分定义处和使用处
- 支持重导出 (`export { X }`) 的追踪
- 考虑动态引用（如 `obj[key]`）

**依赖**: 完善的符号表 + 作用域解析

---

## 6. 安全删除 — 基于引用图的分析

**文件**: `crates/logos-refactor/src/safe_delete.rs`

**现状**: 使用 `regex::Regex` 搜索符号名在文件中的出现次数来判断是否可以安全删除。
这与未使用检测类似，都是启发式的。

**需要**:
- 查询 call graph 和 dependency graph 确定引用
- 跨文件影响分析
- 提供受影响的文件列表供用户确认

**依赖**: 完善的 call graph (上面第1项)

---

## 优先级建议

1. **Call Graph callee 解析** — 影响最广，是所有高级分析的基础
2. **类型推断集成** — 框架已有，接入成本低
3. **未使用检测改进** — 用户可见的质量改善
4. **CFG** — 死代码检测等功能的基础
5. **数据流分析** — 高级优化，优先级最低
