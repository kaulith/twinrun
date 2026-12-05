import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Analyzer } from "./analyzer.js";
import type { Registry } from "./registry.js";
import { parseConfig } from "./config.js";
import { classify, measureRecall, pickScreens, reachedScreens, selectScreens } from "./selection.js";

const kinds = (paths: string[], ignore: string[] = []) => classify(paths, ignore).map((file) => file.kind);

test("docs, tests, workflows and paths listed under ignore are ignored", () => {
  assert.deepEqual(kinds(["README.md", "docs/setup.md", "app/src/test/java/OrdersTest.kt", ".github/workflows/ci.yml", "ios/OrdersView.swift"], ["ios/**"]), ["ignored", "ignored", "ignored", "ignored", "ignored"]);
});

test("twinrun's own config and flows are ignored", () => {
  assert.deepEqual(kinds([".github/twinrun.yml", ".github/twinrun/flows/orders.yaml"]), ["ignored", "ignored"]);
});

test("build scripts, the version catalog, the manifest and the theme are global", () => {
  assert.deepEqual(kinds(["app/build.gradle.kts", "gradle/libs.versions.toml", "app/src/main/AndroidManifest.xml", "app/src/main/java/com/northwind/orders/ui/theme/Color.kt"]), ["global", "global", "global", "global"]);
});

test("a file of a type nothing maps is global", () => {
  assert.deepEqual(kinds(["app/proguard-rules.pro"]), ["global"]);
});

test("resources outside the theme are resources and Kotlin or Java sources are code", () => {
  assert.deepEqual(kinds(["app/src/main/res/values/strings.xml", "app/src/main/res/drawable/ic_order.xml", "app/src/main/java/com/northwind/orders/OrdersScreen.kt", "app/src/main/java/com/northwind/orders/OrderRow.java"]), ["resource", "resource", "code", "code"]);
});

const classGraph = (rows: string[][]) => rows.map((row) => row.join("\t")).join("\n");
const p = "com.northwind.orders";
const orderScreen = { id: "order", route: "order", deepLinks: [], entry: `${p}.OrderScreen`, file: "app/src/main/java/com/northwind/orders/OrderScreen.kt" };

test("a change behind an interface reaches the screen whose view model holds the interface", () => {
  const graph = classGraph([
    ["class", `${p}.OrderScreenKt`, p, "OrderScreen.kt"],
    ["class", `${p}.OrderViewModel`, p, "OrderViewModel.kt"],
    ["class", `${p}.OrderRepository`, p, "OrderRepository.kt"],
    ["class", `${p}.HttpOrderRepository`, p, "HttpOrderRepository.kt"],
    ["dep", `${p}.OrderScreenKt`, `${p}.OrderViewModel`],
    ["dep", `${p}.OrderViewModel`, `${p}.OrderRepository`],
    ["super", `${p}.HttpOrderRepository`, `${p}.OrderRepository`],
  ]);
  const registry: Registry = { screens: [orderScreen], containers: [], navGraphs: [], unresolved: [] };
  assert.deepEqual(reachedScreens(graph, [`${p}/HttpOrderRepository.kt`], registry), [
    { id: "order", hop: 2, chain: ["OrderScreen.kt", "OrderViewModel.kt", "OrderRepository.kt", "HttpOrderRepository.kt"] },
  ]);
});

test("a walk stops at a nav graph file", () => {
  const graph = classGraph([
    ["class", `${p}.OrderScreenKt`, p, "OrderScreen.kt"],
    ["class", `${p}.NavGraphKt`, p, "NavGraph.kt"],
    ["class", `${p}.MainScreenKt`, p, "MainScreen.kt"],
    ["dep", `${p}.NavGraphKt`, `${p}.OrderScreenKt`],
    ["dep", `${p}.MainScreenKt`, `${p}.NavGraphKt`],
  ]);
  const registry: Registry = {
    screens: [orderScreen],
    containers: [{ ...orderScreen, id: "main", entry: `${p}.MainScreen`, file: "app/src/main/java/com/northwind/orders/MainScreen.kt", screens: ["order", "invoices"] }],
    navGraphs: [{ name: `${p}.NavGraph`, file: "app/src/main/java/com/northwind/orders/NavGraph.kt" }],
    unresolved: [],
  };
  assert.deepEqual(reachedScreens(graph, [`${p}/OrderScreen.kt`], registry).map((screen) => screen.id), ["order"]);
});

const config = parseConfig(`app:
  id: com.northwind.orders
build:
  command: ./gradlew :app:assembleDebug
  apk: app/build/outputs/apk/debug/app-debug.apk
  classes: [app/build/classes]
backend:
  hosts: [api.northwind.example.com]
screens:
  - { id: orders, deepLink: "northwind://orders", identity: { text: Orders } }
  - { id: order_detail, deepLink: "northwind://order/1042", identity: { text: Order total } }
  - { id: invoices, deepLink: "northwind://invoices", identity: { text: Invoices } }
smoke: [orders]
caps:
  screens: 2
`);
const code = classify(["app/src/main/java/com/northwind/orders/OrderRow.kt"], []);

