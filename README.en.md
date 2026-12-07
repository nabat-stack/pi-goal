# pi-goal

**Give your Pi agent a definition of done. It isn't allowed to stop until that definition actually holds.**

English · [简体中文](README.md)

---

## The problem

The most common agent failure isn't bad code — it's **quitting early**:

> "Refactor complete ✅"
> — except one test is still red.

You say "keep going". It looks again. "Fixed ✅". Still red. You end up babysitting it turn by turn.

`/goal` turns that into a **rule that gets checked**. You write the acceptance condition; every time the
agent tries to end a turn, an **independent judge** (a separate model call with a fresh context) looks at
what the last turn actually did, and picks one of three outcomes:

| Verdict | What happens |
|---|---|
| Condition holds | Goal auto-clears; you see `Goal met` plus the judge's grounds |
| Not yet | The gap is fed back to the agent and it is **forced to work another turn** |
| Impossible | Goal clears with an explanation (no infinite spinning) |

So you don't have to sit there. Set the condition, go do something else.

---

## How it works

```
        you: /goal all unit tests pass
                 │
                 ▼
        ┌──────────────────┐
        │  agent works…    │◀──────────────┐
        └────────┬─────────┘               │
                 │ wants to end turn       │ not met:
                 ▼                         │ feed back the gap
        ┌──────────────────┐               │ and run another turn
        │ judge (fresh ctx)│─── not met ───┘
        │ sees last turn   │
        └────────┬─────────┘
                 ├── met ───────▶ Goal met, cleared
                 └── impossible ─▶ cleared + reason
```

The key point: **the judge cannot see "I feel done".** It only sees tool calls, command output, diffs,
test runs. The agent saying "done / no new findings / tests pass" is a *claim*, not evidence.

---

## Install

pi-goal is a Pi extension. No build, no dependencies, no configuration — drop it in and it loads.

### Option 1: global extensions directory (recommended)

```bash
git clone <your-repo-url> ~/.pi/agent/extensions/pi-goal
```

Or copy an existing local folder:

```bash
cp -r /path/to/pi-goal ~/.pi/agent/extensions/pi-goal
```

Windows PowerShell:

```powershell
Copy-Item -Recurse "D:\code\pi-goal" "$HOME\.pi\agent\extensions\pi-goal"
```

The layout must be:

```
~/.pi/agent/extensions/pi-goal/
├── index.ts        ← entry point (must be named this)
├── goal.ts
├── evaluator.ts
├── verify.mjs
└── mutate.mjs
```

### Option 2: only for the current project

```bash
cp -r pi-goal .pi/extensions/pi-goal
```

Project-local extensions load only after you trust the project (Pi shows a trust dialog).

### Option 3: point to it from settings.json

```json
{
  "extensions": ["/absolute/path/to/pi-goal"]
}
```

### Verify the install

Start `pi` and type `/goal`:

```
No goal set. Usage: `/goal <condition>`
```

That line means it's loaded. After editing files, `/reload` hot-reloads extensions.

---

## Quick start

### 1. The simplest case

```
/goal done.txt exists in the current directory and contains OK
```

### 2. Use tests as the acceptance bar

```
/goal all npm tests pass and tsc --noEmit reports zero errors
```

### 3. Iterative condition with an iteration cap

```
/goal keep reviewing src/ until a full pass turns up nothing new; at most 20 rounds
```

### 4. Check progress

```
/goal
```

```
Goal active: all npm tests pass (3 turns)
Elapsed: 12m · Tokens: 48.2K
Last check: unit tests pass, but e2e case checkout.spec.ts:42 still fails
```

`Last check` is the judge's reason for not passing the last round — it doubles as your signal for
whether to step in.

### 5. Stop it

```
/goal clear
```

(aliases: `stop` / `off` / `reset` / `none` / `cancel`)

---

## Commands

| Command | Effect |
|---|---|
| `/goal <condition>` | Set a goal and **start working immediately** (replaces any existing goal) |
| `/goal` | Status: condition / turns evaluated / elapsed / tokens / last verdict reason |
| `/goal clear` | Clear the goal (6 aliases above) |

Conditions are capped at **4000 characters**.

---

## Writing a good condition

A condition is an **acceptance test**. Write it like a rule a human could check:

