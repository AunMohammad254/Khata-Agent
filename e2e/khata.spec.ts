import { expect, test } from "@playwright/test";

test.describe("Khata Agent — PWA, Accessibility & Security E2E", () => {
  test("renders Darkmatter Obsidian Sign-In splash with live Urdu RTL & Light theme toggles", async ({
    page,
  }) => {
    await page.goto("/");

    // Default state: Dark mode + LTR Roman Urdu
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("button", { name: /Google se Sign In karein/i })).toBeVisible();

    // Switch to Urdu RTL
    await page.getByRole("button", { name: "اردو" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("button", { name: /گوگل سے سائن ان کریں/ })).toBeVisible();

    // Switch to Daylight Light Mode
    await page.getByRole("button", { name: "Toggle theme" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    // Switch back to Roman + Dark
    await page.getByRole("button", { name: "Roman" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });

  test("serves valid PWA manifest and SVG app icon", async ({ request }) => {
    const manifestRes = await request.get("/manifest.json");
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.name).toContain("Khata Agent");
    expect(manifest.display).toBe("standalone");

    const iconRes = await request.get("/icons/icon.svg");
    expect(iconRes.status()).toBe(200);
    expect(iconRes.headers()["content-type"]).toContain("svg");
  });

  test("blocks all unauthenticated Shop & Admin API routes with strict 401", async ({ request }) => {
    const endpoints: Array<{ method: "get" | "post" | "patch"; path: string }> = [
      { method: "get", path: "/api/customers" },
      { method: "get", path: "/api/customers/fake-id" },
      { method: "post", path: "/api/agent" },
      { method: "post", path: "/api/demo/seed" },
      { method: "post", path: "/api/ledger/import" },
      { method: "get", path: "/api/admin/overview" },
      { method: "get", path: "/api/admin/shops" },
      { method: "patch", path: "/api/admin/shops/fake-shop" },
      { method: "get", path: "/api/admin/audit" },
    ];

    for (const ep of endpoints) {
      const res = await request[ep.method](ep.path);
      expect(res.status(), `${ep.method.toUpperCase()} ${ep.path}`).toBe(401);
    }
  });

  test("gates /admin behind Sign-In without leaking admin analytics or shop directory", async ({
    page,
  }) => {
    await page.goto("/admin");
    await expect(page.getByRole("button", { name: /Google se Sign In karein/i })).toBeVisible();
    await expect(page.getByText("Shop Directory")).toHaveCount(0);
  });
});
