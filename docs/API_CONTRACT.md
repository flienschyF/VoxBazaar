# VoxBazaar Frontend ↔ API Contract

## Unified checkout recovery addition

`POST /api/orders?recover=1` accepts the unchanged checkout body and `Idempotency-Key` header. It uses the same buyer/email scope, request fingerprint and advisory transaction lock as normal order creation. A matching existing order is replayed before a fresh quote is evaluated; **no matching order means no new order, payment attempt or stock reservation**. Successful responses keep `{ order, accessKey, payment }` and the existing status behavior.

Recovery without a key returns `400 CHECKOUT_RECOVERY_KEY_REQUIRED`. An unknown key or buyer scope returns `409 CHECKOUT_RECOVERY_NOT_FOUND`; a matching scoped key with different content returns `409 IDEMPOTENCY_KEY_REUSED`. Existing expiry, reconciliation, rate-limit and payment-configuration errors still apply. A missing key is never treated as permission to create an order in recovery mode.

The web exposes recovery when the fresh bag quote reports unavailable items. Buyers re-enter the original contact/address details; pickup-only buyers select that original address mode. Prices from an incomplete quote are hidden. No contact/address information or payment client secret is newly persisted. Recovery uses the same stored key and does not rotate it. Ordinary checkout continues to validate inventory before creating a new order.

`SECURE_CONTEXT_REQUIRED` is client-only: checkout submission, existing-order payment resume, Stripe.js loading and payment confirmation require HTTPS/localhost plus Web Crypto. This check precedes sensitive requests. Non-sensitive bag lifecycle identifiers use `localId`, including its HTTP LAN fallback; payment idempotency keys use `secureRandomUUID` only. Shared storage/Web Locks and the prior generation/retry guarantees remain required.

Expiry selection excludes both `reconciliationRequired` and `refundReconciliationRequired` rows. Database-team index proposals must account for both flags and the existing durable retry ordering; no migration or index is added by this change. See `CHECKOUT_UNIFIED_IMPLEMENTATION.md` for current evidence; earlier phase reports are historical.

The frontend never calls `fetch` or `localStorage` from UI components. Every screen calls `api.*` from `src/api/index.js`:

- `VITE_API_URL` set → `src/api/http.js` (real backend over HTTPS)
- `VITE_API_URL` empty → `src/api/local/index.js` (same functions, browser-persisted store; for development and design review only)

Both implementations must behave identically. When the backend changes a rule, change the local adapter in the same pull request.

## Conventions

| Topic | Rule |
| --- | --- |
| Money | Integer **cents** (`priceCents`, `totalCents`). Currency is always `USD`. The UI only formats. |
| Success body | `{ "data": … , "meta": { … } }`. List endpoints put `total` in `meta`. |
| Error body | `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [{ "field": "zip", "message": "…" }] } }` |
| Status codes | 401 unauthenticated · 403 wrong role · 404 not found · 409 conflict (stock, status flow) · 422 validation · 429 rate limit |
| Auth | `POST /api/auth/login` returns `{ user, accessToken }` and sets an **httpOnly refresh cookie**. Access token is kept in memory only. On 401 the client calls `POST /api/auth/refresh` once and retries. |
| CORS | Allow the frontend origin with `credentials: include`. |
| Roles | `buyer`, `seller`, `admin`. Seller endpoints are scoped to the caller's own shop server-side. |

## Endpoints

### Auth
| Method | Path | Body / notes |
| --- | --- | --- |
| POST | `/api/auth/register` | `{ fullName, email, password }` → `{ user, accessToken }` |
| POST | `/api/auth/login` | `{ email, password }` → `{ user, accessToken }` |
| POST | `/api/auth/refresh` | cookie → `{ accessToken }` |
| POST | `/api/auth/logout` | clears cookie |
| GET | `/api/auth/me` | → `user` `{ id, email, fullName, role, shopId }` |
| POST | `/api/auth/password-reset` | `{ email }` → always 200 (no account enumeration) |

### Catalog (public)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/categories` | with `productCount` |
| GET | `/api/products` | query: `q, category, state, tags (comma list: personalized, made-to-order, free-shipping, pickup, on-sale, vintage, in-stock), sort (newest, price-asc, price-desc), page, limit, minPriceCents, maxPriceCents` (optional integers 0–10000000, inclusive, compared with `fromPriceCents`; 422 `VALIDATION_ERROR` on a bad value or min > max). Only published products of approved shops. |
| GET | `/api/products/:slug` | → `{ product, shop, more, similar }` |
| GET | `/api/shops` | query: `state, founding, q` |
| GET | `/api/shops/:slug` | → `{ shop, products }`. Shop exposes **city and state only**, never a street address. |

