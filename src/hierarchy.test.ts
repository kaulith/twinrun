import assert from "node:assert/strict";
import { test } from "node:test";
import { regionLabels } from "./hierarchy.js";

const node = (text: string, bounds: string) => `<node index="0" text="${text}" content-desc="" bounds="${bounds}" />`;

test("texts centred in the changed box are labelled by the side that shows them", () => {
  const base = `<hierarchy>${node("Orders", "[0,0][300,100]")}${node("Alfreds &amp; Co", "[0,200][300,260]")}${node("Open", "[0,300][300,360]")}</hierarchy>`;
  const head = `<hierarchy>${node("Orders", "[0,0][300,100]")}${node("Alfreds &amp; Co", "[0,200][300,260]")}${node("Shipped", "[0,300][300,360]")}</hierarchy>`;
  assert.deepEqual(regionLabels(base, head, { x: 0, y: 180, width: 300, height: 200 }), [
    { text: "Alfreds & Co", side: "both" },
    { text: "Open", side: "base" },
    { text: "Shipped", side: "head" },
  ]);
});
