import assert from "node:assert/strict";
import { test } from "node:test";
import { Adjudicator } from "./adjudicate.js";
import { Inconclusive } from "./inconclusive.js";

const candidates = [
  { id: "orders", chain: "OrdersScreen.kt <- OrderRepository.kt" },
  { id: "order_detail", chain: "OrderDetailScreen.kt <- OrderRepository.kt" },
  { id: "settings", chain: "SettingsScreen.kt <- OrderRepository.kt" },
];

function replying(status: number, ranking: string[]): typeof fetch {
  const body = { choices: [{ message: { content: JSON.stringify({ ranking }) } }] };
  return async () => new Response(JSON.stringify(body), { status });
}

test("the model's order wins, a screen it invents is dropped and one it leaves out keeps its graph place after the ranked ones", async () => {
  const adjudicator = new Adjudicator("http://127.0.0.1:11434/v1", "granite4:micro", undefined, replying(200, ["settings", "checkout", "orders"]));
  assert.deepEqual(await adjudicator.rank("diff", candidates), { model: "granite4:micro", ids: ["settings", "orders", "order_detail"] });
});

test("an endpoint that answers an error is inconclusive", async () => {
  const adjudicator = new Adjudicator("http://127.0.0.1:11434/v1", "granite4:micro", undefined, replying(404, []));
  await assert.rejects(adjudicator.rank("diff", candidates), Inconclusive);
});