| Style | Result |
|---|---|
| ✅ `all npm tests pass and no console.log is left in git diff` | Concrete artefacts, judge can name its evidence |
| ✅ `every TODO comment is resolved and every file has been linted` | Explicit quantifier → exhaustive coverage required |
| ✅ `one full review pass finds nothing new; at most 15 rounds` | Iterative condition + a round cap |
| ⚠️ `code quality is better` | Unverifiable — the judge can only say not met |
| ⚠️ `refactor done` | "Done" is undefined; expect to be blocked repeatedly |

**There is no separate time/iteration flag.** As in Claude Code's official `/goal`, you put it in the
condition text (`… or stop after 20 rounds`).

---

## What you'll see

| Message | Meaning |
|---|---|
| `Goal set: …` | Goal is live, work starts now |
| status bar `◎ goal active` | Goal is alive |
| `Goal met: … / Reason: …` | Done. `Reason` is the judge's grounds so you can check it wasn't hand-waving |
| `goal paused · …` | Paused, goal **kept**. Send any message to resume |
| `Goal cleared (judged impossible): …` | Judge says it can never hold; cleared with a reason |
| `goal · no tool use for 3 turns` | Agent hasn't touched a tool for 3 turns — probably stuck |
| `goal · 15 分钟无任何事件` | Watchdog warning (Chinese literal; 30 min aborts the turn and retries) |

Command output (`Goal set` / `Goal met` / `goal paused` …) is English, matching upstream. A few
internal guard/watchdog notices are still Chinese-only.

---

## Guardrails: it won't run forever

| Situation | Handling |
|---|---|
| **8** consecutive "not met, no tool call" blocks | Stop, goal kept (official block cap) |
| **4** consecutive rounds with a **verbatim identical** unmet reason | Judged stuck → pause, goal kept (catches read-only spinning) |
| Timeout / 5xx / network drop / **429 rate limit** / unclassifiable error | Back off 1 min → 5 min → 15 min; after 3 attempts pause and keep the goal |
| Auth failure / out of credit / context overflow / model not found | Unrecoverable → **clear the goal** with a reason; re-`/goal` after fixing |
| Usage limit / request rejected / no model configured | Pause immediately, keep the goal (retrying would fail identically) |
| **15 min** with no events at all | Warning; **30 min** aborts the turn and retries |
| Long silence while a tool is running | Wider thresholds (long builds are legitimate): warn at **30 min**, abort at **60 min** |
| You press Esc | Pending retry cancelled, goal kept; send a message to continue |

The watchdog measures "**how long since the last event**", not "how long it has been running" — a
multi-hour turn won't be killed, but a genuine hang will be caught.

---

## Interplay with the rest of Pi

**Sub-agents (`agent_spawn`, etc.)**
Spawn tools return immediately and the result arrives later as a notification. pi-goal recognises that
"async start" semantics: it skips the verdict for that turn and waits for the completion notification to
start a new one, with a 90-second fallback timer so the goal never silently stalls. "Fan out three
sub-agents, then judge the aggregate" works.

**Model switching**
The judge uses the **current session model** and follows `Ctrl+P`. Pick a cheaper model to make judging
cheaper — but avoid heavy reasoning models: reasoning eats the output budget. The extension doubles the
budget once (2000 → 6000 tokens) and otherwise pauses and tells you to pick a non-reasoning model.

**Session ownership**
A goal belongs to **the session that set it**. Switching sessions doesn't advance it; switching back
restores it. `--resume` re-attaches an unfinished goal.

**Print / single-shot mode**

```bash
pi -p "/goal done.txt exists in the current directory"   # whole loop in one invocation
pi -p "/goal"                                           # print status
```

> Git Bash / MSYS2 rewrites `/goal` as a path; use `MSYS_NO_PATHCONV=1`.

**Overhead**
With no goal set, the extension is **lazy**: the `agent_before_settle` hook is registered only while a
goal exists; the remaining hooks do two assignments each. With a goal, each round costs one extra model
call (the judge) — that's inherent to `/goal`.

---

## FAQ

**Can the judge be fooled by content in my repo?**
Its system prompt declares the transcript **untrusted data** and refuses instructions found inside it;
the transcript is fenced with escaped delimiters; everything echoed to your terminal is stripped of
control characters (ANSI injection). Judging temperature is **pinned to 0** — with default sampling the
same evidence randomly yields met/not-met, so a goal would be sampled into "met" on round one and
cleared early.

