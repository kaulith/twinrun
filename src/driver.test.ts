import assert from "node:assert/strict";
import { test } from "node:test";
import { launchedScreenFlow, screenFlow } from "./driver.js";

test("a deep link screen opens from a stopped app, asserts its identity and the demo clock, then takes its screenshot", () => {
  const orderDetail = { id: "order_detail", deepLink: "orders://order/1042", identity: { text: "Order number" } };
  assert.equal(
    screenFlow("com.northwind.orders", orderDetail),
    `appId: com.northwind.orders
---
- stopApp
- openLink: orders://order/1042
- assertVisible:
    text: Order number
- assertVisible:
    id: com.android.systemui:id/clock
    text: 12:00
- takeScreenshot: order_detail
`,
  );
});

test("a selected identity asserts the selected element holding its label", () => {
  const orders = { id: "orders", deepLink: "orders://orders", identity: { text: "Orders", selected: true } };
  assert.match(
    screenFlow("com.northwind.orders", orders),
    /- assertVisible:\n {4}selected: true\n {4}containsDescendants:\n {6}- text: Orders\n/,
  );
});

test("a launched deep link screen taps the link dialog until its identity shows, then warns once so Maestro writes the hierarchy", () => {
  const orders = { id: "orders", deepLink: "orders://orders", identity: { text: "Orders", selected: true } };
  assert.equal(
    launchedScreenFlow("com.northwind.orders", orders),
    `appId: com.northwind.orders
---
- repeat:
    while:
      notVisible:
        text: Orders
        selected: true
    times: 5
    commands:
      - tapOn:
          text: Open
          below: Open in .*
          optional: true
- assertVisible:
    text: Orders
    selected: true
- takeScreenshot: orders
- assertTrue:
    condition: \${false}
    optional: true
`,
  );
});
