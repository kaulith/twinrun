import assert from "node:assert/strict";
import { test } from "node:test";
import { listeningPort } from "./mock.js";

test("the port the OS gave is read from mitmdump's and Prism's listening lines", () => {
  assert.equal(listeningPort("[23:25:47.613] HTTP(S) proxy listening at 127.0.0.1:60730."), 60730);
  assert.equal(listeningPort("[11:26:06 PM] › [CLI] ▶  start     Prism is listening on http://127.0.0.1:60815"), 60815);
});
