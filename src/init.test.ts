import assert from "node:assert/strict";
import { test } from "node:test";
import { debugTrustFiles } from "./init.js";

test("an app with its own network security config gets a debug copy that also trusts user certificates", () => {
  const manifest = `<application android:networkSecurityConfig="@xml/network_rules">`;
  const main = `<network-security-config>\n    <base-config cleartextTrafficPermitted="false" />\n</network-security-config>\n`;
  const [file] = debugTrustFiles("app", manifest, (name) => (name === "network_rules" ? main : ""));
  assert.equal(file.path, "app/src/debug/res/xml/network_rules.xml");
  assert.match(file.content, /<base-config cleartextTrafficPermitted="false" \/>\n {4}<debug-overrides>[\s\S]*<certificates src="user" \/>[\s\S]*<\/debug-overrides>\n<\/network-security-config>/);
});

test("an app with no network security config gets one and a debug manifest that points to it", () => {
  assert.deepEqual(debugTrustFiles("app", "<application android:label=\"Orders\">", () => "").map((file) => file.path), [
    "app/src/debug/res/xml/network_security_config.xml",
    "app/src/debug/AndroidManifest.xml",
  ]);
});
