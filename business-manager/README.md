# Cobraa3D Business Manager

Private business operations for Cobraa3D. This package lives alongside the public Payload storefront and has its own database, deployment, and access policies. It uses React, TypeScript, Vite and Tailwind CSS, with a Cloudflare Worker, Static Assets and D1 in production. Prices and costs are stored in integer paise. The UI uses Indian number formatting and reports use calendar dates in Asia/Kolkata.

## Local setup

Use a Node.js release supported by the pinned Cloudflare CLI (22.23+, 24.22+, or 26.12+ within those major versions). Run these commands inside `business-manager`.

```sh
npm ci
npm run dev
npm test
npm run typecheck
npm run build
```

Open [http://127.0.0.1:4317](http://127.0.0.1:4317). The loopback development server injects a local admin identity and uses a standalone SQLite file at `.local/business.sqlite`. It runs outstanding migrations on start. Set `BUSINESS_LOCAL_DB=:memory:` for a clean session or set it to a different local file for isolation. The Worker entry point always uses Cloudflare Access. The local development script and identity are outside the deployed bundle.

## Architecture and implementation sequence

1. **Catalogue and costing.** Migration 0001 defines settings, materials, products, variants and append-only costing versions. The calculator requires slicer weight and print time. Enable labour only when it applies and enter the hourly rate. Packaging is per unit and accessories are per batch. A save calculates costs again on the server and records the inputs, settings and result.
2. **Sales and stalls.** Migration 0002 defines sales, tenders, pre-orders, customers, stall events and expenses. Sales use client-generated transaction IDs and reject changed payloads for an existing ID. A sale, its snapshots, payments and stock movements commit together. Pre-order payments stay linked to the order. Once marked delivered and paid in full, the order can be converted to one sale. Stalls capture business-wide physical inventory snapshots at creation and close.
3. **Inventory and reporting.** Production, damage, returns, adjustments, reservations and deductions use a movement ledger. Direct POS sales can take available stock negative with a warning. Inventory flags the affected variants and Dashboard counts the affected products. Pre-order reservations and other stock reductions keep their existing checks. The operator who recorded the latest POS sale can undo it within ten minutes. The app keeps the original records and reverses their effect on stock and financial reports. Any payment already taken outside the app must be reversed separately. Reports calculate realized revenue from completed sales and use the recorded unit costs for cost of goods sold. Order balances in the dashboard cover orders created during the selected period. Exports and backup are admin-only and audited. Products can reference HTTPS images. For private media, use an Access-protected image origin. Direct uploads to R2 are optional and currently unconfigured.

Editors can manage operational records. Administrators can additionally change costing settings, export records and restore backups. The API checks the signed Cloudflare Access assertion, issuer, application audience, expiry and app role on every request, including frontend assets. Mutation requests must have the same origin.

## Cloudflare deployment

Deploy this package separately from the public storefront. Complete the [manual setup checklist](docs/MANUAL_STEPS.md) and rehearse the release with an isolated D1 database and R2 bucket before updating the production Worker.

1. In Cloudflare Zero Trust, prepare a self-hosted Access application covering the complete hostname, including API routes and static assets. Restrict its policy to authorized staff and record the team domain and application audience.
2. Set the target D1 database ID, Access hostname and audience, and private R2 bucket name in the build environment using the variables below. Roles are set in a protected local secrets file using comma-separated email addresses. Supply both keys, `ADMIN_EMAILS` and `EDITOR_EMAILS`. Never commit the secrets file or store it alongside an export.
3. Run a Cloudflare build. The config disables `workers.dev` and preview URLs and runs the Worker before serving any assets.

```sh
npm run cloud:build
```

4. Verify the target account and database ID. Before migrating an existing database, take a protected D1 export or verify a recovery point and the receipt objects. Pause writes during the cutover. The migration command without `--local` targets the remote database. Create the Access app before routing the hostname.

```sh
npx cf d1 migrations apply "$BUSINESS_D1_ID" --dir ./migrations
BUSINESS_CLOUDFLARE=1 npx cf deploy --no-provision --secrets-file /path/to/protected/cobraa-worker-secrets.json
```

5. Verify in a clean browser that the hostname requires Access. Confirm admin and editor sessions, check that exports are admin-only, and verify the deployed API version, Settings health, receipt downloads and the daily backup. Run the sale and pre-order workflow against staging before recording real transactions.

References: [Cloudflare CLI configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/) · [D1 and CLI migrations](https://developers.cloudflare.com/cf/wrangler/migrate/#d1-migrations) · [Cloudflare Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

## Username and password sign-in

Set `BUSINESS_AUTH_MODE=password` for a Worker build that uses the browser’s username and password prompt. Set the encrypted Worker secret `PASSWORD_USERS` to a JSON array of accounts with `username`, `password` and `role` fields. Roles are `admin` and `editor`. Include at least one administrator and use a unique, randomly generated password of at least 24 characters for each account. Keep this secret outside Git and use separate credentials for staging.

Keep the existing Access policy in place while deploying and validating password mode. Test valid and invalid credentials, admin-only exports, and that the Worker challenges signed-out visitors over HTTPS. Then switch the hostname’s Access policy so the Worker can present its prompt directly. Use an HTTPS-only hostname and configure rate limiting for repeated failed logins before exposing the Worker prompt. Browser-managed credentials can persist for the browser session. Use a private window on a shared device.

## Secrets and bindings

| Name | Where it lives |
| --- | --- |
| `DB` | Worker D1 binding. Set `BUSINESS_D1_ID` in the build shell. |
| `BACKUPS` | Private Worker R2 binding. Set `BUSINESS_BACKUPS_BUCKET` in the build shell. |
| `ASSETS` | Cloudflare Static Assets binding generated by the build. |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | Worker text bindings. Set `BUSINESS_ACCESS_TEAM_DOMAIN` and `BUSINESS_ACCESS_AUD` in the build shell. |
| `ADMIN_EMAILS`, `EDITOR_EMAILS` | Worker secrets. Store the source values in private secrets storage and supply a protected deployment secrets file. |
| `GOOGLE_SERVICE_ACCOUNT` | Worker secret for the service-account JSON. Declare it by building with `BUSINESS_ENABLE_SHEETS=1`. |
| `BUSINESS_CLOUDFLARE` | Build switch for Cloudflare mode. The `cloud:build` script sets it. |

Keep deployment secrets and backup files outside the repository. Use separate resources and credentials for staging.

## Backup and restore

**Settings → Exports & backup** downloads versioned JSON. The scheduled Worker keeps the latest 30 dated JSON files under `daily/` in the private bucket. The daily trigger is 00:40 India time. The latest successful run is shown in **Settings → System health**.

The JSON includes imported Sheets dashboard history, audit changes, and problem notes. It stores receipt metadata and `receipts/` object keys. Keep those objects with the recovery set and restore them to the target bucket before restoring JSON. Legacy inline attachments are copied to R2 before the current export finishes. If local SQLite contains inline receipts and has no bucket binding, use a private SQLite backup for local recovery.

1. Test recovery on an isolated database first. Verify the JSON, receipt objects, and the database you intend to replace.
2. Before replacing production records, pause staff writes and automatic Sheets sync. Save a fresh backup of the target and verify the D1 recovery point.
3. In **Settings → Exports & backup → Restore from a backup**, select the JSON file, type `RESTORE`, and keep the page open until the app reports success. Upload progress is shown. Validated data replaces the records in one database transaction.
4. Verify the row totals, monthly numbers, and sample receipt downloads. Resume staff writes and sync after those checks pass. If the request times out during the final apply, inspect the database before retrying.

The interactive restore has no fixed application-wide file or row cap. Cloudflare memory, database capacity, and execution limits still apply. Use a verified D1 export or Time Travel for recovery that exceeds the Worker runtime. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## If the app is down

1. Check the connection, then reload and sign in through Cloudflare Access. Accept the reload prompt if an update is available. If the POS says **Offline, sale NOT saved**, use your approved manual sales log until it reconnects.
2. If a save failed after submission, check Recent sales or the relevant register before recording it again. An identical POS retry in the same open tab uses the original transaction ID.
3. Check Cloudflare Workers Logs, the latest deployment, D1 quotas, R2 availability, and Sheets history. Use **Settings → System health** when the app is reachable. Preserve the current data before any rollback or recovery.
4. Rehearse recovery on a separate database before changing production bindings. Reconcile manual transactions after service returns.

## Expenses, spool inventory, and finance

- Use **Expenses** for operating spending, capital purchases, bills already included in product costs, and receipts for purchases already recorded in **Filament**. A spool receipt must link to its spool. The spool purchase supplies the cash outflow, so attaching an expense receipt for that same purchase does not duplicate it. Operating expenses are reported net of GST only when marked recoverable. Leave payment date blank for an unpaid bill.
- Expense receipts allow PDF, JPEG, PNG, and WebP files up to 750 KB. Production files are stored in private R2 and served through authenticated downloads. Backups include metadata and storage keys. The workbook receives expense fields and omits receipt files and customer contact details.
- Recurring rules generate unpaid occurrences on the Worker schedule. Use **Post due now** to run the same operation manually. Weekly, monthly, and annual occurrences are anchored to the original start date. A shorter month uses its last day. Each rule and date can post only one expense.
- **Filament** records one purchase per physical spool. The calculator can estimate a batch from multiple spools at their purchase cost per gram. Saving a catalogue costing keeps the estimate and leaves balances intact. **Record actual production** deducts model weight, supports, AMS purge, and failed-print weight in one transaction with any finished goods. Corrections require a reason and cannot push a balance outside its original capacity.
- **Financial reports** separates completed sales from pre-order receipts. Cash receipts are reported on payment dates and expenses are paid on their recorded payment dates. Equipment purchases appear in cash flow and the Assets tab; the machine depreciation built into product costs appears through COGS. Production bills classified as already included in costing affect cash flow and are excluded from operating expenses. Standalone failed-run filament and inventory corrections appear in operating profit as filament losses or reversals.
- For finished goods, the app uses the most recent successful batch’s unit cost, or the catalogue estimate when no batch exists. A production run combines the catalogue’s non-filament cost per unit with actual filament usage. Sales preserve the cost available when they are recorded. Month-end stock and open order balances are rebuilt from dated movements, purchases, payments, and sales. This is latest-cost valuation, with no per-lot FIFO or tax filing workflow.

## Set up the Google Sheets workbook

1. Create or select a project in Google Cloud Console. In **APIs & Services → Library**, enable **Google Sheets API**.
2. In **IAM & Admin → Service Accounts**, create a service account dedicated to this integration. In its **Keys** tab, create a JSON key and store it in private secrets storage. The account needs Editor access to the workbook. It does not need project-wide Editor access or domain-wide delegation.
3. Create a blank Google Sheets workbook and share it with the service account's `client_email` as **Editor**. Copy the workbook ID from the part of its URL between `/d/` and `/edit`. Use a dedicated workbook because the application maintains the data on its output tabs. Existing managed names with different headers block synchronization.
4. Set `BUSINESS_ENABLE_SHEETS=1` in the Worker build environment to enable the Cloudflare binding. Add the service-account JSON as the string value of the `GOOGLE_SERVICE_ACCOUNT` Worker secret. With the Cloudflare CLI, include it in the protected JSON file passed to `cf deploy --secrets-file` alongside the other Worker secrets. For a Sheets-enabled deployment, use both `BUSINESS_ENABLE_SHEETS=1` and `BUSINESS_CLOUDFLARE=1`. Keep the file outside the repository. The frontend receives only connection state and the workbook ID.
5. In Business Manager, open **Google Sheets** as an administrator. Enter the workbook ID, select the desired tabs, save, and select **Sync now**. An initial successful sync creates the enabled tabs. Turn on automatic sync once the workbook is verified. The Worker runs every 15 minutes; automatic sync retries failed runs, and administrators can retry manually. Check the last successful timestamp and run history for the outcome.

[Google Cloud service-account keys](https://docs.cloud.google.com/iam/docs/keys-create-delete) · [Google service-account OAuth](https://developers.google.com/identity/protocols/oauth2/service-account) · [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

### Rotate the Google service-account key

1. Create a replacement key for the same service account in Google Cloud IAM. Keep the existing key active during validation.
2. Update `GOOGLE_SERVICE_ACCOUNT` in private secrets storage and redeploy it using the Worker deployment procedure. Keep the workbook permissions scoped to this account.
3. Run **Sync now** from Settings and confirm a successful run against the intended workbook. Revoke the old key in Google Cloud only after the new one works. If validation fails, restore the prior Worker secret and diagnose the failure before revoking either key.

### Submit approved changes from Sheets

Enable two-way synchronization and the relevant module. The Worker creates **Expense Submissions**, **Filament Purchase Submissions**, and **Sync Results** as applicable.

1. In the corresponding submission tab, add a row with a new UUID in `submission_id`. For an update, copy the `record_id` and `version` from the managed tab to `record_id` and `base_version`. For a new record, use a separate new UUID as `record_id` and base version `0`. UUIDs can be generated locally with `node -p 'crypto.randomUUID()'`.
2. Fill the entire editable record. Use `YYYY-MM-DD` dates, integer paise for money, and integer milligrams for weight. A blank expense payment date represents an unpaid expense. Record links use the corresponding D1 UUIDs. A spool receipt uses classification `inventory` and must specify `spool_id`.
3. Sync and inspect **Sync Results**. **Applied** rows show the committed version. **Conflict** rows keep the D1 record unchanged. Reconcile the latest record version before resubmitting. **Pending** rows can be retried in the next run. Keep accepted submission IDs immutable. An identical replay returns the existing result even if the first Sheets write failed after D1 committed.
4. Edit sales and calculated figures in Business Manager through their normal workflows. Managed output tabs are rebuilt from D1 using stable record IDs. Edits to those tabs do not change the app. Spool purchase cost and original weight lock after the first stock movement, including for Sheet submissions.

The workbook currently supports up to 10,000 records per managed tab. The Worker processes up to six pending submissions per input tab per run. An internet outage does not queue new app sales or production in the browser. It can be recovered by retrying the server-side Sheets synchronization or replaying an unchanged production submission in the same session.


## Phase 2 operations

**Business setup** saves notes and completion per step. Link to the real workflow to enter opening stock, spool stock, receivables, and assets. Opening receivable collections increase recorded cash receipts without recognizing a new sale. Opening spool stock contributes to inventory valuation but does not record a new purchase cash outflow.

**Historical review** holds the source workbook separately in auditable staging. Import the extracted values JSON in a local environment with the following command.

```sh
node --experimental-strip-types scripts/stage-finance-workbook.ts /path/to/workbook-values.json
```

The original workbook and local extraction remain intact. Each source row is keyed by source, sheet and row. Approve records only after checking the original, its classification, and possible overlap with live or historical records. Approval requires a review note and a recorded amount. Month-only rows enter complete-month reports and keep their exact transaction date blank. Historical sales with no verified cost make the period's gross and net profit unavailable. Cash flow uses recorded tenders, paid expenses, stock purchases, refunds and opening-balance collections. The historical snapshot on the dashboard stays available as a source reference.

**Catalogue** offers bulk lifecycle changes and Quick Costing. Save plate weights and print minutes from the slicer, plus any actual multi-material allocation. The sale and pre-order APIs recheck eligibility. Quotes can keep price blank during the draft stage and link to a pre-order after acceptance. The order still requires verified costing. Production jobs plan a printer and materials and can be linked to an actual recorded successful or failed batch without deducting stock twice.

**Offline POS** can queue transactions on a device after the operator opens and loads POS while connected. Reopen the app online to recover a saved queue after a restart. In POS, select **Sync pending sales** after reconnecting. The original transaction ID is reused. A stock mismatch remains visible on the device until resolved and retried. Only acknowledged entries leave the queue. The app shell and private data still use network-only reads.

**Refunds and cancellations** record money that was returned outside Business Manager. To record an exchange, record the replacement sale and link its transaction ID from the original sale's adjustment. Item restocks and financial reversals are audited. For a paid pre-order, refund the full advance outside the app and record the refund before cancelling. Receipts and order confirmations are authenticated PDF downloads.

**Reporting** uses the same accounting rules for month reporting and dashboard date ranges. Known depreciation is reported as part of COGS. Historic rows and older snapshots may lack a depreciation breakdown. Break-even uses the observed gross margin and operating costs. Investment figures show accrued capital records and recorded cash flow with their respective bases.

**Backups** include the source review rows, workbook dashboard snapshot, opening balances, quotes and production jobs, and refund records. Run a recovery rehearsal with the matching private receipt objects before production migration.

## Isolated Cloudflare staging

Use a separate Worker hostname, Cloudflare Access application, D1 database, private R2 bucket, and Google workbook. Share only the staging workbook with the dedicated staging service account. Set `BUSINESS_STAGING_DOMAIN`, `BUSINESS_STAGING_D1_ID`, `BUSINESS_STAGING_ACCESS_TEAM_DOMAIN`, `BUSINESS_STAGING_ACCESS_AUD` and, when using receipts or scheduled backups, `BUSINESS_STAGING_BACKUPS_BUCKET`. Supply the staging role and service-account secrets through the Cloudflare secrets file outside the repository.

```sh
BUSINESS_ENABLE_SHEETS=1 npm run cloud:build -- --mode staging
```

After the staging resources and hostname are authorized and available, apply migrations to the staging ID and deploy with `--mode staging`. Verify administrator, editor and signed-out requests, a real Sheets sync and tested conflict, PWA installation, an offline replay, a refund and a full backup restore. The existing finance workbook is blocked as a live sync destination. [Cloudflare CLI mode configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/#select-a-mode)

## Cobraa3D Quick

Open `/quick` for phone-friendly pricing, catalogue and orders. Use **Full Business Manager** for administrative workflows and refunding a paid order. Quick writes to the same pre-order and payment register. An advance remains linked to the order, and a delivered, fully paid order can become a sale once the costing is verified. Migration 0021 adds exact order totals and retry protection to the existing order tables.

On the deployed HTTPS site, sign in before adding Quick to the home screen. The installed app can open its shell offline. Catalogue and customer records require a connection to load, and order and payment saves require a successful server response.
