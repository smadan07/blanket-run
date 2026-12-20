# Blanket Run — Winter Volunteer Dispatch

> **Winter Hacks Submission** · Turn donated winter blankets and jackets into fast, accurate shelter deliveries without double-claiming.

- **Live Web App (AWS Amplify):** https://prod.d2onp7pksnac5f.amplifyapp.com
- **Live API (Amazon API Gateway):** https://mv1b7kwv32.execute-api.us-east-1.amazonaws.com

---

## What It Does

Volunteer groups collecting winter coats and blankets often coordinate over messy group chats: two volunteers drive to the same drop-off point for the same 4 blankets, or nobody knows which neighborhood shelter urgently needs coats tonight.

**Blanket Run** solves this in one mobile-friendly screen:
1. **Pick a neighborhood (`areaName`)** to view local **Collection Points** (donated stock) and **Nearby Shelters** (remaining requests with `High` / `Medium` / `Low` urgency) side-by-side.
2. **Spot the "Most Urgent Run" & Cold-Wave Boost:** Highlighted at the top of the board using an explainable priority formula (`deliverable items × urgency weight × cold-wave multiplier`, where `High = 3`, `Medium = 2`, `Low = 1`, and forecast minimums `<= 4°C` apply `×1.5` or `<= 8°C` apply `×1.25`) with a one-tap **Pre-fill This Run** button and `"Cold alert tonight"` banner when triggered. Every 3 hours, EventBridge triggers `WeatherSyncFunction` to fetch keyless forecasts from Open-Meteo (`Asia/Kolkata`, keeping previous DynamoDB values on error).
3. **Claim a pickup** matched within the same area using whole, non-negative quantities (server-enforced).
4. **Lock stock atomically & receive a Private Claim Code** (returned once on `POST /claims`, stored as a SHA-256 hash in DynamoDB, and never exposed on `GET /board`).
5. **Track the delivery lifecycle & 2-hour hold timer:**
   - Every `CLAIMED` pickup displays the live time left (`~2h left to collect`).
   - `CLAIMED` → `COLLECTED` (`POST /claims/{id}/collect`, requires private claim code, blocked if expired)
   - `COLLECTED` → `DELIVERED` (`POST /claims/{id}/deliver`, requires private claim code and updates shelter delivery totals; optionally verifies a delivery photo proof via S3 `HeadObject` without ever blocking delivery)
   - **Optional Delivery Photo Proof:** After marking a pickup `COLLECTED`, volunteers can optionally capture/select a photo (**Add delivery photo**), resized client-side to JPEG under 1.5 MB and uploaded directly to a private Amazon S3 bucket via a 5-minute presigned `POST` (`POST /claims/{id}/photo-upload`). `GET /board` only exposes a boolean `hasProof` (`Photo proof added` badge); short-lived presigned `GET` URLs are restricted to `GET /claims/{id}/photo` with `x-organiser-code`, and objects auto-expire after 7 days.
   - `CLAIMED` → `CANCELLED` (`POST /claims/{id}/cancel`, allowed **only** while `CLAIMED`, requires private claim code, and atomically restores both collection point stock and shelter need)
   - **Auto-expiry:** Every 5 minutes, an Amazon EventBridge schedule invokes `ExpireClaimsFunction` to expire `CLAIMED` pickups older than 2 hours (`CLAIMED → EXPIRED`) and restore stock + shelter need in one conditional DynamoDB transaction.
   - **Stale-Need Verification:** Shelters track `lastConfirmedAt`. Every 5 minutes, `ExpireClaimsFunction` also backfills any legacy rows missing `lastConfirmedAt` and marks shelters unconfirmed for over 24 hours as `unverified: true` via a conditional DynamoDB update. Unverified shelters display `"Unverified, last confirmed X hours ago"` and are excluded from **Most Urgent Run** and new claims until an organiser runs **Reconfirm need** (`POST /shelters/{id}/reconfirm` with `x-organiser-code`); pickups already in progress remain unaffected.
