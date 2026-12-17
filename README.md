# Blanket Run — Winter Volunteer Dispatch

> **Winter Hacks Submission** · Turn donated winter blankets and jackets into fast, accurate shelter deliveries without double-claiming.

- **Live Web App (AWS Amplify):** https://prod.d2onp7pksnac5f.amplifyapp.com
- **Live API (Amazon API Gateway):** https://mv1b7kwv32.execute-api.us-east-1.amazonaws.com

---

## What It Does

Volunteer groups collecting winter coats and blankets often coordinate over messy group chats: two volunteers drive to the same drop-off point for the same 4 blankets, or nobody knows which neighborhood shelter still needs jackets tonight.

**Blanket Run** solves this in one mobile-friendly screen:
1. **Pick a neighborhood (`areaName`)** to view local **Collection Points** (donated stock) and **Nearby Shelters** (remaining requests) side-by-side.
2. **Claim a pickup** matched within the same area using whole, non-negative quantities (server-enforced).
3. **Lock stock atomically & receive a Private Claim Code** (returned once on `POST /claims`, stored as a SHA-256 hash in DynamoDB, and never exposed on `GET /board`).
4. **Track the delivery lifecycle:**
   - `CLAIMED` → `COLLECTED` (`POST /claims/{id}/collect`, requires private claim code)
   - `COLLECTED` → `DELIVERED` (`POST /claims/{id}/deliver`, requires private claim code and updates shelter delivery totals)
   - `CLAIMED` → `CANCELLED` (`POST /claims/{id}/cancel`, allowed **only** while `CLAIMED`, requires private claim code, and atomically restores both collection point stock and shelter need)

---

## AWS Architecture

```text
React + Vite (AWS Amplify Hosting)
        │ HTTPS (JSON)
        ▼
Amazon API Gateway (HTTP API)
        │
        ▼
AWS Lambda (Node.js 20 — board, claim, collect, deliver, cancel)
        │ TransactWriteItems & ConditionExpression
        ▼
Amazon DynamoDB (PAY_PER_REQUEST)
  ├── PointsTable    (pointId, areaName, blanketsAvailable, jacketsAvailable)
  ├── SheltersTable  (shelterId, areaName, blanketsNeeded, jacketsNeeded, blanketsDelivered, jacketsDelivered)
  └── ClaimsTable    (claimId, pointId, shelterId, areaName, status, claimCodeHash)
```

### How Double-Claiming Is Prevented
- **`POST /claims`** runs a DynamoDB **`TransactWriteCommand`** across all three tables:
  1. Decrements `blanketsAvailable` and `jacketsAvailable` on `PointsTable` with `ConditionExpression`: `areaName = :area AND blanketsAvailable >= :b AND jacketsAvailable >= :j`.
  2. Decrements `blanketsNeeded` and `jacketsNeeded` on `SheltersTable` with `ConditionExpression`: `areaName = :area AND blanketsNeeded >= :b AND jacketsNeeded >= :j`.
  3. Inserts the new item into `ClaimsTable` with `ConditionExpression: attribute_not_exists(claimId)`.
- If two volunteers click **Claim** at the exact same moment for the last items, DynamoDB commits **one (`201 Created`)** and cancels the second (`TransactionCanceledException` → **`409 Conflict`**). The frontend immediately refreshes live stock.
- **`collect`**, **`deliver`**, and **`cancel`** all enforce `#status = :expectedStatus AND claimCodeHash = :codeHash` inside DynamoDB conditional expressions/transactions so double-taps or unauthorized callers cannot corrupt state.

---

## Code Walkthrough (Easy to Explain)

### Backend (`backend/`)
- `template.yaml` — AWS SAM / CloudFormation template defining the HTTP API Gateway, 3 DynamoDB tables, and 5 Lambda functions with least-privilege DynamoDB policies.
- `src/lib/db.mjs` — DynamoDB `DynamoDBDocumentClient` setup, 6-character unambiguous `generateClaimCode()`, SHA-256 `hashClaimCode()`, and `toPublicClaim()` (strips `claimCodeHash` before returning any claim).
- `src/lib/validation.mjs` — Validates whole non-negative integers (`blankets + jackets > 0`), volunteer name length, and claim code presence.
- `src/lib/http.mjs` — Standard JSON response and safe request-body parser.
- `src/handlers/board.mjs` — `GET /board` (optional `?area=`). Uses a DynamoDB `ProjectionExpression` so `claimCodeHash` is never even read on board queries.
- `src/handlers/claim.mjs` — `POST /claims`. Verifies `point.areaName === shelter.areaName` on the server, runs the 3-table `TransactWriteCommand`, and returns `{ claim, claimCode }` only to the creator.
- `src/handlers/collect.mjs` — `POST /claims/{id}/collect`. Atomically transitions `CLAIMED -> COLLECTED` if `claimCodeHash` matches.
- `src/handlers/deliver.mjs` — `POST /claims/{id}/deliver`. Runs a 2-table `TransactWriteCommand` (`COLLECTED -> DELIVERED` and increments shelter delivered counts).
- `src/handlers/cancel.mjs` — `POST /claims/{id}/cancel`. Runs a 3-table `TransactWriteCommand` (`CLAIMED -> CANCELLED` and restores point stock + shelter need). Enforces cancel-only-while-`CLAIMED`.
- `scripts/seed.mjs` — Local-only AWS CLI seed script that resolves table names from CloudFormation and loads/resets fictional winter demo locations across *North Station*, *Old Town*, and *Riverside* (never exposed as a public HTTP route).

### Frontend (`frontend/`)
- `src/api.js` — Fetch wrapper for the API Gateway endpoints using `VITE_API_URL`.
- `src/App.jsx` — Area filter pills, Collection Points & Nearby Shelters cards (with fulfillment progress bars), area-matched Claim form with integer steppers, and `My Pickups` / `All Runs` tabs (storing only the current user's claim codes in `localStorage`).
- `src/components/PickupCard.jsx` — Displays status badge, 3-step journey tracker (`Claimed -> Collected -> Delivered`), private claim code copy button (or manual code input on another device), and valid action buttons per state.
- `src/styles.css` — Mobile-first winter/festive theme (evergreen pine, snow cream, cranberry, and cedar teal).

---

## Running Tests & Deploying

### 1. Backend Unit Tests
```powershell
cd backend
npm install
npm test
```

### 2. Local Seed Script & Live Two-Claims-At-Once Concurrency Test
```powershell
cd backend
npm run seed
npm run test:live
```
This fires two simultaneous `POST /claims` requests via `Promise.all` for the last 4 blankets at *Snowbell Roasters Depot*, verifying:
- One succeeds (`201`) and one gets rejected (`409 Conflict`).
- Stock stops at `0` (never negative).
- `GET /board` never exposes `claimCode` or `claimCodeHash`.
- `collect`, `deliver`, and `cancel` enforce the private claim code and status rules.

### 3. Deploy Backend (AWS CLI)
```powershell
cd backend
aws cloudformation package --template-file template.yaml --s3-bucket <your-deploy-bucket> --output-template-file packaged.yaml
aws cloudformation deploy --template-file packaged.yaml --stack-name blanket-run-api --capabilities CAPABILITY_IAM
```

### 4. Build Frontend Locally
Copy `frontend/.env.example` to `frontend/.env`, set `VITE_API_URL` to your `ApiBaseUrl` stack output, and run:
```powershell
cd frontend
npm install
npm run build
```
