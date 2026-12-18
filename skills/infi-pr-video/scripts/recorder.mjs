// Footage recorder: CDP screencast at 2x (2880x1800 for a 1440x900 viewport) plus an
// in-page cursor that glides to every target.
//
//   import { launch, Recorder } from "./recorder.mjs";
//   const { browser, page } = await launch({ locale: "en-US" });
//   const rec = new Recorder(page, "footage/after");
//   await rec.start();
//   await rec.click(page.getByRole("button", { name: "Save" }));
//   await rec.mark("saved", { box: { toast: page.getByRole("status") } });
//   await rec.stop(); // → footage/after/footage.mp4 + events.json
//
// Marks are seconds into the finished clip. A mark with `box` also stores where those
// elements were (CSS px of the 1440x900 viewport), so the video can zoom onto them.
//
// Browser: a chrome-headless-shell (Playwright's or Puppeteer's cache, or INFI_PR_VIDEO_CHROME).
// Headless *Google Chrome* drops the bottom ~90px from screencasts, so it is not used.
// Playwright itself comes from the project (deps.mjs); the project config sets the extra request
// headers, the dev overlays to hide, the time zone and the accent of the click ripple.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { CONFIG } from "./config.mjs";
import { playwright } from "./deps.mjs";

export const VW = 1440;
export const VH = 900;

export function findChrome() {
  if (process.env.INFI_PR_VIDEO_CHROME) return process.env.INFI_PR_VIDEO_CHROME;
  const home = os.homedir();
  const roots = [
    [
      path.join(home, "Library/Caches/ms-playwright"),
      "chromium_headless_shell-",
    ],
    [path.join(home, ".cache/ms-playwright"), "chromium_headless_shell-"],
    [path.join(home, ".cache/puppeteer/chrome-headless-shell"), ""],
  ];
  const found = [];
  for (const [root, prefix] of roots) {
    if (!fs.existsSync(root)) continue;
    for (const dir of fs.readdirSync(root)) {
      if (!dir.startsWith(prefix)) continue;
      for (const sub of fs.readdirSync(path.join(root, dir), {
        withFileTypes: true,
      })) {
        if (!sub.isDirectory()) continue;
        const exe = path.join(root, dir, sub.name, "chrome-headless-shell");
        if (fs.existsSync(exe))
          found.push({ exe, mtime: fs.statSync(exe).mtimeMs });
      }
    }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  return found[0]?.exe ?? null;
}

const CURSOR_INIT = ({ accent }) => {
  if (window !== window.top) return;
  const mount = () => {
    if (document.getElementById("__c")) return;
    const c = document.createElement("div");
    c.id = "__c";
    Object.assign(c.style, {
      position: "fixed",
      left: "0",
      top: "0",
      zIndex: 2147483647,
      pointerEvents: "none",
      opacity: "0",
      transition: "opacity .3s",
      filter: "drop-shadow(0 2px 4px rgba(0,0,0,.35))",
      willChange: "transform",
    });
    c.innerHTML =
      '<svg width="24" height="28" viewBox="0 0 26 30"><path d="M2 1 L2 22 L7.5 17.5 L11 26 L15 24.3 L11.5 16 L19 15.5 Z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    const r = document.createElement("div");
    r.id = "__r";
    Object.assign(r.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "44px",
      height: "44px",
      marginLeft: "-22px",
      marginTop: "-22px",
      zIndex: 2147483646,
      pointerEvents: "none",
      borderRadius: "50%",
      background: `color-mix(in srgb, ${accent} 25%, transparent)`,
      border: `2px solid color-mix(in srgb, ${accent} 75%, transparent)`,
      transform: "scale(0)",
      opacity: "0",
    });
    document.documentElement.append(r, c);
    const pos = sessionStorage.getItem("__cpos");
    if (pos) {
      const [x, y] = JSON.parse(pos);
      c.style.transform = `translate(${x}px,${y}px)`;
      c.style.opacity = "1";
    }
  };
  window.__cur = (x, y) => {
    mount();
    const c = document.getElementById("__c");
    c.style.opacity = "1";
    c.style.transform = `translate(${x}px,${y}px)`;
    sessionStorage.setItem("__cpos", JSON.stringify([x, y]));
  };
  window.__pulse = (x, y) => {
    mount();
    const r = document.getElementById("__r");
    r.style.left = x + "px";
    r.style.top = y + "px";
    r.animate(
      [
        { transform: "scale(.3)", opacity: 1 },
        { transform: "scale(1.5)", opacity: 0 },
      ],
      { duration: 550, easing: "cubic-bezier(.16,1,.3,1)" },
    );
  };
  window.__hideCur = () => {
    mount();
    document.getElementById("__c").style.opacity = "0";
    sessionStorage.removeItem("__cpos");
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", mount);
  else mount();
};

export async function launch({
  locale = "en-US",
  timezoneId = CONFIG.recorder?.timezoneId || "UTC",
  headers = {},
  viewport = { width: VW, height: VH },
  liveHost,
} = {}) {
  const executablePath = findChrome();
  if (!executablePath)
    throw new Error(
      "No chrome-headless-shell found. Run `npx playwright install chromium-headless-shell` (or `npx givemotion install`), or set INFI_PR_VIDEO_CHROME.",
    );
  const { chromium } = await playwright();
  const browser = await chromium.launch({
    executablePath,
    args: [
      "--hide-scrollbars",
      "--force-device-scale-factor=2",
      "--disable-blink-features=AutomationControlled",
    ],
  });
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale,
    timezoneId,
    colorScheme: "light",
  });
  // The project's extra headers (e.g. one that keeps tracking scripts and their cookie banners out
  // of the footage). Sent to the local server only: on a cross-origin request (a third-party
  // widget's CDN script) a custom header forces a CORS preflight the CDN may reject.
  const extra = { ...CONFIG.recorder?.headers, ...headers };
  await ctx.route(
    (url) =>
      url.hostname === "localhost" || url.hostname.endsWith(".localhost"),
    (route) =>
      Object.keys(extra).length
        ? route.continue({
            headers: { ...route.request().headers(), ...extra },
          })
        : route.continue(),
  );
  await ctx.addInitScript(CURSOR_INIT, {
    accent: CONFIG.theme?.accent || "#c026d3",
  });
  await ctx.addInitScript(CLEAN_INIT, {
    host: liveHost ?? null,
    overlays: CONFIG.recorder?.hide || "",
    remove: CONFIG.recorder?.remove || "",
  });
  const page = await ctx.newPage();
  return { browser, ctx, page };
}