6. **Organiser Tools (Protected):** Organisers can open **+ Organiser Tools** to add new collection point stock (`POST /points`) or shelter requests (`POST /shelters`) using a server-verified organiser passkey (`x-organiser-code`) and strict server validation.
7. **Share on WhatsApp & Optional Telegram Alerts:** Shelter request cards and your own pickup cards include a mobile-friendly **Share on WhatsApp** link (`https://wa.me/?text=...`) to rally nearby volunteers—without ever including your private claim code. Optionally, organisers can pass `TelegramBotToken` and `TelegramChatId` (`NoEcho: true`, empty by default) to send one-way group notifications (no webhooks, no new AWS services) when a `High`-urgency need is created, a claim expires and releases stock, or a delivery is confirmed—always initials-only, with no claim codes, fail-open error handling, and `alertedAt` deduplication.
8. **Quiet 30-Second Auto-Refresh:** The board refreshes silently every 30 seconds (pausing when the tab is hidden or while a claim/status update is running, and refreshing right away when you return to the tab) without resetting your form or scroll position, displaying `Updated X seconds ago` (or `Couldn't refresh, retrying` on failure).

---

## AWS Architecture

```text
React + Vite (AWS Amplify Hosting)
        │ HTTPS (JSON)
        ▼
Amazon API Gateway (HTTP API)
        │
        ▼
AWS Lambda (Node.js 24 — board, claim, collect, deliver, cancel, photo-upload, claim-photo, create-point, create-shelter)
        │                                       ▲                       │
        │ TransactWriteItems &                  │ Amazon EventBridge    │ Presigned POST/GET
        │ ConditionExpression                   │ (rate(5 minutes))     │ & HeadObject (proofs/)
        ▼                                       └── ExpireClaimsFunction▼
Amazon DynamoDB (PAY_PER_REQUEST)                               Amazon S3 (ProofsBucket)
  ├── PointsTable    (pointId, areaName, blanketsAvailable,       ├── Private, AES-256 encrypted
  │                   jacketsAvailable)                           ├── Strict Amplify + localhost POST CORS
  ├── SheltersTable  (shelterId, areaName, urgency [High|Medium|Low], └── 7-day lifecycle auto-delete
  │                   blanketsNeeded, jacketsNeeded, blanketsDelivered, jacketsDelivered)
  ├── ClaimsTable    (claimId, pointId, shelterId, areaName, status, hasProof, claimCodeHash, expiresAt)
  └── AreaWeatherTable (areaName, minTempC, multiplier, simulated, updatedAt — synced every 3h via Open-Meteo)
```

### How Double-Claiming & Stale Holds Are Prevented
- **`POST /claims`** runs a DynamoDB **`TransactWriteCommand`** across all three tables:
  1. Decrements `blanketsAvailable` and `jacketsAvailable` on `PointsTable` with `ConditionExpression`: `areaName = :area AND blanketsAvailable >= :b AND jacketsAvailable >= :j`.
  2. Decrements `blanketsNeeded` and `jacketsNeeded` on `SheltersTable` with `ConditionExpression`: `areaName = :area AND blanketsNeeded >= :b AND jacketsNeeded >= :j`.
  3. Inserts the new item into `ClaimsTable` with `ConditionExpression: attribute_not_exists(claimId)` and a 2-hour `expiresAt` timestamp.
- If two volunteers click **Claim** at the exact same moment for the last items, DynamoDB commits **one (`201 Created`)** and cancels the second (`TransactionCanceledException` → **`409 Conflict`**). The frontend immediately refreshes live stock.
- **`collect`**, **`deliver`**, **`cancel`**, and **`expire-claims`** all enforce `#status = :expectedStatus` (plus `claimCodeHash = :codeHash` for volunteer actions) inside DynamoDB conditional expressions/transactions so double-taps, expired claims, or concurrent sweeps cannot corrupt stock.

---

## Code Walkthrough (Easy to Explain)

