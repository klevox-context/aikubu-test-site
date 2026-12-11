// Records every request to aikubu.com for og-rag #11765 and answers exactly as the origin does.
// No cookie, no authorization, no address header is kept; the address is kept once, in `ip`.
const DROPPED = new Set(["cookie", "authorization", "proxy-authorization", "cf-connecting-ip", "cf-connecting-ipv6", "cf-pseudo-ipv4", "x-forwarded-for", "forwarded", "x-real-ip", "true-client-ip", "x-client-ip", "x-cluster-client-ip"]);
const CF_FIELDS = ["asn", "asOrganization", "country", "httpProtocol", "tlsVersion", "tlsCipher", "clientTcpRtt"];
const KEEP_DAYS = 60;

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

export default {
  async fetch(request, env, ctx) {
    ctx.passThroughOnException();
    const at = new Date();
    const response = await fetch(request);
    const record = recordOf(request, response.status, at);
    ctx.waitUntil(env.DB.prepare("INSERT INTO requests (at, record) VALUES (?1, ?2)").bind(record.at, JSON.stringify(record)).run().catch(() => undefined));
    return response;
  },
  async scheduled(event, env, ctx) {
    const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
    ctx.waitUntil(env.DB.prepare("DELETE FROM requests WHERE at < ?1").bind(cutoff).run());
  },
};
