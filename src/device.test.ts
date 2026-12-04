import assert from "node:assert/strict";
import { test } from "node:test";
import { demoModeMissing, matchFingerprint, parseCrashes, type Fingerprint } from "./device.js";

const pixel6: Fingerprint = {
  image: "google/sdk_gphone64_arm64/emu64a:15/AE3A.240806.043/12960925:userdebug/dev-keys",
  emulator: "37.1.11",
  gpu: "lavapipe",
  size: "1080x2400",
  sizeOverride: "none",
  density: "420",
  densityOverride: "none",
  fontScale: "1.0",
  locale: "en-US",
  nightMode: "no",
  navigationMode: "2",
  windowAnimationScale: "0",
  transitionAnimationScale: "0",
  animatorDurationScale: "0",
  demoMode: "1",
  airplaneMode: "0",
};

test("a drifted setting is named with the value expected", () => {
  assert.throws(() => matchFingerprint(pixel6, { ...pixel6, fontScale: "1.3" }), {
    message: "fontScale 1.3, expected 1.0",
  });
});

test("demo mode names the status bar clock while it has no receiver", () => {
  const dump = `    DemoModeController state -
      isInDemoMode=true
      isDemoModeAllowed=true
      receiverMap= [
        battery : [BatteryControllerImplGoogle]
        clock : []
        network : [MobileContextProvider]
        notifications : [CollapsedStatusBarFragment$4]
     ]`;
  assert.deepEqual(demoModeMissing(dump), ["clock receiver"]);
});

test("the app's crashes and ANRs are read from the events buffer, other processes left out", () => {
  const events = [
    "--------- beginning of events",
    "12-04 22:12:24.611   571  2460 I am_crash: [8613,0,com.northwind.orders,545832518,java.lang.IllegalStateException,Order 1042, no lines,OrdersActivity.java,27,0]",
    "12-04 22:12:30.100   571  2460 I am_crash: [8700,0,com.android.systemui,545832518,java.lang.RuntimeException,boom,Foo.java,1,0]",
    "12-04 22:12:59.489   571  8805 I am_anr  : [0,8731,com.northwind.orders,545832518,Input dispatching timed out (32ee402 com.northwind.orders/com.northwind.orders.OrdersActivity (server) is not responding.)]",
  ].join("\n");
  assert.deepEqual(parseCrashes(events, "com.northwind.orders"), [
    { kind: "crash", summary: "java.lang.IllegalStateException: Order 1042, no lines (OrdersActivity.java:27)" },
    { kind: "anr", summary: "Input dispatching timed out" },
  ]);
});
