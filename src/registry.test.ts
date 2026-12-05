import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRegistry } from "./registry.js";

const kotlin = (name: string, body: string) => [`app/src/main/java/com/northwind/orders/${name}.kt`, `package com.northwind.orders\n\n${body}`] as const;

test("a destination whose screen hosts another NavHost is a container of that graph's screens", () => {
  const registry = buildRegistry(new Map([
    kotlin("AppNavGraph", `object Routes { const val HOME = "home" }\nfun AppNavGraph() {\n  NavHost(navController, startDestination = Routes.HOME) {\n    composable(Routes.HOME) { HomeScreen() }\n  }\n}`),
    kotlin("HomeScreen", "fun HomeScreen() {\n  TabsNavGraph()\n}"),
    kotlin("TabsNavGraph", `fun TabsNavGraph() {\n  NavHost(navController, startDestination = "orders") {\n    composable(route = "order/{orderId}", deepLinks = listOf(navDeepLink { uriPattern = "northwind://order/{orderId}" })) { OrderScreen() }\n  }\n}`),
    kotlin("OrderScreen", "fun OrderScreen() {}"),
  ]));
  assert.deepEqual(registry.containers.map(({ id, screens }) => ({ id, screens })), [{ id: "home", screens: ["order"] }]);
  assert.deepEqual(registry.screens.map(({ id, deepLinks, entry }) => ({ id, deepLinks, entry })), [{ id: "order", deepLinks: ["northwind://order/{orderId}"], entry: "com.northwind.orders.OrderScreen" }]);
});

test("a type-safe destination takes its id from the route class", () => {
  const registry = buildRegistry(new Map([
    kotlin("NavGraph", "fun NavGraph() {\n  NavHost(navController, startDestination = OrderDetail(\"1\")) {\n    composable<OrderDetail>(deepLinks = listOf(navDeepLink<OrderDetail>(basePath = \"northwind://order\"))) { OrderScreen() }\n  }\n}"),
    kotlin("OrderDetail", "@Serializable\ndata class OrderDetail(val id: String)"),
    kotlin("OrderScreen", "fun OrderScreen() {}"),
  ]));
  assert.deepEqual(registry.screens.map(({ id, route, deepLinks }) => ({ id, route, deepLinks })), [{ id: "order_detail", route: "com.northwind.orders.OrderDetail", deepLinks: ["northwind://order"] }]);
});

test("a fragment in a navigation graph is a screen with its deep links", () => {
  const registry = buildRegistry(new Map([
    ["app/src/main/res/navigation/nav_graph.xml", `<navigation><fragment android:id="@+id/orderDetail" android:name="com.northwind.orders.OrderFragment"><deepLink app:uri="northwind://order/{orderId}" /></fragment></navigation>`],
    ["app/src/main/java/com/northwind/orders/OrderFragment.java", "package com.northwind.orders;\n\npublic class OrderFragment extends Fragment {}"],
  ]));
  assert.deepEqual(registry.screens.map(({ id, deepLinks, file }) => ({ id, deepLinks, file })), [{ id: "orderDetail", deepLinks: ["northwind://order/{orderId}"], file: "app/src/main/java/com/northwind/orders/OrderFragment.java" }]);
});

test("activities are screens only in an app with no navigation graph, named without the Activity suffix", () => {
  const registry = buildRegistry(new Map([
    ["app/src/main/AndroidManifest.xml", `<manifest package="com.northwind.orders"><application><activity android:name=".OrderListActivity" /></application></manifest>`],
    kotlin("OrderListActivity", "class OrderListActivity : AppCompatActivity()"),
  ]));
  assert.deepEqual(registry.screens.map(({ id, entry }) => ({ id, entry })), [{ id: "order_list", entry: "com.northwind.orders.OrderListActivity" }]);
});
