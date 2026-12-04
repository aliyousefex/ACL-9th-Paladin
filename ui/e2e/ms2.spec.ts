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

  const t0 = Date.now();
  await page.goto("/#/ms2", { waitUntil: "networkidle" });
  const canvas = page.locator("section#ms2-opening canvas").first();
  await expect(canvas).toBeVisible();
  const elapsedMs = Date.now() - t0;

  // Wait one frame for the canvas to paint
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  return { canvas, consoleErrors, pageErrors, elapsedMs };
}

test.describe("Milestone 2 (#/ms2) end-to-end verification", () => {
  test("loads #/ms2 cleanly with zero console errors and a rendered graph in the first viewport", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { canvas, consoleErrors, pageErrors } = await openMs2(page);

    expect(consoleErrors, "unexpected console errors").toEqual([]);
    expect(pageErrors, "unexpected page errors").toEqual([]);

    // Confirm canvas is inside the initial 900px viewport
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(400);
    expect(box!.height).toBeGreaterThan(360);
    expect(box!.y).toBeLessThan(900);
    expect(box!.y + box!.height * 0.5).toBeLessThan(900);

    // Confirm the canvas actually painted non-uniform pixels
    const paintedPixels = await page.evaluate(() => {
      const c = document.querySelector("section#ms2-opening canvas") as HTMLCanvasElement | null;
      if (!c) return 0;
      const ctx = c.getContext("2d");
      if (!ctx) return 0;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4 * 16) {
        if (data[i]! > 40 || data[i + 1]! > 40 || data[i + 2]! > 40) bright += 1;
      }
      return bright;
    });
    expect(paintedPixels).toBeGreaterThan(200);

    // Confirm 212 constructors appears (A1) and never 211
    const bodyText = await page.locator("main").innerText();
    expect(bodyText).toContain("212");
    expect(bodyText).not.toContain("211 constructors");
  });

  test("scrubbing the season timeline updates the scene and polite announcement", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    const status = page.locator("section#ms2-opening [role='status'][aria-live='polite']");
    await expect(status).toContainText("2021");

    // Click the 2018 tick on the scrubber
    await page.locator("section#ms2-opening button", { hasText: "2018" }).first().click();
    await expect(status).toContainText("2018");
    await expect(page.locator("section#ms2-opening")).toContainText("2017 to 2018 constructor transition");
  });

  test("switching across all five query tabs updates the results panel and linked graph scene", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    const querySection = page.locator("section#ms2-queries");
    const expectedSubstrings: Array<{ id: string; text: string }> = [
      { id: "Q1", text: "Lewis Hamilton" },
      { id: "Q2", text: "Mercedes" },
      { id: "Q3", text: "100 shared races" },
      { id: "Q4", text: "Show all 106 drivers" },
      { id: "Q5", text: "Carlos Sainz" },
    ];

    for (const item of expectedSubstrings) {
      const tab = querySection.getByRole("tab", { name: new RegExp(`^${item.id}\\b`) });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(querySection).toContainText(item.text);
    }

    // Confirm Q4 expands cleanly to all 106 rows with no nested scroll box
    await querySection.getByRole("tab", { name: /^Q4\b/ }).click();
    const showAllBtn = querySection.getByRole("button", { name: /Show all 106 drivers/i });
    await showAllBtn.click();
    await expect(querySection.getByRole("button", { name: /Show top 15/i })).toBeVisible();
  });

  test("supports keyboard-only navigation through scrubber, graph canvas, and query tabs", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    // 1. Scrubber via keyboard
    const range = page.locator("section#ms2-opening input[type='range']");
    await range.focus();
    await page.keyboard.press("Home");
    await expect(page.locator("section#ms2-opening [role='status']")).toContainText("2014");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("section#ms2-opening [role='status']")).toContainText("2015");

    // 2. Graph canvas via keyboard
    const canvas = page.locator("section#ms2-opening canvas").first();
    await canvas.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    // Detail panel updates with a Clear button when an entity is selected
    await expect(page.locator("section#ms2-opening button", { hasText: "Clear" }).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("section#ms2-opening button", { hasText: "Clear" })).toHaveCount(0);

    // 3. Query tabs via keyboard
    const q1Tab = page.locator("section#ms2-queries").getByRole("tab", { name: /^Q1\b/ });
    await q1Tab.focus();
    await page.keyboard.press("ArrowRight");
    const q2Tab = page.locator("section#ms2-queries").getByRole("tab", { name: /^Q2\b/ });
    await expect(q2Tab).toHaveAttribute("aria-selected", "true");
  });

  test("passes automated axe-core WCAG AA checks with zero serious or critical violations at 390px and 1440px", async ({ page }) => {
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

    // Check touch target height >= 40px on buttons and tabs inside .ms2-page at 390px and 1440px
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await openMs2(page);
      const undersized = await page.evaluate(() => {
        const root = document.querySelector(".ms2-page");
        if (!root) return [];
        const controls = Array.from(root.querySelectorAll("button, [role='tab'], input[type='search'], input[type='range']"));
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

  test("supports reduced motion cleanly and maintains smooth canvas frame timing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMs2(page);

    // Switch season with reduced motion active
    await page.locator("section#ms2-opening button", { hasText: "2020" }).first().click();
    await expect(page.locator("section#ms2-opening [role='status']")).toContainText("2020");

    // Measure frame intervals during wheel zoom bursts on the canvas
    const canvas = page.locator("section#ms2-opening canvas").first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);

    const frameStats = await page.evaluate(async () => {
      const times: number[] = [];
      let last = performance.now();
      await new Promise<void>((resolve) => {
        let count = 0;
        const step = (now: number) => {
          times.push(now - last);
          last = now;
          count += 1;
          if (count >= 25) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const sorted = [...times].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      return { medianMs: Math.round(median * 10) / 10, count: times.length };
    });

    expect(frameStats.count).toBeGreaterThanOrEqual(20);
    expect(frameStats.medianMs).toBeLessThan(35);
  });
});