### Checkout & orders
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/checkout/quote` | `{ items:[{productId, variant, personalization, quantity}], delivery:{[shopId]:'ship'\|'pickup'}, destination:{state, zip} }` → `{ shops:[{shopId, shop, items, delivery, pickupAvailable, flatRateCents, freeOverCents, processingDays, subtotalCents, shippingCents, taxCents, totalCents}], errors:[{productId, message}], itemsCents, shippingCents, taxCents, totalCents, taxEstimated, taxRegion }`. **The server is the only source of prices, shipping and tax.** |
| POST | `/api/orders` | `{ items, delivery, contact:{email, fullName, phone}, address:{line1, line2, city, state, zip} }` → `{ order, payment:{ clientSecret } }`. Creates one parent order + one **vendor order per shop**, a Stripe PaymentIntent, and reserves stock. Guests allowed. |
| GET | `/api/orders/:id` | buyer, guest with order token, or admin |
| GET | `/api/orders` | signed-in buyer's orders |

Order is marked paid by the **Stripe webhook** (`payment_intent.succeeded`), not by the browser. Vendor order statuses: `awaiting_shipment → shipped → delivered`, `preparing_pickup → ready_for_pickup → picked_up`, plus `cancelled`, `refunded`. `shipped` requires `carrier` + `tracking`.

### Messages
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/messages` | `{ shopId, productId?, body, email? }` (email required for guests) |
| GET | `/api/messages/threads` | buyer sees own threads; seller sees shop threads |
| POST | `/api/messages/threads/:id` | `{ body }` |

### Seller (role `seller`, own shop only)
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/seller/applications` | `{ shopName, category, city, state, fullName?, email?, password? }` creates a **pending** shop (US states only) and upgrades the user to seller |
| GET | `/api/seller/dashboard` | `{ shop, verification, payouts, stats, lowStock, recentOrders, unreadThreads }` |
| GET/PUT | `/api/seller/shop` | booth profile; slug unique and not reserved |
| GET/POST | `/api/seller/products` | list / create |
| GET/PUT/DELETE | `/api/seller/products/:id` | `{ title, category, description, materials, priceCents, salePriceCents, madeToOrder, stock, images[], videoUrl, variants:{name, options:[{label, priceCents?}]}, personalization:{label, maxLength, required}, processingDays:[min,max], weightOz, dimensions, status }` |
| GET | `/api/seller/orders` | vendor orders incl. `buyer`, `shipTo`, `platformFeeCents`, `payoutCents` |
| PATCH | `/api/seller/orders/:id` | `{ status?, carrier?, tracking? }` (409 on invalid transition) |
| GET/PUT | `/api/seller/shipping` | `{ flatRateCents, freeOverCents, pickup, processingDays }` |
| GET | `/api/seller/payouts` | `{ status, availableCents, pendingCents, feeRate, orders }` |
| POST | `/api/seller/payouts/onboarding` | → `{ url }` Stripe Connect Express onboarding link |
| GET/PUT | `/api/seller/verification` | INFORM Consumers Act details: `{ businessType, legalName, businessName, phone, addressLine1, city, state, zip, homeBased, agreement }`. Tax ID and bank details are collected by Stripe, never by VoxBazaar. |

### Admin (role `admin`; every write is written to the audit log)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/admin/stats` | GMV, fees, sellers, pending, live products, open reports, recent orders |
| GET | `/api/admin/sellers?status=` | includes owner, verification detail, payout status |
| PATCH | `/api/admin/sellers/:id` | `{ status: approved\|rejected\|suspended\|pending, reason }` (reason required to reject/suspend) |
| GET | `/api/admin/products?status=` | |
| PATCH | `/api/admin/products/:id` | `{ status: published\|removed, reason }` |
| GET | `/api/admin/orders` | |
| POST | `/api/admin/orders/:id/refunds` | `{ vendorOrderId, amountCents, reason }` (≤ refundable amount; Stripe refund) |
| GET | `/api/admin/reports` · PATCH `/api/admin/reports/:id` | `{ status: resolved\|dismissed, note }` |
| GET | `/api/admin/audit` | |

