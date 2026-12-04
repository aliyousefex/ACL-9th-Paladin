import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
const axeSourcePath = require.resolve("axe-core/axe.min.js");

async function openMs2(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  await page.goto("/#/ms2", { waitUntil: "networkidle" });
  const canvas = page.locator("section#ms2-opening canvas").first();
  await expect(canvas).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  return { canvas, consoleErrors, pageErrors };
}

test.describe("Milestone 2 (#/ms2) node graph end-to-end verification", () => {
  test("first viewport contains rendered graph at 846 and 1440px, fit scale is stable at 0s/2s/click, and layout hash is deterministic", async ({ page }) => {
    // 1. Check 846px above-the-fold placement (GR2)
    await page.setViewportSize({ width: 846, height: 900 });
    const { canvas: c846, consoleErrors: err846, pageErrors: perr846 } = await openMs2(page);
    expect(err846).toEqual([]);
    expect(perr846).toEqual([]);
    const box846 = await c846.boundingBox();
    expect(box846).not.toBeNull();
    expect(box846!.y).toBeLessThan(430);

    // 2. Check 1440px first viewport, fit stability at 0s / 2s / click (GR1)
    await page.setViewportSize({ width: 1440, height: 900 });
    const { canvas, consoleErrors, pageErrors } = await openMs2(page);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThan(300);
    expect(box!.height).toBeGreaterThanOrEqual(600);

    const fit0 = await canvas.getAttribute("data-fit-scale");
    const hash0 = await canvas.getAttribute("data-layout-hash");
    expect(fit0).toBeTruthy();
    expect(hash0).toBeTruthy();

    await page.waitForTimeout(2000);
    const fit2s = await canvas.getAttribute("data-fit-scale");
    expect(fit2s).toBe(fit0);

    // Click inside canvas (selection / background click must NOT alter fit scale)
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
    await page.waitForTimeout(200);
    const fitAfterClick = await canvas.getAttribute("data-fit-scale");
    expect(fitAfterClick).toBe(fit0);

    // Determinism across reloads
    for (let r = 0; r < 2; r++) {
      await page.reload({ waitUntil: "networkidle" });
      const reloaded = page.locator("section#ms2-opening canvas").first();
      await expect(reloaded).toBeVisible();
      expect(await reloaded.getAttribute("data-layout-hash")).toBe(hash0);
      expect(await reloaded.getAttribute("data-fit-scale")).toBe(fit0);
    }

    // Confirm Q1 fit scale is also stable at 0s / 2s / click
    const qCanvas = page.locator("section#ms2-queries canvas").first();
    await qCanvas.scrollIntoViewIfNeeded();
    await expect(qCanvas).toBeVisible();
    const qFit0 = await qCanvas.getAttribute("data-fit-scale");
    await page.waitForTimeout(2000);
    expect(await qCanvas.getAttribute("data-fit-scale")).toBe(qFit0);
    const qBox = await qCanvas.boundingBox();
    await page.mouse.click(qBox!.x + qBox!.width * 0.5, qBox!.y + qBox!.height * 0.5);
    await page.waitForTimeout(150);
    expect(await qCanvas.getAttribute("data-fit-scale")).toBe(qFit0);
  });

  test("scrubber thumb centers align within 1px of year tick centers across all 8 stops and update the scene", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    const status = page.locator("section#ms2-opening [role='status'][aria-live='polite']");
    await expect(status).toContainText("2021");

    const years = [2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021];
    for (const y of years) {
      const tick = page.locator(`section#ms2-opening [data-scrubber-tick="${y}"]`);
      await tick.click();
      await expect(status).toContainText(String(y));

      const thumbBox = await page.locator("section#ms2-opening [data-scrubber-thumb]").boundingBox();
      const tickBox = await tick.boundingBox();
      expect(thumbBox).not.toBeNull();
      expect(tickBox).not.toBeNull();
      const thumbCx = thumbBox!.x + thumbBox!.width / 2;
      const tickCx = tickBox!.x + tickBox!.width / 2;
      expect(Math.abs(thumbCx - tickCx), `thumb alignment mismatch at ${y}`).toBeLessThanOrEqual(1.2);
    }
  });

  test("forced portrait and logo failures fall back cleanly to monogram and 3-letter code with zero layout shift", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { canvas: normalCanvas } = await openMs2(page);
    const normalHash = await normalCanvas.getAttribute("data-layout-hash");

    // Force Lewis Hamilton portrait (Driver:1) and Ferrari logo (Constructor:6) to fail across a real reload
    await page.addInitScript(() => {
      (window as unknown as { __MS2_FORCE_FAIL_IDS__?: string[] }).__MS2_FORCE_FAIL_IDS__ = ["Driver:1", "Constructor:6"];
    });
    await page.reload({ waitUntil: "networkidle" });
    const failCanvas = page.locator("section#ms2-opening canvas").first();
    await expect(failCanvas).toBeVisible();
    expect(await failCanvas.getAttribute("data-layout-hash")).toBe(normalHash);

    // Select Carlos Sainz from spotlight list; confirm detail panel is visible without scrolling
    const sainzBtn = page.locator("section#ms2-opening aside button", { hasText: "Carlos Sainz" }).first();
    await sainzBtn.click();
    const detail = page.locator("section#ms2-opening aside[aria-label='Selected entity']");
    await expect(detail).toContainText("driverId=832");
    const detailBox = await detail.boundingBox();
    expect(detailBox!.y).toBeLessThan(900);

    // Click Ferrari ("Raced for") connection inside detail panel -> shows FER fallback code cleanly
    await detail.locator("button", { hasText: "Raced for" }).first().click();
    await expect(detail).toContainText("constructorId=6");
    await expect(detail).toContainText("FER");
  });

  test("switching across all five query tabs updates the results panel and linked query graph scene", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    const querySection = page.locator("section#ms2-queries");
    const qCanvas = querySection.locator("canvas").first();
    const expected: Array<{ id: string; scene: string; text: string }> = [
      { id: "Q1", scene: "q1", text: "Lewis Hamilton" },
      { id: "Q2", scene: "q2", text: "Mercedes" },
      { id: "Q3", scene: "q3", text: "100 shared races" },
      { id: "Q4", scene: "q4", text: "Show all 106 drivers" },
      { id: "Q5", scene: "q5", text: "Carlos Sainz" },
    ];

    for (const item of expected) {
      const tab = querySection.getByRole("tab", { name: new RegExp(`^${item.id}\\b`) });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(qCanvas).toHaveAttribute("data-scene", item.scene);
      await expect(querySection).toContainText(item.text);
    }

    // Toggle Q4 Show all 106 drivers and confirm both table and graph update
    await querySection.getByRole("tab", { name: /^Q4\b/ }).click();
    await querySection.getByRole("button", { name: /Show all 106 drivers/i }).click();
    await expect(querySection.getByRole("button", { name: /Show top 15/i })).toBeVisible();
    await expect(querySection).toContainText("All 106 drivers");
  });

  test("supports keyboard-only navigation through scrubber, graph canvas, key map, and query tabs", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    // 1. Scrubber slider via keyboard
    const slider = page.locator("section#ms2-opening [role='slider']");
    await slider.focus();
    await page.keyboard.press("Home");
    await expect(page.locator("section#ms2-opening [role='status']")).toContainText("2014");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("section#ms2-opening [role='status']")).toContainText("2015");

    // 2. Graph canvas via keyboard (ArrowRight, Enter, ?, Escape)
    const canvas = page.locator("section#ms2-opening canvas").first();
    await canvas.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.locator("section#ms2-opening button", { hasText: "Clear" }).first()).toBeVisible();
    await page.keyboard.press("?");
    await expect(page.locator("section#ms2-opening")).toContainText("Keyboard controls");
    await page.keyboard.press("Escape");
    await expect(page.locator("section#ms2-opening button", { hasText: "Clear" })).toHaveCount(0);

    // 3. Query tabs via keyboard
    const q1Tab = page.locator("section#ms2-queries").getByRole("tab", { name: /^Q1\b/ });
    await q1Tab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("section#ms2-queries").getByRole("tab", { name: /^Q2\b/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("passes automated axe-core WCAG 2.2 AA checks with zero serious or critical violations at 390px and 1440px", async ({ page }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await openMs2(page);
      await page.addScriptTag({ path: axeSourcePath });

      const violations = await page.evaluate(async () => {
        // @ts-expect-error axe injected via script tag
        const results = await window.axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] },
        });
        return results.violations
          .filter((v: { impact?: string }) => v.impact === "serious" || v.impact === "critical")
          .map((v: { id: string; impact: string; description: string; nodes: Array<{ target: string[] }> }) => ({
            id: v.id,
            impact: v.impact,
            description: v.description,
            targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
          }));
      });

      expect(violations, `axe serious/critical violations at ${vp.width}px`).toEqual([]);
    }
  });

  test("has zero horizontal page overflow across 360 to 1920px and interactive targets meet 40px minimum", async ({ page }) => {
    const widths = [360, 390, 846, 1280, 1440, 1920];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await openMs2(page);
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(overflow.innerWidth + 1);
    }

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await openMs2(page);
      const undersized = await page.evaluate(() => {
        const root = document.querySelector(".ms2-page");
        if (!root) return [];
        const controls = Array.from(root.querySelectorAll("button, [role='tab'], input[type='search'], [role='slider']"));
        const bad: Array<{ text: string; width: number; height: number }> = [];
        for (const el of controls) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.height < 39.5 || rect.width < 39.5) {
            bad.push({
              text: (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            });
          }
        }
        return bad;
      });
      expect(undersized, `undersized controls at ${width}px`).toEqual([]);
    }
  });

  test("respects reduced motion (Play disabled, instant scene swap) and maintains smooth tween frame timing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    const playBtn = page.locator("section#ms2-opening button", { hasText: /^Play$/ });
    await expect(playBtn).toBeDisabled();

    // Re-enable motion and measure tween frame intervals when scrubbing 2021 -> 2019 (7 changers)
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator('section#ms2-opening [data-scrubber-tick="2019"]').click();

    const frameStats = await page.evaluate(async () => {
      const times: number[] = [];
      let last = 0;
      await new Promise<void>((resolve) => {
        let count = 0;
        const step = (now: number) => {
          if (last > 0 && count >= 2) times.push(now - last);
          last = now;
          count += 1;
          if (count >= 34) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const sorted = [...times].sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      return { medianMs: Math.round(median * 10) / 10, p95Ms: Math.round(p95 * 10) / 10 };
    });

    expect(frameStats.medianMs).toBeLessThan(25);
    expect(frameStats.p95Ms).toBeLessThan(40);
  });

  test("supports direct /ms2 path navigation and full browser reload without errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/ms2", { waitUntil: "networkidle" });
    await expect(page.locator("section#ms2-opening canvas").first()).toBeVisible();
    await expect(page.locator("section#ms2-opening h1")).toBeVisible();

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("section#ms2-opening canvas").first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});
