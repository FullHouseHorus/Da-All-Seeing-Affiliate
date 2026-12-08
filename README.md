# Da-All-Seeing-Affiliate

**Affiliate link tracking, commission management, and manual Cash App payouts.**

A TypeScript/Express/MongoDB affiliate platform: trackable short links, click and conversion tracking, commission records, referral bonuses, and a sale webhook that turns completed sales into commissions. Social auto-posting runs on a scheduler.

> **Honest limits — read before you deploy.** Payouts are MANUAL Cash App only. There is no API that pushes money to a $cashtag, and this repo no longer pretends otherwise: the old Stripe/Square/Apple Pay payout code was deleted Nov 30, 2026 after it was found to mark commissions "paid" with no money moved. A payout works like the Moonlight Mart store does — a human sends the money in the Cash App app, then confirms it here with the Cash App receipt id. Nothing is marked "paid" until that confirmation. There is no automated payout, no instant processing, and no merchant or affiliate on the other side yet — this is plumbing, not income.

---

## Features

- **Commission Tracking**: commission record created on every completed sale (default 10%)
- **Referral Bonuses**: $5 per successful referral
- **Affiliate Link Management**: trackable short links, click tracking, conversion stats
- **Sale webhook**: `POST /api/webhooks/sale` turns a completed sale into a commission (idempotent on order id)
- **Manual Cash App payouts**: request → send in Cash App → confirm with receipt id
- **Social scheduler**: hourly check for scheduled posts (Facebook/Instagram Graph API — needs real tokens and business accounts; untested)

---

## Installation

### Prerequisites
- Node.js 18+
- MongoDB 4.4+ (local or Atlas)

### Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/FullHouseHorus/Da-All-Seeing-Affiliate.git
   cd Da-All-Seeing-Affiliate
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```

4. **Update `.env`** — `MONGODB_URI`, `JWT_SECRET`, and `SALE_WEBHOOK_SECRET` (a long random value; the sale webhook refuses to run without it).

5. **Build TypeScript**
   ```bash
   npm run build
   ```

6. **Start the server**
   ```bash
   npm start
   ```

Server runs on `http://localhost:3000`. `GET /health` returns `{ status: "ok" }`.

Run the tests with `npm test`.

---

## How a sale becomes a payout

1. A buyer clicks an affiliate short link (`/go/:shortCode`) — the click is counted.
2. The seller's checkout POSTs to the sale webhook when the order completes:
   ```bash
   POST /api/webhooks/sale
   x-webhook-secret: <SALE_WEBHOOK_SECRET>
   Content-Type: application/json

   { "shortCode": "ABC12345", "saleAmount": 100, "orderId": "order-123" }
   ```
   A commission is created in `pending` status (10% by default). Sending the same `orderId` again returns the original commission — no duplicates.
3. The affiliate requests a payout:
   ```bash
   POST /api/commissions/payout
   Authorization: Bearer <token>
   Content-Type: application/json

   { "amount": 10.00 }
   ```
   Pending commissions are approved and the response tells the payer exactly what to send in Cash App (`$amount` to `$cashtag`). **Nothing is marked paid.**
4. A human sends the money in the Cash App app, then confirms it:
   ```bash
   POST /api/commissions/payout/confirm
   Authorization: Bearer <token>
   Content-Type: application/json

   { "commissionIds": ["..."], "transactionId": "<Cash App receipt id>" }
   ```
   Only then do those commissions flip to `paid`, with the receipt id stored on each. A confirmation with no receipt id, or for commissions that were never approved, marks nothing paid.
5. Look a payout up by its receipt id: `GET /api/commissions/payout/:transactionId`.

---

## API Documentation

### Authentication

#### Register
```bash
POST /api/auth/register
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "securepassword123",
  "username": "affiliate_user",
  "referralCode": "REFER123"
}
```

#### Login
```bash
POST /api/auth/login
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "securepassword123"
}
```

#### Get Profile
```bash
GET /api/auth/profile
Authorization: Bearer <token>
```

