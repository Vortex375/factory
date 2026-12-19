import { test } from "node:test";
import assert from "node:assert/strict";
import { markChanged, pathsIn } from "../../src/core/files.ts";

test("pathsIn: backticked tokens and tokens with a slash or file extension; punctuation and :line stripped", () => {
  assert.deepEqual(
    pathsIn("Add `Makefile` and src/a/b.ts, then edit tests/x.test.ts:12. Also docs/ (see README.md). Nothing here."),
    ["Makefile", "src/a/b.ts", "tests/x.test.ts", "docs/", "README.md"],
  );
});

test("markChanged: planned when named exactly or under a named folder", () => {
  const out = markChanged(["src/a.ts", "src/deep/b.ts", "notes/scratch.txt"], ["src/a.ts", "src/deep/"]);
  assert.deepEqual(out, [{ path: "src/a.ts", planned: true }, { path: "src/deep/b.ts", planned: true }, { path: "notes/scratch.txt", planned: false }]);
  assert.deepEqual(markChanged(["src/a.ts"], ["src"]), [{ path: "src/a.ts", planned: true }]);
});

test("markChanged: with no named paths no file carries a mark", () => {
  assert.deepEqual(markChanged(["a.txt"], []), [{ path: "a.txt" }]);
});
