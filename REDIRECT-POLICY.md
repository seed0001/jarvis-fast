# Redirect policy: a "no" sticks

Proposal, 2026-12-17. Nothing built yet.

## What happened with the payday event (log, 2:22 to 2:39 PM)

| Time | What happened |
|---|---|
| 2:22:44 | You: put the Social Security payday on the calendar as a recurring event. |
| 2:22:47 | He asks: `put "Social Security payment — $1,900" on your calendar`. |
| 2:23:05 | You: "Well, the price could change, so I don't want to lock it in." **The gate dropped this line.** In the call it only takes a line as an answer if it's yes or no, or if it has "Jarvis" or "instead" in it, so your reason was treated as talk in the room. |
| 2:23:07 | You: "No, Jarvis." This was taken as a plain **no**. What he got back was `[Not run: Travis said no to …]`: no reason, and nothing telling him to stop. |
| 2:23:14 | **7 seconds later he asks the exact same thing again**, $1,900 and all. |
| 2:24:11 | You: "you just don't get it. It's the tool. It's kicking it back to you so you could try again…" This one reached him as a redirect, with the reason. |
| 2:24:14 | He asks again without the amount. You say yes. Google rejects the recurrence rule 4 times and the loop guard cuts it off. (That's a separate bug, see the end.) |
| 2:32:57 | His background thinking saves a thought to bring up: "that Social Security payday event got declined at the gate and never made it onto the calendar." |
| 2:37:01 | You say "Jarvis" while telling SyberShot about the window, and that starts a turn. **He picks the dropped calendar job back up on his own.** First it's a broken `event_create`. Then he **goes around the calendar tool** with a raw `google request POST …/calendar/v3/…/events`. That's a new kind of call, so it counted as "first time" and was asked about as if it were new. |
| 2:38:19 | You: "just cancel the request." Then it's denied from the window. |

### It's happened before

Across the whole log (back to Nov 29), **16 of 50 no's and redirects were followed by him asking about the same kind of call again within 10 minutes**, mostly within 5 to 40 seconds. On Dec 15 you said "I already told you no, so shut the fuck up about trying to change the project board". He asked to change the project board again 24 seconds later.

## Why it happens (the causes in the code)

1. **A no is forgotten straight away.** `reflex.gate()` checks each call on its own. Nothing remembers "Travis just said no to this", so an identical call asks again. The request already remembers a **yes** (`task.approved`) but never a **no**.
2. **The note he gets back invites another try.** `[Not run: Travis said no to X.]` reads like an obstacle in the way, not a decision. And a redirect's note ends with "Do that." That's right when you said "do Y instead". It's wrong when the "redirect" was really just a complaint.
3. **Your reason gets dropped.** In the call, a line you say while the question is waiting is thrown away unless it's yes/no or has "Jarvis" or "instead" in it. That's how "the price could change, so I don't want to lock it in" never reached him.
4. **Check-ins are read as orders.** "Did you hear me Jarvis?", "are you there?", "Thanks.", "Mm-hmm." have all been read as "do this instead". He then treats them as new instructions and asks again.
5. **Going around the gate.** Each call is matched on its own pattern, so a different way to the same goal is a new kind of call to ask about. In this case that was a raw Google request instead of `event_create`. With run_command or screen it could just as easily be a command or clicks.
6. **Background thinking brings it back.** A refused job becomes "something left undone" and gets brought up again, which leads to another try.

## The policy

**What you say no to stays a no, with your reason, until you yourself bring it up again.**

### 1. Refusals are kept (new: `data/refusals.json`, held by reflex.js)

Each no or real redirect is saved as a refusal with:
- **what:** the tool and action. For calendar, email, screen and so on, it's grouped by the goal, not the exact wording (see 4).
- **the thing itself:** its key parts, like the event's title and date, or the file, page or project.
- **your reason:** the no plus everything you said while the question was waiting (see 3).
- **when, and where:** the call or a channel.

### 2. The gate checks refusals before asking

- **In the same request:** after a no, that action is closed for the rest of the request. A matching call is **not asked again**. It's turned down quietly and he gets:
  > `[Refused already: Travis said no at 2:23 PM, because: "the price could change, so I don't want to lock it in". That answer stands. Don't ask again and don't try it another way. Tell him in one short line what you won't do, then carry on.]`
- **After a real redirect** ("no, do it without the dollar amount"): he gets **one** new try. It's only asked about if it's actually different from the call you refused. Identical arguments are turned down without asking. If you say no to that one too, it's closed.
- **In later requests:** the refusal still stands, so a turn you didn't start for that purpose can't reopen it. That covers a side remark that woke him, a thought he brings up, or a project step. It lifts when:
  - your own line brings the subject up again ("ok, put that payday thing on the calendar now"), or
  - you lift it in the window (Mind / Approvals, new "Refused" list with a Lift button), or
  - 12 hours pass.

### 3. Your reason travels with the answer

While a question is waiting in the call, every line of yours is kept, even without "Jarvis" in it. When you answer, those lines go with the answer as your reason. They go into the note he gets and into the refusal. Lines from others in the room aren't included.

### 4. No going around a no

Calls are grouped by the goal they reach, not the tool they use. Calendar examples:
- `event_create`, `event_update`, `quick_add`, and a raw `google request` POST/PATCH to `/calendar/v3/…/events` all count as **putting something on the calendar**.

Email, Drive, the site, projects and the screen get groups the same way. A screen job or a command is matched by what its command does (ps-parse already works that out). A refused goal turns down every door to it.

### 5. Telling answers apart properly

- **Yes:** as now.
- **No:** as now, plus "I already told you no", "stop asking", "quit asking", "I said no", "leave it", "drop it", "forget it". **A hard no like these closes the whole subject**, not just that call.
- **Redirect:** only when there's an instruction in it ("do it without…", "use … instead", "put it at 10").
- **Not an answer:** "did you hear me", "are you there", "thanks", "mm-hmm", "hold on", and a question back to him ("what's it going to do?"). The question **stays waiting** and he says it once more. None of these are taken as orders any more.

### 6. Thinking leaves it alone

A refused job is handed to background thinking as **settled**: "he said no, because …". It never comes up as something to bring back up or a job left undone.

### 7. Asking stays bounded

Two questions about the same goal in one request, at most. A third becomes the refusal note.

## What I'd change (files)

- `src/reflex.js`: refusals (keep, match, lift, expire after 12 h); goal groups; telling answers apart (§5); reasons kept from lines said while waiting (§3); the new notes; the per-request no on the `task` object next to `approved`.
- `src/brain.js`: passes your heard line for each request to the gate, so it can tell when you've brought a subject up again.
- `src/thinking.js`: refusals go in as settled.
- `src/gui-link.js` and `gui/pages/mind-approvals.js`: a "Refused" list with reasons and Lift.
- Tests: the payday sequence replayed against the gate on its own, never through the live bot.

## Separate things found while reading

- **The recurring event never worked.** Google said "Invalid recurrence rule" to all three versions of the rule he tried for "second Monday of the month". The fix is in `google.js` (how it sends recurring events), not the gate.
- **The 2:37 turn** started when you said "Jarvis" while explaining the window to SyberShot. That's what woke him up to try the calendar again.
- At 2:37:10 the calendar question was **approved from the window** ("answered from the window: approve") while you were showing the window on screen share.
