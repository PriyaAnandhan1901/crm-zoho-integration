# CRM to Zoho Books integration

Pipedrive (CRM, free trial) and Zoho Books (India data centre, trial). A Closed Won deal becomes a customer, a sales order and milestone invoices in Zoho Books. Invoice, payment and overdue status flow back onto the deal.

- Live app: https://crm-zoho-integration-byfw.onrender.com (pages: `/deals`, `/collections`, `/log`). No login, demo data only.
- The free Render plan sleeps, so the first load takes about a minute.
- All data is made up.
- Built by hand with Node, Express and SQLite. No Zapier, Make, n8n, Zoho Flow or built-in connectors.

## Setup

1. `npm install`
2. Create `.env` (never commit it):
   ```
   ZOHO_CLIENT_ID=
   ZOHO_CLIENT_SECRET=
   ZOHO_REFRESH_TOKEN=
   ZOHO_ORG_ID=
   ZOHO_ACCOUNTS_URL=https://accounts.zoho.in
   ZOHO_API_URL=https://www.zohoapis.in/books/v3
   ZOHO_TAX_EXEMPTION_ID=
   PIPEDRIVE_API_TOKEN=
   PIPEDRIVE_DOMAIN=
   RECONCILE_MINUTES=60
   ```
   The Zoho region (`.in`) and the organisation ID are configuration, not code.
3. Zoho auth: create a Self Client in the Zoho API console (scope `ZohoBooks.fullaccess.all`), then run `node get-token.js` and paste the one-time code. The refresh token is saved to `.env`.
4. `node create-fields.js` creates the "Zoho ..." custom fields on Pipedrive deals.
5. `node server.js` starts the app (port 3000).
6. `node seed.js` creates 15 customers and 20 deals in different states.
7. `npx vitest run` runs the tests.
8. Register the webhook: `node register-webhook.js <your-url>/webhooks/pipedrive`.

## Architecture

```mermaid
flowchart LR
  PD["Pipedrive CRM"] -->|"deal Won webhook"| WH["POST /webhooks/pipedrive"]
  WH -->|"save event, answer 200 at once"| DB[("SQLite: events, sync_records, api_log, caches")]
  DB --> W["Background worker"]
  W -->|"read deal and products"| PD
  W -->|"customer, sales order, invoices"| ZB["Zoho Books"]
  W -->|"write Zoho fields"| PD
  R["Reconcile job (scheduled)"] -->|"read invoices and payments"| ZB
  R -->|"write only changed fields"| PD
  R --> DB
  UI["Pages: /deals, /collections, /log"] --> DB
```

The CRM never waits on Zoho: the webhook handler only stores the event and returns 200. A worker does the Zoho calls afterwards.

## Sequence: one deal from Closed Won to paid

```mermaid
sequenceDiagram
  participant P as Pipedrive
  participant S as Server
  participant W as Worker
  participant Z as Zoho Books
  P->>S: webhook, deal won
  S->>S: save event (unique id, duplicates ignored)
  S-->>P: 200
  W->>P: read deal and products
  W->>Z: find or create customer
  W->>Z: create sales order (reference HS-id-SO)
  W->>Z: create invoice 1 (reference HS-id-INV1)
  W->>P: write sales order id, invoice ids, status
  Note over Z: invoice sent, payment recorded in Zoho
  loop reconcile job
    S->>Z: read invoices and payments
    S->>P: write only fields whose value changed
  end
```

## How a sales order becomes invoices

- The sales order holds the whole contract: AED 120,000 plus 5% VAT = AED 126,000.
- Money is calculated in integer fils. The milestone split is 50% / 30% / 20%, so the invoices are 63,000 / 37,800 / 25,200. Any rounding remainder goes on the last invoice, so the invoices always add up exactly to the sales order total (tested).
- Every Zoho record carries the deal in its `reference_number`: `HS-<dealId>-SO` and `HS-<dealId>-INV<n>`. The deal stores the Zoho IDs, so the link works both ways.
- Each step is stored in `sync_records` (deal, step, Zoho id, status). Before creating something, the worker checks this table and, after a crash, looks in Zoho by reference. So every record is created exactly once.
- Products are mapped through an explicit table (`PRODUCT_MAP`). An unmapped product stops the sync with a visible error. It never guesses an item.
- Customers are found by email and by name. Zero matches creates one, one match is reused, and two or more different matches stop with `needs_human`.
- Permanent (4xx) errors stop and are shown on `/deals` with a Retry button. Temporary errors (429, 5xx, network, expired token) are retried with backoff.

## Field mapping

