import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Explorer, type Maestro } from "./explore.js";
import { Inconclusive } from "./inconclusive.js";

const screen = { id: "orders", identity: { text: "Orders" }, goal: "the order list" };

function replies(...calls: [string, string][]): typeof fetch {
  let i = 0;
  return async () => {
    const [name, commands] = calls[Math.min(i++, calls.length - 1)];
    const message = { role: "assistant", content: "", tool_calls: [{ id: `call${i}`, function: { name, arguments: JSON.stringify({ commands }) } }] };
    return new Response(JSON.stringify({ choices: [{ message }] }));
  };
}

test("the agent's submitted flow is written for the app, and the device got its steps", async () => {
  const ran: string[] = [];
  const maestro: Maestro = { call: async (_tool, args) => (ran.push(args.yaml), "done"), close: async () => {} };
  const send = replies(["run", '- tapOn: "Orders"'], ["submit_flow", '- launchApp\n- tapOn: "Orders"']);
  const explorer = new Explorer("com.northwind.orders", "http://127.0.0.1:11434/v1", "granite4:micro", undefined, 5, () => maestro, send);
  const dir = await mkdtemp(join(tmpdir(), "twinrun-explore-"));
  const reached = await explorer.reach(screen, dir);
  assert.deepEqual(ran, ["appId: com.northwind.orders\n---\n- stopApp\n- launchApp\n", 'appId: com.northwind.orders\n---\n- tapOn: "Orders"\n']);
  assert.equal(await readFile((reached as { flow: string }).flow, "utf8"), 'appId: com.northwind.orders\n---\n- launchApp\n- tapOn: "Orders"\n');
});

test("an agent that submits no flow within its steps is inconclusive", async () => {
  const maestro: Maestro = { call: async () => "done", close: async () => {} };
  const explorer = new Explorer("com.northwind.orders", "http://127.0.0.1:11434/v1", "granite4:micro", undefined, 3, () => maestro, replies(["inspect_screen", ""]));
  await assert.rejects(explorer.reach(screen, await mkdtemp(join(tmpdir(), "twinrun-explore-"))), (error) => error instanceof Inconclusive && /no flow in 3 steps/.test(error.message));
});
