# Cloudflare migration preparation

Keep Vercel serving the public storefront while testing Cloudflare Workers against GitHub `main` at `4526d4b21b2391d425757fd11e485b94a1f3ef94` or a newer verified commit. Use an isolated checkout. The current working tree also includes independent Business Manager work. Exclude it from the storefront migration.

## Staging work

| Area | Preparation and acceptance check |
| --- | --- |
| Framework | Evaluate Cloudflare's current vinext path with pinned dependencies. Verify the Payload admin at `/admin`, authentication and role checks, public routes, product preview overlays, draft preview, and cache invalidation after publishing. |
| Images | Replace native `sharp` in the Worker runtime. Test Payload's upload derivatives and the composed `/products/[slug]/share.jpg` output separately. Cloudflare Images can handle suitable transformations. The branded share card needs a compatible renderer or pre-generation outside Workers. |
| Data and media | Start with an isolated Postgres copy and test buckets. Retain Postgres for the hosting migration. Evaluate Hyperdrive separately if connection latency or pooling warrants it. Verify public catalogue media, private enquiry uploads, failed-upload cleanup, and Supabase-hosted guides. |
| Rate limits | Adapt the production client-IP lookup in `src/lib/rateLimit.ts`, which currently reads a Vercel-specific header. Use the trusted Cloudflare ingress signal on the Worker path and verify that legitimate visitor actions and per-client limits both work. |
| Operations | Replace the authenticated daily health schedule in `vercel.json` if still needed. Confirm secrets and public build variables for the staging hostname. Run Payload migrations against staging and check logs and error responses. |
| Performance and cost | Compare equivalent Vercel and Workers runs from India. Measure homepage and product response times, cold and warm admin loads, Worker CPU, image costs, storage, and database charges. Use measured traffic and the current plan rates. |

## Cutover and rollback

1. Run storefront build and browser checks from the verified source. On Cloudflare staging, exercise a product publish, draft preview, mobile catalogue, WhatsApp link generation and share preview, a test custom enquiry with attachments, a PDF guide, and sitemap and redirects.
2. Before assigning the production hostname, record current DNS targets and back up production Postgres and storage. Confirm canonical URLs, TLS, and existing redirects on both hosts. Keep the email-routing records intact.
3. Move the storefront hostname only after staging passes. Retain the existing Vercel deployment and its settings. Recheck the storefront, admin, storage, rate limits and logs after the switch.
4. If a critical flow fails, route the hostname back to Vercel. Keep database changes compatible with both hosts so orders and enquiries made during cutover remain available after rollback.

## Sources

- [Cloudflare's Next.js deployment guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- [Cloudflare's Vercel migration guide and native module limits](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/)
- [Payload production deployment](https://payloadcms.com/docs/production/deployment)
- [Connecting Hyperdrive to Postgres](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)
