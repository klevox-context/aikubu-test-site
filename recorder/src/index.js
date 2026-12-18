// Records every request to aikubu.com for og-rag #11765 and answers exactly as the origin does.
// #11932 (the behaviour spike) adds: POST /__probe stores the page script's timing batches in `probes`, /__order
// answers the test pre-order form, and pages, the stylesheet, the probe scripts and images are served no-store so a
// repeat visit still loads them. No cookie, no authorization, no address header is kept; the address is kept once, in
// a request's `ip`, and never in `probes`.
const DROPPED = new Set(["cookie", "authorization", "proxy-authorization", "cf-connecting-ip", "cf-connecting-ipv6", "cf-pseudo-ipv4", "x-forwarded-for", "forwarded", "x-real-ip", "true-client-ip", "x-client-ip", "x-cluster-client-ip"]);
const CF_FIELDS = ["asn", "asOrganization", "country", "httpProtocol", "tlsVersion", "tlsCipher", "clientTcpRtt"];
const KEEP_DAYS = 60;
export const RUN = /^[a-z0-9-]{1,40}$/;
const PAGE_ID = /^[a-z0-9-]{1,40}$/;
export const MAX_PROBE_BYTES = 65536;
const NO_STORE = /^\/($|.*\/$|.*\.html$|style\.css$|probe(-core)?\.js$|img\/)/;
// What a stored probe event may hold: these names with these types and nothing else, so a batch can never carry a key
// or a typed value even if a page script, or anyone posting to /__probe, sends one.
const EVENT_KINDS = new Set(["move", "down", "up", "click", "enter", "leave", "scroll", "keydown", "keyup", "input", "focus", "blur", "vis"]);
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const isInt = (x) => Number.isInteger(x);
const isBool = (x) => typeof x === "boolean";
const isPair = (x) => Array.isArray(x) && x.length === 2 && x.every(isNum);
// A field's kind (og-rag #11967): the same closed list as probe-core.js's FIELD_KINDS, so `fk` can never hold a word
// that was typed, whatever is posted.
export const FIELD_KINDS = new Set([
  "button", "checkbox", "color", "date", "datetime-local", "email", "file", "hidden", "image", "month", "number",
  "password", "radio", "range", "reset", "search", "submit", "tel", "text", "time", "url", "week",
  "select-one", "select-multiple", "textarea",
]);
const EVENT_FIELDS = {
  t: isNum, x: isNum, y: isNum, target: isInt, field: isInt, trusted: isBool, below: isBool, afterKey: isBool, hidden: isBool,
  box: (x) => Array.isArray(x) && x.length === 4 && x.every(isNum),
  type: (x) => typeof x === "string" && /^[a-zA-Z]{0,40}$/.test(x),
  pt: (x) => x === "mouse" || x === "pen" || x === "touch",
  fk: (x) => typeof x === "string" && FIELD_KINDS.has(x),
};
const ENV_FIELDS = { webdriver: isBool, inner: isPair, outer: isPair, screen: isPair, dpr: isNum, docHeight: isNum };

function only(fields, value) {
  const out = {};
  for (const [name, ok] of Object.entries(fields)) if (ok(value[name])) out[name] = value[name];
  return out;
}

/** An event rebuilt from its allowed fields; null when it is not an object of a known kind with a time. */
function eventOf(event) {
  if (!event || typeof event !== "object" || Array.isArray(event) || !EVENT_KINDS.has(event.k) || !isNum(event.t)) return null;
  return { k: event.k, ...only(EVENT_FIELDS, event) };
}

export function recordOf(request, status, at) {
  const headers = {};
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (!DROPPED.has(lower)) headers[lower] = value;
  }
  const cfIn = request.cf || {};
  const cf = {};
  for (const field of CF_FIELDS) if (cfIn[field] !== undefined) cf[field] = cfIn[field];
  return {
    at: at.toISOString(),
    ray: request.headers.get("cf-ray") || "",
    method: request.method,
    url: request.url,
    status,
    headers,
    ip: request.headers.get("cf-connecting-ip") || "",
    cf,
  };
}

/** A page script batch, checked; null when it is not one. The stored text is rebuilt from the checked fields only. */
export function probeOf(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_PROBE_BYTES) return null;
  let batch;
  try { batch = JSON.parse(text); } catch { return null; }
  if (!batch || typeof batch !== "object") return null;
  const { v, run, path, page, seq, startedAt, env, events } = batch;
  if (v !== 1 || typeof run !== "string" || !RUN.test(run)) return null;
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 200) return null;
  if (typeof page !== "string" || !PAGE_ID.test(page)) return null;
  if (!Number.isInteger(seq) || seq < 0 || seq > 10000) return null;
  if (typeof startedAt !== "string" || Number.isNaN(Date.parse(startedAt))) return null;
  if (!Array.isArray(events) || events.length > 5000) return null;
  const keptEvents = events.map(eventOf).filter((event) => event !== null);
  const keptEnv = env && typeof env === "object" && !Array.isArray(env) ? only(ENV_FIELDS, env) : null;
  const kept = { v, run, path, page, seq, startedAt, ...(keptEnv ? { env: keptEnv } : {}), events: keptEvents };
  return { run, record: JSON.stringify(kept) };
}

function store(env, ctx, record) {
  ctx.waitUntil(env.DB.prepare("INSERT INTO requests (at, record) VALUES (?1, ?2)").bind(record.at, JSON.stringify(record)).run().catch(() => undefined));
}

function noStore(response) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/__probe") {
      if (Number(request.headers.get("content-length") || 0) > MAX_PROBE_BYTES) return new Response(null, { status: 413 });
      const probe = probeOf(await request.text().catch(() => ""));
      if (!probe) return new Response(null, { status: 400 });
      const at = new Date().toISOString();
      ctx.waitUntil(env.DB.prepare("INSERT INTO probes (at, run, record) VALUES (?1, ?2, ?3)").bind(at, probe.run, probe.record).run().catch(() => undefined));
      return new Response(null, { status: 204 });
    }
    ctx.passThroughOnException();
    const at = new Date();
    if (url.pathname === "/__order") {
      // The form's fields never reach the table: the body is not read, and a GET's query (an agent may build one) is cut.
      store(env, ctx, { ...recordOf(request, 303, at), url: `${url.origin}${url.pathname}`, ...(url.search ? { queryDropped: true } : {}) });
      return new Response(null, { status: 303, headers: { location: "/thanks/" } });
    }
    const response = await fetch(request);
    store(env, ctx, recordOf(request, response.status, at));
    return NO_STORE.test(url.pathname) ? noStore(response) : response;
  },
  async scheduled(event, env, ctx) {
    const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
    ctx.waitUntil(env.DB.prepare("DELETE FROM requests WHERE at < ?1").bind(cutoff).run());
    ctx.waitUntil(env.DB.prepare("DELETE FROM probes WHERE at < ?1").bind(cutoff).run());
  },
};