### Other
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/reports` | `{ targetType: product\|shop, targetId, reason, details }` |
| POST | `/api/media` | multipart `file` (JPG/PNG/WebP ≤ 10 MB, MP4/WebM ≤ 100 MB) → `{ url }` on object storage/CDN |

---

## v3 additions (implemented in `apps/api`)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/login`, `/register`, `/refresh`, `/logout` | Send `{ client: 'mobile' }` (and `refreshToken` for refresh/logout) to receive/use the refresh token in the body instead of a cookie |
| POST | `/api/auth/password-reset/confirm` | `{ token, password }` (token from the email, 1 hour) |
| GET | `/api/home` | `{ banner, featuredShops, featuredProducts, states }` managed in Admin → Settings |
| GET | `/api/products/:slug`, `/api/shops/:slug` | now also return `reviews`; products and shop summaries carry `ratingAvg`, `ratingCount`, `verified` |
| POST | `/api/reviews` | `{ vendorOrderId, productId, rating 1–5, body, key? }` verified purchase only, after delivered/picked up, once per item |
| GET | `/api/seller/reviews` · POST `/api/seller/reviews/:id/reply` | one public reply per review |
| — | Product `variants.options[].stock` | per-option stock; product `stock` is null when options carry stock |
| GET/PATCH | `/api/admin/reviews[/:id]` | `{ status: published\|removed }` |
| GET/PATCH | `/api/admin/users[/:id]` | `?q=&role=` · `{ status: active\|disabled, staffRole?: super_admin\|support\|moderator\|null }` |
| POST | `/api/admin/staff` | `{ email, fullName, staffRole, password }` add or promote staff |
| GET/POST/PATCH | `/api/admin/categories[/:slug]` | `{ name, image, position, active }` (food categories rejected) |
| GET | `/api/admin/finance?from=&to=` | GMV, fees, payable/pending payouts, refunds, by shop, by month |
| GET/PUT | `/api/admin/settings` | `{ platformFeeRate, foundingQuota, homeBanner, featuredShopIds, featuredProductIds, fallbackTaxRates }` |
| POST | `/api/webhooks/stripe` | Stripe events (signature verified) |

Order responses include `vendorOrders[].reviewedProductIds`. `POST /api/orders` returns `{ order, accessKey, payment: { mode: 'stripe', clientSecret } | { mode: 'none' } }`; guests open `/orders/:id?key=<accessKey>`.


## P0 authorization and privacy rules

Paths, request fields, response DTOs, and success/error envelopes remain unchanged.

- Order and purchase-review ownership uses the authenticated buyer ID or the existing order access key. Contact email is not proof of ownership. Account order lists contain only orders bound to that account's buyer ID; guest orders remain available through their access-key links.
- Staff access to another buyer's order requires `orders:read`, including through `GET /api/orders/:id`. Staff may still access their own purchases or an order for which they possess a valid access key.
- `GET /api/admin/stats` retains its existing fields. `recentOrders` is an empty array for staff without `orders:read`; authorized support and super admins keep the existing order DTOs.
- A guest `POST /api/messages` creates a fresh thread containing only the submitted message. Supplying the same email does not retrieve or append to an existing conversation.
- New signed-in conversations are bound to the authenticated user ID using server-only `buyerUserId` metadata on the first message in the existing JSON column. Clients cannot supply this binding; it is omitted from every message response. Buyer list/reply/reuse operations check that binding. Sellers retain access only to conversations in their own shop.
- Legacy or guest conversations without an authenticated buyer binding are not exposed or assigned to an account by email. The shop's seller can still read/reply. Secure guest-history recovery or legacy account linking needs a separately approved ownership-verification flow; this patch performs no backfill.
- Product-linked messages accept only published products belonging to the selected shop (404 otherwise).


## Payment configuration safety

`POST /api/orders` returns the existing `503 PAYMENTS_NOT_CONFIGURED` error envelope before any checkout side effects when Stripe configuration is missing or incomplete. Both the server secret and webhook signing secret are required. Quote endpoints remain available. A configured checkout keeps the existing `{ order, accessKey, payment: { mode: 'stripe', clientSecret } }` DTO and remains `requires_payment` until webhook confirmation.

The existing no-charge `payment: { mode: 'none' }` DTO is available only when the server explicitly enables `ALLOW_UNPAID_TEST_ORDERS=true`, `NODE_ENV` is `development` or `test`, and both Stripe values are empty. Requests cannot enable this mode. It is unavailable in staging/production.

## Checkout safety (additive)

