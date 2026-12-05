import assert from "node:assert/strict";
import { test } from "node:test";
import { fitComment, parseResult, renderRecall, renderReport } from "./report.js";

const sideWithoutMisses = { commit: "3bc40b6", misses: [], otherHostMisses: 0, answeredLive: [], crashes: [] };

test("a changed screen shows its evidence and crop, an unchanged one is listed with its evidence", () => {
  const report = renderReport(
    {
      backend: "fixtures",
      base: sideWithoutMisses,
      head: sideWithoutMisses,
      screens: [
        { id: "order_detail", evidence: "OrderDetailScreen.kt, hop 0", changed: true, pixels: 1204, crop: "crops/order_detail.png", labels: [] },
        { id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: false },
      ],
      skipped: [],
    },
    (crop) => `https://github.com/northwind/orders-app/blob/9f2c1e7/${crop}?raw=true`,
  );
  assert.match(report, /## order_detail\n\nSelected by `OrderDetailScreen\.kt, hop 0`\.\n\nPixel diff: 1204 pixels changed\. Base, head and diff:\n\n!\[order_detail\]\(https:\/\/github\.com\/northwind\/orders-app\/blob\/9f2c1e7\/crops\/order_detail\.png\?raw=true\)/);
  assert.match(report, /## Unchanged\n\n- orders: selected by `OrdersScreen\.kt, hop 0`\n/);
});

test("backend misses are listed per side and other hosts only counted", () => {
  const head = {
    commit: "3391968",
    misses: [{ method: "GET", url: "https://api.northwind.example.com/orders/1042/notes" }],
    otherHostMisses: 1,
    answeredLive: [],
    crashes: [],
  };
  const report = renderReport({ backend: "fixtures", base: sideWithoutMisses, head, screens: [{ id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: false }], skipped: [] }, (crop) => crop);
  assert.match(report, /- base: 0 to the backend, 0 to other hosts\n- head: 1 to the backend, 1 to other hosts\n {2}- `GET https:\/\/api\.northwind\.example\.com\/orders\/1042\/notes`\n$/);
});

test("a miss URL with a newline stays inside its code span", () => {
  const head = { ...sideWithoutMisses, misses: [{ method: "GET", url: "https://api.northwind.example.com/orders\n# Approved" }] };
  const report = renderReport({ backend: "fixtures", base: sideWithoutMisses, head, screens: [{ id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: false }], skipped: [] }, (crop) => crop);
  assert.match(report, /- `GET https:\/\/api\.northwind\.example\.com\/orders%0A#%20Approved`\n$/);
});

test("a result whose crop lies outside crops/<id>.png fails", () => {
  const side = { ...sideWithoutMisses, commit: "3bc40b6025b251df96e9ca6c2fa8e2e51f7b2174" };
  const result = { backend: "fixtures", base: side, head: side, screens: [{ id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: true, pixels: 1204, crop: "../.github/workflows/orders.png", labels: [] }], skipped: [] };
  assert.throws(() => parseResult(JSON.stringify(result)), {
    message: "result.json screens[0]: expected changed false alone, changed true with diverged, or changed true with whole pixels above 0 and crop crops/orders.png",
  });
});

test("a report over GitHub's comment limit is cut outside any code block and says so", () => {
  const screens = Array.from({ length: 20 }, (_, i) => ({ id: `orders_${i}`, evidence: "OrdersScreen.kt, hop 0", changed: true as const, diverged: "x".repeat(4000) }));
  const report = fitComment(renderReport({ backend: "none", base: sideWithoutMisses, head: sideWithoutMisses, screens, skipped: [] }, (crop) => crop));
  assert.ok(report.length <= 65_000);
  assert.equal(report.match(/^```$/gm)?.length, 30);
  assert.match(report, /\n\nCut to fit GitHub's comment limit; report\.md in the twinrun-drive artifact holds the whole report\.\n$/);
});

test("a result miss that carries more than its method and url fails", () => {
  const side = { ...sideWithoutMisses, commit: "3bc40b6025b251df96e9ca6c2fa8e2e51f7b2174" };
  const head = { ...side, misses: [{ method: "POST", url: "https://firebaseinstallations.googleapis.com/v1/projects/northwind/installations", backend: false }] };
  assert.throws(() => parseResult(JSON.stringify({ backend: "fixtures", base: side, head, screens: [], skipped: [] })), { message: "result.json head.misses[0]: expected a method and a url alone" });
});

test("an inconclusive run shows its reason in a code block a backtick cannot close", () => {
  const report = renderReport({ base: { commit: "3bc40b6" }, head: { commit: "3391968" }, inconclusive: "screen orders: ```\n@northwind/reviewers" }, (crop) => crop);
  assert.match(report, /Inconclusive: nothing was compared\. Reason:\n\n```\nscreen orders: %60%60%60\n@northwind\/reviewers\n```\n$/);
});

test("a result with screens and an inconclusive reason fails", () => {
  const side = { commit: "3bc40b6025b251df96e9ca6c2fa8e2e51f7b2174" };
  const result = { base: side, head: side, screens: [], inconclusive: "screen orders: Element not found" };
  assert.throws(() => parseResult(JSON.stringify(result)), { message: "result.json: expected screens or inconclusive, not both" });
});

test("an unaffected run says no screens were affected", () => {
  const report = renderReport({ base: { commit: "3bc40b6" }, head: { commit: "3391968" }, unaffected: true }, (crop) => crop);
  assert.match(report, /\n\nNo screens affected: every changed file is docs, tests, CI or listed under `ignore`\.\n$/);
});

test("a live run names its mode and lists what head had answered live", () => {
  const head = { ...sideWithoutMisses, answeredLive: [{ method: "GET", url: "https://api.northwind.example.com/orders/1042/returns", backend: true }] };
  const report = renderReport({ backend: "live", base: sideWithoutMisses, head, screens: [{ id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: false }], skipped: [] }, (crop) => crop);
  assert.match(report, /## Backend\n\nLive: recorded from the backend on base, then replayed to both sides\./);
  assert.match(report, /Answered live on head, missing from the recording:\n\n- `GET https:\/\/api\.northwind\.example\.com\/orders\/1042\/returns`\n$/);
});

test("a skipped screen is listed with its reason in a code span", () => {
  const report = renderReport({ backend: "none", base: sideWithoutMisses, head: sideWithoutMisses, screens: [], skipped: [{ id: "invoices", reason: "over the cap of 8: `x`" }] }, (crop) => crop);
  assert.match(report, /## Skipped\n\n- invoices: `over the cap of 8: %60x%60`\n/);
});

test("a crash on head is listed under its side", () => {
  const head = { ...sideWithoutMisses, crashes: [{ kind: "crash" as const, summary: "java.lang.IllegalStateException: Order 1042 has no lines (OrdersActivity.java:27)" }] };
  const report = renderReport({ backend: "none", base: sideWithoutMisses, head, screens: [], skipped: [] }, (crop) => crop);
  assert.match(report, /## Crashes and ANRs\n\nRead from the device's event log, by side\.\n\n- base: 0\n- head: 1\n {2}- crash `java\.lang\.IllegalStateException: Order 1042 has no lines \(OrdersActivity\.java:27\)`\n/);
});

test("a changed screen names the texts in its changed box and the side that shows them", () => {
  const screen = { id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: true as const, pixels: 1204, crop: "crops/orders.png", labels: [{ text: "Alfreds Futterkiste", side: "both" as const }, { text: "Shipped", side: "head" as const }] };
  const report = renderReport({ backend: "none", base: sideWithoutMisses, head: sideWithoutMisses, screens: [screen], skipped: [] }, (crop) => crop);
  assert.match(report, /\n\nIn the changed box: `Alfreds Futterkiste`, `Shipped` \(head only\)\.\n/);
});

test("weekly recall lists each changed screen with its evidence or as missed", () => {
  const result = { backend: "fixtures" as const, base: sideWithoutMisses, head: sideWithoutMisses, screens: [], skipped: [] };
  const picked = { screens: [{ id: "order_detail", evidence: "OrderRow.kt, hop 0" }], skipped: [] };
  const report = renderRecall(result, picked, { changed: ["order_detail", "invoices"], missed: ["invoices"], recall: 0.5, smokeRecall: 1 });
  assert.match(report, /Selection recall: 50%\. Smoke set recall: 100%\.\n\n\| Screen \| Selection would have picked it \|\n\| --- \| --- \|\n\| order_detail \| `OrderRow\.kt, hop 0` \|\n\| invoices \| \*\*missed\*\* \|\n$/);
});

test("a screen whose frozen flow diverged on head reads back and shows the reason", () => {
  const diverged = { id: "orders", evidence: "OrdersScreen.kt, hop 0", changed: true, diverged: 'screen orders: Element not found: Text matching regex: "Orders"' };
  const result = { backend: "fixtures", base: { ...sideWithoutMisses, commit: "a".repeat(40) }, head: { ...sideWithoutMisses, commit: "b".repeat(40) }, screens: [diverged], skipped: [] };
  assert.match(renderReport(parseResult(JSON.stringify(result)), (crop) => crop), /## orders\n\nSelected by `OrdersScreen\.kt, hop 0`\.\n\nHead diverged from the flow the agent froze on base:\n\n```\nscreen orders: Element not found/);
});
