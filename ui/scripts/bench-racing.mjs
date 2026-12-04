/**
 * Reproducible F1 3D simulation smoothness and performance benchmark.
 *
 * Drives the live 3D simulation across all 5 camera modes (cockpit, tcam, chase, tv, heli),
 * records per-frame timing, frame pacing variance, 3D/screen motion smoothness (displacement
 * variance and jerk), WebGL draw calls/triangles/memory, long tasks, load time, and
 * keyboard input-to-render latency.
 *
 * Usage:
 *   node scripts/bench-racing.mjs --tag before
 *   node scripts/bench-racing.mjs --tag after
 *   node scripts/bench-racing.mjs --tag after --screenshots
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDir = resolve(__dirname, "..");
const repoRoot = resolve(uiDir, "..");

const args = process.argv.slice(2);
const argVal = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const tag = argVal("--tag", "after");
const port = Number(argVal("--port", "4179"));
const takeShots = args.includes("--screenshots") || tag === "before" || tag === "after";
const baseUrl = argVal("--url", `http://127.0.0.1:${port}`);
const useExisting = args.includes("--url");
const assertThresholds = args.includes("--assert");
const framesPerCam = Number(argVal("--frames", "220"));
const cpuThrottle = Number(argVal("--cpu-throttle", "1"));

const CAMERAS = ["cockpit", "tcam", "chase", "tv", "heli"];

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[idx];
}

function stdDev(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sq = values.reduce((a, v) => a + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(sq);
}

function rms(values) {
  if (!values.length) return 0;
  const sq = values.reduce((a, v) => a + v * v, 0) / values.length;
  return Math.sqrt(sq);
}

function thirdDiff(series) {
  const out = [];
  for (let i = 3; i < series.length; i++) {
    out.push(series[i] - 3 * series[i - 1] + 3 * series[i - 2] - series[i - 3]);
  }
  return out;
}

function secondDiff(series) {
  const out = [];
  for (let i = 2; i < series.length; i++) {
    out.push(series[i] - 2 * series[i - 1] + series[i - 2]);
  }
  return out;
}

function summarizeCamera(frames, longTasks, heapMB) {
  // Trim first 4 frames after camera switch to exclude transition setup
  const clean = frames.slice(4).filter((f) => Number.isFinite(f.frameMs) && f.frameMs > 0.5 && f.frameMs < 500);
  const fms = clean.map((f) => f.frameMs);
  const sorted = [...fms].sort((a, b) => a - b);
  const meanMs = fms.reduce((a, b) => a + b, 0) / Math.max(1, fms.length);
  const medianMs = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  const p99Ms = percentile(sorted, 99);
  const maxMs = sorted[sorted.length - 1] ?? 0;
  const worstCount = Math.max(1, Math.ceil(sorted.length * 0.01));
  const worstAvg = sorted.slice(-worstCount).reduce((a, b) => a + b, 0) / worstCount;
  const onePctLowFps = worstAvg > 0 ? 1000 / worstAvg : 0;
  const fps = meanMs > 0 ? 1000 / meanMs : 0;
  const droppedFrames = fms.filter((m) => m > 25).length;
  const frameIntervalStdMs = stdDev(fms);

  // Car-to-camera Euclidean distance (directly reveals chase/third-person rubber-banding)
  const relDist = clean.map((f) => Math.hypot(f.carX - f.camX, f.carY - f.camY, f.carZ - f.camZ));
  const relSteps = [];
  for (let i = 1; i < relDist.length; i++) relSteps.push(relDist[i] - relDist[i - 1]);
  const relDistMeanM = relDist.reduce((a, b) => a + b, 0) / Math.max(1, relDist.length);
  const relDistStepStdM = stdDev(relSteps);
  const relDistJerkRms = rms(thirdDiff(relDist));

  // Camera vertical smoothness (directly reveals high-frequency aliased vertical shake)
  const camY = clean.map((f) => f.camY);
  const camVertAccRms = rms(secondDiff(camY));
  const camVertJerkRms = rms(thirdDiff(camY));

  // On-screen car projected position jitter (pixels)
  const scrX = clean.map((f) => f.carScreenX);
  const scrY = clean.map((f) => f.carScreenY);
  const scrStepMag = [];
  for (let i = 1; i < clean.length; i++) {
    scrStepMag.push(Math.hypot(scrX[i] - scrX[i - 1], scrY[i] - scrY[i - 1]));
  }
  const screenStepStdPx = stdDev(scrStepMag);
  const screenJerkPx = Math.hypot(rms(thirdDiff(scrX)), rms(thirdDiff(scrY)));

  const avgSpeedKmh = clean.reduce((a, f) => a + f.speedKmh, 0) / Math.max(1, clean.length);
  const last = clean[clean.length - 1] ?? {};
  const dprChanges = clean.reduce((acc, f, idx) => (idx > 0 && Math.abs(f.dpr - clean[idx - 1].dpr) > 0.001 ? acc + 1 : acc), 0);

  const r = (v, d = 3) => Number(v.toFixed(d));
  return {
    frames: clean.length,
    avgSpeedKmh: r(avgSpeedKmh, 1),
    fps: r(fps, 1),
    medianMs: r(medianMs, 2),
    meanMs: r(meanMs, 2),
    p95Ms: r(p95Ms, 2),
    p99Ms: r(p99Ms, 2),
    maxMs: r(maxMs, 2),
    onePctLowFps: r(onePctLowFps, 1),
    droppedFrames,
    frameIntervalStdMs: r(frameIntervalStdMs, 2),
    relDistMeanM: r(relDistMeanM, 3),
    relDistStepStdM: r(relDistStepStdM, 4),
    relDistJerkRms: r(relDistJerkRms, 4),
    camVertAccRms: r(camVertAccRms, 5),
    camVertJerkRms: r(camVertJerkRms, 5),
    screenStepStdPx: r(screenStepStdPx, 2),
    screenJerkPx: r(screenJerkPx, 2),
    dprChanges,
    draws: last.draws ?? 0,
    tris: last.tris ?? 0,
    geoms: last.geoms ?? 0,
    textures: last.textures ?? 0,
    dpr: last.dpr ?? 1,
    longTasks,
    heapMB: r(heapMB, 1),
  };
}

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
  throw new Error(`Server at ${url} did not respond within ${timeoutMs} ms`);
}

async function main() {
  let server = null;
  if (!useExisting) {
    const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
    server = spawn(cmd, ["vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
      cwd: uiDir,
      stdio: "ignore",
      shell: process.platform === "win32",
    });
    await waitForServer(baseUrl);
  }

  const outDir = resolve(repoRoot, "docs", "evidence");
  const shotDir = resolve(outDir, tag);
  mkdirSync(outDir, { recursive: true });
  if (takeShots) mkdirSync(shotDir, { recursive: true });

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    if (cpuThrottle > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
    }

    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Install long-task observer before navigation
    await page.addInitScript(() => {
      window.__LONG_TASKS__ = [];
      if ("PerformanceObserver" in window) {
        try {
          const obs = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              window.__LONG_TASKS__.push({ start: entry.startTime, duration: entry.duration });
            }
          });
          obs.observe({ entryTypes: ["longtask"] });
        } catch {
          /* longtask unsupported */
        }
      }
    });

    const navStart = Date.now();
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-racing-hero][data-status="ready"]', { timeout: 30000 });
    const loadMs = Date.now() - navStart;

    // Wait for race lights out and car to reach racing speed
    await page.waitForFunction(
      () => {
        const b = window.__PALADIN_BENCH__;
        if (!b) return false;
        const st = b.getState();
        return st.released && st.speedKmh > 175;
      },
      { timeout: 20000 },
    );

    const cameraResults = {};
    const rawTraces = {};

    for (const cam of CAMERAS) {
      await page.evaluate((mode) => {
        window.__PALADIN_BENCH__.setCamera(mode);
        window.__LONG_TASKS__ = [];
      }, cam);
      await page.waitForTimeout(500);

      // Record 3800 ms (~225 frames at 60 FPS) with zero screenshot readbacks during timing
      await page.evaluate(() => {
        window.__LONG_TASKS__ = [];
        window.__PALADIN_BENCH__.startRecording();
      });
      await page.waitForTimeout(3800);

      const data = await page.evaluate(() => {
        const frames = window.__PALADIN_BENCH__.stopRecording();
        const lt = (window.__LONG_TASKS__ || []).length;
        const mem = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : 0;
        return { frames, longTasks: lt, heapMB: mem };
      });

      cameraResults[cam] = summarizeCamera(data.frames, data.longTasks, data.heapMB);
      rawTraces[cam] = data.frames.slice(0, 120).map((f) => ({
        frameMs: Number(f.frameMs.toFixed(2)),
        simSteps: f.simSteps,
        alpha: Number(f.alpha.toFixed(3)),
        relDist: Number(Math.hypot(f.carX - f.camX, f.carY - f.camY, f.carZ - f.camZ).toFixed(4)),
        camY: Number(f.camY.toFixed(5)),
        scrX: Number(f.carScreenX.toFixed(2)),
        scrY: Number(f.carScreenY.toFixed(2)),
        speedKmh: Number(f.speedKmh.toFixed(1)),
      }));
    }

    // Capture evidence screenshots in a dedicated pass AFTER all timing measurements complete
    if (takeShots) {
      const hero = page.locator("[data-racing-hero] .racing-stage");
      for (const cam of CAMERAS) {
        await page.evaluate((mode) => window.__PALADIN_BENCH__.setCamera(mode), cam);
        await page.waitForTimeout(350);
        await hero.screenshot({ path: resolve(shotDir, `${cam}.png`) });
        if (cam === "cockpit") {
          await hero.screenshot({ path: resolve(shotDir, "cockpit-speed.png") });
        }
      }
    }

    // Input-to-render latency test (5 trials measuring BOTH in-page keydown->render AND full Playwright IPC->render)
    await page.evaluate(() => {
      window.__PALADIN_BENCH__.setCamera("cockpit");
      window.__LAST_KEYDOWN_TS__ = 0;
      window.addEventListener("keydown", (e) => {
        if (e.code === "KeyD") window.__LAST_KEYDOWN_TS__ = performance.now();
      }, true);
    });
    const stage = page.locator("[data-racing-hero] .racing-stage");
    await stage.click();
    await page.waitForTimeout(250);

    const inputLatencies = [];
    const inPageLatencies = [];
    for (let trial = 0; trial < 5; trial++) {
      await page.keyboard.up("KeyD");
      await page.keyboard.up("KeyA");
      await page.waitForTimeout(180);

      await page.evaluate(() => {
        window.__LAST_KEYDOWN_TS__ = 0;
        window.__PALADIN_BENCH__.startRecording();
      });
      await page.waitForTimeout(60);

      const tPress = await page.evaluate(() => performance.now());
      await page.keyboard.down("KeyD");
      await page.waitForTimeout(140);
      await page.keyboard.up("KeyD");

      const latency = await page.evaluate((pressTs) => {
        const frames = window.__PALADIN_BENCH__.stopRecording();
        const keyTs = window.__LAST_KEYDOWN_TS__ || pressTs;
        const before = frames.filter((f) => f.t < keyTs);
        const baseYaw = before.length ? before[before.length - 1].renderedWheelYaw : 0;
        const firstMoved = frames.find((f) => f.t >= keyTs && Math.abs(f.renderedWheelYaw - baseYaw) > 0.002);
        return firstMoved
          ? { ipcMs: firstMoved.t - pressTs, inPageMs: firstMoved.t - keyTs }
          : null;
      }, tPress);

      if (latency !== null) {
        if (latency.ipcMs >= 0 && latency.ipcMs < 250) inputLatencies.push(Number(latency.ipcMs.toFixed(2)));
        if (latency.inPageMs >= 0 && latency.inPageMs < 250) inPageLatencies.push(Number(latency.inPageMs.toFixed(2)));
      }
    }

    const sortedLat = [...inputLatencies].sort((a, b) => a - b);
    const sortedInPage = [...inPageLatencies].sort((a, b) => a - b);
    const inputLatencySummary = {
      trials: inputLatencies,
      medianMs: Number(percentile(sortedLat, 50).toFixed(2)),
      p95Ms: Number(percentile(sortedLat, 95).toFixed(2)),
      inPageTrials: inPageLatencies,
      inPageMedianMs: Number(percentile(sortedInPage, 50).toFixed(2)),
      inPageP95Ms: Number(percentile(sortedInPage, 95).toFixed(2)),
    };

    const report = {
      tag,
      timestamp: new Date().toISOString(),
      viewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
      cpuThrottle,
      loadMs,
      consoleErrors,
      inputLatency: inputLatencySummary,
      cameras: cameraResults,
      sampleTraces: rawTraces,
    };

    const outPath = resolve(outDir, `bench-${tag}.json`);
    writeFileSync(outPath, JSON.stringify(report, null, 2));

    console.log(`\n=== Paladin F1 Benchmark (${tag}) ===`);
    console.log(
      `Load time: ${loadMs} ms | Console errors: ${consoleErrors.length} | In-page input latency median: ${inputLatencySummary.inPageMedianMs} ms (p95 ${inputLatencySummary.inPageP95Ms} ms) | E2E IPC median: ${inputLatencySummary.medianMs} ms`,
    );
    console.table(
      Object.fromEntries(
        Object.entries(cameraResults).map(([k, v]) => [
          k,
          {
            fps: v.fps,
            medMs: v.medianMs,
            p95Ms: v.p95Ms,
            p99Ms: v.p99Ms,
            low1PctFps: v.onePctLowFps,
            drop: v.droppedFrames,
            stdMs: v.frameIntervalStdMs,
            relDistJerk: v.relDistJerkRms,
            camYJerk: v.camVertJerkRms,
            scrJerkPx: v.screenJerkPx,
            draws: v.draws,
            dpr: v.dpr,
          },
        ]),
      ),
    );
    console.log(`Saved report to ${outPath}`);

    if (assertThresholds) {
      const failures = [];
      if (consoleErrors.length > 0) failures.push(`consoleErrors=${consoleErrors.length} (expected 0)`);
      for (const [cam, m] of Object.entries(cameraResults)) {
        const dropPct = (m.droppedFrames / Math.max(1, m.frames)) * 100;
        if (m.p95Ms > 22) failures.push(`${cam}.p95Ms=${m.p95Ms} > 22`);
        if (dropPct > 5) failures.push(`${cam}.dropPct=${dropPct.toFixed(1)}% > 5%`);
        if (m.dpr < 1.25) failures.push(`${cam}.dpr=${m.dpr} < 1.25`);
      }
      if (cameraResults.chase.relDistJerkRms > 0.005) {
        failures.push(`chase.relDistJerkRms=${cameraResults.chase.relDistJerkRms} > 0.005`);
      }
      if (cameraResults.chase.screenJerkPx > 0.5) {
        failures.push(`chase.screenJerkPx=${cameraResults.chase.screenJerkPx} > 0.5`);
      }
      if (cameraResults.cockpit.camVertJerkRms > 0.002) {
        failures.push(`cockpit.camVertJerkRms=${cameraResults.cockpit.camVertJerkRms} > 0.002`);
      }
      if (inputLatencySummary.inPageMedianMs > 42) {
        failures.push(`inputLatency.inPageMedianMs=${inputLatencySummary.inPageMedianMs} > 42`);
      }
      if (failures.length > 0) {
        throw new Error(`Smoothness regression threshold check failed:\n - ${failures.join("\n - ")}`);
      }
      console.log("PASS: All smoothness, frame pacing, motion jerk, DPR, and input latency regression thresholds satisfied.");
    }
  } finally {
    await browser.close();
    if (server) server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