- **Optional `Idempotency-Key` request header** on `POST /api/orders`: 32–128 letters, digits, `-` or `_` (send a new random UUID per checkout attempt and reuse it only for retries of that attempt). A retry with the same key and the same request content returns the original `{ order, accessKey, payment }` instead of a second order and stock hold. The key is scoped to the signed-in buyer, or to the guest email. Errors: `422` (invalid key, `details[0].field = "Idempotency-Key"`), `409 IDEMPOTENCY_KEY_REUSED` (same key, different content), `409 CHECKOUT_EXPIRED` (the reservation for that key has ended; start a new checkout with a new key). Requests without the header behave as before.
- **Rate limit:** `POST /api/orders` returns `429 RATE_LIMITED` in the standard error envelope when a client address or buyer exceeds the configured limit (defaults: 30 and 10 per 10 minutes).
- **Public input routes** also return `429 RATE_LIMITED` in the standard error envelope, with a `Retry-After` header (whole seconds; exposed to allowed CORS origins). Each request counts per client address and, when signed in, per account:

  | Route | Window | Per address | Per account |
  | --- | --- | --- | --- |
  | `POST /api/messages` | 10 min | 20 | 10 |
  | `POST /api/messages/threads/:id` | 10 min | 60 | 30 |
  | `POST /api/reports` | 1 hour | 20 | 10 |
  | `POST /api/media` | 10 min | 120 | 60 |
  | `POST /api/checkout/quote` | 10 min | 120 | 60 |
- **Reservation expiry:** an unpaid Stripe checkout holds stock for `CHECKOUT_RESERVATION_MINUTES` (default 60). An operator job then cancels the PaymentIntent at Stripe and releases the stock; the order's `payment.status` becomes `failed` and its shop orders `cancelled`, the same as a Stripe cancellation. A payment that succeeded or is still processing is never released. If Stripe definitively rejects the PaymentIntent request, checkout returns `502 PAYMENT_PROVIDER_ERROR` and releases the stock at once.
- **DTO:** unchanged. Server-only checkout fields (key hash, request fingerprint, reservation expiry, release reason) are never returned.

### Checkout reliability (Phase 1.6, additive)

- `POST /api/orders/:id/payment` resumes an **existing** order. JSON body: `{ "key": "<existing order access key>" }`; a signed-in buyer who owns the order may omit `key`. Other users, including staff without the order key, receive `403 FORBIDDEN`. The normal payment-safety configuration gate and checkout rate limits apply. Success is `200` with the same `{ data: { order, accessKey, payment } }` envelope as order creation; no order or stock hold is created.
- Original `POST /api/orders` request fields and its `201` response remain unchanged. Replays and resume share one payment recovery implementation. Open verified intents return the existing `{ mode: 'stripe', clientSecret }`. A provider intent in `processing`, `succeeded`, or `requires_capture` returns `{ mode: 'stripe', status: 'processing' }` without a confirmation secret while awaiting its signed webhook. An already paid Stripe order returns `{ mode: 'stripe' }` without a secret. The public order's payment status remains webhook-authoritative; a Stripe response alone does not mark an order paid.
- Unlinked-intent creation/replay is allowed only less than 23 hours after the order's original `created_at` (with at most one minute of future clock skew tolerated). Invalid, substantially future or older creation times require reconciliation. Checkout retries, resume, and expiry all apply this bound and never reset it. A linked intent can still be retrieved by its verified ID after that window.
- `409 PAYMENT_RECONCILIATION_REQUIRED` takes priority over paid/failed/expiry presentation. `409 CHECKOUT_EXPIRED` is reserved for a definitively ended checkout with confirmed inventory release. Provider identity/amount/currency/mode mismatches also require reconciliation; they do not permit another payment confirmation.
- Expiry workers persist a two-minute claim and retry scheduling in the existing `orders.payment` JSON. Retry backoff is 1/2/5/15 minutes; payments still processing are deferred 15 minutes. Candidates are ordered by last evaluation time (original creation time for unattempted rows), with stable creation/ID ties. Malformed reservation timestamps are quarantined for review instead of breaking the candidate query. Internal claim/scheduling fields are removed from public DTOs.
- Browser recovery uses the existing order ID/access-key URL and this resume endpoint. Payment client secrets are kept in memory. New checkout keys and explicit expiry restarts require writable shared localStorage and Web Locks. Session storage may recover an existing shared key when localStorage is unavailable, but may not originate a new key. `CHECKOUT_STORAGE_UNAVAILABLE` and `CHECKOUT_BROWSER_UNSUPPORTED` are client-only errors; no order POST is sent for those failures.

Seller order mutations return `409 PAYMENT_NOT_CONFIRMED` until the parent order has `payment.status: 'paid'`. This applies to fulfillment, tracking edits, cancellation, and repeated/no-op updates. The parent and vendor order are locked together before checking payment or changing state. Authorized paid-order responses and tracking/transition validation retain their existing contract.

