// The behaviour probe (og-rag #11932): records event timings, never which key or what was typed, and only in a tab
// whose visit started at a ?run=<id> link. With no run id it adds no listener and sends nothing.
import { batchesOf, fieldKindOf, keepSample, MOVE_MS, runIdOf, STORE_KEY } from "/probe-core.js";

(() => {
  let stored = null;
  try { stored = sessionStorage.getItem(STORE_KEY); } catch { stored = null; }
  const run = runIdOf(location.search, stored);
  if (!run) return;
  try { sessionStorage.setItem(STORE_KEY, run); } catch { /* a tab that refuses storage records this page only */ }

  const page = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`.replace(/[^0-9-]/g, "")).slice(0, 40);
  const t0 = performance.now();
  const now = () => Math.round(performance.now() - t0);
  const startedAt = new Date().toISOString();
  const fold = window.innerHeight;
  const TARGETS = "a,button,input,select,textarea";
  const targets = () => Array.from(document.querySelectorAll(TARGETS));
  const fields = () => Array.from(document.querySelectorAll("input,select,textarea"));
  const targetOf = (node) => (node && node.closest ? node.closest(TARGETS) : null);
  let events = [];
  let seq = 0;
  let lastMove = null;
  let lastScroll = null;
  let lastKeyAt = -Infinity;
  const push = (event) => { events.push(event); };
  // The pointer type tells a tap from a mouse; a click that is not a PointerEvent has none, and then it is left out.
  const ptOf = (ev) => (ev.pointerType === "mouse" || ev.pointerType === "pen" || ev.pointerType === "touch" ? { pt: ev.pointerType } : {});

  const pointer = (k) => (ev) => {
    const el = targetOf(ev.target);
    const event = { t: now(), k, x: Math.round(ev.clientX), y: Math.round(ev.clientY), trusted: ev.isTrusted, target: el ? targets().indexOf(el) : -1, ...ptOf(ev) };
    if (el) {
      const r = el.getBoundingClientRect();
      event.box = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
      event.below = r.top + window.scrollY > fold;
    }
    push(event);
  };
  // Moving between a target and an element inside it fires over/out too; that is not entering or leaving the target.
  const hover = (k) => (ev) => {
    const el = targetOf(ev.target);
    if (el && targetOf(ev.relatedTarget) !== el) push({ t: now(), k, target: targets().indexOf(el), ...ptOf(ev) });
  };
  const opts = { capture: true, passive: true };
  addEventListener("pointermove", (ev) => {
    const t = now();
    if (!keepSample(lastMove, t)) return;
    lastMove = t;
    push({ t, k: "move", x: Math.round(ev.clientX), y: Math.round(ev.clientY), trusted: ev.isTrusted, ...ptOf(ev) });
  }, opts);
  addEventListener("pointerdown", pointer("down"), opts);
  addEventListener("pointerup", pointer("up"), opts);
  addEventListener("click", pointer("click"), opts);
  addEventListener("pointerover", hover("enter"), opts);
  addEventListener("pointerout", hover("leave"), opts);
  // A scroll dropped by sampling is still kept if nothing follows it within MOVE_MS, so where a scroll stops is never
  // lost. That trailing sample carries its own time, so it can land after a later event: sort a page's events by t.
  let scrollTimer = 0;
  const pushScroll = (t, y) => { lastScroll = t; push({ t, k: "scroll", y }); };
  addEventListener("scroll", () => {
    const t = now();
    const y = Math.round(window.scrollY);
    clearTimeout(scrollTimer);
    if (keepSample(lastScroll, t)) pushScroll(t, y);
    else scrollTimer = setTimeout(() => pushScroll(t, y), MOVE_MS);
  }, opts);
  addEventListener("keydown", (ev) => { lastKeyAt = now(); push({ t: lastKeyAt, k: "keydown", trusted: ev.isTrusted }); }, opts);
  addEventListener("keyup", (ev) => push({ t: now(), k: "keyup", trusted: ev.isTrusted }), opts);
  addEventListener("input", (ev) => {
    const t = now();
    push({ t, k: "input", field: fields().indexOf(ev.target), fk: fieldKindOf(ev.target), type: ev.inputType || "", afterKey: t - lastKeyAt < 1000, trusted: ev.isTrusted });
  }, opts);
  addEventListener("focusin", (ev) => { const field = fields().indexOf(ev.target); if (field >= 0) push({ t: now(), k: "focus", field, fk: fieldKindOf(ev.target) }); }, opts);
  addEventListener("focusout", (ev) => { const field = fields().indexOf(ev.target); if (field >= 0) push({ t: now(), k: "blur", field, fk: fieldKindOf(ev.target) }); }, opts);
  document.addEventListener("visibilitychange", () => push({ t: now(), k: "vis", hidden: document.hidden }), opts);

  const env = {
    webdriver: navigator.webdriver === true,
    inner: [window.innerWidth, window.innerHeight],
    outer: [window.outerWidth, window.outerHeight],
    screen: [screen.width, screen.height],
    dpr: window.devicePixelRatio,
    docHeight: document.documentElement.scrollHeight,
  };
  const send = (body) => {
    if (!navigator.sendBeacon || !navigator.sendBeacon("/__probe", body)) {
      fetch("/__probe", { method: "POST", body, keepalive: true }).catch(() => undefined);
    }
  };
  const flush = () => {
    if (events.length === 0 && seq > 0) return;
    const header = { v: 1, run, path: location.pathname, page, startedAt, ...(seq === 0 ? { env } : {}) };
    const out = batchesOf(header, events, seq);
    events = [];
    for (const batch of out) {
      seq = batch.seq + 1;
      send(JSON.stringify(batch));
    }
  };
  flush();
  setInterval(flush, 5000);
  addEventListener("pagehide", flush);
})();
