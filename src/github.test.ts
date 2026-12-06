import assert from "node:assert/strict";
import { test } from "node:test";
import { commentWith } from "./github.js";

test("an iOS report joins the comment Android wrote before sections, keeping Android's report first", () => {
  const android = "<!-- twinrun -->\n# twinrun\n\nleaderboard changed";
  assert.equal(
    commentWith(android, "ios", "# twinrun on iOS\n\nleaderboard unchanged"),
    "<!-- twinrun -->\n<!-- twinrun:android -->\n# twinrun\n\nleaderboard changed\n<!-- /twinrun:android -->\n<!-- twinrun:ios -->\n# twinrun on iOS\n\nleaderboard unchanged\n<!-- /twinrun:ios -->",
  );
});
