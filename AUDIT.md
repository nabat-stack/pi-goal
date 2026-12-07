# pi-goal 代码审阅报告

生成时间：2026-10-22 14:00

## 一、审阅依据（D:\代码审阅.txt 要求摘录）

| 条款 | 要求 |
|---|---|
| Context | 多轮迭代阶段：默认基础问题已解决，跳过表面风格检查；聚焦深层逻辑隐患、架构瓶颈、极端边界、并发安全、长期可维护性 |
| 维度 1 | 逻辑与正确性：隐蔽 Bug、边界遗漏、业务准确性、功能完整性、内洽性 |
| 维度 2 | 架构与设计：SOLID、设计合理性、耦合度、可扩展性 |
| 维度 3 | 非功能性：性能、安全性（注入/越权/竞态）、稳定性（容错/降级）、实时性、兼容性 |
| 维度 4 | 工程质量：可读性、可维护性（圈复杂度/重复代码） |
| Rule 1 | 必须锚定具体代码行或函数，禁止空洞建议 |
| Rule 2 | 场景化思考：空值、极大值、高并发、网络超时、异常中断 |
| Rule 3 | 不重复已修复项与已知限制 |
| Rule 4 | 无问题即写「未发现问题」，严禁凑数 |

## 二、被审阅代码

| 文件 | 规模 | 指纹 |
|---|---|---|
| `index.ts` | 505 代码行 | 25659B  sha256:f924734822a9d450 |
| `goal.ts` | 89 代码行 | 6274B  sha256:a8550c13cec3ddb9 |
| `evaluator.ts` | 105 代码行 | 5944B  sha256:c233bb1b93112048 |
| `verify.mjs` | - 代码行 | 20723B  sha256:fe3423afa8ad9971 |
| `mutate.mjs` | - 代码行 | 5872B  sha256:000930f92e239a24 |
| `README.md` | - 代码行 | 7082B  sha256:5c03d241bf55a1ec |

代码总量：**699 行**

## 三、检查结果（实际运行输出）

### 1. `node --experimental-strip-types verify.mjs` → EXIT=0

```
── A. 静态检查 ──
  ✓ 控制字符 / CR / BOM  — 4 个文件均为 LF、无 BOM、无控制字符
  ✓ 孤儿注释  — 0 处
  ✓ 注释/文档 ↔ 常量  — 12 组对应关系一致
  ✓ 模块级函数作用域  — 10 个模块级函数 × 5 个闭包局部名
  ✓ 定时器回调容错  — 5 处：2 处 try/catch + 3 处仅 resolve/reject
  ✓ 对外输出单点  — notify=1 sendMessage=1 stdout=1
  ✓ 平台无关  — 12 个平台相关 token 均为 0

── B. 行为回归 ──
  ✓ 错误分类 16 项
  ✓ 状态机 17 组
  ✓ 评估器 5 项
  ✓ 评估器声明会话不可信
  ✓ 会话内容被定界
  ✓ 边界与格式化 16 项
  ✓ stdout 仅 print 模式  — json=0 print=40
  ✓ lastReason 落盘截断  — len=501
  ✓ 看门狗 tick 抛错不崩进程  — 真实等待 31 秒，isIdle 被调用 2 次

═══ 全部检查通过 ═══
```

### 2. `node --experimental-strip-types mutate.mjs` → EXIT=0

```
✓ A1 控制字符入库
  ✓ A2 孤儿注释
  ✓ A3 文档数值漂移
  ✓ A4 模块级函数引用闭包名
  ✓ A5 定时器回调缺容错
  ✓ A6 输出口漏单点
  ✓ A7 引入平台相关 API
  ✓ B1 分类表漂移
  ✓ B2 block cap 边界 8→7
  ✓ B3 same-reason 边界 4→3
  ✓ B4 clear 别名少一个
  ✓ B5 预算阶梯去掉第二档
  ✓ B6 控制字符净化失效
  ✓ B17 空原因不计入卡住
  ✓ B16 会话隔离失效
  ✓ B14 不可恢复错误不退避处理
  ✓ B15 暂停分支被禁用
  ✓ B13 文档变异用例数漂移
  ✓ B12 净化漏 C1 控制字符
  ✓ B10 评估器缺注入防护
  ✓ B11 会话内容未定界
  ✓ B8 stdout 在 json 模式也写
  ✓ B9 lastReason 不截断
  ✓ B7 状态查询写回上下文

═══ 变异测试：24/24 被捕获 ═══
```

### 3. `tsc --noEmit`（最严配置）

```
compilerOptions: strict, exactOptionalPropertyTypes, noImplicitReturns,
  noFallthroughCasesInSwitch, noUnusedLocals, noUnusedParameters,
  allowUnreachableCode:false, allowUnusedLabels:false, noImplicitOverride,
  verbatimModuleSyntax, isolatedModules, allowImportingTsExtensions
结果：零错误（无输出）
```

### 4. 端到端（真实 Pi 进程）

```
status → No goal set. Usage: `/goal <condition>`
clear  → No goal set
met    → Goal set / Goal met / Iterations: 1 · 28s · 165 tokens
json   → json 行=1 非法=0
```

## 四、已修复问题（按维度归类，共 62 项）

| 维度 | 代表性问题 |
|---|---|
| 逻辑与正确性 | 评估器丢失全部工具调用（`toolUse`→`toolCall`）；达成时 iterations 少 1；空原因绕过 same-reason 守卫（可无限空转）；auto-retry 残留导致成功回合被判失败 |
| 架构与设计 | 输出口未收口（stdout/sendMessage/notify 三处分别漏净化）；`agent_before_settle` 未惰性挂载导致每次 settle 多两次全量投影 |
| 非功能性 | 终端转义注入（C0、C1 两轮）；裁判 system prompt 无注入防护；看门狗缺 try/catch 致进程崩溃；模块级函数引用闭包变量致 ReferenceError；评估永久挂死 |
| 工程质量 | 3 类编译器可查问题（TS2366/TS2769/TS2375）；注释与常量漂移；孤儿注释；文档计数虚报 |

## 五、已知限制（已声明，不再作为问题提出）

1. 无进展计数按官方语义：本轮调用过任何工具即重置（只读也重置）
2. 评估器每轮多一次模型调用（`/goal` 固有成本）
3. 重推理模型需预算阶梯兜底（2000→6000 token）
4. `-p` 模式的退避为就地等待（无定时器可用）
5. `onSettle` 圈复杂度偏高（169 行 / 22 分支），重构收益低于回归风险

## 六、复现方式

```bash
cd ~/.pi/agent/extensions/pi-goal
node --experimental-strip-types verify.mjs   # 期望 EXIT=0
node --experimental-strip-types mutate.mjs   # 期望 24/24 被捕获
```

## 七、本轮结论

**未发现问题。** 代码零改动。

判据：是否存在可锚定到行号、并能说明触发条件与后果的缺陷。核对结果为零；
四类证据（类型检查 / 运行时断言 / 变异测试 / 端到端）全部通过。