# Fast Jarvis audit: money, credits, time (2026-12-14)

All OpenRouter spend is logged (`data/log.jsonl`, type `spend`). Tavily searches and Fish voice are **not** tracked anywhere.

## Daily OpenRouter spend (Grok 4.20)

| Day | Spend |
|---|---|
| Dec 5 | $0.42 |
| Dec 6 | $0.85 |
| Dec 7 | $0.59 |
| Dec 8 | $0.87 |
| Dec 9 | $1.73 |
| Dec 11 | $1.77 |
| Dec 12 | $3.23 |
| Dec 13 | $8.32 |
| Dec 14 | $14.24 |

## What spends money, worst first

### 1. Projects (`src/projects.js`): no cap on money or time
- A project has no spending limit and no time limit. Sentinel ran for 7+ hours.
- Each step's helper gets up to **80** model rounds (`JARVIS_WORKER_ROUNDS`). Every round resends the whole conversation so far, so a long step costs far more per round near the end than at the start.
- A failed step is tried **3** times (`JARVIS_PROJECT_ATTEMPTS`). Then the "doctor" replans it into new child steps, each with 3 more tries. Steps can split up to **3** levels deep, and **3** run at once.
- The planner call allows 16,000 tokens with medium reasoning.
- **On every restart, a running project carries on by itself.** That's why Sentinel came back when you started him.
- Fixed today: finished steps no longer count as failures when the report comes as text, and background jobs a helper starts are stopped when its step ends.
- Still open: no money cap, no time cap, auto-resume on restart.

### 2. Research reports he starts on his own (`src/scholar.js`)
- Last 5 days: **61 reports he started himself** against **8 you asked for**. Dec 13: 19 unasked. Dec 14: 10 unasked.
- He checks the conversation every 8 lines (at most every 90 seconds). That check is a paid Grok call each time, report or not.
- One report = 1 planning call + up to 4 Tavily web searches + several pages read through Tavily extract + a write-up call (up to 6,000 tokens) + a spoken-summary call.
- Only 8 minutes have to pass between unasked reports.
- More people talking (guests in the call) = more checks = more reports.

### 3. The public website chat (`src/site-link.js`)
- Anyone in a site chat room who says "Jarvis" triggers a paid Grok call carrying his memory and project brief.
- No rate limit, no per-person limit, no daily limit.
- Workflow steps handed to him on the site are paid calls too.

### 4. Every reply (`src/brain.js`, `src/llm.js`)
- One reply can take up to **40** model rounds (`JARVIS_TOOL_ROUNDS`), each resending the whole history.
- Up to 2 extra "nudge" rounds when he writes a tool call as text or says he'll act without doing it.
- A memory follow-up line: an extra paid call after many replies when recall finds a strong match.
- In a voice call, every approved guest saying his name is a full paid reply.

### 5. Memory consolidator (`src/consolidator.js`)
- Runs every 8–18 minutes, 24/7. When there are new lines, it makes paid calls to score them and pull out facts.
- Scales with how much is said in the room.

### 6. His journal (`src/mind.js`)
- Writes private journal entries on his own whenever his pressure pushes him to, even with nobody around. One paid call each.
- 6–86 entries a day (86 on Dec 5). Small calls.

### 7. Time and your PC: background jobs (`src/tools.js`)
- `start_job` programs keep running forever, through restarts, with no time limit.
- Today's fix only covers project helpers. A normal reply can still start a program and leave it running (jobs 54 and 55 were also Sentinel copies).
- The three hidden Sentinel copies killed today were tray-app launches with no job record at all.

### Not tracked / not audited
- **Tavily**: every `web_search` and page read costs a Tavily credit. Nothing counts them.
- **Fish voice** (`s2.1-pro-free`) and **Groq** hearing are free plans; nothing counts them either.
- The spend log doesn't say which part made a call (reply, project, research, journal, site), so you can't see where each dollar went.
- `amy_training make` hands set-writing to AI Evolution's `brain/amy_desk.py`. That file wasn't audited here.

## Left behind by today
- `C:\Bots\citadel-firewall`: old copy with the old code and a 3.7 GB log. Not deleted.
- Sentinel project: paused, folder switched to `C:\Bots\Sentinel`. 14 of 17 steps done. It won't run unless resumed.
- Firewall cleanup of the 210,000 rules against the laptop was still running when this was written.