// Runs in every frame before the page's own scripts. A brand-new frame may have no
// documentElement yet, so everything waits for it instead of throwing.
const CLEAN_INIT = ({ host, overlays, remove }) => {
  const whenRoot = (fn) => {
    if (document.documentElement) return fn();
    const mo = new MutationObserver(() => {
      if (!document.documentElement) return;
      mo.disconnect();
      fn();
    });
    mo.observe(document, { childList: true });
  };
  // Dev overlays (config `recorder.hide`) are hidden by CSS. Only the client-mounted ones in
  // `recorder.remove` (Next.js's, LocatorJS's: they rewrap themselves) are also removed when
  // added: removing a server-rendered element breaks hydration.
  const OVERLAYS = overlays || null;
  const REMOVE = remove || null;
  whenRoot(() => {
    const s = document.createElement("style");
    s.textContent = `::-webkit-scrollbar{width:0!important;height:0!important}${OVERLAYS ? `${OVERLAYS}{display:none!important}` : ""}`;
    (document.head || document.documentElement).append(s);
  });
  // Local hosts (http://localhost:3111, http://<tenant>.localhost:3111) become the public host, or are
  // dropped (leaving the path) when it is unknown, wherever the page shows them as text.
  const re = /https?:\/\/[\w.-]*localhost(:\d+)?/g;
  const to = host ? `https://${host}` : "";
  // Never inside <script>/<style>: frameworks stream payloads as inline scripts (Next's RSC rows
  // carry byte lengths), so rewriting a URL there corrupts them.
  const CODE = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/;
  const fixText = (n) => {
    if (n.parentNode && CODE.test(n.parentNode.nodeName)) return;
    if (n.nodeValue && n.nodeValue.includes("localhost"))
      n.nodeValue = n.nodeValue.replace(re, to);
  };
  const fixInput = (el) => {
    if (
      typeof el.value === "string" &&
      el.value.includes("localhost") &&
      document.activeElement !== el
    )
      el.value = el.value.replace(re, to);
  };
  const sweep = (root) => {
    if (root.nodeType === 3) return fixText(root);
    if (root.nodeType !== 1) return;
    if (root.matches?.("input,textarea")) fixInput(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) fixText(w.currentNode);
    root.querySelectorAll?.("input,textarea").forEach(fixInput);
  };
  whenRoot(() => {
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "characterData") fixText(m.target);
        else if (m.type === "attributes") fixInput(m.target);
        else
          m.addedNodes.forEach((n) => {
            if (n.nodeType === 1 && REMOVE && n.matches(REMOVE)) n.remove();
            else sweep(n);
          });
      }
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["value"],
    });
    // Controlled inputs get their value as a property, which no observer sees.
    setInterval(
      () => document.querySelectorAll("input,textarea").forEach(fixInput),
      250,
    );
    if (document.body) sweep(document.body);
  });
};

