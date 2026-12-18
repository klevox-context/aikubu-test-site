# aikubu-test-site

A small static test website served at https://aikubu.com by GitHub Pages, behind a free Cloudflare zone. It is used to test Aibuku's AI bot visits (og-rag epic #10775, Cloudflare connection #11357): which AI bots read which pages.

The bakery is made up, and every page says so. Plain HTML, no build step; `CNAME` holds the custom domain.

## Request recorder (og-rag #11765)

`recorder/` is a Cloudflare Worker on this zone that records every request (no cookies, no authorization) to the
private D1 database `aikubu-requests`, deletes rows after 60 days, and answers exactly as GitHub Pages does. It measures
what Aibuku's AI bot visits catches and misses. Deploy: `cd recorder && npx wrangler deploy` with a token in
`CLOUDFLARE_API_TOKEN`.

## Behaviour probe (og-rag #11932)

`probe.js` (with its pure part `probe-core.js`) records event timings for the behaviour spike, but only in a tab whose
visit started at a `?run=<id>` link: a visit without one adds no listener and sends nothing. It never records which key
was pressed or any field's value. Batches go to `POST /__probe`, which the recorder stores in the D1 table `probes`
with no address, keeping only the event and environment fields it knows (never a key name or a typed value, whatever
is posted). A pointer event carries its pointer type (`pt`: `mouse`, `pen` or `touch`, so a tap can be told from a
mouse; a click that is not a pointer event has none). Since og-rag #11967 an input, focus or blur event also carries
the field's kind (`fk`: its `type`, such as `text`, `select-one` or `textarea`), never its value; the page script and
the recorder each keep only the kinds HTML gives a field (`FIELD_KINDS`, the same list in both). The pre-order form on
the Prices page posts to `/__order`, which the recorder answers with a redirect to `/thanks/` without reading the
body; a GET there is answered the same way and its query is not kept. Pages, `style.css`, `probe.js`, `probe-core.js` and `img/` are served `no-store` while the spike
runs.
Tests: `bun test recorder/test/index.test.js` and `bun test test/probe-core.test.js`. Before deploying the Worker,
apply the schema: `npx wrangler d1 execute aikubu-requests --remote --file=schema.sql` (from `recorder/`).