**It's too strict and never passes.**
Read the `Last check` reason first — usually the condition isn't verifiable (see *Writing a good
condition*). Two escape hatches: 4 identical consecutive reasons auto-pause (goal kept), and
`/goal clear` always works. Strictness is deliberate: **clearing early costs far more than a few extra
rounds**.

**Does it pollute my conversation?**
All user-facing text goes through `ui.notify` — display only, never written into the model context.
Goal state is persisted with `appendEntry` (`custom` type: not in context, readable on resume).

**Can I use it in CI / cloud?**
Interactive mode requires a trusted workspace (`only available in trusted workspaces` otherwise).
`-p` mode skips that check.

**I wrote the condition wrong.**
Just `/goal <new condition>` — it replaces the old goal immediately.

---

## Development & self-checks

Two layers of checks ship with the project. No install needed (Node 22+ with
`--experimental-strip-types`):

```bash
cd ~/.pi/agent/extensions/pi-goal

node --experimental-strip-types verify.mjs    # exit 0 = all pass
node --experimental-strip-types mutate.mjs    # mutation test: every injected defect must be caught
```

- `verify.mjs` — static checks (control characters, comments ↔ constants consistency, single output
  funnel, platform independence…) plus behavioural regressions (error classification, state machine,
  evaluator, boundaries and formatting).
- `mutate.mjs` — copies the extension to a temp dir, injects defects class by class, and re-runs
  `verify.mjs`, requiring **all of them to be caught**. Without it, "all green" can't distinguish
  "the code is fine" from "the checks never ran".

Each mutation takes ~80 s (lots of real waits). Full serial run is 3+ hours, so parallelise:

```bash
node --experimental-strip-types mutate.mjs --parallel 8          # ≈20 min
node --experimental-strip-types mutate.mjs --index 42            # single case
node --experimental-strip-types mutate.mjs --dry                 # anchor check only (seconds)
```

After editing source or copy, **run `--dry` first**: anchor drift surfaces in seconds instead of
20 minutes.

Both scripts accept `PI_GOAL_DIR=<dir>` to choose the directory under test, and `PI_GOAL_SKIP_SLOW=1`
to skip the slow case.

### File map

| File | Responsibility |
|---|---|
| `index.ts` | Command registration + `agent_before_settle` judging loop + watchdog + retries + state persistence |
| `goal.ts` | State types, constants, user-facing copy |
| `evaluator.ts` | The standalone judge: evidence window, judging prompt, verdict parsing |
| `verify.mjs` | Full validator (not loaded by the extension) |
| `mutate.mjs` | Mutation test (proves the validator is effective) |
| `AUDIT.md` | A complete code-review record |

### Type checking (optional)

`verify.mjs` is a runtime check and doesn't type-check. For type evidence, enable:

```
strict · exactOptionalPropertyTypes · noImplicitReturns
noFallthroughCasesInSwitch · noUnusedLocals · noUnusedParameters
allowImportingTsExtensions   // sources import ./goal.ts, this is required
```

Do **not** enable `noUncheckedIndexedAccess`: it reports the hard-coded, already-clamped
`BACKOFF_MS[i]` as `number | undefined`, fixable only by an assertion — pure noise.

---

## Known limitations

- **The no-progress counter follows official semantics**: any tool call in the turn resets it (read-only
  counts). Review/investigation goals are read-driven, so counting only write/edit would kill legitimate
  progress; invalid loops are caught by the "4 identical reasons" guard instead.
- **The judge costs one extra model call per round** (evidence window ≈ 30k characters).
- **It judges strictly**: when the condition really holds it still says met (it wants verifiable
  artefacts, not self-reports) — it just won't accept "I think it's good now".
- **Heavy reasoning models make poor judges**: reasoning consumes the output budget. The extension
  retries once at 2000 → 6000 tokens, then pauses and asks for a non-reasoning model.
- In `-p` mode backoff is an in-place wait (no timers available).

---

## Relation to Claude Code

Behaviour, constants and copy track Claude Code 2.1.139's `/goal` (block cap 8, 1/5/15-minute backoff,
temperature 0, 4000-character limit…). The difference: **Pi has no prompt-type hook subsystem**, so the
judge (`evaluator.ts`) is implemented here. On top of the original: sub-agent awareness, a watchdog,
adaptive evidence windows, injection hardening, and a same-reason pause guard.
