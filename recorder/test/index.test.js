import { afterEach, describe, expect, it } from "bun:test";
import { FIELD_KINDS as PAGE_FIELD_KINDS } from "../../probe-core.js";
import worker, { FIELD_KINDS, MAX_PROBE_BYTES, probeOf } from "../src/index.js";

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
  it("stores only the allowed event and env fields, so no key or typed value can be kept", () => {
    const events = [
      { t: 5, k: "keydown", key: "a", code: "KeyA", trusted: true },
      { t: 6, k: "input", field: 0, type: "insertText", data: "secret", value: "secret", afterKey: true },
      { t: 7, k: "input", field: 0, type: "secret value" },
      { t: 8, k: "paste", text: "secret" },
      "secret",
      { t: 9, k: "click", x: 1, y: 2, box: [1, 2, 3, 4], below: true, target: 3, label: "secret" },
    ];
    const env = { webdriver: false, inner: [800, 600], dpr: 2, userAgent: "secret", screen: ["secret", 1] };
    const kept = JSON.parse(probeOf(JSON.stringify(batch({ events, env }))).record);
    expect(kept.events).toEqual([
      { t: 5, k: "keydown", trusted: true },
      { t: 6, k: "input", field: 0, type: "insertText", afterKey: true },
      { t: 7, k: "input", field: 0 },
      { t: 9, k: "click", x: 1, y: 2, box: [1, 2, 3, 4], below: true, target: 3 },
    ]);
    expect(kept.env).toEqual({ webdriver: false, inner: [800, 600], dpr: 2 });
    expect(JSON.stringify(kept)).not.toContain("secret");
  });
});

describe("field kind (og-rag #11967)", () => {
  it("keeps fk when it is a known field kind and drops any other, so no typed word is kept", () => {
    const events = [
      { t: 1, k: "input", field: 0, fk: "text" },
      { t: 2, k: "input", field: 1, fk: "select-one" },
      { t: 3, k: "focus", field: 3, fk: "textarea" },
      { t: 4, k: "input", field: 0, fk: "Text" },
      { t: 5, k: "input", field: 0, fk: "x".repeat(21) },
      { t: 6, k: "input", field: 0, fk: 7 },
      { t: 7, k: "input", field: 0, fk: "secret" },
      { t: 8, k: "input", field: 0, fk: "" },
    ];
    const kept = JSON.parse(probeOf(JSON.stringify(batch({ events }))).record);
    expect(kept.events.map((e) => e.fk)).toEqual(["text", "select-one", "textarea", undefined, undefined, undefined, undefined, undefined]);
    expect(JSON.stringify(kept)).not.toContain("secret");
  });
  it("keeps the same kinds the page script sends", () => {
    expect([...FIELD_KINDS].sort()).toEqual([...PAGE_FIELD_KINDS].sort());
  });
});

describe("pointer type (#11932)", () => {
  it("keeps pt when it is mouse, pen or touch and drops any other value", () => {
    const events = [
      { t: 1, k: "down", pt: "mouse" },
      { t: 2, k: "up", pt: "pen" },
      { t: 3, k: "click", pt: "touch" },
      { t: 4, k: "move", pt: "stylus" },
      { t: 5, k: "down", pt: 3 },
      { t: 6, k: "click", pt: "Touch" },
    ];
    const kept = JSON.parse(probeOf(JSON.stringify(batch({ events }))).record);
    expect(kept.events).toEqual([
      { t: 1, k: "down", pt: "mouse" },
      { t: 2, k: "up", pt: "pen" },
      { t: 3, k: "click", pt: "touch" },
      { t: 4, k: "move" },
      { t: 5, k: "down" },
      { t: 6, k: "click" },
    ]);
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
  it("answers a GET to the order address the same way and keeps none of its query", async () => {
    globalThis.fetch = async () => { throw new Error("origin must not be asked"); };
    const { env, calls } = fakeEnv(); const { ctx, settle } = fakeCtx();
    const response = await worker.fetch(new Request("https://aikubu.com/__order?name=Secret&item=rye"), env, ctx);
    await settle();
    expect(response.status).toBe(303);
    expect(calls).toHaveLength(1);
    const record = JSON.parse(calls[0].args[1]);
    expect(record.url).toBe("https://aikubu.com/__order");
    expect(record.queryDropped).toBe(true);
    expect(calls[0].args[1]).not.toContain("Secret");
  });
  it("refuses a probe whose declared length passes the cap without reading it", async () => {
    const { env, calls } = fakeEnv(); const { ctx, settle } = fakeCtx();
    const request = new Request("https://aikubu.com/__probe", { method: "POST", body: "x", headers: { "content-length": String(MAX_PROBE_BYTES + 1) } });
    const response = await worker.fetch(request, env, ctx);
    await settle();
    expect(response.status).toBe(413);
    expect(calls).toHaveLength(0);
  });
  it("serves pages, the stylesheet, the probe scripts and images no-store, and other files as the origin sends them", async () => {
    globalThis.fetch = async () => new Response("ok", { status: 200, headers: { "cache-control": "max-age=600" } });
    for (const [path, expected] of [["/", "no-store"], ["/prices/", "no-store"], ["/style.css", "no-store"], ["/img/loaves.svg", "no-store"], ["/probe.js", "no-store"], ["/probe-core.js", "no-store"], ["/llms.txt", "max-age=600"]]) {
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
