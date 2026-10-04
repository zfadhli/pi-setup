---
name: browser-lite
description: Drive a real browser over CDP through one script — lightpanda first (fast, JS+DOM), obscura fallback (rendering, stealth, wide Web API support). Use for headless page loads, DOM/JS extraction, screenshots, and PDF when a plain HTTP fetch is not enough, e.g. "scrape this SPA", "screenshot the page", "click through this flow", "extract links/text from a JS-heavy page", or when a fetch or web_explore pass returns an empty or partial DOM.
---

# Browser Lite

One script, two engines, code-enforced fallback. Both CDP servers can stay live
(lightpanda `9222`, obscura `9223`); `browse.mjs` reuses them and starts a one-shot
server only when an option requires different server flags.

```bash
scripts/serve.sh              # start both engines (idempotent)
scripts/serve.sh restart      # kill + restart both
scripts/browse.mjs --url URL [--eval "js"] [--render] [--screenshot FILE] [--pdf FILE]
                     [--stealth] [--engine auto|lightpanda|obscura] [--load-resources a,b]
                     [--wait-until load|domcontentloaded|networkidle0] [--timeout MS] [--full-page]
```

JSON on stdout: `{ok, engine, fellBack, attempts, title, text, value, ms, port, reusedServer}`.
Exit 1 when every engine failed; `attempts` then carries each engine's reason.

## Engine selection

| Need | Engine |
| --- | --- |
| default: navigate, evaluate JS, extract text/links/data | lightpanda |
| screenshot, PDF, `--render`, `--stealth` | obscura (never lightpanda) |
| lightpanda failed | obscura |

`--eval` body runs inside `(() => { ... })()`, so write `return expr`.

## Fallback triggers (automatic, `--engine auto`)

Navigation error, navigation/protocol timeout, CDP protocol error, `eval` returning
null/undefined, or a no-`--eval` page whose body text is under 200 chars ("thin DOM").

## Gotchas

- **lightpanda loads no sub-resources by default** — no stylesheets, images, iframes,
  workers. SPA text that depends on a worker or CSS looks empty; that is a fallback
  signal. `--load-resources stylesheet,image,iframe,worker` fixes it at the cost of a
  one-shot server (server-wide flag, so a shared daemon cannot serve it).
- **lightpanda has no graphical rendering.** Any visual output is obscura's job.
- **obscura blocks loopback/RFC1918 by default** (SSRF guard). Loopback targets
  automatically get a one-shot obscura with `--allow-private-network`; a shared
  obscura daemon never gets that flag.
- **A wedged obscura daemon** still answers `/json/version` but stops answering CDP
  after an abandoned connection. Symptom: `Page.addScriptToEvaluateOnNewDocument timed
  out`. Fix: `scripts/serve.sh restart`.
- `page.pdf()` output is raster-backed: no selectable text, no tagged PDF.

## Verification

`scripts/selftest.sh` — five checks (primary engine, fallback, render, one-shot
resource flags, stealth) against a local worker fixture plus one live site. Run it
after changing engine rules or script flags.

Not built: Playwright, webdriver bidi, lightpanda `agent`/`mcp`, screenshot diffing,
per-run proxies, cookie jars. Add when a task actually needs one.