#!/usr/bin/env node
// Run one CDP page job. lightpanda first, obscura as fallback.
// JSON result on stdout, diagnostics on stderr.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import puppeteer from "puppeteer-core";

const LP_BIN = process.env.LIGHTPANDA_BIN ?? "lightpanda";
const OB_BIN = process.env.OBSCURA_BIN ?? "obscura";
const LP_PORT = Number(process.env.LP_PORT ?? 9222);
const OB_PORT = Number(process.env.OBSCURA_PORT ?? 9223);
const THIN_DOM = 200; // body-text chars below which a no-eval page counts as a failed render

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i === -1 ? d : argv[i + 1];
};

const opts = {
  url: opt("url"),
  eval: opt("eval"),
  screenshot: opt("screenshot"),
  pdf: opt("pdf"),
  waitUntil: opt("wait-until", "load"),
  timeout: Number(opt("timeout", 30000)),
  engine: opt("engine", "auto"),
  resources: (opt("load-resources", "") ?? "").split(",").filter(Boolean),
};
if (!opts.url) die("missing --url");

const needsRender = Boolean(opts.screenshot || opts.pdf || flag("render") || flag("stealth"));
const privateTarget = isPrivateTarget(new URL(opts.url).hostname);
const spawned = [];

function die(msg, code = 2) {
  process.stderr.write(`${msg}\n`);
  process.exit(code);
}

function isPrivateTarget(host) {
  return /^(localhost|127\.|0\.0\.0\.0|::1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|.*\.local$)/i.test(host);
}

// A shared daemon is config-agnostic; anything config-dependent gets a one-shot server on its
// own port: lightpanda --load-resources, obscura --stealth, obscura --allow-private-network
// (a plain obscura daemon blocks loopback as an SSRF guard).
function spec(engine) {
  const oneShot = engine === "lightpanda" ? opts.resources.length > 0 : flag("stealth") || privateTarget;
  const port = oneShot ? 0 : engine === "lightpanda" ? LP_PORT : OB_PORT;
  const args = ["serve", "--host", "127.0.0.1", "--port", String(port)];
  if (engine === "lightpanda") {
    for (const r of opts.resources) args.push("--load-resources", r);
    return { bin: LP_BIN, args, port, oneShot, env: { LIGHTPANDA_DISABLE_TELEMETRY: "1", LIGHTPANDA_DISABLE_CORE_DUMP: "1" } };
  }
  if (flag("stealth")) args.push("--stealth");
  if (privateTarget) args.push("--allow-private-network");
  return { bin: OB_BIN, args, port, oneShot, env: {} };
}

async function healthy(port) {
  if (!port) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    return { ws: (await res.json()).webSocketDebuggerUrl };
  } catch {
    return null;
  }
}

// obscura has no ephemeral-port mode, so pick a free port before spawning.
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function ensureServer(engine) {
  const s = spec(engine);
  if (!s.oneShot && (await healthy(s.port))) return { ...s, reused: true };
  if (s.oneShot) {
    s.port = await freePort();
    s.args[s.args.indexOf("--port") + 1] = String(s.port);
  }
  const child = spawn(s.bin, s.args, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...s.env } });
  child.stderr.on("data", (d) => process.stderr.write(`[${engine}] ${d}`));
  spawned.push(child);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const h = await healthy(s.port);
    if (h) return { ...s, ws: h.ws, reused: false };
    if (child.exitCode !== null) die(`${engine} exited with ${child.exitCode} before listening on ${s.port}`, 1);
    await new Promise((r) => setTimeout(r, 200));
  }
  die(`${engine} did not open CDP on ${s.port} within 15s`, 1);
}

async function attempt(engine) {
  const s = await ensureServer(engine);
  const started = Date.now();
  let browser;
  let page;
  try {
    browser = await puppeteer.connect({
      browserWSEndpoint: s.ws ?? `ws://127.0.0.1:${s.port}`,
      protocolTimeout: opts.timeout + 20000,
    });
    page = await browser.newPage();
    await page.goto(opts.url, { waitUntil: opts.waitUntil, timeout: opts.timeout });

    const value = opts.eval ? await page.evaluate(`(() => { ${opts.eval} })()`) : undefined;
    const text = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
    const title = await page.title().catch(() => "");

    if (!opts.eval && text.trim().length < THIN_DOM) throw new Error(`thin DOM (${text.trim().length} chars)`);
    if (opts.eval && (value === null || value === undefined)) throw new Error("eval returned null/undefined");

    let screenshot;
    let pdf;
    if (opts.screenshot) {
      await page.screenshot({ path: opts.screenshot, fullPage: flag("full-page") });
      screenshot = opts.screenshot;
    }
    if (opts.pdf) {
      await page.pdf({ path: opts.pdf });
      pdf = opts.pdf;
    }

    return { engine, port: s.port, title, text, value, screenshot, pdf, ms: Date.now() - started, reusedServer: s.reused };
  } finally {
    await page?.close().catch(() => {});
    await browser?.disconnect().catch(() => {});
  }
}

async function main() {
  const order = opts.engine !== "auto" ? [opts.engine] : needsRender ? ["obscura"] : ["lightpanda", "obscura"];
  const attempts = [];
  for (const engine of order) {
    try {
      const r = await attempt(engine);
      console.log(JSON.stringify({ url: opts.url, ok: true, fellBack: engine !== order[0], attempts, ...r }, null, 2));
      return;
    } catch (err) {
      attempts.push({ engine, ok: false, reason: String(err.message ?? err).split("\n")[0] });
    }
  }
  die(`all engines failed: ${JSON.stringify(attempts)}`, 1);
}

try {
  await main();
} finally {
  for (const c of spawned) c.kill();
}