test("screens the graph reaches are picked by hop, and the cap skips the rest", () => {
  const reached = [{ id: "invoices", hop: 1, chain: ["InvoicesScreen.kt", "OrderRow.kt"] }, { id: "order_detail", hop: 0, chain: ["OrderRow.kt"] }, { id: "orders", hop: 1, chain: ["OrdersScreen.kt", "OrderRow.kt"] }];
  assert.deepEqual(pickScreens({ files: code, reached, config, all: false }), {
    screens: [{ id: "order_detail", evidence: "OrderRow.kt, hop 0" }, { id: "orders", evidence: "OrdersScreen.kt <- OrderRow.kt, hop 1" }],
    skipped: [{ id: "invoices", reason: "over the cap of 2: InvoicesScreen.kt <- OrderRow.kt, hop 1" }],
  });
});

test("a ranking orders the graph's screens before the cap and names its model", () => {
  const reached = [{ id: "order_detail", hop: 0, chain: ["OrderRow.kt"] }, { id: "orders", hop: 1, chain: ["OrdersScreen.kt", "OrderRow.kt"] }, { id: "invoices", hop: 1, chain: ["InvoicesScreen.kt", "OrderRow.kt"] }];
  const ranking = { model: "granite4:micro", ids: ["invoices", "order_detail", "orders"] };
  assert.deepEqual(pickScreens({ files: code, reached, ranking, config, all: false }), {
    screens: [
      { id: "invoices", evidence: "InvoicesScreen.kt <- OrderRow.kt, hop 1, ranked 1 by granite4:micro" },
      { id: "order_detail", evidence: "OrderRow.kt, hop 0, ranked 2 by granite4:micro" },
    ],
    skipped: [{ id: "orders", reason: "over the cap of 2: OrdersScreen.kt <- OrderRow.kt, hop 1, ranked 3 by granite4:micro" }],
  });
});

test("a global change selects the smoke set before what the graph reached", () => {
  const files = classify(["app/build.gradle.kts", "app/src/main/java/com/northwind/orders/OrderRow.kt"], []);
  const reached = [{ id: "invoices", hop: 0, chain: ["InvoicesScreen.kt"] }];
  assert.deepEqual(pickScreens({ files, reached, config, all: false }).screens, [
    { id: "orders", evidence: "smoke set: global change app/build.gradle.kts" },
    { id: "invoices", evidence: "InvoicesScreen.kt, hop 0" },
  ]);
});

test("a reached screen missing from the config is skipped with that reason", () => {
  const reached = [{ id: "refunds", hop: 0, chain: ["RefundsScreen.kt"] }];
  assert.deepEqual(pickScreens({ files: code, reached, config, all: false }).skipped, [{ id: "refunds", reason: "reached, but not a screen in .github/twinrun.yml" }]);
});

test("a screen state is picked when the graph reaches the screen it is a state of", () => {
  const states = parseConfig(`app:
  id: com.northwind.orders
build:
  command: ./gradlew :app:assembleDebug
  apk: app/build/outputs/apk/debug/app-debug.apk
  classes: [app/build/classes]
backend:
  hosts: [api.northwind.example.com]
screens:
  - { id: orders, deepLink: "northwind://orders", identity: { text: Orders } }
  - { id: orders_sort_menu, stateOf: orders, flow: .github/twinrun/flows/orders_sort_menu.yaml, identity: { text: Oldest first } }
`);
  const reached = [{ id: "orders", hop: 0, chain: ["OrdersScreen.kt"] }];
  assert.deepEqual(pickScreens({ files: code, reached, config: states, all: false }).screens, [
    { id: "orders", evidence: "OrdersScreen.kt, hop 0" },
    { id: "orders_sort_menu", evidence: "OrdersScreen.kt, hop 0" },
  ]);
});

test("the all label selects every configured screen past the cap", () => {
  assert.deepEqual(pickScreens({ files: code, reached: [], config, all: true }).screens.map((screen) => screen.id), ["orders", "order_detail", "invoices"]);
});

test("recall is the share of changed screens selection picked, beside the smoke set's", () => {
  const picked = { screens: [{ id: "order_detail", evidence: "OrderRow.kt, hop 0" }], skipped: [] };
  assert.deepEqual(measureRecall(["order_detail", "invoices"], picked, ["orders", "invoices"]), { changed: ["order_detail", "invoices"], missed: ["invoices"], recall: 0.5, smokeRecall: 0.5 });
});

test("a string used only by a layout reaches the screen that inflates the layout", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "twinrun-test-"));
  t.after(() => rmSync(root, { recursive: true }));
  const files = {
    "app/src/main/res/values/strings.xml": `<resources><string name="order_total">Order total</string></resources>`,
    "app/src/main/res/layout/order_detail.xml": `<TextView android:id="@+id/total" android:text="@string/order_total" />`,
    "app/src/main/java/com/northwind/orders/OrderDetailScreen.kt": `package ${p}\n\nfun OrderDetailScreen() { inflate(R.layout.order_detail) }`,
    "app/src/main/java/com/northwind/orders/NavGraph.kt": `package ${p}\n\nfun NavGraph() {\n  NavHost(navController, startDestination = "order_detail") {\n    composable("order_detail") { OrderDetailScreen() }\n  }\n}`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const analyzer = { classGraph: async () => classGraph([["class", `${p}.OrderDetailScreenKt`, p, "OrderDetailScreen.kt"]]) } as unknown as Analyzer;
  const changed = classify(["app/src/main/res/values/strings.xml"], []);
  const selection = await selectScreens(root, changed, config, analyzer, async () => `+    <string name="order_total">Order total</string>`, false);
  assert.deepEqual(selection.screens, [{ id: "order_detail", evidence: "OrderDetailScreen.kt, hop 0" }]);
});
