# Manual steps

## Account and deployment checklist

1. Sign in with the account that owns the Business Manager Worker. Verify the domain, Cloudflare account, and production D1 database ID before touching remote resources.
2. Set up the complete hostname in Cloudflare Access. Verify an approved administrator can sign in, an editor can save operational records, and an unauthenticated browser cannot reach assets or API endpoints.
3. Create separate staging resources. Rehearse migrations on a populated copy and on an empty D1 database. Confirm a recovery point or export and copy its receipt objects before a production migration.
4. Store role emails and the optional Google service-account JSON in private secrets storage. Restrict administrator access to the people who need backups, audit details, and notes.
5. Follow the [README deployment commands](../README.md#cloudflare-deployment). Check Workers Logs, System health, the scheduled backup, and a receipt download. Keep an independent private backup before the app is left unattended.
6. For Google Sheets, enable the Sheets API, share the workbook with the dedicated service account, and verify a manual sync before turning on automatic sync. Follow the README key rotation steps when replacing a key.

## Private backup and receipt storage

1. Create an R2 bucket for Business Manager in the same Cloudflare account as the Worker. Keep public access disabled. Set `BUSINESS_BACKUPS_BUCKET` to its name when building and deploying. The Worker binds it as `BACKUPS`.
2. Keep `receipts/` objects for as long as their receipts may be needed. A JSON backup only references those objects. Keep a separate private copy of the receipt objects if the recovery plan must survive loss of the original bucket.
3. Confirm the daily cron can write to `daily/`. Rehearse recovery with a separate database and the matching receipt objects. Pause all business writes during a production restore.

## Free-tier limits and recovery

- **D1:** Free includes 5 million rows read and 100,000 rows written per day, with a 500 MB cap per database. At the daily limits, D1 rejects operations, including saves, until midnight UTC. A full database can also reject writes. Review usage before a busy event. Free Time Travel retention is seven days. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- **Workers:** Free allows 100,000 requests per day and 128 MB of memory per isolate. CPU and subrequest limits also apply, including 10 ms CPU per HTTP invocation and 50 subrequests for the Free plan. Requests or jobs can fail at those limits. Inspect Workers Logs and the latest backup timestamp after a failure. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- **R2:** Standard storage includes 10 GB-month, 1 million Class A operations and 10 million Class B operations monthly. Cloudflare bills usage above these allowances. Receipts outlive the 30-backup retention window and account for most long-term storage growth. Monitor billing and preserve a private copy of receipt objects. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

D1 statements most at risk are the stock view and reports that aggregate movements, year-wide financial summaries, filtered order and expense counts, managed Sheets exports, and full backup or restore. A restore writes every replaced row and can hit temporary storage, daily write, statement duration, or Worker memory limits. A staged upload keeps active records intact until the final transaction completes. For recovery beyond Worker limits, use a verified D1 export or Time Travel on a separate recovery database before switching any production binding.

Use a Node.js release that satisfies the pinned Cloudflare CLI's engine range when deploying. Check `node_modules/cf/package.json` after `npm ci`. The local build passed on Node 26.3.1, which reports an engine warning for the current Cloudflare CLI prerelease.
