import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseConfig } from "./config.js";

const dogfood = readFileSync(new URL("../test/fixtures/dogfood.twinrun.yml", import.meta.url), "utf8");

test("reads each screen with its way in and its identity", () => {
  const { screens } = parseConfig(dogfood);
  assert.equal(screens.length, 3);
  assert.deepEqual(screens.find((s) => s.id === "leaderboard"), {
    id: "leaderboard",
    flow: ".github/twinrun/flows/leaderboard.yaml",
    identity: { text: "Ranking", selected: true },
  });
});

test("caps left out of the file take the defaults", () => {
  assert.deepEqual(parseConfig(dogfood).caps, { screens: 8, agentSteps: 40, timeoutMinutes: 20 });
});

test("a screen id that cannot name a file fails", () => {
  assert.throws(() => parseConfig(dogfood.replace("id: ticket_detail_from_list", "id: ../ticket_detail_from_list")), {
    message: "screens[1].id: must hold only letters, digits, _ and -, since it names files",
  });
});

test("a bad field fails with its path", () => {
  assert.throws(() => parseConfig(dogfood.replace("text: Ticket ID", "label: Ticket ID")), {
    message: "screens[0].identity.label: unknown field",
  });
});

test("a sign-in request on a host the backend does not declare fails", () => {
  const config = dogfood.replace(/^backend:\n/m, "backend:\n  signInRequests:\n    - https://support.example.com/api/method/frappe.auth.get_logged_user\n");
  assert.throws(() => parseConfig(config), { message: "backend.signInRequests[0]: host support.example.com is not in backend.hosts" });
});

test("a backend with both a HAR and an OpenAPI document fails", () => {
  const config = dogfood.replace(/^backend:\n/m, "backend:\n  spec: openapi.yaml\n");
  assert.throws(() => parseConfig(config), { message: "backend: needs at most one of har and spec" });
});

test("ai with no settings is the free model in the job, and no ai is off", () => {
  assert.deepEqual(parseConfig(`${dogfood}ai:\n`).ai, { endpoint: "http://127.0.0.1:11434/v1", model: "granite4:micro" });
  assert.equal(parseConfig(dogfood).ai, undefined);
});

test("a screen reached by a goal needs an ai endpoint, not the free model in the job", () => {
  assert.throws(() => parseConfig(`${dogfood.replace("flow: .github/twinrun/flows/leaderboard.yaml", "goal: the leaderboard")}ai:\n`), {
    message: "screens[2].goal: needs ai.endpoint, a model that explores toward it; the free model in the job cannot (S9)",
  });
});

test("the ios block replaces the app, its build and screens, and shares the backend", () => {
  const ios = "ios:\n  app:\n    id: io.github.kaulith.helpdeskanalytics\n  build:\n    command: xcodebuild\n    app: build/twinrun-ios.zip\n  screens:\n    - id: tickets\n      deepLink: helpdesk://tickets\n      identity:\n        text: Tickets\n";
  const config = parseConfig(`${dogfood}${ios}`, "ios");
  assert.deepEqual(config.build, { command: "xcodebuild", app: "build/twinrun-ios.zip" });
  assert.deepEqual(config.screens.map((s) => s.id), ["tickets"]);
  assert.equal(config.signIn, undefined);
  assert.deepEqual(config.backend.hosts, ["dev.localhost"]);
});
