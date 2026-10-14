# Source

Copied from https://github.com/JuliusBrussee/caveman (commit d262ab3882952a59312ff3537cd86d894523c5ab),
`plugins/caveman/skills/{caveman,ultracave,megacave}/SKILL.md`, unmodified.
Apache-2.0 — see LICENSE and NOTICE here. "Caveman" is a trademark of Julius Brussee.

Only the writing-style skills are vendored. Left out on purpose:
- the proxy and installer (they change agent configuration on the machine, and
  "Auto" routing sends data to Caveman's service once signed in);
- `caveman-compress` (runs Python scripts and sends files to a model provider);
- `caveman-stats` (needs Caveman's Claude Code hooks).

To update: copy the three SKILL.md files again from a newer commit.
