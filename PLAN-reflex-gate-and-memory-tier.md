# Plan: the Framework's reflex gate and memory tier, wired into Jarvis (fast)

Source: `C:\Bots\Framework` (seed0001/Framework, cloned by Jarvis on 2026-11-30).
Target: `C:\Bots\jarvis-fast`. Everything is ported into Jarvis's own folder in Node; nothing is imported from
the Framework folder.

**Status: approved by Travis and built, 2026-11-30.** One change from the Framework: its fact decay counts from a
fact's last use on every pass, so with passes every 8-18 minutes the same days were taken off again and again.
Here each pass counts only the time since the previous one (same 24-hour grace, same 30-day half-life). Measured
here: bge-m3 embeds a line in 20-50 ms when Ollama has it loaded, 3.4 s when it has to load it first.

## 1. Reflex gate

What it is in the Framework (`src/reflex_gate.py`, `src/reflex_memory.py`): every tool call goes through a gate
before it runs. Each tool has a risk tier. Safe tools run at once. Everything else stops and asks Travis: approve,
deny, or redirect ("no, do this instead"). Every decision is remembered as a pattern (the tool plus what kind of
call it was). After enough approvals of the same pattern it runs without asking. Two denials of the same pattern and
it always asks. If Travis doesn't answer in time, standard calls go ahead and high-risk calls are refused. Every
decision is logged.

How it works in Jarvis:
- Jarvis asks out loud in the call, or in text where he was asked: "Sir, I want to <what and why>. Go ahead?"
- Travis answers "yes / go ahead", "no", or "no, do X instead". In voice, his next line is the answer (no wake word
  needed for it). In text, his next message.
- Approved: the tool runs and the reply carries on. Denied: Jarvis is told it was denied and says so. Redirected:
  Jarvis is told what to do instead and does that.