Replaying a seller order status keeps the existing successful order DTO and does not create another transfer operation, cancellation refund, stock release or status notification. Completion inserts a durable transfer operation atomically with the transition; replays may resume only that existing operation through the guarded recovery path described below. Previously completed legacy orders are not automatically paid.


## Durable payment safety activation and behavior

- Stripe checkout, webhooks, real-payment fulfillment and recovery require server-only `PAYMENT_SAFETY_ENABLED=true` after separate migration/grant verification; otherwise the existing error envelope returns 503 `PAYMENT_SAFETY_DISABLED`. Clients cannot enable it. Explicit local no-charge test mode remains available under its existing restrictions; legacy no-charge records cannot enable production fulfillment.
- Webhook success remains `{ data: { received: true } }` with the existing 201 response. Only signed, correctly linked, amount/currency/environment-matching events can pay an order. Duplicate receipts do not repeat financial/database effects. A failed attempt does not cancel an order or restore stock. Late success after cancellation/release is held for reconciliation, not fulfillment.
- Seller completion atomically queues a transfer operation. Repeating a completed status may resume its existing operation safely; it never creates an operation for a legacy completed order. Successful seller DTOs are unchanged. Uncertain provider outcomes may return 502 `TRANSFER_REQUIRES_RECONCILIATION` while the committed fulfillment status and operation remain available for recovery.
- Transfer keys and provider receipts are internal and are not added to public order DTOs. Existing payment JSON may contain `reconciliationRequired`, `refundReconciliationRequired`, or `stockReleasedAt` safety flags.
- Refund attempts against an existing transfer operation are blocked with 409 `REFUND_REQUIRES_RECONCILIATION` until the transfer/reversal is reconciled. Uncertain or pending provider refunds are held, not falsely recorded as successful refunds. Full refund allocation, reversals and a durable refund journal remain outside the two-table scope.


## Seller shop status and payout onboarding

Paths, request fields and success DTOs are unchanged. Two error responses are added:

- Seller routes return 403 `SHOP_NOT_ACTIVE` when the shop's status does not allow the action. All `GET /api/seller/*` reads stay available to every status.

  | Action | approved | pending | rejected | suspended |
  | --- | --- | --- | --- | --- |
  | Create, edit or delete listings (`POST`/`PUT`/`DELETE /api/seller/products…`) | yes | yes (hidden until approval) | no | no |
  | Booth profile, shipping settings, verification (`PUT /api/seller/shop`, `/shipping`, `/verification`) | yes | yes | no | no |
  | Reply to reviews and buyer messages (`POST /api/seller/reviews/:id/reply`, `POST /api/messages/threads/:id`) | yes | yes | no | no |
  | Connect payouts (`POST /api/seller/payouts/onboarding`) | yes | yes | no | no |
  | Update orders (`PATCH /api/seller/orders/:id`, including cancellation) | yes | no | no | no |
  | Receive transfers | yes | no | no | no |

  A transfer already queued for a shop that is later suspended is held (not sent or failed) and resumes if the shop is approved again.
- `POST /api/seller/payouts/onboarding` follows the same configuration rule as checkout. With both Stripe secrets set, payment safety and Connect safety separately activated, and the Connect journal/grants verified, it returns `{ url }` as before. In explicit local no-charge test mode (`NODE_ENV` development/test, `ALLOW_UNPAID_TEST_ORDERS=true`, both Stripe values empty) it returns `{ url: null }` as before. Any other configuration returns 503 `PAYMENTS_NOT_CONFIGURED` (or `PAYMENT_SAFETY_DISABLED`) and never marks the payout account active.

## Refunds and seller cancellation

Paths, request fields and success DTOs are unchanged.

- A Stripe refund (admin `POST /api/admin/orders/:id/refunds`, or seller `PATCH /api/seller/orders/:id` with `status: 'cancelled'`) is reserved under the order lock, sent to Stripe with its own idempotency key while no database transaction is open, then recorded together with its status change: `refunded` / `partially_refunded` history for admin refunds; `cancelled` plus restored stock for a seller cancellation. A seller cancellation is therefore only committed once the refund is confirmed, and stock is restored exactly once.
- One refund per order is in flight at a time. While it is, refunds, fulfilment updates and transfer queueing for that order return 409 `REFUND_IN_PROGRESS`. Admin refunds still return 422 field errors for invalid input; a refundable amount that changed under the lock returns 409 `REFUND_CONFLICT`.
- An uncertain provider outcome returns the existing 502 `REFUND_REQUIRES_RECONCILIATION` and sets `refundReconciliationRequired`; the order is not cancelled and its stock stays reserved. A definitive provider rejection returns 502 `PAYMENT_PROVIDER_ERROR`, releases the reservation and leaves the order unchanged, so the request can be retried. `bun src/jobs/recover-refunds.ts --run` (operator command, like transfer recovery) settles uncertain refunds by looking them up at Stripe; it never sends a refund again.
- The in-flight refund record (idempotency key, staff actor, reason) is server-only and never appears in order responses.
- Test-mode orders (no card charge) refund and cancel in one transaction, without calling Stripe.

