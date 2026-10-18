---
name: competitor-research
description: Research what other clipping apps (OpusClip, Vizard, Klap, Submagic, StreamLadder, Eklipse…) offer, from their public pages and docs, and turn it into a ClipForge feature-gap list. Use when asked to compare ClipForge with another clip app or to "reverse engineer" a competitor's features.
---

# Competitor research for ClipForge

The goal is a list of features worth building, each tied to a public source —
never a copy of someone else's code or assets.

## Ground rules (do not bend)

- Public pages only: marketing pages, help centers, public API references,
  app-store listings, third-party reviews. No login, no paid account, no
  private endpoints.
- Never solve, script or work around bot protection (Cloudflare Turnstile,
  CAPTCHAs), DRM, authentication or rate limits. If a page is behind one, skip
  it and say so.
- Respect each site's terms. Do not mirror sites, download their bundles to
  reuse code, or copy text, images, fonts or presets. Describe behaviour in
  your own words and build it from scratch.
- Never spoof certificates or edit `/etc/hosts` to intercept traffic.
- Mark third-party and competitor-written claims as such; vendor numbers are
  claims, not benchmarks.

## Tools

1. **Subagents for documentation sweeps.** Run one per group of apps in the
   background (e.g. OpusClip; stream clippers; general clip apps), each told
   the ground rules above and asked for: clip selection, captions, polishing,
   editor UX, stream features, and a ranked "ideas worth adopting" list with
   source URLs.
2. **REA for public pages as rendered** (`.claude/skills/reverse-engineer-anything`).
   Register the MCP server for this checkout only (REA advises against a
   committed `.mcp.json`):

   ```bash
   claude mcp add --scope local rea -- npx -y rea-agents@6.7.0 mcp
   # Windows:
   claude mcp add --scope local rea -- cmd.exe /d /c npx -y rea-agents@6.7.0 mcp
   ```

   Or use the CLI directly against a Chromium started with
   `--remote-debugging-port=9333` on the public page:

   ```bash
   npx -y rea-agents@6.7.0 list-browser-targets http://127.0.0.1:9333
   npx -y rea-agents@6.7.0 inspect-web-page http://127.0.0.1:9333 <targetId> \
     --observation-ms 3000 --include-accessibility-text --format json > page.json
   npx -y rea-agents@6.7.0 capture-web-screenshot http://127.0.0.1:9333 <targetId>
   ```

   `inspect-web-page` is passive: it reads the page's DOM, accessibility text
   and the links it lists. Use the links to find the next public pages (feature
   pages, help center). Do not interact with widgets on the page.
3. **Compare with the code.** Grep ClipForge for each feature before calling it
   a gap — most "missing" things exist under another name.

## Output

`docs/competitor-research.md`: what each app does (with sources), what
ClipForge already has, the gaps ranked by value to a single creator running
everything locally, and which gaps were built.
