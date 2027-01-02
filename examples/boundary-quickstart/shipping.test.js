import test from "node:test";
import assert from "node:assert/strict";
import { freeShipping } from "./shipping.js";

test("101 gets free shipping", () => assert.equal(freeShipping(101), true));
