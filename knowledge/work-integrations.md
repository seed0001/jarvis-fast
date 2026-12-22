# Projects, research and integrations
## Projects and workers
src/projects.js plans work as steps with dependencies, queues ready steps, dispatches workers and tracks their results. Project state persists across a restart. The project tool handles planning, start, status and changes. Workers report outcomes and resulting files. Review project status and the step report to establish which parts finished. Guest planning and guest changes have separate access rules.

## Research and GitHub
Web search and page reading use src/research.js. Paper lookup and reading provide sources for research reports. src/scholar.js assembles a plan, gathers source material, writes reports and saves them under data/reports. The research watch can observe repeated topics and initiate work on them. Its state can be inspected or switched off. The GitHub tool can read repository material through the configured login. Source results, generated summaries and externally verified claims are distinct.

## Google and email
src/gmail.js and src/google.js use the owner's OAuth connection. Native tools cover Gmail and supported Calendar, Drive, Docs, Sheets, Slides, Contacts, Tasks, YouTube, Forms, Photos Picker, Blogger and Cloud operations. Available capabilities depend on granted scopes and provider API coverage. Gmail drafts and sent mail are separate actions. For current access, query the relevant tool and use Setup to reconnect if it reports a missing sign-in or scope.

## AI Evolution and Amy
src/site.js and src/site-link.js connect to the configured AI Evolution instance and handle site reads, posts, rooms, tasks and site conversations as supported. This integration requires a configured connection. src/site-owner.js opens the site's own pages as the owner, admin pages included, and sends their forms; it needs the "Run the site as you" permission ticked for the assistant on the site, and can't open passwords, two-step codes or AI keys. src/desk.js is the separate integration for Amy's training desk where installed. Its tools report available sets, runs, training progress and active versions. A training start does not prove that training finished or that a new version went online.

## Decision engine and other local services
src/decide.js integrates the local decision engine. src/local.js routes and fits requests for Ollama, verifies capabilities and logs local inference when usage is available. src/local-worker.js provides the optional local project worker. Game memory and hybrid work integrations have their own adapters in src/game-memory.js and src/hybrid-link.js. Check the relevant tool or logs for availability on the current installation.
