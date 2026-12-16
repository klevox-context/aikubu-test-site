// Records every request to aikubu.com for og-rag #11765 and answers exactly as the origin does.
// #11932 (the behaviour spike) adds: POST /__probe stores the page script's timing batches in `probes`, POST /__order
// answers the test pre-order form, and pages, the stylesheet and images are served no-store so a repeat visit still
// loads them. No cookie, no authorization, no address header is kept; the address is kept once, in a request's `ip`,
// and never in `probes`.
const DROPPED = new Set(["cookie", "authorization", "proxy-authorization", "cf-connecting-ip", "cf-connecting-ipv6", "cf-pseudo-ipv4", "x-forwarded-for", "forwarded", "x-real-ip", "true-client-ip", "x-client-ip", "x-cluster-client-ip"]);
const CF_FIELDS = ["asn", "asOrganization", "country", "httpProtocol", "tlsVersion", "tlsCipher", "clientTcpRtt"];
const KEEP_DAYS = 60;
export const RUN = /^[a-z0-9-]{1,40}$/;
const PAGE_ID = /^[a-z0-9-]{1,40}$/;
export const MAX_PROBE_BYTES = 65536;
const NO_STORE = /^\/($|.*\/$|.*\.html$|style\.css$|img\/)/;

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
  const kept = { v, run, path, page, seq, startedAt, ...(env && typeof env === "object" ? { env } : {}), events };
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
      const probe = probeOf(await request.text().catch(() => ""));
      if (!probe) return new Response(null, { status: 400 });
      const at = new Date().toISOString();
      ctx.waitUntil(env.DB.prepare("INSERT INTO probes (at, run, record) VALUES (?1, ?2, ?3)").bind(at, probe.run, probe.record).run().catch(() => undefined));
      return new Response(null, { status: 204 });
    }
    ctx.passThroughOnException();
    const at = new Date();
    if (request.method === "POST" && url.pathname === "/__order") {
      store(env, ctx, recordOf(request, 303, at));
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
