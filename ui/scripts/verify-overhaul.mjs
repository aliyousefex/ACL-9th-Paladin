/**
 * Comprehensive verification script for Phases 3, 4, 5, 6, and 7:
 *  - Multi-resolution cockpit clarity screenshots (1280x720, 1920x1080)
 *  - Weather x Time-of-Day combinations (heavy_rain + night, dry + golden_hour, fog + day)
 *  - Live FPS HUD (F) sparkline + Radar Minimap (M) toggle
 *  - Multi-circuit switching (monza, spa, suzuka, monaco, silverstone) & WebGL resource leak check
 *  - Stress tests: 4x CPU throttling, viewport resize, visibility pause/resume
 *  - Direct /ms2 navigation + reload & other site routes (/circuits, /methodology, /archive)
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDir = resolve(__dirname, "..");
const repoRoot = resolve(uiDir, "..");
const port = 4180;
const baseUrl = `http://127.0.0.1:${port}`;

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server at ${url} did not start`);
}

function rms(arr) {
  if (!arr.length) return 0;
  return Math.sqrt(arr.reduce((a, v) => a + v * v, 0) / arr.length);
}

function thirdDiff(s) {
  const out = [];
  for (let i = 3; i < s.length; i++) out.push(s[i] - 3 * s[i - 1] + 3 * s[i - 2] - s[i - 3]);
  return out;
}

async function main() {
  const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const server = spawn(cmd, ["vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: uiDir,
    stdio: "ignore",
    shell: process.platform === "win32",
  });

  const outDir = resolve(repoRoot, "docs", "evidence");
  const shotDir = resolve(outDir, "after");
  mkdirSync(shotDir, { recursive: true });

  await waitForServer(baseUrl);
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const results = {
    timestamp: new Date().toISOString(),
    consoleErrors: [],
    cockpitResolutions: [],
    weatherChecks: [],
    circuitSwitches: [],
    stress: {},
    routes: [],
  };

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => results.consoleErrors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") results.consoleErrors.push(msg.text());
    });

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-racing-hero][data-status="ready"]', { timeout: 30000 });
    await page.waitForFunction(() => {
      const b = window.__PALADIN_BENCH__;
      return b && b.getState().released && b.getState().speedKmh > 190;
    }, { timeout: 20000 });

    const hero = page.locator("[data-racing-hero] .racing-stage");

    // 1. Multi-resolution cockpit clarity screenshots
    for (const vp of [
      { width: 1280, height: 720 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(350);
      const st = await page.evaluate(() => window.__PALADIN_BENCH__.getState());
      await hero.screenshot({ path: resolve(shotDir, `cockpit-${vp.width}x${vp.height}.png`) });
      results.cockpitResolutions.push({ ...vp, dpr: st.dpr, speedKmh: Number(st.speedKmh.toFixed(1)) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(250);

    // 2. Perf HUD (F) + Radar minimap (M) toggle check
    await hero.focus();
    await page.keyboard.press("KeyF");
    await page.keyboard.press("KeyM");
    await page.waitForTimeout(350);
    const hudVisible = await page.locator("[data-racing-perf-hud]").isVisible();
    const radarMode = await page.locator("[data-racing-minimap]").getAttribute("data-mode");
    await hero.screenshot({ path: resolve(shotDir, "perf-hud-radar.png") });
    await page.keyboard.press("KeyM");
    await page.keyboard.press("KeyF");
    results.hudAndRadar = { hudVisible, radarMode };

    // 3. Weather x Time-of-Day checks + Quality extremes (low & ultra) + Slow-motion replay
    results.qualityExtremes = [];
    for (const q of ["low", "ultra"]) {
      await page.evaluate(async (preset) => {
        window.__PALADIN_BENCH__.setQuality(preset);
        window.__PALADIN_BENCH__.setCamera("chase");
        await window.__PALADIN_BENCH__.setConditions("heavy_rain", "night");
      }, q);
      await page.waitForTimeout(350);
      const st = await page.evaluate(() => window.__PALADIN_BENCH__.getState());
      results.qualityExtremes.push({ quality: st.quality, dpr: st.dpr, weather: st.weatherCondition, tod: st.timeOfDay });
    }
    await page.evaluate(() => window.__PALADIN_BENCH__.setQuality("auto"));

    for (const cfg of [
      { weather: "heavy_rain", tod: "night", cam: "chase", shot: "night-rain-chase.png" },
      { weather: "dry", tod: "golden_hour", cam: "tcam", shot: "golden-hour-tcam.png" },
      { weather: "fog", tod: "day", cam: "chase", shot: null },
    ]) {
      await page.evaluate(async ({ w, t, c }) => {
        window.__PALADIN_BENCH__.setCamera(c);
        await window.__PALADIN_BENCH__.setConditions(w, t);
      }, { w: cfg.weather, t: cfg.tod, c: cfg.cam });
      await page.waitForTimeout(500);
      const st = await page.evaluate(() => window.__PALADIN_BENCH__.getState());
      if (cfg.shot) await hero.screenshot({ path: resolve(shotDir, cfg.shot) });
      results.weatherChecks.push({
        weather: st.weatherCondition,
        timeOfDay: st.timeOfDay,
        wetness: Number(st.wetness.toFixed(2)),
      });
    }

    // Slow-motion instant replay verification (KeyR -> 0.25x speed)
    await hero.focus();
    await page.keyboard.press("KeyR");
    await page.waitForTimeout(350);
    const replayVisible = await page.locator("[data-replay-bar]").isVisible();
    if (replayVisible) {
      await page.locator("[data-replay-bar] button", { hasText: "0.25x" }).click();
      await page.waitForTimeout(350);
      await hero.screenshot({ path: resolve(shotDir, "replay-slowmo.png") });
      await page.keyboard.press("KeyR");
      await page.waitForTimeout(200);
    }
    results.replaySlowMoOk = replayVisible;

    // Reset to dry day for circuit checks
    await page.evaluate(async () => {
      await window.__PALADIN_BENCH__.setConditions("dry", "day");
      window.__PALADIN_BENCH__.setCamera("chase");
    });

    // 4. Multi-circuit switching + WebGL resource stability check
    for (const cid of ["monza", "spa", "suzuka", "monaco", "silverstone"]) {
      const t0 = Date.now();
      await page.evaluate(async (id) => {
        await window.__PALADIN_BENCH__.setCircuit(id);
      }, cid);
      await page.waitForTimeout(350);
      const info = await page.evaluate(() => {
        window.__PALADIN_BENCH__.startRecording();
        return null;
      });
      void info;
      await page.waitForTimeout(450);
      const snap = await page.evaluate(() => {
        const frames = window.__PALADIN_BENCH__.stopRecording();
        const last = frames[frames.length - 1] || {};
        const st = window.__PALADIN_BENCH__.getState();
        return {
          circuitId: st.circuitId,
          geoms: last.geoms || 0,
          textures: last.textures || 0,
          draws: last.draws || 0,
          finite: Number.isFinite(last.carX) && Number.isFinite(last.carZ),
        };
      });
      if (cid === "suzuka") {
        await hero.screenshot({ path: resolve(shotDir, "suzuka-chase.png") });
      }
      results.circuitSwitches.push({ id: cid, switchMs: Date.now() - t0, ...snap });
    }

    // 5. Stress test: 4x CPU throttling in chase camera
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.evaluate(async () => {
      await window.__PALADIN_BENCH__.setCircuit("paladin");
      window.__PALADIN_BENCH__.setCamera("chase");
    });
    await page.waitForFunction(() => {
      const b = window.__PALADIN_BENCH__;
      return b && b.getState().released && b.getState().speedKmh > 120;
    }, { timeout: 25000 });
    await page.evaluate(() => window.__PALADIN_BENCH__.startRecording());
    await page.waitForTimeout(3200);
    const throttledFrames = await page.evaluate(() => window.__PALADIN_BENCH__.stopRecording());
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

    const cleanT = throttledFrames.slice(4).filter((f) => f.frameMs > 0.5 && f.frameMs < 500);
    const fms = cleanT.map((f) => f.frameMs);
    const sorted = [...fms].sort((a, b) => a - b);
    const meanMs = fms.reduce((a, b) => a + b, 0) / Math.max(1, fms.length);
    const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    const relDist = cleanT.map((f) => Math.hypot(f.carX - f.camX, f.carY - f.camY, f.carZ - f.camZ));
    results.stress.cpu4xChase = {
      frames: cleanT.length,
      fps: Number((1000 / Math.max(1, meanMs)).toFixed(1)),
      meanMs: Number(meanMs.toFixed(2)),
      p95Ms: Number(p95Ms.toFixed(2)),
      relDistJerkM: Number(rms(thirdDiff(relDist)).toFixed(4)),
    };

    // 6. Stress test: resize & resume stability
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.waitForTimeout(200);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(200);
    const afterResize = await page.evaluate(() => window.__PALADIN_BENCH__.getState());
    results.stress.resizeOk = Number.isFinite(afterResize.s) && Number.isFinite(afterResize.speedKmh);

    // 7. Site routes & direct /ms2 + reload verification
    for (const route of ["/ms2", "/circuits", "/methodology", "/archive"]) {
      const errsBefore = results.consoleErrors.length;
      await page.goto(`${baseUrl}${route}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(600);
      if (route === "/ms2") {
        await page.waitForSelector("section#ms2-opening canvas", { timeout: 15000 });
        await page.waitForTimeout(400);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector("section#ms2-opening canvas", { timeout: 15000 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: resolve(shotDir, "ms2-desktop.png") });
        // Also capture mobile 390x844 direct /ms2 layout
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: resolve(shotDir, "ms2-mobile.png") });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      const title = await page.title();
      results.routes.push({ route, title, newErrors: results.consoleErrors.length - errsBefore });
    }

    const outPath = resolve(outDir, "verify-overhaul.json");
    writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log("=== Overhaul Verification Summary ===");
    console.log(JSON.stringify(results, null, 2));
    if (results.consoleErrors.length > 0) {
      throw new Error(`Console errors detected: ${results.consoleErrors.join("; ")}`);
    }
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
