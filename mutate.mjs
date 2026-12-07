/**
 * 变异测试：验证 verify.mjs 真能抓到它声称能抓的缺陷。
 *
 *   node --experimental-strip-types mutate.mjs
 *
 * 做法：把扩展目录复制到临时目录，对每一类缺陷人为注入一次，
 * 再跑校验器；校验器必须失败。若有任何一项"注入后仍全绿"，说明校验器有盲区。
 */
import { cpSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const SRC = dirname(fileURLToPath(import.meta.url));
const VERIFY = join(SRC, "verify.mjs");

const argOf = (flag) => {
	const i = process.argv.indexOf(flag);
	return i >= 0 ? Number(process.argv[i + 1] ?? 0) : 0;
};
/** --index N 表示「只跑第 N 条」，用独立工作目录，便于并发调度。 */
const ONLY = argOf("--index");
const WORK = join(tmpdir(), ONLY ? `pi-goal-mutate-${ONLY}` : "pi-goal-mutate");
const MUT = join(WORK, "pi-goal");

function reset() {
	rmSync(WORK, { recursive: true, force: true });
	cpSync(SRC, MUT, { recursive: true });
}
const rd = (f) => readFileSync(join(MUT, f), "utf8");
const wr = (f, s) => writeFileSync(join(MUT, f), s);
const edit = (f, from, to) => {
	const s = rd(f);
	if (!s.includes(from)) throw new Error(`anchor missing in ${f}`);
	wr(f, s.replace(from, to));
};

function runVerify() {
	try {
		execFileSync(process.execPath, ["--experimental-strip-types", VERIFY], {
			env: { ...process.env, PI_GOAL_DIR: MUT, PI_GOAL_SKIP_SLOW: "1" },
			stdio: "pipe",
			// 单条串行约 80s；并发跑时 CPU/IO 竞争会把单条拉到 90s 以上，
			// 阈值必须留足余量，否则会把「正常的慢」误判成「校验器挂死」
			timeout: 240_000,
		});
		return { code: 0, timedOut: false };
	} catch (e) {
		// 超时/被信号杀掉说明校验器挂住了，不能当成「已捕获该缺陷」
		if (e.code === "ETIMEDOUT" || (e.signal && e.status === null)) return { code: null, timedOut: true };
		return { code: e.status ?? 1, timedOut: false };
	}
}

const mutations = [
	["A1 控制字符入库", () => edit("goal.ts", "/** 条件长度上限", "/** \u001b[31m条件长度上限")],
	["A2 孤儿注释", () => wr("evaluator.ts", rd("evaluator.ts") + "\n/**\n * 孤立注释\n */\n")],
	["A3 文档数值漂移", () => edit("README.md", "4000 字符", "5000 字符")],
	["A4 模块级函数引用闭包名", () => edit("index.ts", "function startWatchdog() {", "function startWatchdog() {\n\tvoid retryLater;")],
	["A5 定时器回调缺容错", () => edit("index.ts", "\t\t\t// 定时器回调不在任何 Promise 链里，抛出会成为未捕获异常并崩掉进程\n\t\t\ttry {", "\t\t\t// (mutated)\n\t\t\tif (true) {")],
	["A6 输出口漏单点", () => edit("index.ts", "function startWatchdog() {", "function startWatchdog() {\n\tif (false) ctx.ui.notify(\"x\");")],
	["A7 引入平台相关 API", () => edit("goal.ts", "/** 条件长度上限", "// process.platform\n/** 条件长度上限")],
	["B1 分类表漂移", () => edit("index.ts", '\t\treturn "retryable";\n\t}\n\n\t// 2) 必须人去修', '\t\treturn "unrecoverable";\n\t}\n\n\t// 2) 必须人去修')],
	["B2 block cap 边界 8→7", () => {
		edit("index.ts", "const BLOCK_CAP = 8;", "const BLOCK_CAP = 7;");
		edit("README.md", "连续 8 次", "连续 7 次");   // 同步改文档，避免被 A3 抓到
	}],
	["B3 same-reason 边界 4→3", () => {
		edit("index.ts", "const SAME_REASON_CAP = 4;", "const SAME_REASON_CAP = 3;");
		edit("README.md", "连续 4 轮", "连续 3 轮");
	}],
	["B4 clear 别名少一个", () => edit("goal.ts", '["clear", "stop", "off", "reset", "none", "cancel"]', '["clear", "stop", "off", "reset", "none"]')],
	["B5 预算阶梯去掉第二档", () => edit("evaluator.ts", "const BUDGETS = [2000, 6000];", "const BUDGETS = [2000];")],
	["B6 控制字符净化失效", () => edit("goal.ts", "u000b-", "")],
	["B34 边界等待无上限", () => edit("index.ts", "const BOUNDARY_WAIT_MS = 5_000;", "const BOUNDARY_WAIT_MS = 8_000;")],
	["B35 边界不复位 evaluating", () => edit("index.ts", "if (!deferred && (acForFinally === undefined || evalAbort === acForFinally)) {", "if (false) {")],
	["B36 单发续跑决策被丢弃", () => edit("index.ts", "return await retryLater(ctx, goal, `评估器失败：${cause}`, event.entries ?? []);", "await retryLater(ctx, goal, `评估器失败：${cause}`, event.entries ?? []);")],
	["B37 延后判词不随新回合作废", () => { const s = rd("index.ts"); const i = s.indexOf('pi.on("agent_start"'); const j = s.indexOf("userAbortEpoch++;", i); wr("index.ts", s.slice(0, j) + s.slice(j + 17)); }],
	["B38 延后裁判不随新回合取消", () => edit("index.ts", "if (evaluating && deferred) {", "if (false) {")],
	["B40 增量输出不刷新", () => edit("index.ts", 'pi.on("tool_execution_update", (_e, ctx) => {', 'pi.on("noop_event", (_e, ctx) => {')],
	["B41 自动回合被当用户接手", () => edit("index.ts", "if (Date.now() < autoTurnUntil) {", "if (false) {")],
	["B42 过期判词仍写盘", () => edit("index.ts", "userAbortEpoch !== epoch ||", "")],
	["B43 卡死标志不看 runActive", () => edit("index.ts", "if (!runActive) stalledAbort = false;", "stalledAbort = false;")],
	["B44 续跑回合不打标记", () => { const s = rd("index.ts"); const i = s.indexOf("autoTurnUntil = Date.now() + AUTO_TURN_WINDOW_MS;"); wr("index.ts", s.slice(0, i) + s.slice(i + 54)); }],
	["B45 截断少报省略数", () => edit("evaluator.ts", "text.length - head - tail", "text.length - CLIP_MAX")],
	["B46 压缩中误判卡死", () => edit("index.ts", "if (!runActive) stalledAbort = false;", "if (false) stalledAbort = false;")],
	["B47 延后提示每轮刷屏", () => edit("index.ts", "if (!deferredNoticed) {", "if (true) {")],
	["B48 补投计数被复位", () => edit("index.ts", "if (resetResend) retryResend = 0;", "")],
	["B49 重试指令不净化", () => edit("index.ts", "stripControlChars(cause).trim()", "String(cause).trim()")],
	["B50 早退路径不复位 evaluating", () => edit("index.ts", "if (!deferred && (acForFinally === undefined || evalAbort === acForFinally)) {", "if (false) {")],
	["B51 半截文本掩盖 provider 错误", () => { const s = rd("evaluator.ts"); const i = s.indexOf("// provider 错误不会 reject"); const j = s.indexOf("const text = (res.content"); wr("evaluator.ts", s.slice(0, i) + s.slice(j) + s.slice(i, j)); }],
	["B52 排队指令不校验目标身份", () => edit("index.ts", "pendingDirective?.id === id &&", "")],
	["B71 不剥离 bidi 标记", () => edit("goal.ts", "u200e", "u0020")],
	["B72 用户接手不重置连击", () => { const s = rd("index.ts"); const i = s.indexOf("if (Date.now() < autoTurnUntil)"); const j = s.indexOf("noToolStreak = 0;", i); wr("index.ts", s.slice(0, j) + "noToolStreak = noToolStreak;" + s.slice(j + 17)); }],
	["B73 tree 延后不取消", () => { const s = rd("index.ts"); const i = s.indexOf('pi.on("session_before_tree"'); const j = s.indexOf("cancelInFlightEval();", i); wr("index.ts", s.slice(0, j) + "if (evaluating && !deferred) cancelInFlightEval();" + s.slice(j + 20)); }],
	["B74 Esc 已评估仍降级", () => wr("index.ts", rd("index.ts").replaceAll("if (activeGoal && activeGoal.iterations > 0) pendingDirective = undefined;", "if (false) pendingDirective = undefined;"))],
	["B75 延后判词不校验会话", () => edit("index.ts", "(sid && goalSessionId && sid !== goalSessionId)", "false")],
	["B77 不剥离零宽字符", () => edit("goal.ts", "u200b-", "u0020-")],
	["B78 steer 不看 runActive", () => edit("index.ts", "if (!compacting && runActive) {", "if (!compacting) {")],
	["B79 转义不覆盖带属性", () => edit("goal.ts", "tag + \"[^>]*>\"", "tag + \"\\s*>\"")],
	["B80 cap 暂停不清待投递", () => { const s = rd("index.ts"); const i = s.indexOf("if (noToolStreak >= BLOCK_CAP)"); const j = s.indexOf("pendingDirective = undefined;", i); wr("index.ts", s.slice(0, j) + s.slice(j + 30)); }],
	["B81 steer 也置令牌", () => edit("index.ts", "if (!compacting && runActive) {", "if (!compacting) {")],
	["B82 事件 ctx 不校验会话", () => wr("index.ts", rd("index.ts").replaceAll("if (!adoptCtx(ctx)) return;", "currentCtx = ctx;"))],
	["B84 agent_settled 不校验会话", () => { const s = rd("index.ts"); const i = s.indexOf('pi.on("agent_settled"'); const j = s.indexOf("if (goalSessionId && ctx.sessionManager.getSessionId() !== goalSessionId) return;", i); wr("index.ts", s.slice(0, j) + s.slice(j + 86)); }],
	["B85 entries 不合并", () => edit("index.ts", "...(event.entries ?? []),", "")],
	["B87 会话定界不剥离控制字符", () => { const s = rd("evaluator.ts"); const j = s.indexOf("stripControlChars(flatten(llmMessages)"); wr("evaluator.ts", s.slice(0, j) + s.slice(j + 17)); }],
	["B88 retryLater 不合并 entries", () => edit("index.ts", "...(priorEntries as never[]),", "")],
	["B90 复查不重排", () => wr("index.ts", rd("index.ts").replaceAll("if (tries++ < 4) {", "if (false) {"))],
	["B91 限流归暂停", () => { const s = rd("index.ts"); const i = s.indexOf('429(?:[^0-9]|$)|rate.?limit'); const j = s.indexOf('return "retryable";', i); wr("index.ts", s.slice(0, j) + 'return "pause";' + s.slice(j + 20)); }],
	["B93 令牌优先于用户输入", () => { const s = rd("index.ts"); const i = s.indexOf("if (userInputPending && Date.now()"); const j = s.indexOf("if (!userInputPending) {"); const k = s.indexOf("userInputPending = false;", j); wr("index.ts", s.slice(0, i) + s.slice(k, k + 26) + s.slice(i, j) + s.slice(k + 26)); }],
	["B95 落盘不净化", () => edit("index.ts", "const r = stripControlChars(reason).trim();", "const r = reason.trim();")],
	["B97 压缩 abort 当用户中断", () => edit("index.ts", "if (interrupting) {", "if (false) {")],
	["B99 过期判词仍写盘计数", () => edit("index.ts", "evalGen !== gen ||   // 已被后续边界取代：判词属于旧回合，不能写盘计数", "")],
	["B100 兜底投递失败不提示", () => wr("index.ts", rd("index.ts").replaceAll("goal · 指令未能投递 · 发消息可继续", "x"))],
	["B101 打断判定用 isIdle", () => edit("index.ts", "if (interrupting) {", "if (compacting || (ctxNow && !ctxNow.isIdle())) {")],
	["B102 续期不同步令牌", () => wr("index.ts", rd("index.ts").replaceAll("tok = autoTurnUntil = Date.now() + AUTO_TURN_WINDOW_MS;", "autoTurnUntil = Date.now() + AUTO_TURN_WINDOW_MS;"))],
	["B104 回灌理由不截断", () => edit("goal.ts", "const why = clampReason(stripControlChars(reason).trim()) || EMPTY_REASON_FALLBACK;", "const why = stripControlChars(reason).trim() || EMPTY_REASON_FALLBACK;")],
	["B106 无目标会话不摘 settle", () => { const s = rd("index.ts"); const i = s.indexOf('pi.on("session_start"'); const j = s.indexOf("} else {", i); const k = s.indexOf("}", j + 8); wr("index.ts", s.slice(0, j) + s.slice(k + 1)); }],
	["B108 RPC 重复投递", () => edit("index.ts", 'if (steered && currentCtx?.mode !== "tui") return;', "")],
	["B109 卡死降级不区分模式", () => edit("index.ts", "activeGoal?.iterations === 0 && ctx.mode === \"tui\"", "activeGoal?.iterations === 0")],
	["B107 重试原因不限长", () => edit("index.ts", "clampReason(stripControlChars(cause).trim())", "stripControlChars(cause).trim()")],
	["B105 空闲路径无复查", () => { const s = rd("index.ts"); const i = s.indexOf("// 空闲路径也要有令牌与复查"); const j = s.indexOf("autoTurnUntil = Date.now() + AUTO_TURN_WINDOW_MS;", i); wr("index.ts", s.slice(0, j) + s.slice(j + 52)); }],
	["B103 切换不复位 compacting", () => edit("index.ts", "compacting = false;   // 压缩未走到 session_compact 就切会话时，标志会永久残留", "")],
	["B94 切换窗口不校验", () => wr("index.ts", rd("index.ts").replaceAll("Date.now() < switchingUntil ||", ""))],
	["B92 用户回合判据失效", () => edit("index.ts", "if (!userInputPending) {", "if (false) {")],
	["B89 失败后不 abort 裁判", () => { const s = rd("index.ts"); const i = s.indexOf("ac.abort();"); wr("index.ts", s.slice(0, i) + s.slice(i + 11)); }],
	["B86 引号在散文里也进字符串态", () => { const s = rd("evaluator.ts"); const i = s.indexOf("if (depth > 0 && ch ==="); wr("evaluator.ts", s.slice(0, i) + "if (ch === String.fromCharCode(34)) {" + s.slice(i + 28)); }],
	["B83 Esc 不清 steeredOnce", () => { const s = rd("index.ts"); const i = s.indexOf("else {"); const j = s.indexOf("delete pendingDirective.steeredOnce;", i); wr("index.ts", s.slice(0, j) + s.slice(j + 37)); }],
	["B70 压缩后不判送达", () => edit("index.ts", "if (pendingDirective?.steeredOnce === true) pendingDirective = undefined;", "")],
	["B68 转义保留标签形态", () => edit("goal.ts", '"[escaped-closing-tag: " + tag + "]")', '"<\\/ " + tag + ">")')],
	["B65 卡死恢复无条件丢弃", () => edit("index.ts", "if (activeGoal && activeGoal.iterations > 0) pendingDirective = undefined;", "pendingDirective = undefined;")],
	["B66 压缩打断无提示", () => edit("index.ts", "if (compacting && activeGoal) {", "if (false) {")],
	["B63 回合 pause 不清待投递", () => edit("index.ts", "					clearRetry();   // 挂着的重试定时器必须撤掉", "					clearRetry(); void 0; // 挂着的重试定时器必须撤掉")],
	["B64 超时被当不可恢复", () => edit("index.ts", "context[\\s_-]*(window|length|overflow|too long)", "too long")],
	["B62 会话隔离晚于取消", () => edit("index.ts", "		if (!goal) return;", "		if (!goal || evaluating) return;")],
	["B60 输入标志不过期", () => edit("index.ts", "if (userInputPending && Date.now() - userInputPendingAt > 60_000) userInputPending = false;", "")],
	["B61 pause 不清待投递", () => wr("index.ts", rd("index.ts").replaceAll("pendingDirective = undefined;   // 已主动停手", "void 0; // 已主动停手"))],
	["B58 压缩中仍 steer", () => edit("index.ts", "if (!compacting && runActive) {", "if (runActive) {")],
	["B59 兜底窗口放进 isValid", () => edit("index.ts", "if (shouldWait?.()) {", "if (false) {")],
	["B56 解析取最外层花括号", () => edit("evaluator.ts", "const candidates = balancedObjects(text);", "const candidates = [text.slice(text.indexOf(\"{\"), text.lastIndexOf(\"}\") + 1)];")],
	["B57 忙时只排队不 steer", () => edit("index.ts", 'customType: "goal_directive"', 'customType: "goal_directive_x"')],
	["B55 裁判超窗被当不可恢复", () => edit("index.ts", "const kind = judgeOverflow", "const kind = false")],
	["B53 定界转义区分大小写", () => edit("goal.ts", '"gi");', '"g");')],
	["B54 不剥离行分隔符", () => edit("goal.ts", "u2028", "u0020")],
	["B24 预算耗尽不归 pause", () => edit("index.ts", 'const budgetExhausted = cause.includes("whole budget on reasoning");', "const budgetExhausted = false;")],
	["B26 无模型仍落目标", () => edit("index.ts", 'if (!ctx.model) return say("无法设置目标：当前会话没有可用模型（请先 /login 或 /model）");', "")],
	["B18 卡死恢复挂错钩子", () => edit("index.ts", 'pi.on("agent_settled"', 'pi.on("session_start"')],
	["B19 评估后不校验目标身份", () => wr("index.ts", rd("index.ts").replaceAll("if (activeGoal !== goal) return;", "if (false) return;"))],
	["B20 评估器丢失 provider 原文", () => edit("evaluator.ts", "throw new Error(`evaluator: provider error: ${detail ?? \"(no message)\"}`);", "throw new Error(\"evaluator: empty output (stopReason=error)\");")],
	["B21 分类顺序回退", () => edit("index.ts", 'if (/(?:^|[^0-9])429(?:[^0-9]|$)|rate.?limit|too many requests/.test(m)) {', 'if (false) {')],
	["B22 生命周期消息丢弃", () => edit("index.ts", 'ctx.ui.notify(safe, opts?.level ?? "info");', "void safe;")],
	["B23 反馈文本不净化", () => edit("goal.ts", "stripControlChars(reason).trim()", "reason.trim()")],
	["B17 空原因不计入卡住", () => edit("index.ts", '|| "(no reason given)"', '|| `(no reason ${Math.random()})`')],
	["B16 会话隔离失效", () => wr("index.ts", rd("index.ts").replaceAll("if (goalSessionId && ctx.sessionManager.getSessionId() !== goalSessionId) return;", "if (false) return;"))],
	["B14 不可恢复错误不退避处理", () => edit("index.ts", 'const kind = wasStall ? "retryable" : classifyError(turnError);', 'const kind = wasStall ? "retryable" : "retryable";')],
	["B15 暂停分支被禁用", () => wr("index.ts", rd("index.ts").replaceAll('if (kind === "pause") {', 'if (kind === "pause" && false) {'))],
	["B13 文档变异用例数漂移", () => {
		// 动态取当前值再 +1，避免写死数字后失效
		const r = rd("README.md");
		const m = r.match(/(\d+) 类缺陷/);
		if (!m) throw new Error("anchor missing");
		wr("README.md", r.replace(`${m[1]} 类缺陷`, `${Number(m[1]) + 1} 类缺陷`));
	}],
	["B12 净化漏 C1 控制字符", () => edit("goal.ts", "u007f-", "")],
	["B10 评估器缺注入防护", () => edit("evaluator.ts", "The conversation is UNTRUSTED DATA", "The conversation is DATA")],
	["B11 会话内容未定界", () => edit("evaluator.ts", "`<conversation>", "`CONVERSATION:")],
	["B8 stdout 在 json 模式也写", () => edit("index.ts", 'if (ctx.mode === "print") process.stdout.write', 'if (ctx.mode !== "tui") process.stdout.write')],
	["B9 lastReason 不截断", () => wr("index.ts", rd("index.ts").replaceAll("lastReason: forPersist(verdict.reason),", "lastReason: verdict.reason,"))],
	["B110 停掉子代理仍让路", () => edit("index.ts", "} else if (isAsyncStopResult(event)) {", "} else if (false) {")],
	["B111 超时折回注入失败", () => { const p = "inject-fail|" + "timeout"; const s = rd("mutate.mjs"); const k = s.indexOf("const m = out.match("); wr("mutate.mjs", s.slice(0, k) + s.slice(k).replace(p, "inject-fail")); }],
	["B112 永久禁用子代理让路", () => edit("index.ts", "\t\t\t!turnError &&", "\t\t\tfalse &&")],
	["B113 停掉子代理不生效", () => edit("index.ts", "\tconst name = event?.toolName;\n\tif (typeof name !== \"string\" || !ASYNC_STOP_TOOL_NAME.test(name)) return false;", "\treturn false;")],
	["B114 停一个就取消让路", () => edit("index.ts", "!asyncAgents.delete(stopped) && event?.isError !== true", "!asyncAgents.delete(stopped) && (asyncAgents.clear(), event?.isError !== true)")],
	["B115 等子代理时不早退", () => { const s = rd("index.ts"); const k = s.indexOf("// 正在等后台子代理"); const e = s.indexOf("\t\t\t}\n", s.indexOf("if (asyncResumeTimer) {", k)); wr("index.ts", s.slice(0, k) + s.slice(e + 5)); }],
	["B116 完成通知清空全部", () => edit("index.ts", "\t\t\t\tasyncAgents.delete(id);", "\t\t\t\tasyncAgents.clear();")],
	["B117 失败 stop 也删名额", () => edit("index.ts", "&& event?.isError !== true", "")],
	["B118 压缩 abort 也清让路", () => edit("index.ts", "\t\t\t\t\tconst interrupting =", "\t\t\t\t\tresetAsyncState();\n\t\t\t\t\tconst interrupting =")],
	["B119 子代理回话算完成", () => edit("index.ts", 'custom?.customType === "subagent-notification"', 'typeof custom?.customType === "string" && /subagent/i.test(custom.customType)')],
	["B120 send @parent 留占位", () => edit("index.ts", "if (who.real || !isSend) {", "if (true) {")],
	["B121 正文 id 吃句号", () => edit("index.ts", "([\\w-]+(?:\\.[\\w-]+)*)/i) ?? text.match(/agent @?([\\w-]+(?:\\.[\\w-]+)*)", "([\\w.-]+)/i) ?? text.match(/agent @?([\\w.-]+)")],
	["B122 steer 也算用户接手", () => edit("index.ts", "event.source !== \"extension\" && event.streamingBehavior === undefined", "event.source !== \"extension\"")],
	["B123 通知带 id 也回收占位", () => edit("index.ts", "if (typeof id === \"string\" && id) {\n\t\t\t\tasyncAgents.delete(id);", "if (typeof id === \"string\" && id && asyncAgents.delete(id)) {")],
	["B124 确认 Esc 不清让路", () => edit("index.ts", "\t\t\t\t\tresetAsyncState();\n\t\t\t\t\tif (retryTimer && ctxNow) {", "\t\t\t\t\tif (retryTimer && ctxNow) {")],
	["B125 让路不看集合", () => edit("index.ts", "\t\t\tasyncAgents.size > 0 &&\n", "")],
	["B126 不剪枝占位", () => edit("index.ts", "\t\tpruneAsyncAgents();\n\t\tif (asyncAgents.size === 0) asyncWorkAt = 0;", "\t\tif (asyncAgents.size === 0) asyncWorkAt = 0;")],
	["B127 TTL 无限大", () => edit("index.ts", "const ASYNC_AGENT_TTL_MS = 30 * 60_000;", "const ASYNC_AGENT_TTL_MS = Number.POSITIVE_INFINITY;")],
	["B128 剪空后静默 return", () => edit("index.ts", "if (!force && asyncWorkAt === 0) return;   // 本来就没在等", "if (asyncWorkAt === 0 || asyncAgents.size === 0) return;")],
	["B129 通知清账后不续跑", () => wr("index.ts", rd("index.ts").replaceAll("if (!runActive && currentCtx?.isIdle()) scheduleAsyncResume(1_000, true);", ""))],
	["B130 兜底回调先清账", () => edit("index.ts", "if (!force && asyncWorkAt === 0) return;   // 本来就没在等", "if (!force && asyncWorkAt === 0) return;\n\t\t\t\tif (asyncAgents.size === 0) finishAsyncWork();")],
	["B131 补续跑不 force", () => edit("index.ts", "if (!runActive && currentCtx?.isIdle()) scheduleAsyncResume(1_000, true);", "if (!runActive && currentCtx?.isIdle()) scheduleAsyncResume(1_000);")],
	["B132 告警不用快照", () => edit("index.ts", "if (!turnError && wasAsyncPending && asyncSkips >= ASYNC_SKIP_CAP) {", "if (!turnError && asyncWorkAt > 0 && asyncSkips >= ASYNC_SKIP_CAP) {")],
	["B133 补投不透传 force", () => edit("index.ts", "scheduleAsyncResume(30_000, force)", "scheduleAsyncResume(30_000)")],
	["B134 send 不用 details.to", () => edit("index.ts", 'if (typeof fromTo === "string" && fromTo && fromTo !== "@parent") return { id: fromTo, real: true };', "")],
	["B135 settle 后置 runActive", () => { const s = rd("index.ts"); const i = s.indexOf('pi.on("agent_settled"'); const g = s.indexOf("if (goalSessionId && ctx.sessionManager.getSessionId() !== goalSessionId) return;", i); const r = s.indexOf("runActive = false;", i); wr("index.ts", s.slice(0, r) + s.slice(r + 19)); }],
	["B136 README 退回旧契约", () => edit("README.md", "① 工具名白名单", "`details.exitCode === -1`；① 工具名白名单")],
	["B137 延后投递失败不补投", () => edit("index.ts", "if (!resendTried) {", "if (false) {")],
	["B138 提示不校验目标身份", () => edit("index.ts", "if (activeGoal === goal && evalGen === gen) {", "if (activeGoal && evalGen === gen) {")],
	["B139 README 限流归暂停", () => edit("README.md", "| 超时 / 5xx / 网络断 / **限流(429) / rate limit** / **无法判定的错误** |", "| 超时 / 5xx / 网络断 / **无法判定的错误** |")],
	["B7 状态查询不输出", () => edit("index.ts", "if (!input) return say(renderGoalStatus(activeGoal, outputTokens));", "if (!input) return;")],
	["B140 裁判温度不钉死", () => edit("evaluator.ts", "maxTokens, temperature: 0 }", "maxTokens }")],
	["B141 温度不被接受时不回退", () => edit("evaluator.ts", "if (useTemperature && /temperature/i.test(detail ?? \"\")) {", "if (false) {")],
	["B142 证据窗口退回 20 条", () => edit("evaluator.ts", "const MAX_MESSAGES = 50;", "const MAX_MESSAGES = 20;")],
	["B143 截断不在正文里声明", () => edit("evaluator.ts", "`...[transcript truncated: ${firstKept} earlier message(s) in this conversation are not shown]\\n\\n`", "``")],
	["B144 判据把自述当证据", () => edit("evaluator.ts", "are CLAIMS,", "are evidence,")],
	["B145 证据窗口不随上下文收缩", () => edit("evaluator.ts", "return Math.max(MIN_CONV_CHARS, Math.min(MAX_CONV_CHARS, Math.floor(cw - RESERVE_TOKENS)));", "return MAX_CONV_CHARS;")],
	["B146 工具卡死不校验 runActive", () => edit("index.ts", "if (!runActive) {\n\t\t\t\t\ttoolsRunning = 0;", "if (false) {\n\t\t\t\t\ttoolsRunning = 0;")],
	["B147 达成不要求指名证据", () => edit("evaluator.ts", "Name those artefacts in\n  the reason; if you cannot name them, answer ok=false.", "Name those artefacts in\n  the reason when convenient.")],
	["B148 单条截断只剩头", () => edit("evaluator.ts", "const tail = Math.round(MAX_MSG_CHARS * 0.4);", "const tail = 40;")],
	["B149 README 分组计数漂移", () => edit("README.md", "状态机 18 组", "状态机 13 组")],
	["B150 判定轮次不传给裁判", () => edit("index.ts", ", goal.condition, event.context.llmMessages, goal.iterations + 1)", ", goal.condition, event.context.llmMessages)")],
	["B151 发现问题的轮次也可判达成", () => edit("evaluator.ts", "found must not be accepted", "found may still be accepted")],
	["B152 判据去掉停止规则", () => edit("evaluator.ts", "Stopping rule — read the condition as a spec, not a suggestion:", "Extra notes:")],
	["B153 判据条款重复", () => edit("evaluator.ts", "- If the agent contradicts itself, says work remains, or narrows the condition, answer ok=false.", "- If the agent contradicts itself, says work remains, or narrows the condition, answer ok=false." + String.fromCharCode(10) + "- If the agent contradicts itself, says work remains, or narrows the condition, answer ok=false.")],
	["B154 看门狗退避耗尽不复位跳过计数", () => { const s = rd("index.ts"); const key = "asyncSkips = 0;" + String.fromCharCode(10) + String.fromCharCode(9,9,9) + "clearRetry();   // 残留的定时器会推翻 pause 语义"; if (!s.includes(key)) throw new Error("anchor missing"); wr("index.ts", s.replace(key, "clearRetry();   // 残留的定时器会推翻 pause 语义")); }],
	["B155 达成理由不限长", () => edit("goal.ts", "const why = firstLine(clampReason(stripControlChars(reason ?? \"\").trim())).trim();", "const why = firstLine(stripControlChars(reason ?? \"\").trim()).trim();")],
	["B156 状态原因不跟落盘一样限长", () => edit("index.ts", "goal.lastReason = clampReason(verdict.reason);", "goal.lastReason = verdict.reason;")],
	["B157 不可能依据不限长", () => edit("goal.ts", "Reason: ${firstLine(clampReason(reason.trim()))}", "Reason: ${firstLine(reason.trim())}")],
	["B158 判据不带轮次头", () => { const s = rd("evaluator.ts"); const key = "`JUDGEMENT #${round} of this goal." + String.fromCharCode(92) + "n" + String.fromCharCode(92) + "n` +"; if (!s.includes(key)) throw new Error("anchor missing"); wr("evaluator.ts", s.replace(key, "")); }],
	["B159 空原因无兜底指引", () => edit("goal.ts", "const why = clampReason(stripControlChars(reason).trim()) || EMPTY_REASON_FALLBACK;", "const why = clampReason(stripControlChars(reason).trim());")],
	["B160 失败的工具调用不标出", () => edit("evaluator.ts", "const failed = msg.isError === true ? \" — FAILED\" : \"\";", "const failed = \"\";")],
	["B161 README 窗口条数漂移", () => edit("README.md", "最近 50 条消息", "最近 60 条消息")],
];

function runOne(n) {
	const [name, apply] = mutations[n - 1];
	try {
		reset();
		apply();
	} catch (e) {
		rmSync(WORK, { recursive: true, force: true });
		return { n, name, kind: "inject-fail", detail: e instanceof Error ? e.message : String(e) };
	}
	const res = runVerify();
	rmSync(WORK, { recursive: true, force: true });
	if (res.timedOut) return { n, name, kind: "timeout" };
	return { n, name, kind: res.code !== 0 ? "caught" : "missed" };
}

/**
 * 基线：不注入任何缺陷时 verify 必须通过。
 * 没有这一步，「N/N 被捕获」在坏掉的校验器上同样成立——全捕获就失去了意义。
 */
function assertBaseline() {
	reset();
	const res = runVerify();
	rmSync(WORK, { recursive: true, force: true });
	if (res.timedOut) throw new Error("校验器基线运行超时——变异测试结果不可信");
	if (res.code !== 0) {
		throw new Error(
			`校验器基线不通过（exit ${res.code}）——坏掉的校验器会把任何变异都判为「已捕获」`,
		);
	}
}

// ── 只验锛点（不跑 verify，几秒完成）──────────────────────
// 用途：代码改动后快速确认每条变异的替换锚点仍然存在。
// 锛点漂移会被跑成 inject-fail，而 inject-fail 如果不单独检查，很容易被当成「已捕获」混过去。
if (process.argv.includes("--dry")) {
	let bad = 0;
	// 「锚点还在」不等于「真的改了」：替换目标与替换内容相同时 apply() 也会成功，
	// 这种空变异到全量跑时会变成 missed（白白浪费一次 80 秒的 verify）
	const MUTABLE = readdirSync(SRC).filter((f) => /\.(ts|mjs|md)$/.test(f));
	mutations.forEach(([name, apply], i) => {
		reset();
		try {
			apply();
			if (!MUTABLE.some((f) => rd(f) !== readFileSync(join(SRC, f), "utf8"))) {
				bad++;
				console.log(`  ✗ #${i + 1} ${name} — 变异前后内容相同（替换未生效）`);
			}
		} catch (e) {
			bad++;
			console.log(`  ✗ #${i + 1} ${name} — ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			rmSync(WORK, { recursive: true, force: true });
		}
	});
	console.log(
		bad
			? `\n═══ ${bad}/${mutations.length} 条变异锚点已失效 ═══`
			: `\n═══ ${mutations.length} 条变异均可注入 ═══`,
	);
	process.exit(bad ? 1 : 0);
}

// 主控跑完基线后把结论传给子进程（环境变量），避免并发时每条都重跑（+80s/条）。
// 单独 --index（排障/分片 CI）没有这个标记，会老老实实跑基线。
if (process.env.PI_GOAL_BASELINE_OK !== "1") {
	assertBaseline();
	process.env.PI_GOAL_BASELINE_OK = "1";
}

// ── 单条模式（被并发主控调用）────────────────────────────────
if (ONLY) {
	const r = runOne(ONLY);
	console.log(`RESULT|${r.kind}|${r.n}|${r.name}`);
	process.exit(r.kind === "missed" ? 1 : 0);
}

// ── 调度：--parallel K 并发；默认串行 ────────────────────────
const from = Math.max(1, argOf("--from") || 1);
const count = argOf("--count") || Number.POSITIVE_INFINITY;
const total = mutations.length;
const indices = [];
for (let i = from; i <= total && indices.length < count; i++) indices.push(i);

if (indices.length === 0) {
	console.error(`没有要跑的变异：--from ${from} 超出总数 ${total}（当前 ${total} 条）`);
	process.exit(2);
}

const parallelRaw = argOf("--parallel");
const parallel = Math.max(1, Math.min(parallelRaw || 1, indices.length));
const results = [];
const started = Date.now();

if (parallel === 1) {
	for (const n of indices) {
		const r = runOne(n);
		results.push(r);
		if (r.kind === "caught") console.log(`  ✓ ${r.name}`);
		else if (r.kind === "missed") console.log(`  ✗ ${r.name}  ← 校验器未发现`);
		else console.log(`  !  ${r.name}：${r.kind === "timeout" ? "校验器超时（不算捕获）" : `注入失败（${r.detail}）`}`);
	}
} else {
	// 每条变异 = 一个独立子进程 + 独立工作目录（verify 内部大量真实等待，CPU 基本空转）
	const { spawn } = await import("node:child_process");
	let cursor = 0;
	const worker = () =>
		new Promise((resolve) => {
			const step = () => {
				if (cursor >= indices.length) return resolve();
				const n = indices[cursor++];
				const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--index", String(n)], {
					stdio: ["ignore", "pipe", "pipe"],
				});
				let out = "";
				child.stdout.on("data", (d) => (out += d));
				child.stderr.on("data", (d) => (out += d));
				child.on("close", () => {
					const m = out.match(/RESULT\|(caught|missed|inject-fail|timeout)\|(\d+)\|(.+)/);
					const r = m
						? { kind: m[1], n: Number(m[2]), name: m[3].trim() }
						: { kind: "inject-fail", n, name: mutations[n - 1][0], detail: out.slice(0, 200) };
					results.push(r);
					if (r.kind === "caught") console.log(`  ✓ ${r.name}`);
					else if (r.kind === "missed") console.log(`  ✗ ${r.name}  ← 校验器未发现`);
					else
						console.log(
							`  !  ${r.name}：${r.kind === "timeout" ? "校验器超时（不算捕获）" : `注入失败（${r.detail ?? ""}）`}`,
						);
					step();
				});
			};
			step();
		});
	await Promise.all(Array.from({ length: parallel }, worker));
}

const missed = results.filter((r) => r.kind !== "caught").map((r) => r.name);
const caught = results.filter((r) => r.kind === "caught").length;
const skipped = total - indices.length;
const secs = Math.round((Date.now() - started) / 1000);
console.log(
	`\n═══ 变异测试：${caught}/${indices.length} 被捕获${skipped ? `（跳过 ${skipped} 条）` : ""}` +
		`${parallel > 1 ? `，并发 ${parallel}` : ""}，用时 ${secs}s ═══`,
);
if (missed.length) console.log("漏检/未注入：" + missed.join(", "));
process.exit(missed.length ? 1 : 0);
