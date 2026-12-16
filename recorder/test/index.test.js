import { afterEach, describe, expect, it } from "bun:test";
import worker, { MAX_PROBE_BYTES, probeOf } from "../src/index.js";

const batch = (over = {}) => ({ v: 1, run: "buku-1", path: "/prices/", page: "p-1", seq: 0, startedAt: "2026-12-17T10:00:00.000Z", events: [{ t: 5, k: "move", x: 1, y: 2 }], ...over });

function fakeEnv() {
  const calls = [];
  const DB = { prepare: (sql) => ({ bind: (...args) => ({ run: async () => { calls.push({ sql, args }); } }) }) };
  return { env: { DB }, calls };
}
function fakeCtx() {
  const waits = [];
  return { ctx: { waitUntil: (p) => waits.push(p), passThroughOnException: () => {} }, settle: () => Promise.all(waits) };
}
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe("probeOf (#11932)", () => {
  it("keeps a checked batch and rebuilds its text", () => {
    const probe = probeOf(JSON.stringify(batch({ extra: "dropped" })));
    expect(probe?.run).toBe("buku-1");
    expect(JSON.parse(probe.record)).toEqual(batch());
  });
  it("refuses a bad run id, bad JSON, a missing field or a batch over the cap", () => {
    expect(probeOf(JSON.stringify(batch({ run: "Bad Run" })))).toBeNull();
    expect(probeOf("{not json")).toBeNull();
    expect(probeOf(JSON.stringify(batch({ events: undefined })))).toBeNull();
    expect(probeOf(JSON.stringify(batch({ path: "prices" })))).toBeNull();
    expect(probeOf("x".repeat(MAX_PROBE_BYTES + 1))).toBeNull();
  });
});

describe("fetch (#11932)", () => {
  it("stores a probe batch in probes, never in requests, and never asks the origin", async () => {
    globalThis.fetch = async () => { throw new Error("origin must not be asked"); };
    const { env, calls } = fakeEnv(); const { ctx, settle } = fakeCtx();
    const response = await worker.fetch(new Request("https://aikubu.com/__probe", { method: "POST", body: JSON.stringify(batch()) }), env, ctx);
    await settle();
    expect(response.status).toBe(204);
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("INSERT INTO probes");
    expect(calls[0].args[1]).toBe("buku-1");
  });
  it("answers 400 to a bad probe and stores nothing", async () => {
    const { env, calls } = fakeEnv(); const { ctx, settle } = fakeCtx();
    const response = await worker.fetch(new Request("https://aikubu.com/__probe", { method: "POST", body: "nope" }), env, ctx);
    await settle();
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it("answers the pre-order form with 303 to /thanks/, records the request, never reads the body or asks the origin", async () => {
    globalThis.fetch = async () => { throw new Error("origin must not be asked"); };
    const { env, calls } = fakeEnv(); const { ctx, settle } = fakeCtx();
    const response = await worker.fetch(new Request("https://aikubu.com/__order", { method: "POST", body: "name=Test&pickup=sat" }), env, ctx);
    await settle();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/thanks/");
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("INSERT INTO requests");
    expect(calls[0].args[1]).not.toContain("Test");
  });
  it("serves pages, the stylesheet and images no-store, and other files as the origin sends them", async () => {
    globalThis.fetch = async () => new Response("ok", { status: 200, headers: { "cache-control": "max-age=600" } });
    for (const [path, expected] of [["/", "no-store"], ["/prices/", "no-store"], ["/style.css", "no-store"], ["/img/loaves.svg", "no-store"], ["/llms.txt", "max-age=600"]]) {
      const { env } = fakeEnv(); const { ctx, settle } = fakeCtx();
      const response = await worker.fetch(new Request(`https://aikubu.com${path}`), env, ctx);
      await settle();
      expect([path, response.headers.get("cache-control")]).toEqual([path, expected]);
    }
  });
  it("cleans both tables on schedule", async () => {
    const { env, calls } = fakeEnv(); const { ctx, settle } = fakeCtx();
    await worker.scheduled({}, env, ctx);
    await settle();
    expect(calls.map((c) => c.sql.split(" WHERE")[0])).toEqual(["DELETE FROM requests", "DELETE FROM probes"]);
  });
});
