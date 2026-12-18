# Blanket Run — Winter Hacks Project Writeup

## 1. The Problem
During winter cold snaps and the festive season, local volunteer groups receive donated blankets and winter jackets at community drop-off spots and rush to deliver them to nearby shelters. Without a shared live tracker, two volunteers often drive to the same collection point for the same items, someone forgets to pick up a claimed batch for hours while shelves look empty, or random visitors edit another volunteer's pickup.

**Blanket Run** gives volunteer coordinators and first-time helpers one zero-login, mobile-friendly web board where anyone can spot the most urgent neighborhood run, lock items safely, and track every delivery from pickup to drop-off.

---

## 2. What We Built
- **Most Urgent Run Scoring (`GET /board`):** Automatically recommends the highest-impact same-area run using a transparent formula (`deliverable items × urgency weight`, with shelter urgency stored strictly as `High = 3`, `Medium = 2`, `Low = 1`) and lets volunteers pre-fill the claim form in one tap.
- **Area-Matched Board:** Filter by neighborhood (*North Station*, *Old Town*, *Riverside*) to compare **Collection Points** with **Nearby Shelters** (`High` / `Medium` / `Low` urgency badges and delivery progress bars).
- **Atomic Pickup Claims (`POST /claims`):** Volunteers enter their name, choose a collection point and shelter in the **same area** (enforced in the UI and on the server), and enter whole, non-negative quantities (not both zero).
- **Private Claim Codes & Public Initials:** On `POST /claims`, the server stores the volunteer's full name in DynamoDB and returns a 6-character private claim code to that volunteer only (storing only its SHA-256 `claimCodeHash`). `GET /board` strips `claimCodeHash` and full `volunteerName` via `toPublicClaim`, returning only initials (e.g. `M.R.`) publicly while the volunteer's own **My Pickups** card shows the full name saved locally on their device.
- **Full Pickup Lifecycle & 2-Hour Hold Expiry:**
  - `CLAIMED` cards show the live time left (`~2h left to collect`).
  - **Collected (`POST /claims/{id}/collect`):** Moves `CLAIMED → COLLECTED` (requires claim code; blocked if the 2-hour hold has expired).
  - **Delivered (`POST /claims/{id}/deliver`):** Moves `COLLECTED → DELIVERED` and increments shelter and city-wide delivered totals.
  - **Cancel (`POST /claims/{id}/cancel`):** Allowed **only** while `CLAIMED` (requires claim code); atomically returns blankets and jackets to the collection point and shelter.
  - **Automatic Expiry:** Every 5 minutes, EventBridge triggers a Lambda that expires `CLAIMED` pickups older than 2 hours (`CLAIMED → EXPIRED`) and restores stock + shelter need in one conditional DynamoDB transaction.
- **Organiser-Protected Creation Forms (`POST /points`, `POST /shelters`):** Organisers unlock **+ Organiser Tools** with a server-checked passkey (`x-organiser-code`) to add new collection point stock or shelter requests; demo seeding is restricted to a local AWS CLI script (`backend/scripts/seed.mjs`) with no public reset endpoint.
- **One-Tap WhatsApp Sharing:** Each shelter card and each of the volunteer's own pickup cards includes a mobile-friendly **Share on WhatsApp** link (`https://wa.me/?text=...` via `encodeURIComponent`) containing only public details (never the private claim code).
- **Quiet 30-Second Auto-Refresh:** The frontend polls `GET /board` every 30 seconds without showing a full-page spinner or resetting the claim form, pauses while the browser tab is hidden or a claim/status request is active, refreshes immediately when the tab returns to view, and drops stale out-of-order responses.

---

## 3. Where AWS Fits
Every component runs on serverless, pay-per-request AWS services (`nodejs24.x` Lambda runtime):
- **AWS Amplify Hosting:** Hosts the mobile-first React + Vite single-page app (`https://prod.d2onp7pksnac5f.amplifyapp.com`).
- **Amazon API Gateway (HTTP API):** Routes `GET /board`, `POST /claims`, `POST /claims/{id}/collect`, `POST /claims/{id}/deliver`, `POST /claims/{id}/cancel`, `POST /points`, and `POST /shelters`.
- **AWS Lambda (`nodejs24.x`):** Runs focused, stateless handlers for validation, area matching, scoring, organiser passkey verification (`timingSafeEqual`), code hashing, and scheduled expiry.
- **Amazon EventBridge:** Runs `ExpireClaimsFunction` on a `rate(5 minutes)` schedule to release stale `CLAIMED` holds older than 2 hours.
- **Amazon DynamoDB (`PAY_PER_REQUEST`):** Stores `PointsTable`, `SheltersTable`, and `ClaimsTable`.
  - **`TransactWriteCommand`** guarantees claiming, cancelling, delivering, and expiring each update all affected tables atomically.
  - **`ConditionExpression`** prevents race conditions when two volunteers claim the last items at once, blocks invalid transitions, and prevents concurrent expiry/collect conflicts.

---

## 4. Verification & Testing
- **Unit tests (`backend/tests/validation.test.mjs`, 6/6 passing):** Verified input validation for claims/points/shelters, case-insensitive claim code hashing, stripping of `claimCodeHash`, organiser code enforcement, and `pickMostUrgentRun` scoring.
- **Live concurrency & privacy test (`backend/scripts/test-concurrency.mjs`):** Confirmed `POST /seed` returns `404`, area mismatches return `400`, two simultaneous `POST /claims` requests return one `201 Created` and one `409 Conflict` with `0` stock left, `GET /board` includes `mostUrgentRun` and zero claim codes, `collect`/`deliver`/`cancel` enforce the claim code and status rules, and `POST /points` / `POST /shelters` enforce the organiser code (`403` vs `201`).
- **Live EventBridge expiry test (`backend/scripts/test-expiry.mjs`):** Backdated a real claim past 2 hours, verified `collect` returned `409`, invoked the live `ExpireClaimsFunction` Lambda twice, and confirmed `CLAIMED → EXPIRED` restored stock and shelter need exactly once (idempotent on the second run).

---

## 5. AI Tools Used
- **Antigravity (Google Deepmind AI Coding Assistant):** Used to plan the DynamoDB transactions and EventBridge expiry architecture, write the CloudFormation/SAM template, `nodejs24.x` Lambda handlers, React components, and automated unit, concurrency, and expiry test scripts, and run live browser verification. Every deployed endpoint, test suite, and UI flow was verified directly against the live AWS stack.
