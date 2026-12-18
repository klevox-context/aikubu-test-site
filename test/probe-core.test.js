import { describe, expect, it } from "bun:test";
import { batchesOf, fieldKindOf, keepSample, MAX_BATCH_BYTES, MOVE_MS, runIdOf } from "../probe-core.js";

describe("runIdOf (#11932)", () => {
  it("takes the URL's run id first, else the tab's, else none", () => {
    expect(runIdOf("?run=claude-chrome-1", "buku-1")).toBe("claude-chrome-1");
    expect(runIdOf("", "buku-1")).toBe("buku-1");
    expect(runIdOf("?x=1", null)).toBeNull();
  });
  it("refuses a run id that is not lower-case letters, digits and dashes", () => {
    expect(runIdOf("?run=Bad%20Run", null)).toBeNull();
    expect(runIdOf("?run=" + "a".repeat(41), null)).toBeNull();
    expect(runIdOf("", "<script>")).toBeNull();
  });
});

describe("keepSample", () => {
  it("keeps the first sample and then one per MOVE_MS", () => {
    expect(keepSample(null, 0)).toBe(true);
    expect(keepSample(100, 100 + MOVE_MS - 1)).toBe(false);
    expect(keepSample(100, 100 + MOVE_MS)).toBe(true);
  });
});

describe("batchesOf", () => {
  const header = { v: 1, run: "buku-1", path: "/", page: "p", startedAt: "2026-12-17T10:00:00.000Z" };
  it("numbers batches from the given seq and keeps every event in order", () => {
    const events = Array.from({ length: 10 }, (_, t) => ({ t, k: "move", x: t, y: t }));
    const out = batchesOf(header, events, 3);
    expect(out.map((b) => b.seq)).toEqual([3]);
    expect(out[0].events).toEqual(events);
  });
  it("splits so that no batch's JSON passes the cap", () => {
    const events = Array.from({ length: 4000 }, (_, t) => ({ t, k: "move", x: 1000 + t, y: 2000 + t, trusted: true }));
    const out = batchesOf(header, events, 0);
    expect(out.length).toBeGreaterThan(1);
    for (const b of out) expect(JSON.stringify(b).length).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    expect(out.flatMap((b) => b.events)).toEqual(events);
    expect(out.map((b) => b.seq)).toEqual(out.map((_, i) => i));
  });
  it("answers one empty batch for no events, so the first flush still says the script ran", () => {
    expect(batchesOf(header, [], 0)).toEqual([{ ...header, seq: 0, events: [] }]);
  });
});

describe("fieldKindOf (og-rag #11967)", () => {
  it("gives a field's type in lower case, never its value", () => {
    expect(fieldKindOf({ type: "text", value: "Test" })).toBe("text");
    expect(fieldKindOf({ type: "select-one" })).toBe("select-one");
    expect(fieldKindOf({ type: "textarea" })).toBe("textarea");
    expect(fieldKindOf({ type: "Email" })).toBe("email");
  });
  it("gives nothing for a node with no usable type", () => {
    expect(fieldKindOf(null)).toBe("");
    expect(fieldKindOf({})).toBe("");
    expect(fieldKindOf({ type: "x".repeat(21) })).toBe("");
    expect(fieldKindOf({ type: "date time" })).toBe("");
  });
  it("gives nothing for a type that is not a field kind, such as an author's own word", () => {
    expect(fieldKindOf({ type: "secret" })).toBe("");
    expect(fieldKindOf({ type: "application/pdf" })).toBe("");
    expect(fieldKindOf({ type: "datetime-local" })).toBe("datetime-local");
  });
});