## Listing stock integrity

`PUT /api/seller/products/:id` **requires** `updatedAt`: the listing's `updatedAt` exactly as this API returned it when the client loaded the listing (ISO 8601 with milliseconds, for example `2026-11-03T10:00:00.123Z`).

- Missing, or in any other format: 422 `VALIDATION_ERROR` with `details: [{ field: 'updatedAt', … }]`, and nothing is written.
- The listing changed since it was loaded (a sale lowered its stock, or another save landed first): 409 `PRODUCT_CHANGED`, and nothing is written. Reload the listing and save again.
- The version is compared inside the same `UPDATE` that writes the listing, so a save can't slip in between the check and the write.
- A successful save returns the listing with its new `updatedAt`; send that value with the next save.
- A listing removed by VoxBazaar stays removed (409 `REMOVED`), including when the removal lands while the seller is editing.
- `POST /api/seller/products` (create) does not take `updatedAt`.

Clients: the web product editor sends it from `feature/ui-ux-redesign` 7c04ba0. The mobile app sends it because it saves the loaded listing with its changes applied. The pre-redesign web editor (`apps/web/src/seller/SellerPages.jsx`, still present on this backend branch) does not send it, and its edit saves now return 422.

## Server configuration safety

The API refuses to start with unsafe configuration. Only an explicit `NODE_ENV=development` or `NODE_ENV=test` is local; any other value, or none, is treated as deployed:

- `JWT_SECRET` is required when deployed (at least 32 random characters, not a placeholder). Local environments may use the built-in development secret.
- `CORS_ORIGINS` must list exact origins. `*` and `null` are rejected everywhere because the API allows credentials. Deployed origins must use HTTPS; with no value, no cross-origin caller is allowed.
- Deployed refresh cookies must be `Secure` (default `SameSite=None`). `SameSite=None` always requires `COOKIE_SECURE=true`. Invalid values are errors, not silent fallbacks.


## Connect onboarding safety (Phase 2 remediation, disabled by default)

`POST /api/seller/payouts/onboarding` remains seller-only and returns `201 { data: { url } }`.
The seller's authenticated shop determines the account; client-supplied account/shop IDs are ignored.

Real Stripe onboarding additionally requires `CONNECT_ONBOARDING_SAFETY_ENABLED=true`, a verified Test Mode bundle,
the reviewed Connect journal schema and exact restricted-role privileges. The default is **false**; a valid Stripe
configuration alone no longer enables Connect onboarding. Explicit local no-charge simulation still returns `{ url: null }`
under its existing restrictions. Clients cannot enable either mode.

| HTTP | Error code | Client action |
| --- | --- | --- |
| 503 | `CONNECT_ONBOARDING_SAFETY_DISABLED` | Activation is pending; do not loop retries. |
| 503 | `CONNECT_ONBOARDING_SCHEMA_REQUIRED` | Database readiness requires operator verification; no account request is sent. |
| 503 | `STRIPE_TEST_CONFIGURATION_REQUIRED` | Local configuration/request initialization was refused before provider dispatch. |
| 409 | `CONNECT_SETUP_IN_PROGRESS` | Another fenced attempt owns the lease; wait and retry the same endpoint. |
| 409 | `CONNECT_RETRY_LATER` | Durable backoff is active; wait before retrying. |
| 409 | `CONNECT_RECONCILIATION_REQUIRED` | Setup is unresolved or needs operator review. Never supply a new key or replacement account ID. |
| 429 | `CONNECT_RATE_LIMITED` | Wait at least one minute. Each API instance allows 30 authenticated seller/shop requests per minute. |
| 502 | `CONNECT_ACCOUNT_UNAVAILABLE` | Platform/account status could not be verified; retry later. |
| 502 | `CONNECT_LINK_UNAVAILABLE` | The returned account link failed validation; retry setup for the same bound account. |