### Backend (`backend/`)
- `template.yaml` — AWS SAM / CloudFormation template (`nodejs24.x` runtime) defining HTTP API Gateway (with route throttling), 4 DynamoDB tables, a private AES-256 encrypted `ProofsBucket` (7-day lifecycle, Amplify + localhost POST CORS), HTTP Lambda functions with least-privilege IAM, `NoEcho: true` parameters (`OrganiserCode`, `TelegramBotToken`, `TelegramChatId`), and EventBridge scheduled functions (`ExpireClaimsFunction`, `WeatherSyncFunction`).
- `src/lib/telegram.mjs` — Optional one-way Telegram Bot API sender (`sendTelegram`) and `alertedAt` DynamoDB conditional deduplicator (`sendAlertOnce`) with a 3.5s timeout, zero retries, fail-open error catching, and token/message-free status logging.
- `src/lib/db.mjs` — DynamoDB `DynamoDBDocumentClient`, 6-character unambiguous `generateClaimCode()`, SHA-256 `hashClaimCode()`, `toVolunteerInitials()` (Unicode-safe initials like `"M.R."`), and `toPublicClaim()` (strips `claimCodeHash`, full `volunteerName`, and internal proof keys, exposing only `volunteerInitials` and boolean `hasProof`).
- `src/lib/proofs.mjs` — Shared helpers for `proofs/<claimId>.jpg` keys, JPEG/1.5 MB `HeadObject` verification, and safe non-throwing `checkProofExists()`.
- `src/lib/validation.mjs` — Server validation for claims, private claim codes, collection point stock, shelter requests (`High` / `Medium` / `Low` urgency, whole non-negative integers, not both zero), and `normalizeAreaName()` (trims, collapses spaces, reuses existing area casing, enforces 2–40 characters).
- `src/lib/areas.mjs` — Scans existing `areaName` values across `PointsTable` and `SheltersTable` so `create-point` and `create-shelter` normalize new area names case-insensitively against live board areas.
- `src/lib/scoring.mjs` — Simple, deterministic scoring (`matchedItems × urgencyWeight × coldMultiplier`, `High=3, Medium=2, Low=1`) returning `mostUrgentRun` for the board.
- `src/lib/weather.mjs` — Approximate area centre coordinates lookup (no personal data), Open-Meteo forecast client (`Asia/Kolkata`, 4.5s timeout), and `mapTempToColdBoost()` (`<=4°C → ×1.5`, `<=8°C → ×1.25`, else `×1.0`).
- `src/handlers/sync-weather.mjs` — EventBridge-triggered Lambda (`rate(3 hours)`) updating `AreaWeatherTable` and preserving existing records if Open-Meteo errors.
- `scripts/demo-cold-wave.mjs` — Local-only demo override script (`npm run demo:cold` / `--reset`) marking simulated cold alerts cleanly as `simulated: true`.
- `src/lib/http.mjs` — JSON response helpers, safe body parsing, and constant-time (`crypto.timingSafeEqual`) `verifyOrganiserCode()` check.
- `src/handlers/board.mjs` — `GET /board` (optional `?area=`). Uses `toPublicClaim` so neither `claimCodeHash` nor full `volunteerName` ever leaves the server (only initials like `M.R.`), and attaches `mostUrgentRun`.
- `src/handlers/claim.mjs` — `POST /claims`. Verifies same-area match on the server, runs the 3-table `TransactWriteCommand`, sets 2-hour `expiresAt`, and returns `{ claim, claimCode }` only to the creator.
- `src/handlers/collect.mjs` — `POST /claims/{id}/collect`. Atomically transitions `CLAIMED -> COLLECTED` if `claimCodeHash` matches and `expiresAt` has not passed.
- `src/handlers/deliver.mjs` — `POST /claims/{id}/deliver`. Runs a 2-table `TransactWriteCommand` (`COLLECTED -> DELIVERED` and increments shelter delivered counts). When `photoUploaded: true`, checks S3 `HeadObject` before recording `hasProof: true`; missing/failed proofs still allow delivery with `hasProof: false`.
- `src/handlers/photo-upload.mjs` — `POST /claims/{id}/photo-upload`. Verifies the claim code and `COLLECTED` status before signing a 5-minute JPEG-only presigned S3 `POST` (`1..1,500,000` bytes, `proofs/<claimId>.jpg`).
- `src/handlers/claim-photo.mjs` — `GET /claims/{id}/photo`. Organiser-code-protected route returning a 2-minute presigned S3 `GET` URL (or `404 "Photo expired"` if the 7-day object has expired).
- `src/handlers/cancel.mjs` — `POST /claims/{id}/cancel`. Runs a 3-table `TransactWriteCommand` (`CLAIMED -> CANCELLED` and restores point stock + shelter need). Enforces cancel-only-while-`CLAIMED`.
- `src/handlers/create-point.mjs`, `src/handlers/create-shelter.mjs`, & `src/handlers/reconfirm-shelter.mjs` — Organiser-code-protected `POST /points`, `POST /shelters`, and `POST /shelters/{id}/reconfirm` endpoints (with server-side area normalization and `lastConfirmedAt` updates).
- `src/handlers/expire-claims.mjs` — EventBridge-triggered Lambda running every 5 minutes to atomically expire uncollected `CLAIMED` runs older than 2 hours and mark shelter needs unconfirmed for >24 hours as `unverified` (backfilling missing `lastConfirmedAt` safely).
- `scripts/seed.mjs` — Local-only AWS CLI seed script (no public `/seed` route exists).