| CRM (Pipedrive) field | Zoho Books field | Owner | Direction |
|---|---|---|---|
| Deal id | `reference_number` on sales order and invoices (`HS-<id>-SO`, `HS-<id>-INV<n>`) | CRM | CRM to Zoho |
| Organisation name | Contact `contact_name` / `company_name` | CRM | CRM to Zoho |
| Person email | Contact person email | CRM | CRM to Zoho |
| Deal value (net, AED) | Sales order line rate (gross = net x 1.05) | CRM | CRM to Zoho |
| Deal currency (AED) | `currency_id` (AED) | CRM | CRM to Zoho |
| Deal product name | Item (via `PRODUCT_MAP`) | CRM name, Zoho item | CRM to Zoho |
| Zoho Sales Order ID | `salesorder_id` | Zoho | Zoho to CRM |
| Zoho Invoice IDs | `invoice_number` list | Zoho | Zoho to CRM |
| Zoho SO Total (AED) | Sales order total | Zoho | Zoho to CRM |
| Zoho % Invoiced | Sum of non-void invoice totals / sales order total | Zoho | Zoho to CRM |
| Zoho % Collected | (invoice total - balance) / sales order total | Zoho | Zoho to CRM |
| Zoho Invoiced Unpaid | Sum of invoice balances | Zoho | Zoho to CRM |
| Zoho Not Yet Invoiced | Sales order total - invoiced | Zoho | Zoho to CRM |
| Zoho Next Due Date | Earliest `due_date` of an open invoice | Zoho | Zoho to CRM |
| Zoho Overdue | Open invoice with `due_date` in the past | Zoho | Zoho to CRM |
| Zoho Sync Status | Integration state (synced, failed, reopened) | Integration | Zoho to CRM |
| Zoho Last Synced | Time of the last write | Integration | Zoho to CRM |

The integration writes only the "Zoho ..." fields it owns, and only when the value changed.

## Zoho Books API usage

Measured on seeded deal 7 (Closed Won to paid): 10 Zoho calls (customer 2 searches, sales order 1, invoices 2, mark sent 2, payment 1, reconcile 1) and 4 Pipedrive calls. A sync where nothing changed uses 2 calls (1 Zoho read, 1 Pipedrive read) and writes nothing. OAuth token refresh is separate: about one call per hour. See `/log` for every call per deal.

## Questions

**Zoho Books is unreachable for six hours on the last day of the month.**
The webhook still answers 200 and the event is saved, so the CRM is never affected. The Zoho client retries 429s, 5xx errors and network failures with backoff. When retries run out, the event is marked failed and shown on the deal with a Retry button. Nothing is created twice, because `sync_records` lets the run continue from the last finished step. Honest gaps: failed events are not re-queued automatically yet (that would be one line in the reconcile job), and the invoice date is the processing date. I would pass the original Closed Won date so the invoice lands in the correct month.

**The deal is reopened after the first invoice was sent.**
The deal is re-read from the CRM. If it is no longer won, the sync stops and the deal shows "Deal reopened - review needed". Invoices that were already sent are never voided or deleted automatically. A person decides. Raising later milestone invoices for a reopened deal should be blocked in the same way.

**The deal amount changes after the sales order exists but before the second invoice.**
Not automated in this version. The design: compare the deal value with the sales order total, flag "amount changed - review needed", never edit sent invoices, and let a person revise the sales order. Only invoices not yet raised would use the new amount.

**The CRM sends the same Closed Won event three times, out of order with an earlier stage change.**
The event id is built from object, id, action and timestamp, so the same event delivered again is ignored. The worker also re-reads the current deal from the CRM and acts on that state, so the arrival order does not matter. Even a repeat run creates nothing new, because of `sync_records`. Tested live: three sends, one processing.

**An invoice is voided in Zoho Books and re-issued under a new number.**
Matching uses the `reference_number`, not the invoice number. Voided invoices are excluded from the totals, and the re-issued invoice is counted when it carries the same reference.

**One payment is recorded against two invoices that belong to two different deals.**
Zoho splits a payment per invoice. Each deal's numbers come from its own invoice balances, so each deal only shows its own part and nothing is counted twice. A visible flag for split payments is not built.

**You reach the Zoho Books daily API limit in the afternoon. What does Finance see?**
Calls that hit the limit fail, and the deal shows "Sync Status: FAILED" with the reason and the Retry button. The pages and the CRM fields keep the last known values, and "Zoho Last Synced" shows how old they are. The next reconcile pass catches up. A banner on the pages saying "data may be stale" is not built.

## Known limitations

- The Zoho trial is an India organisation. It rejects a custom VAT tax rate on transactions ("Specified tax is not allowed"). So the VAT is included in the line rate (the description shows net plus VAT) and a tax exemption is set. In a UAE organisation I would send `tax_id`.
- Pipedrive rejected the webhook registration with a 400 on this account. The Closed Won event is therefore sent with `node test-webhook.js <dealId> <url>`, which posts the same payload to the live endpoint.
- Closed Won creates the customer, the sales order and invoice 1. Invoices 2 (go-live) and 3 (90 days after go-live) are created by the seed script. A real go-live date trigger is not built.
- Render free plan: the service sleeps, the disk resets on restart (demo data is restored from `demo-snapshot.sqlite`), and the reconcile job only runs while the service is awake.
- No login on the pages, because the data is made up.

## Tests

`npx vitest run` runs 8 tests: the milestone split (63,000 / 37,800 / 25,200, exact totals, odd amounts) and the customer matching decision (create, use, no false conflict, needs a person, never guesses).
