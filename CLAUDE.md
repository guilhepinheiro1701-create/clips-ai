# ClipForge — notes for coding agents

## Replies: caveman mode

Use the `caveman` skill (`.claude/skills/caveman`) for every chat reply in this
repository: answer first, no ceremony, every technical fact kept. Reply in the
user's language (Portuguese here). `stop caveman` / `normal mode` turns it off;
`/caveman ultra` and `/caveman wenyan` switch to the stronger variants.

Caveman is for chat only. Code, comments, commit messages, docs, README and UI
text keep their normal, complete style.

## Start here

Read `docs/AGENT_HANDOFF.md` before changing anything. It holds the owner's
standing rules, the design decisions, the preview = export parity rules, how
to run and test, deployment (Docker, UmbrelOS) and the open items. When you
finish a piece of work, add what the next agent needs to know there.
