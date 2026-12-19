import { test } from "node:test";
import assert from "node:assert/strict";
import { titleFor } from "../../src/core/titles.ts";

test("title convention", () => {
  assert.equal(titleFor("supervisor"), "Supervisor");
  assert.equal(titleFor("supervisor", "WP03", 2), "Supervisor");
  assert.equal(titleFor("implementor", "WP03", 1), "WP03 - Implementor");
  assert.equal(titleFor("reviewer", "WP03"), "WP03 - Reviewer");
  assert.equal(titleFor("implementor", "WP03", 2), "WP03 - Implementor (attempt 2)");
});

test("feature reviewer title", () => {
  assert.equal(titleFor("featureReviewer", undefined, 1), "Feature - Reviewer");
  assert.equal(titleFor("featureReviewer", undefined, 2), "Feature - Reviewer (round 2)");
});