export class Recorder {
  constructor(page, dir) {
    this.page = page;
    this.dir = dir;
    this.frames = [];
    this.events = [];
    this.cuts = [];
    this.cursor = { x: VW * 0.62, y: VH * 0.62 };
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, "frames"), { recursive: true });
  }

  now() {
    return Date.now() / 1000 - this.t0;
  }

  async start() {
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", async (f) => {
      const t = f.metadata.timestamp;
      const prev = this.frames.at(-1);
      // Chrome sends up to ~60 fps; the clip is 30. A frame that follows the previous one
      // within 25 ms replaces it, so the disk load halves and the settled frame still wins.
      // Measured from the slot's *first* frame: at a steady 60 fps every frame is ~17 ms
      // after the last, so chaining from the latest one would fold a whole glide or scroll
      // into a single frame.
      if (prev && t - prev.slot < 0.025) {
        fs.writeFileSync(prev.file, Buffer.from(f.data, "base64"));
        prev.t = t;
        prev.a = Date.now() / 1000;
      } else {
        const file = path.join(
          this.dir,
          "frames",
          `${String(this.frames.length).padStart(6, "0")}.jpg`,
        );
        fs.writeFileSync(file, Buffer.from(f.data, "base64"));
        this.frames.push({ file, t, slot: t, a: Date.now() / 1000 });
      }
      try {
        await this.cdp.send("Page.screencastFrameAck", {
          sessionId: f.sessionId,
        });
      } catch {}
    });
    await this.cast();
    this.t0 = Date.now() / 1000;
    await this.mark("start");
  }

  cast() {
    return this.cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 90,
      maxWidth: VW * 2,
      maxHeight: VH * 2,
      everyNthFrame: 1,
    });
  }

  /** Seconds into the finished clip (time spent off camera is cut out). */
  clipTime(t) {
    let cut = 0;
    for (const c of this.cuts) if (c.to <= t) cut += c.to - c.from;
    return t - cut;
  }

  /**
   * Record a moment. `box` maps names to locators whose boxes are stored with the mark
   * (viewport CSS px), so the story can zoom or point at them: mark "opened" with
   * box { grid } is referenced as "opened.grid". An array of locators stores the area around
   * all of them (two rows of a list, a label and its field).
   */
  async mark(name, { box } = {}) {
    if (this.events.some((e) => e.name === name))
      throw new Error(
        `mark "${name}" is used twice${name === "start" ? ' ("start" is set automatically when filming starts)' : ""}: give each moment its own name`,
      );
    const t = this.now();
    const ev = { name, t: +this.clipTime(t).toFixed(3) };
    if (box) {
      ev.boxes = {};
      for (const [key, target] of Object.entries(box)) {
        const bs = await Promise.all(
          [target].flat().map((loc) => loc.boundingBox()),
        );
        if (!bs.length || bs.some((b) => !b))
          throw new Error(`mark ${name}: ${key} has no box (not visible?)`);
        const x = Math.min(...bs.map((b) => b.x));
        const y = Math.min(...bs.map((b) => b.y));
        ev.boxes[key] = {
          x: Math.round(x),
          y: Math.round(y),
          w: Math.round(Math.max(...bs.map((b) => b.x + b.width)) - x),
          h: Math.round(Math.max(...bs.map((b) => b.y + b.height)) - y),
        };
      }
    }
    this.events.push(ev);
    console.log(
      `[mark] ${ev.t.toFixed(2)}s ${name}${box ? " " + JSON.stringify(ev.boxes) : ""}`,
    );
    return ev;
  }

  /** Run `fn` without it showing in the clip: navigations, loading, setup. */
  async offCamera(fn) {
    const from = this.now();
    await this.page.evaluate(() => window.__hideCur?.()).catch(() => {});
    try {
      return await fn();
    } finally {
      // Let the page paint its settled state before the camera rolls again.
      await this.page.waitForTimeout(400);
      await this.refreshCursor();
      this.cuts.push({ from, to: this.now() });
    }
  }

  /**
   * Save a 2x PNG as footage/<clip>/<name>.png for compare/gallery scenes: the whole viewport,
   * or with { crop: locator, pad } just that element and some room around it (a close-up).
   */
  async still(name, { crop, pad = 32 } = {}) {
    const file = path.join(this.dir, `${name}.png`);
    let clip;
    if (crop) {
      const b = await crop.boundingBox();
      if (!b) throw new Error(`still ${name}: crop target has no box`);
      const x = Math.max(0, b.x - pad),
        y = Math.max(0, b.y - pad);
      clip = {
        x,
        y,
        width: Math.min(VW - x, b.width + 2 * pad),
        height: Math.min(VH - y, b.height + 2 * pad),
      };
    }
    // A screenshot during the screencast leaves it streaming the zoomed crop until the page
    // repaints. So while rolling: pause the screencast, shoot, restart it (Chrome sends the
    // current frame on start), and cut the pause out of the clip like offCamera.
    const rolling = this.t0 !== undefined && this.tEnd === undefined;
    const from = rolling ? this.now() : 0;
    if (rolling) await this.cdp.send("Page.stopScreencast");
    await this.page.evaluate(() => {
      const c = document.getElementById("__c");
      if (c) c.style.visibility = "hidden";
    });
    await this.page.screenshot({ path: file, clip });
    await this.page.evaluate(() => {
      const c = document.getElementById("__c");
      if (c) c.style.visibility = "";
    });
    if (rolling) {
      await this.cast();
      await this.page.waitForTimeout(300);
      this.cuts.push({ from, to: this.now() });
    }
    console.log(`[still] ${file}`);
    return file;
  }

  async stop() {
    await this.mark("end");
    await this.cdp.send("Page.stopScreencast");
    this.tEnd = this.now();
    await new Promise((r) => setTimeout(r, 300));
    return this.assemble();
  }

  assemble() {
    const fr = this.frames;
    if (!fr.length) throw new Error("no frames captured");
    // Chrome's frame timestamps → the wall clock the marks use.
    const offset = Math.min(...fr.map((f) => f.a - f.t));
    const raw = fr.map((f) => f.t + offset - this.t0);
    // Drop frames shot off camera, but keep the last one of each cut so the clip resumes
    // on the settled page rather than the frame from before the cut.
    const keep = [];
    raw.forEach((t, i) => {
      const cut = this.cuts.find((c) => t >= c.from && t < c.to);
      if (!cut) keep.push({ v: this.clipTime(t), file: fr[i].file });
      else if (!raw.slice(i + 1).some((t2) => t2 >= cut.from && t2 < cut.to))
        keep.push({ v: this.clipTime(cut.to), file: fr[i].file });
    });
    keep.sort((a, b) => a.v - b.v);
    const end = this.clipTime(this.tEnd);
    fs.writeFileSync(
      path.join(this.dir, "events.json"),
      JSON.stringify(
        {
          duration: +end.toFixed(3),
          viewport: { w: VW, h: VH },
          events: this.events,
        },
        null,
        1,
      ),
    );
    fs.writeFileSync(
      path.join(this.dir, "frames.json"),
      JSON.stringify({
        end,
        v: keep.map((k) => Math.max(0, k.v)),
        files: keep.map((k) => k.file),
      }),
    );
    return assembleFromJson(this.dir);
  }

  // ---- on-camera interactions: the cursor visibly travels to every target ----
  async moveTo(x, y, { ms = 650 } = {}) {
    const from = { ...this.cursor };
    const steps = Math.max(16, Math.round(ms / 16));
    const mx = (from.x + x) / 2 + (y - from.y) * 0.12;
    const my = (from.y + y) / 2 - (x - from.x) * 0.12;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const px = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * mx + e * e * x;
      const py = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * my + e * e * y;
      await this.page.mouse.move(px, py);
      await this.page
        .evaluate(([a, b]) => window.__cur?.(a, b), [px, py])
        .catch(() => {});
      await this.page.waitForTimeout(ms / steps);
    }
    this.cursor = { x, y };
  }

  async center(locator, { ax = 0.5, ay = 0.5 } = {}) {
    await locator.scrollIntoViewIfNeeded();
    const b = await locator.boundingBox();
    if (!b) throw new Error("target has no box (not visible?)");
    return { x: b.x + b.width * ax, y: b.y + b.height * ay };
  }

  async hover(locator, opts = {}) {
    const { x, y } = await this.center(locator, opts);
    await this.moveTo(x, y, opts);
    await this.page.waitForTimeout(opts.settle ?? 180);
  }

  async click(locator, opts = {}) {
    await this.hover(locator, opts);
    const { x, y } = this.cursor;
    if (opts.mark) await this.mark(opts.mark, opts);
    await this.page
      .evaluate(([a, b]) => window.__pulse?.(a, b), [x, y])
      .catch(() => {});
    await this.page.mouse.down();
    await this.page.waitForTimeout(80);
    await this.page.mouse.up();
    await this.page.waitForTimeout(140);
    await this.refreshCursor();
  }

  /** Click a field, then type into it like a person. */
  async fill(locator, text, opts = {}) {
    await this.click(locator, opts);
    await this.type(text, opts);
  }

  async type(text, { delay = 55 } = {}) {
    for (const ch of text) {
      await this.page.keyboard.type(ch);
      await this.page.waitForTimeout(
        delay + (ch === " " ? 60 : Math.random() * 25),
      );
    }
  }

  /** Smooth-scroll the page so `locator` sits in the middle of the viewport. */
  async scrollTo(locator, { ms = 900 } = {}) {
    await locator.evaluate((el) =>
      el.scrollIntoView({ behavior: "smooth", block: "center" }),
    );
    await this.page.waitForTimeout(ms);
  }

  async wait(ms) {
    await this.page.waitForTimeout(ms);
  }

  async refreshCursor() {
    const { x, y } = this.cursor;
    await this.page
      .evaluate(([a, b]) => window.__cur?.(a, b), [x, y])
      .catch(() => {});
  }
}

