import assert from "node:assert/strict";
import { it } from "node:test";
import { add } from "../src/math.mjs";

it("adds two numbers", () => {
  assert.equal(add(2, 3), 5);
});
