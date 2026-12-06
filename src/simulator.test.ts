import assert from "node:assert/strict";
import { test } from "node:test";
import { regionLabels } from "./hierarchy.js";
import { hierarchyXml, statusBar } from "./simulator.js";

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