// Hold matching requests until `release()` so a loading state stays on screen long enough to film:
//   const release = await holdRequests(page, "**/api/search**");  … film the spinner …  release();
export async function holdRequests(page, pattern) {
  let open;
  const gate = new Promise((r) => (open = r));
  await page.route(pattern, async (route) => {
    await gate;
    // fallback, not continue: the context's route still adds the local-only headers.
    await route.fallback().catch(() => {});
  });
  return () => open();
}

export function assembleFromJson(dir) {
  const { end, v, files } = JSON.parse(
    fs.readFileSync(path.join(dir, "frames.json"), "utf8"),
  );
  const seq = path.join(dir, "seq");
  fs.rmSync(seq, { recursive: true, force: true });
  fs.mkdirSync(seq);
  const n = Math.max(1, Math.round(end * 30));
  let j = 0;
  for (let k = 0; k < n; k++) {
    const t = k / 30;
    while (j + 1 < v.length && v[j + 1] <= t) j++;
    fs.symlinkSync(
      path.resolve(files[j]),
      path.join(seq, `${String(k).padStart(6, "0")}.jpg`),
    );
  }
  const out = path.join(dir, "footage.mp4");
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-framerate",
    "30",
    "-i",
    path.join(seq, "%06d.jpg"),
    "-vf",
    "scale=2880:1800:flags=lanczos,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    out,
  ]);
  fs.rmSync(seq, { recursive: true, force: true });
  fs.rmSync(path.join(dir, "frames"), { recursive: true, force: true });
  fs.rmSync(path.join(dir, "frames.json"), { force: true });
  console.log(`[rec] ${files.length} frames → ${out} (${end.toFixed(1)}s)`);
  return out;
}
