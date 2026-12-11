# aikubu-test-site

A small static test website served at https://aikubu.com by GitHub Pages, behind a free Cloudflare zone. It is used to test Aibuku's AI bot visits (og-rag epic #10775, Cloudflare connection #11357): which AI bots read which pages.

The bakery is made up, and every page says so. Plain HTML, no build step; `CNAME` holds the custom domain.

## Request recorder (og-rag #11765)

`recorder/` is a Cloudflare Worker on this zone that records every request (no cookies, no authorization) to the
private D1 database `aikubu-requests`, deletes rows after 60 days, and answers exactly as GitHub Pages does. It measures
what Aibuku's AI bot visits catches and misses. Deploy: `cd recorder && npx wrangler deploy` with a token in
`CLOUDFLARE_API_TOKEN`.
