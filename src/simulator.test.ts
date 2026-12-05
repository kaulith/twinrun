import assert from "node:assert/strict";
import { test } from "node:test";
import { statusBar } from "./simulator.js";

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
