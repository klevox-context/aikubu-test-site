// The pure parts of the behaviour probe (og-rag #11932), tested with bun. probe.js wires them to the page.
export const RUN = /^[a-z0-9-]{1,40}$/;
export const STORE_KEY = "aikubu-run";
export const MOVE_MS = 50;
export const MAX_BATCH_BYTES = 60000;

/** The run id this tab records under: the URL's, else the one kept for the tab, else null (record nothing). */
export function runIdOf(search, stored) {
  const fromUrl = new URLSearchParams(search).get("run");
  if (fromUrl !== null && RUN.test(fromUrl)) return fromUrl;
  return typeof stored === "string" && RUN.test(stored) ? stored : null;
}

/** A sampled event (a move, a scroll) is kept when it is the first, or at least MOVE_MS after the last one kept. */
export function keepSample(lastKept, t) {
  return lastKept === null || t - lastKept >= MOVE_MS;
}

/** The events cut into batches whose JSON, header included, stays within MAX_BATCH_BYTES; seq counts on from `seq`. */
export function batchesOf(header, events, seq) {
  const out = [];
  let current = [];
  let size = JSON.stringify({ ...header, seq, events: [] }).length;
  for (const event of events) {
    const add = JSON.stringify(event).length + (current.length > 0 ? 1 : 0);
    if (current.length > 0 && size + add > MAX_BATCH_BYTES) {
      out.push({ ...header, seq: seq++, events: current });
      current = [];
      size = JSON.stringify({ ...header, seq, events: [] }).length;
    }
    current.push(event);
    size += JSON.stringify(event).length + (current.length > 1 ? 1 : 0);
  }
  if (current.length > 0 || out.length === 0) out.push({ ...header, seq, events: current });
  return out;
}

/** The kinds a form field can have: every HTML input `type`, a select's and a textarea's. A closed list, so a `type`
 * an element's author made up (an `<a type>`, a custom element's getter) is never sent. recorder/src/index.js keeps
 * the same list. */
export const FIELD_KINDS = new Set([
  "button", "checkbox", "color", "date", "datetime-local", "email", "file", "hidden", "image", "month", "number",
  "password", "radio", "range", "reset", "search", "submit", "tel", "text", "time", "url", "week",
  "select-one", "select-multiple", "textarea",
]);

/** A form field's kind for P6 (og-rag #11967): its `type` (text, email, select-one, checkbox, date, textarea…) in lower
 * case when it is one of FIELD_KINDS, else "". Never its value. */
export function fieldKindOf(node) {
  const type = node && typeof node.type === "string" ? node.type.toLowerCase() : "";
  return FIELD_KINDS.has(type) ? type : "";
}
