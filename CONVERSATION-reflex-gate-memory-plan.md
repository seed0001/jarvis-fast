# Travis and the coder (Claude Code): the reflex gate and memory tier plan, 2026-11-30

For Jarvis to read. The plan itself is `C:\Bots\jarvis-fast\PLAN-reflex-gate-and-memory-tier.md`. Nothing in it has
been built.

---

**Travis:** He just downloaded the framework. It was a repo. He wants to integrate the reflex gate and the memory
tier. Go ahead and look at our conversation log that we've been having.

**Coder:** Read Jarvis's log. Jarvis cloned seed0001/Framework to `C:\Bots\Framework`, compared it to himself, and
Travis asked him to outline a plan for the reflex gate and memory tier. The coder read the Framework's gate
(`src/reflex_gate.py`, `src/reflex_memory.py`) and memory (`src/agent/memory.py`, `memory_stores.py`, `memory_db.py`,
`memory_consolidator.py`, `memory_embeddings.py`) and wrote the plan:

- Reflex gate: before a risky tool runs, Jarvis asks Travis in the call or in text; Travis says yes, no, or "do this
  instead". After enough approvals of the same kind of action it runs without asking.
- Memory tier: one SQLite database in Jarvis's folder (Node's built-in SQLite, no new package):
  - every session, and every turn with an importance score
  - facts about Travis that get stronger when used and fade when not; facts Travis states himself never fade
  - the active task
  - a background pass, never on the reply path: scores turns, pulls facts about Travis out of finished
    conversations, indexes everything
  The existing history, notes and room log are imported.
- Three decisions for Travis:
  1. Which tools ask first. Commands, file writes and starting jobs ask. Stopping jobs, killing processes and
     restarting himself ask under a stricter rule. Reading, research and GitHub never ask.
  2. What happens with no answer. Standard actions go ahead after 90 s; high-risk ones are refused after 120 s
     (the Framework's own settings).
  3. Search by meaning as a tool Jarvis calls when he needs it, not on every reply. Every reply still gets an instant
     word-match search of all memory.

**Travis:** Build it.

**Travis (interrupting):** No, I don't understand. Okay, I think you're screwing me over here with this search by
meaning is a tool he calls when he needs it. No, I mean, that should be part of his. What does that even mean, dude?
Why did you throw that in there? Here, let me send this to him, and because I don't trust you, dude.

**Coder:** What it means:
- Search by meaning: Jarvis looks through his whole memory for things related to what Travis just said, even when the
  words are different. "My coder screwed up the training" would find "Claude Code rewrote the script." Plain word
  matching only finds memories that use the same words.
- Why the coder made it a tool: to search by meaning, the sentence first has to go through a local model on this PC
  (bge-m3 in Ollama). In the workshop's logs from today, that took 0.4 to 1.3 seconds per call. On every reply, Jarvis
  would start talking that much later every time, and his reply would be waiting on a local model. Travis's standing
  rule is that a local model never sits in front of the reply. As a tool, Jarvis only pays that delay when he decides
  to search.
- If Travis wants it on every reply anyway, it goes in the plan that way, and every reply takes that extra time. His
  call. Nothing gets built until he says what to change.

**Travis:** Okay, put that in a document or something, our whole conversation in a document that he can access.

**Coder:** This document.

---

## The open question

Search by meaning on every reply (every reply waits 0.4 to 1.3 s on the local bge-m3 model first), or as a tool
Jarvis calls when he needs it (no wait on ordinary replies). Everything else in the plan is waiting on Travis too.
