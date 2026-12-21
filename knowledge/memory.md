# Memory, internal state and answer quality
## Conversation memory
src/memory.js and src/memory-db.js store user, assistant and room messages in SQLite. Recent messages are replayed in order, with recent room lines and excerpts of actual past tool results. The prompt can also include important earlier moments, recent sessions, keyword matches, working state and relevant profiles. data/system.md is the hand-written map of this PC. The amount of recent history is controlled by JARVIS_HISTORY.

## Recall and maintenance
The recall tool can search words, meaning or both. Keyword matching uses SQLite full-text search and semantic recall uses embeddings through Ollama. src/recall.js can search beside the first reply and attach relevant hits after the tools run or generate a short follow-up. src/consolidator.js scores memories, extracts facts, reinforces or decays them, and adds embeddings in batches. Profiles separate the owner from other people. An explicitly saved user fact is protected from normal decay. Working state is for current tasks. The knowledge book is separate from both.

## Pressure and reflection
src/intake.js converts room input into signals for needs, feelings and room conditions. Intake can use a configured local model, otherwise its provider routing is NVIDIA and Groq. src/pressure.js and src/mind.js maintain readings, journal state, and the reply sampling temperature through a periodic heartbeat. The mind tool can show readings, temperature and journal entries. src/thinking.js tracks topics and unfinished ideas during quiet stretches. Its on and off control is separate from the research watch.

## Claim checks and evidence
src/grounding.js checks assertions against the turn's messages, recall excerpts and tool results. The supported, contradicted and missing counts describe evidence in that turn. A missing claim may be true or false. The checker is itself a model. With revised replies enabled, the draft and its check feed a rewrite before delivery. The delivered reply is also checked. Use the audit log or the underlying status tool to verify the real outcome of an action.

## Audit and approvals
src/tools.js routes the tool call through guest authorization or the reflex gate and records its outcome. src/reflex.js assigns approval tiers, batches calls waiting on approval and remembers refusals. A started record can exist without a completion record. Use job or application status to establish what happened. src/audit.js provides audit lookups and a limited recent summary. The book's lookup record carries a receipt with the request, while its section text is provided to the current turn.
