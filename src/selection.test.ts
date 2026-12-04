import assert from "node:assert/strict";
import { test } from "node:test";
import { classify } from "./selection.js";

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
