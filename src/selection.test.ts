import assert from "node:assert/strict";
import { test } from "node:test";
import type { Registry } from "./registry.js";
import { classify, reachedScreens } from "./selection.js";

const kinds = (paths: string[], ignore: string[] = []) => classify(paths, ignore).map((file) => file.kind);

test("docs, tests, workflows and paths listed under ignore are ignored", () => {
  assert.deepEqual(kinds(["README.md", "docs/setup.md", "app/src/test/java/OrdersTest.kt", ".github/workflows/ci.yml", "ios/OrdersView.swift"], ["ios/**"]), ["ignored", "ignored", "ignored", "ignored", "ignored"]);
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
