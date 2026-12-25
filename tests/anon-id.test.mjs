// node --experimental-strip-types --test tests/anon-id.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { clientIp, counterKey, mintAnonId, readAnonId } from "../src/lib/anon-id.ts";

test("a minted anonymous id reads back, a forged or edited one does not", () => {
  const value = mintAnonId();
  const id = readAnonId(value);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(readAnonId(`${id}.AAAAAAAAAAAAAAAAAAAAAA`), null);
  assert.equal(readAnonId(value.replace(id, "00000000-0000-0000-0000-000000000000")), null);
  assert.equal(readAnonId("abc"), null);
  assert.equal(readAnonId(undefined), null);
});

test("counter keys are stable, opaque and separate by kind", () => {
  assert.equal(counterKey("anon", "x"), counterKey("anon", "x"));
  assert.notEqual(counterKey("anon", "x"), counterKey("ip-light", "x"));
  assert.ok(!counterKey("ip-counted", "203.0.113.9").includes("203.0.113.9"));
});

test("the network address prefers the platform header over a spoofable forwarded one", () => {
  const h = new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2", "x-nf-client-connection-ip": "9.9.9.9" });
  assert.equal(clientIp(h), "9.9.9.9");
  assert.equal(clientIp(new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" })), "1.1.1.1");
  assert.equal(clientIp(new Headers()), "unknown");
});