The existing payment/authorization/provider error envelopes remain unchanged, including `PAYMENT_PROVIDER_ERROR`.
An uncertainty response does not mean an account was not created. Retrying first searches the attested platform for
immutable shop/operation metadata. A complete, timestamp-filtered search may permit replay only of the original frozen
parameters and identical stored key within 23 hours of the immutable first dispatch intent. No/incomplete/ambiguous evidence outside that
window requires operator reconciliation; a new operation/key is never an automatic fallback. A verified existing account
can still be adopted after the replay window. Provider retry prohibition and parameter-change requirements force review.

Post-claim local refusals return `409 CONNECT_RECONCILIATION_REQUIRED` and record the internal `not_sent` outcome; they do not expose transport diagnostics.

`not_sent` describes only the latest account-creation dispatch refusal; it does not erase earlier uncertain attempts.
Journal fields, keys, response hashes and provider error bodies are private and never added to this API's DTO.
Fresh single-use onboarding links always refer to the immutable established account. A declined link request does not
authorize another account creation. Multi-instance/global rate limits remain an activation dependency.
### Connect dispatch and manual review invariants

The claim timestamp is not the dispatch timestamp. An explicitly recorded never-dispatched operation may make its first account request using its original frozen parameters and key after a long preflight outage. Immediately before account POST, a committed restricted-role transaction records dispatch intent using the database clock. A crash after that boundary is uncertain even if fetch did not run. The 23-hour replay window never resets; absent or legacy telemetry cannot prove no dispatch. A review retry policy is sticky and requires separately owner-authorized recovery, including when the account is already bound. Ordinary retries cannot clear it.

## Event Bazaar (migrations 0015-0016)

Design: `docs/proposals/EVENT_BAZAAR.md`. Implemented in `apps/api/src/routes/events.ts`. This section covers the
routes that exist: organizers create and edit events, the public lists events, members apply for a booth, and
organizers decide applications and assign booths. Organizer onboarding (`/api/events/organizer-applications`) and the
Marketplace Admin event routes are described in the proposal and are not implemented yet.

All timestamps are ISO 8601 with an offset, and every event carries its own `timeZone`: a client shows the event's
local time and never silently re-renders it in the viewer's zone. v1 events are free, so no field here is a money field.

### Public

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/events` | Published events. `?when=now\|soon\|all` (default `all`), `?state=NC`, `?page=`, `?limit=` (max 48). `meta` carries `total`, `page`, `limit` |
| GET | `/api/events/:slug` | `{ event, tenants }`. `tenants`: `[{ boothCode, sellsDescription, shopSlug, shopName }]` |

An event listing item is `{ id, slug, name, description, startsAt, endsAt, timeZone, city, state, stateName, venueName, venueAddress, applicationsOpen, applicationsCloseAt, capacityBooths, boothCount, organizer: { publicName } }`.
`status` and `statusReason` are **not** public. A `draft`, unpublished (`published` → `draft`), `cancelled` or
`completed` event is absent from the listing and answers **404** by slug — never 403, which would confirm it exists.

`venueAddress` is only ever a public venue (a hall, park or community centre) that the organizer explicitly confirmed
is not a private home. A seller's home address is never stored or shown (rule 7); sellers remain city and state only.

### Member

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/events/:slug/applications` | `{ sellsDescription, shopId? }`. 409 `APPLICATIONS_CLOSED`, 409 `ALREADY_APPLIED`, 409 `APPLICATION_LIMIT`, 422 on a `shopId` the caller does not own |
| GET | `/api/events/my-applications` | The caller's own applications only, with `eventSlug`, `eventName`, `eventStartsAt`, `timeZone` (the event's own zone, the same field and format as `GET /api/events/:slug`) and `boothCode` |
| PATCH | `/api/events/my-applications/:id` | `{ status: "withdrawn" }` only; anything else is 422. Another member's id is **404** |

A member may hold one open (`pending` or `accepted`) application per event and make at most three attempts per event.

### Organizer (`/api/organizer/*`)

