# Contributing

Thank you for helping with OpenSteward.

## Ways to help

- **Report a bug.** Open a [bug report](https://github.com/seed0001/jarvis-fast/issues/new?template=bug.yml). Say what
  you did, what happened, what you expected, your OpenSteward version and your Windows version. Logs are in the
  install folder under `data\app\` (`app.log`, `assistant.log`). Check them for keys before you paste: they should not
  contain any, but look.
- **Suggest something.** Open a [feature request](https://github.com/seed0001/jarvis-fast/issues/new?template=feature.yml).
- **Ask a question or show what you built.** Use [Discussions](https://github.com/seed0001/jarvis-fast/discussions).
- **Security problems** go through [private reporting](SECURITY.md), never a public issue.

## Changing the code

1. Fork the repository and clone your fork. [Development](docs/DEVELOPMENT.md) covers running from source.
2. Make your change on a branch.
3. Run the checks that cover what you touched (`npm run check`, and the matching `scripts/check-*.mjs`). They run
   against the real services with your own keys, in a throwaway data folder, and post nothing to Discord.
4. Open a pull request that says what changed and how you checked it.

### What the code is like

- Node.js, ES modules, no build step for the assistant. The window (`gui/`) is plain JavaScript and CSS, no framework.
- Everything the assistant needs lives in this folder. Do not depend on anything outside it.
- The reply path stays direct: nothing may sit in front of a line going to the conversation model. Memory, pressure
  and background thinking run beside the reply.
- Every new tool goes through the permission gate (`src/reflex.js`) and the audit log. Decide whether it looks,
  changes or is high stakes, and whether guests may use it (`src/guests.js`): the default for guests is no.
- The assistant has no default name and no fixed gender. Text that people read says "they" and uses the owner's
  chosen name.
- Never commit `.env`, `data/`, `models/` or anything with a key in it. The installer build refuses to ship them.

## Releases

Maintainers publish with `npm run release` (see [Development](docs/DEVELOPMENT.md)). Add a line to
[CHANGELOG.md](CHANGELOG.md) for anything an owner would notice.