- "Stop" while a gate is waiting counts as a deny for that call and stops the turn (the Framework's interrupt).

Tiers (the Framework's numbers):

| Tier | Tools | Asks? | Runs without asking after | No answer in time |
|---|---|---|---|---|
| Safe | read_file, list_dir, processes, system_status, job_status, web_search, read_page, paper_search, read_paper, github, remember, forget, voice | Never | - | - |
| Standard | run_command, write_file, edit_file, start_job | Yes | 2 approvals of the same pattern | Goes ahead after 90 s |
| High | stop_job, kill_process, restart_self | Yes | 5 approvals of the same pattern | Refused after 120 s |

What counts as "the same pattern" (the Framework's grouping, carried over and extended to Jarvis's tools):
- write_file / edit_file: the file type and its folder (e.g. `.py` in `ai-evolution\brain`).
- run_command: the program and its first argument (e.g. `git status`, `python brain/train.py`).
- start_job: the folder and the program it runs.
- stop_job, kill_process: the job's name or the process name.
- restart_self: one pattern.

Kept in `data/reflex.json`: patterns (approvals, denials, redirects, last redirect note) and the last 500 decisions.
A tool to see and reset patterns ("what have I approved", "forget that approval") goes to Jarvis as `reflex`.

Files: new `src/reflex.js` (gate + pattern memory). Changed: `src/tools.js` (every call goes through the gate),
`src/brain.js` (the asking and the answer), `src/voice/call.js` (his next line answers a waiting gate),
`src/index.js` (the same in text), `README.md`.

## 2. Memory tier

What it is in the Framework (`src/agent/memory.py`, `memory_stores.py`, `memory_db.py`, `memory_consolidator.py`,
`memory_embeddings.py`): one SQLite database with sessions, episodic memory (every turn, with an importance score),
profile facts about Travis (confidence that rises when used and decays with a 30-day half-life when not, pruned
below 0.25; facts Travis states himself are protected and never decay), working state (the active task, kept
through restarts), and an audit log. A background consolidator rates each turn's importance, pulls durable facts
about Travis out of finished sessions, decays unused facts, and embeds turns for search by meaning.

How it works in Jarvis:
- One database: `data/memory.db` (Node's built-in SQLite, no new package). Same tables as the Framework: sessions,
  episodic_memory, profile_facts, semantic_embeddings, working_memory, memory_audit.
- Every turn, his replies, what tools did, and every line heard in the room go into episodic memory, tagged with
  the session. A session starts when the bot starts.
- Each turn, Jarvis is given:
  - the recent conversation (as now)
  - the most important earlier moments of this session
  - a few turns from earlier sessions (the last 7 days)
  - turns from any time that share words with what Travis just said (found instantly in SQLite)
  - working state (the active task)
  - his profile facts. Each fact given gets reinforced.
- His notes (`remember`) become protected profile facts. The existing history.json, summary.md, notes.md and
  room.json are imported once, so nothing he already knows is lost.
- The consolidator runs in the background every 8-18 minutes (the Framework's timing), never on the reply path:
  - importance scores for turns older than 5 minutes
  - fact extraction from sessions older than a day
  - decay
  - embeddings
  It uses DeepSeek V4 Flash on OpenRouter for scoring and extraction, and Ollama's bge-m3 (already on this PC) for
  embeddings.
- Search by meaning, judged per question (Jarvis's design, 2026-11-30; `CONVERSATION-reflex-gate-memory-plan.md`):
  1. Every line Travis gives him is read for anchors: words that point back to something earlier ("again", "last
     time", "the thing we did", "that project", "remember", "before", "yesterday", a project or person name from his
     memory). This is a word check: no model, no wait.
  2. No anchors: he answers at once. The instant word match above still runs.
  3. Anchors: the search by meaning starts at the same moment as his reply, side by side. The question is embedded
     on bge-m3 (0.4-1.3 s here), then compared against all of memory. His reply never waits on it.
  4. Folding it in: what's found goes into his very next model step, if his reply takes one (any tool call). If the
     reply finishes with no tool step, and something found scores high enough, he gets one short follow-up step
     with what was found. He adds a line ("Also, sir, on <date> you said...") only if it changes or adds to his
     answer; otherwise he says nothing more.
  5. It tunes itself. Travis saying he's remembering wrong or meant something else ("no, I meant...", "that's not
     what I said", "you're not remembering") makes him search on fewer anchors and keep more of what he finds.
     Travis confirming ("exactly", "that's it", "right") eases it back. The settings live in `data/recall.json` and
     each change is logged.
  - The hard limit: a memory found after a sentence was already spoken can't change that sentence. It comes in at
    the next step or as the follow-up line.
- Tools added: `recall` (Jarvis can also search memory by meaning or words himself, any time range), `profile` (see,
  add, correct, delete facts about Travis), `working` (set or clear the active task).

Files: new `src/memory-db.js` (schema and stores), `src/consolidator.js`. Rewritten: `src/memory.js` (same calls
for the rest of the bot, now on SQLite). Changed: `src/brain.js` (the context above), `src/tools.js`, `README.md`.

## 3. Left out (in the Framework, not asked for)

Decision layer, background thoughts, the neuron/synapse swarm, reminders, the NVIDIA fallback model (Travis named
it as coming next, with a fresh key).

## 4. Cost and speed

- Gate: no model calls. A safe tool adds nothing. A gated tool waits on Travis until patterns auto-approve.
- Memory on the reply path: SQLite reads, a few milliseconds. The search by meaning runs next to the reply, never in
  front of it. The follow-up step, when it happens, is one more short OpenRouter call.
- Consolidator: one small OpenRouter call per batch of up to 20 turns, and one per finished session. Embeddings are
  local and free.

## 5. Decisions for Travis

1. The tier table above: which tools ask and which never do.
2. The timeouts: standard goes ahead after 90 s, high is refused after 120 s.
3. Search by meaning as Jarvis designed it (section 2): judged per question from anchors, run beside the reply, folded
   in at the next step or as a follow-up line, tuned by Travis's corrections.
