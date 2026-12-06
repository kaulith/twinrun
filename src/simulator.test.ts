import assert from "node:assert/strict";
import { test } from "node:test";
import { regionLabels } from "./hierarchy.js";
import { hierarchyXml, parseCrashReport, statusBar } from "./simulator.js";

test("the status bar override is read from simctl's listing", () => {
  const listing = [
    "Current Status Bar Overrides:",
    "=============================",
    "Time: 12:00 ",
    "DataNetworkType: 11",
    "WiFi Mode: 3, WiFi Bars: 3",
    "Cell Mode: 0, Cell Bars: 4",
    "Operator Name: ",
    "Battery State: 2, Battery Level: 100, Not Charging: 0",
  ].join("\n");
  assert.deepEqual(statusBar(listing), { clock: "12:00", wifiBars: "3", batteryLevel: "100" });
});

test("an iOS element is labelled where its points land in the screenshot's pixels", () => {
  const hierarchy = JSON.stringify({
    attributes: { bounds: "[0,0][0,0]" },
    children: [{ attributes: { bounds: "[0,0][402,874]" }, children: [{ attributes: { text: "Alfreds & Co", bounds: "[16,300][200,330]" } }] }],
  });
  const xml = hierarchyXml(hierarchy, 1206);
  assert.deepEqual(regionLabels(xml, xml, { x: 0, y: 880, width: 1206, height: 120 }), [{ text: "Alfreds & Co", side: "both" }]);
});

test("a crash report names its exception and the first frame in the app's own code", () => {
  const app = "/Users/USER/Library/Developer/CoreSimulator/Devices/872F9CC1-5C20-4A5F-9256-A40FE1F42AD7/data/Containers/Bundle/Application/F0003CA8/Orders.app";
  const report = [
    JSON.stringify({ app_name: "Orders", bundleID: "com.northwind.orders" }),
    JSON.stringify({
      procPath: `${app}/Orders`,
      exception: { type: "EXC_BREAKPOINT", signal: "SIGTRAP" },
      faultingThread: 0,
      threads: [{ frames: [{ imageIndex: 0, symbol: "Array.subscript.getter" }, { imageIndex: 1, symbol: "OrdersApp.init()" }] }],
      usedImages: [{ path: "/Volumes/VOLUME/*/libswiftCore.dylib" }, { path: `${app}/Orders.debug.dylib` }],
    }),
  ].join("\n");
  assert.deepEqual(parseCrashReport(report, "com.northwind.orders", "872F9CC1-5C20-4A5F-9256-A40FE1F42AD7"), {
    kind: "crash",
    summary: "EXC_BREAKPOINT (SIGTRAP) at OrdersApp.init()",
  });
});