### Affiliate Links

#### Create Affiliate Link
```bash
POST /api/links/create
Authorization: Bearer <token>
Content-Type: application/json

{
  "originalUrl": "https://example.com/product?id=123",
  "commissionRate": 0.15
}
```

#### Get Your Affiliate Links
```bash
GET /api/links
Authorization: Bearer <token>
```

#### Get Link Statistics
```bash
GET /api/links/:linkId/stats
Authorization: Bearer <token>
```

#### Get Performance Summary
```bash
GET /api/links/stats/performance
Authorization: Bearer <token>
```

### Earnings & Payouts

#### Get Earnings Summary
```bash
GET /api/commissions/earnings
Authorization: Bearer <token>
```

#### Get Commission History
```bash
GET /api/commissions/history?limit=50&offset=0
Authorization: Bearer <token>
```

#### Get Pending Payments
```bash
GET /api/commissions/pending
Authorization: Bearer <token>
```

#### Request Payout (manual Cash App)
```bash
POST /api/commissions/payout
Authorization: Bearer <token>
Content-Type: application/json

{ "amount": 10.00 }
```
Response: payout instructions — amount, `$cashtag`, commission ids, and `status: "awaiting_manual_payment"`. Nothing is paid yet.

#### Confirm Payout
```bash
POST /api/commissions/payout/confirm
Authorization: Bearer <token>
Content-Type: application/json

{ "commissionIds": ["..."], "transactionId": "<Cash App receipt id>" }
```

#### Check Payout Status
```bash
GET /api/commissions/payout/:transactionId
Authorization: Bearer <token>
```

---

## Security

- JWT authentication, password hashing with bcryptjs
- Sale webhook requires a shared secret (`SALE_WEBHOOK_SECRET`); without it the endpoint answers 503
- Payout confirmation requires the Cash App receipt id and only touches approved commissions for that user
- Environment variable protection, CORS enabled, input validation, error handling
- No payment credentials are stored or used anywhere in this codebase

---

## Database Models

### User
- Email, password, username
- Referral code & referred by
- Cash App tag

### AffiliateLink
- Original URL & short code
- Click & conversion tracking
- Revenue & commission rate

### Commission
- Amount & status (`pending` → `approved` → `paid`)
- Cash App transaction id once paid
- External order id (idempotent webhook delivery)

### Referral
- Referrer & referred user
- Bonus amount
- Status tracking

---

## Deployment

### Vercel (serverless)

The API runs on Vercel as a single serverless function. `api/index.ts`
wraps the Express app from `src/index.ts`, and `vercel.json` rewrites
every route to it. Pushes to `main` auto-deploy (the three Vercel
projects watch this branch).

Set these in the Vercel project — Settings → Environment Variables —
for Production (and Preview if you test there):
- `MONGODB_URI` — Atlas connection string (required; without it every
  database route answers 503 and only `/health` works).
- `JWT_SECRET` — long random value.
- `SALE_WEBHOOK_SECRET` — long random value; the sale webhook refuses
  to run without it.
- `NODE_ENV=production` (optional; defaults are fine).

One honest limit: the hourly social-media scheduler does not run on
Vercel — serverless functions are ephemeral, and node-schedule needs a
persistent process. That feature is untested and needs real
Facebook/Instagram tokens anyway. Everything else — links, commissions,
the sale webhook, manual Cash App payouts — works exactly as on a Node
host. If the scheduler is ever wanted for real, move the API to a Node
host (below) or trigger the posting check from a Vercel Cron hitting an
HTTP endpoint.

### Node host (Render / Railway / VPS)

Needs a Node host and MongoDB (local or Atlas). Set `NODE_ENV=production`,
`MONGODB_URI`, `JWT_SECRET`, and `SALE_WEBHOOK_SECRET` in the environment,
then `npm ci && npm run build && npm start`. This is the only path where
the hourly social scheduler actually runs. There is no one-click deploy
configured.

---

## License

MIT License - see LICENSE file for details