### Frontend (`frontend/`)
- `src/api.js` — Fetch wrapper for `GET /board`, `POST /claims`, transitions, and organiser creation routes.
- `src/App.jsx` — Area filter pills, **Most Urgent Run** highlight card, Collection Points & Nearby Shelters cards (with urgency badges and fulfillment progress bars), area-matched Claim form with integer steppers, `My Pickups` / `All Runs` tabs, and quiet 30-second auto-refresh with `visibilitychange` pause/resume and stale-response protection.
- `src/components/PickupCard.jsx` — Displays status badge, `"Photo proof added"` badge when proof exists, volunteer name (full locally-saved name on your own **My Pickups** cards, public initials on **All Runs**), live countdown timer while `CLAIMED`, 3-step journey tracker (`Claimed -> Collected -> Delivered`), optional non-blocking **Add delivery photo** picker once `COLLECTED`, private claim code copy button (or manual code input on another device), and valid action buttons per state.
- `src/utils/image.js` — Client-side `<canvas>` resizing and JPEG compression keeping delivery photos under 1.5 MB.
- `src/components/OrganiserPanel.jsx` — Collapsible organiser-code-protected forms to create collection point stock and shelter needs, with an existing-area dropdown plus `"Add new area..."` input and client-side area normalization.
- `src/utils/area.js` — Area name normalization helper (`trim`, collapse repeated spaces, case-insensitive reuse of existing areas).
- `src/utils/whatsapp.js` — Builds `https://wa.me/?text=...` share links for shelter requests and the user's own pickup cards (never exposing private claim codes).
- `src/styles.css` — Mobile-first winter/festive theme (evergreen pine, snow cream, cranberry, and cedar teal).

---

## Running Tests, Seeding & Deploying

### 1. Unit Tests (Backend & Frontend Helpers)
```powershell
cd backend
npm install
npm test

cd ..\frontend
npm test
```

### 2. Local Seed Script, Concurrency Test & Expiry Test
```powershell
cd backend
npm run seed
npm run test:live
npm run test:expiry
npm run test:photo
npm run test:stale
npm run demo:race
npm run demo:cold
```
*(Pass `$env:ORGANISER_CODE="<your-organiser-code>"` in your shell environment to also run the authenticated `POST /points`, `POST /shelters`, and `GET /claims/{id}/photo` assertions.)*

### 3. Deploy Backend (AWS CLI)
```powershell
cd backend
aws cloudformation package --template-file template.yaml --s3-bucket <your-deploy-bucket> --output-template-file packaged.yaml
aws cloudformation deploy --template-file packaged.yaml --stack-name blanket-run-api --capabilities CAPABILITY_IAM --parameter-overrides OrganiserCode=<your-organiser-code>
```
*(Optional: add `TelegramBotToken=<bot-token> TelegramChatId=<chat-id>` to `--parameter-overrides` to enable one-way Telegram group alerts. Leave both empty to disable alerts.)*

### 4. Build Frontend Locally
Copy `frontend/.env.example` to `frontend/.env`, set `VITE_API_URL` to your `ApiBaseUrl` stack output, and run:
```powershell
cd frontend
npm install
npm run build
```