Scoped to the caller's own events server-side. A member who is not an approved organizer gets **403**; an event that
exists but belongs to another organizer gets **404**, so event ids cannot be probed across the tenant boundary.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/organizer/events` | Own events, any status, with `status`, `statusReason`, `publicVenueConfirmedAt` |
| POST | `/api/organizer/events` | `{ name, description, startsAt, endsAt, timeZone, city, state, venueName?, venueAddress?, publicVenueConfirmed?, capacityBooths?, applicationsCloseAt? }`. Created as `draft` |
| PUT | `/api/organizer/events/:id` | Same body. 409 `EVENT_NOT_EDITABLE` once `cancelled` or `completed` |
| PATCH | `/api/organizer/events/:id` | Either `{ status }` or `{ applicationsOpen, applicationsCloseAt? }` — exactly one of the two, or 422. 409 `INVALID_TRANSITION` |
| GET | `/api/organizer/events/:id/applications` | `?status=`. `applicantEmail` is present **only** on accepted applications |
| PATCH | `/api/organizer/events/:id/applications/:applicationId` | `{ status: "accepted" \| "rejected", reason? }`. 422 `REASON_REQUIRED` on reject, 409 `CAPACITY_REACHED` |
| GET | `/api/organizer/events/:id/booths` | Booths of that event |
| POST | `/api/organizer/events/:id/booths` | `{ boothCode, applicationId, sellsDescription? }`. 409 `BOOTH_TAKEN`, 409 `CAPACITY_REACHED`, 409 `INVALID_BOOTH` if the application is not accepted |
| PATCH | `/api/organizer/events/:id/booths/:boothId` | `{ status: "released" }` or `{ boothCode?, sellsDescription? }`. 409 `BOOTH_RELEASED` |

Validation on an event body: `endsAt` must be after `startsAt`, `state` must be a US state, `timeZone` must be an
IANA name (the database checks it against `pg_timezone_names`), `capacityBooths` is 1-10000, and
`applicationsCloseAt` must not be after `startsAt`. A `venueAddress` requires a `venueName` and
`publicVenueConfirmed: true`; **changing** the address requires confirming again, and the stored confirmation is
replaced and attributed to the acting user. Omitting the confirmation is 422 `PUBLIC_VENUE_CONFIRMATION_REQUIRED`.

### Error codes added by this area

| Code | Status | Meaning |
| --- | --- | --- |
| `APPLICATIONS_CLOSED` | 409 | The event is not published, or its application window is closed or past |
| `ALREADY_APPLIED` | 409 | The member already has a `pending` or `accepted` application for this event |
| `APPLICATION_LIMIT` | 409 | Three applications for this event have already been made |
| `APPLICATION_CLOSED` | 409 | The application is already `rejected`, `withdrawn` or `cancelled` |
| `APPLICATION_LOCKED` | 409 | An application can only be edited while `pending` |
| `CAPACITY_REACHED` | 409 | `capacityBooths` is set and all booths are taken |
| `INVALID_TRANSITION` | 409 | The status change is not allowed from the current status, for this role |
| `EVENT_NOT_EDITABLE` | 409 | The event is `cancelled` or `completed` |
| `EVENT_NOT_PUBLISHED` | 409 | The event must be `published` for this action |
| `EVENT_NOT_ENDED` | 409 | An event can only be `completed` after `endsAt` |
| `BOOTH_TAKEN` | 409 | The booth code is in use at this event, or the applicant already has a booth |
| `BOOTH_RELEASED` | 409 | The booth is already released |
| `SLUG_TAKEN` | 409 | An event with that web address exists |
| `SLUG_LOCKED` | 409 | A published event's web address does not change |
| `REASON_REQUIRED` | 422 | A reason is required to reject, cancel or unpublish |
| `PUBLIC_VENUE_CONFIRMATION_REQUIRED` | 422 | A venue address needs the public-venue confirmation |

A missing database grant (SQLSTATE 42501 with no `VBX_` code) and a busy database (`57014`, `55P03`) stay **503**:
they are deployment faults, never reported to the client as its own error.

### Event Bazaar invariants

The acting identity is taken **only** from the authenticated session. Each write runs in one transaction that sets
`vbx.actor` and `vbx.actor_type` transaction-locally (`set_config(..., true)`), so a pooled connection never carries
one request's actor into the next, and no field of a request body can influence it.

Status transitions are validated and recorded. Every status change of an event, an application or a booth is written
to its history table by a database trigger, with the actor and actor type of the transaction that caused it — the API
cannot write or skip a history row.

Booth capacity is a hard limit enforced inside the transaction. The database guards lock the event row (`FOR UPDATE`)
and then count accepted applications and assigned booths under that lock, so two simultaneous accepts for the last
booth cannot both succeed: one is refused with `CAPACITY_REACHED`. Cancelling an accepted application, or cancelling
the event, releases the affected booths in the same transaction.

Tenant isolation is server-side. An organizer's reads are scoped by their own organizer id, and an application or
booth is only addressable through the event that owns it, so a foreign id is indistinguishable from a missing one.
