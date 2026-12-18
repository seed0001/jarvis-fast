# Security

OpenSteward gives an AI assistant full control of the Windows PC it runs on. That is the point of it, and it is why
security reports are taken seriously.

## Reporting a vulnerability

Please report privately, not in a public issue:

**[Report a vulnerability](https://github.com/seed0001/jarvis-fast/security/advisories/new)** (GitHub's private
reporting, on this repository's Security tab).

Include what you found, how to reproduce it, the OpenSteward version (bottom of the setup window, or Home in the
assistant's window) and what an attacker could do with it. You will get a reply on the report itself.

Only the latest release is supported. Fixes ship as a new release, which every running copy is told about within
hours.

## What counts

Things worth reporting:

- A way for anyone other than the owner to make the assistant run a command, change a file or use a tool: through a
  Discord message, a guest's turn, a web page or document the assistant reads, a voice line, or the public site link.
- A guest reaching a tool outside the guest list.
- A way past the permission gate, or an action that is not written to the audit log.
- Reaching the assistant's local link (the window's connection) from another machine or without its token.
- An update or model download that could be replaced with something else and still be installed.
- Keys, memory or other owner data leaving the PC other than to the services the owner set up.

Not vulnerabilities:

- The owner telling the assistant to do something destructive. The owner has full control by design.
- Anything that needs the attacker to already be running code as the owner on the PC.
- The installer being unsigned (known; see the readme).

## How it is protected

- **One owner.** Only the Discord accounts in `OWNER_IDS` give orders.
- **Guests** get a fixed list of tools, enforced in code, never in the prompt.
- **The permission gate** sorts every tool call into looking (runs), changing (asks first) and high stakes (asks, and
  is refused if nobody answers).
- **The audit log** records every action when it starts and when it ends, with who let it run.
- **Public surfaces** (the site link) get the persona and the model only: no tools, no memory, nothing from the PC.
- **The local link** listens on this PC only and needs a token kept in `data/`.
- **Updates** are downloaded from this repository's releases over HTTPS and checked against the checksum GitHub
  publishes for the file before they run. Model downloads are checked against their published checksums.
- **Keys** live only in `.env` on your PC. Nothing is sent to the OpenSteward project: there is no server, no account
  and no telemetry.

## Advice for owners

- Run OpenSteward only on a PC you own.
- Keep your Discord account secure (two-factor on): whoever controls it controls the assistant.
- Approve guests you trust, and remember what a guest says is read by the assistant.
- Read what the gate asks before you say yes; "yes" twice to the same kind of thing means it stops asking.
