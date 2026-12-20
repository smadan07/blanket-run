# Blanket Run — Winter Hacks Project Writeup

## 1. The Problem
During winter cold snaps and the festive season, local volunteer groups receive donated blankets and winter jackets at community drop-off spots and rush to deliver them to nearby shelters. Without a shared live tracker, two volunteers often drive to the same collection point for the same items, someone forgets to pick up a claimed batch for hours while shelves look empty, or random visitors edit another volunteer's pickup.

**Blanket Run** gives volunteer coordinators and first-time helpers one zero-login, mobile-friendly web board where anyone can spot the most urgent neighborhood run, lock items safely, and track every delivery from pickup to drop-off.

---

## 2. What We Built
- **Most Urgent Run Scoring & Cold-Wave Boost (`GET /board`):** Automatically recommends the highest-impact same-area run using a transparent formula (`deliverable items × urgency weight × cold-wave multiplier`, with `High = 3`, `Medium = 2`, `Low = 1`, and tonight's minimum temperature `<= 4°C` → `×1.5`, `<= 8°C` → `×1.25`), shows a `"Cold alert tonight"` banner when triggered, and lets volunteers pre-fill the claim form in one tap. Every 3 hours, EventBridge refreshes area minimums from the free keyless Open-Meteo API (`Asia/Kolkata`), keeping prior DynamoDB values on any error.
- **Area-Matched Board:** Filter by neighborhood (*North Station*, *Old Town*, *Riverside*) to compare **Collection Points** with **Nearby Shelters** (`High` / `Medium` / `Low` urgency badges and delivery progress bars).
- **Atomic Pickup Claims (`POST /claims`):** Volunteers enter their name, choose a collection point and shelter in the **same area** (enforced in the UI and on the server), and enter whole, non-negative quantities (not both zero).
- **Private Claim Codes & Public Initials:** On `POST /claims`, the server stores the volunteer's full name in DynamoDB and returns a 6-character private claim code to that volunteer only (storing only its SHA-256 `claimCodeHash`). `GET /board` strips `claimCodeHash` and full `volunteerName` via `toPublicClaim`, returning only initials (e.g. `M.R.`) publicly while the volunteer's own **My Pickups** card shows the full name saved locally on their device.
- **Full Pickup Lifecycle & 2-Hour Hold Expiry:**
  - `CLAIMED` cards show the live time left (`~2h left to collect`).
  - **Collected (`POST /claims/{id}/collect`):** Moves `CLAIMED → COLLECTED` (requires claim code; blocked if the 2-hour hold has expired).
  - **Delivered (`POST /claims/{id}/deliver`):** Moves `COLLECTED → DELIVERED` and increments shelter and city-wide delivered totals. After **Mark Collected**, volunteers can optionally attach a delivery photo (**Add delivery photo**, resized client-side to JPEG under 1.5 MB and uploaded via presigned S3 `POST`), verified server-side with `HeadObject` before saving `hasProof: true`; delivery always succeeds without blocking if a photo is skipped or upload fails.
  - **Cancel (`POST /claims/{id}/cancel`):** Allowed **only** while `CLAIMED` (requires claim code); atomically returns blankets and jackets to the collection point and shelter.
  - **Automatic Expiry & Stale-Need Verification:** Every 5 minutes, EventBridge triggers `ExpireClaimsFunction` to expire `CLAIMED` pickups older than 2 hours (`CLAIMED → EXPIRED`) in one conditional transaction AND mark shelter needs unconfirmed for over 24 hours (`lastConfirmedAt`) as `unverified: true`. Unverified shelters show an `"Unverified, last confirmed X hours ago"` badge and are paused from **Most Urgent Run** and new claims (without affecting pickups already in progress) until an organiser uses **Reconfirm need** (`POST /shelters/{id}/reconfirm`).
- **Organiser-Protected Creation Forms (`POST /points`, `POST /shelters`):** Organisers unlock **+ Organiser Tools** with a server-checked passkey (`x-organiser-code`) to add new collection point stock or shelter requests; demo seeding is restricted to a local AWS CLI script (`backend/scripts/seed.mjs`) with no public reset endpoint.
- **One-Tap WhatsApp Sharing:** Each shelter card and each of the volunteer's own pickup cards includes a mobile-friendly **Share on WhatsApp** link (`https://wa.me/?text=...` via `encodeURIComponent`) containing only public details (never the private claim code).
- **Quiet 30-Second Auto-Refresh:** The frontend polls `GET /board` every 30 seconds without showing a full-page spinner or resetting the claim form, pauses while the browser tab is hidden or a claim/status request is active, refreshes immediately when the tab returns to view, and drops stale out-of-order responses.

---

## 3. Where AWS Fits
Every component runs on serverless, pay-per-request AWS services (`nodejs24.x` Lambda runtime):
- **AWS Amplify Hosting:** Hosts the mobile-first React + Vite single-page app (`https://prod.d2onp7pksnac5f.amplifyapp.com`).
- **Amazon API Gateway (HTTP API):** Routes `GET /board`, `POST /claims`, `POST /claims/{id}/collect`, `POST /claims/{id}/deliver`, `POST /claims/{id}/cancel`, `POST /claims/{id}/photo-upload`, `GET /claims/{id}/photo`, `POST /points`, and `POST /shelters` (with per-route throttling on protected routes).
- **AWS Lambda (`nodejs24.x`):** Runs focused, stateless handlers for validation, area matching, scoring, organiser passkey verification (`timingSafeEqual`), code hashing, presigned S3 upload/view URLs, `HeadObject` proof verification, and scheduled expiry.
- **Amazon S3 (`ProofsBucket`):** Stores optional delivery proof photos (`proofs/<claimId>.jpg`) in a private, AES-256 encrypted bucket with all public access blocked, strict `AmplifyAppUrl` + `localhost:5173` `POST`-only CORS, and a 7-day lifecycle rule that deletes photos automatically. Volunteers upload directly using a 5-minute presigned `POST` (`image/jpeg`, `1..1,500,000` bytes) after claim-code and `COLLECTED` verification; `GET /board` returns only `hasProof` (`true`/`false`), while organisers can fetch a 2-minute presigned `GET` URL via `GET /claims/{id}/photo`. Each Lambda has only the minimum S3 action (`s3:PutObject` or `s3:GetObject`) on `proofs/*`.
- **Amazon EventBridge:** Runs `ExpireClaimsFunction` on a `rate(5 minutes)` schedule to release stale `CLAIMED` holds older than 2 hours, and `WeatherSyncFunction` on a `rate(3 hours)` schedule to fetch keyless Open-Meteo minimum temperatures for `AreaWeatherTable`.
- **Amazon DynamoDB (`PAY_PER_REQUEST`):** Stores `PointsTable`, `SheltersTable`, `ClaimsTable`, and `AreaWeatherTable`.
  - **`TransactWriteCommand`** guarantees claiming, cancelling, delivering, and expiring each update all affected tables atomically.
  - **`ConditionExpression`** prevents race conditions when two volunteers claim the last items at once, blocks invalid transitions, and prevents concurrent expiry/collect conflicts.

---

## 4. Verification & Testing
- **Unit tests (`backend/tests/validation.test.mjs`, `backend/tests/photo-proof.test.mjs`, and `frontend/tests/*.test.mjs`; 15/15 backend and 5/5 frontend passing):** Verified input validation for claims/points/shelters, case-insensitive claim code hashing, stripping of `claimCodeHash` and internal keys, organiser code enforcement, `pickMostUrgentRun` scoring, `COLLECTED`-only presigned `POST` enforcement, `HeadObject` fallback (`403`/`404` -> `hasProof: false`), `404 "Photo expired"` handling, least-privilege `template.yaml` S3 settings, area normalization, image scaling/cap, and WhatsApp share URL encoding.
- **Live concurrency & privacy test (`backend/scripts/test-concurrency.mjs`):** Confirmed `POST /seed` returns `404`, area mismatches return `400`, two simultaneous `POST /claims` requests return one `201 Created` and one `409 Conflict` with `0` stock left, `GET /board` includes `mostUrgentRun` and zero claim codes, `collect`/`deliver`/`cancel` enforce the claim code and status rules, and `POST /points` / `POST /shelters` enforce the organiser code (`403` vs `201`).
- **Live S3 photo proof test (`backend/scripts/test-photo-proof.mjs`):** Verified `409` before `COLLECTED`, `403` on wrong claim code, `400` on `image/png`, direct browser-style `FormData` presigned `POST` to S3 with a fictional JPEG, `deliver` setting `hasProof: true`, `GET /board` exposing `hasProof: true` with no URLs/keys, `GET /claims/{id}/photo` enforcing `x-organiser-code` (`403` vs `200` presigned JPEG download), and non-blocking `deliver` fallback (`hasProof: false`) when an S3 object is missing.
- **Live EventBridge expiry test (`backend/scripts/test-expiry.mjs`):** Backdated a real claim past 2 hours, verified `collect` returned `409`, invoked the live `ExpireClaimsFunction` Lambda twice, and confirmed `CLAIMED → EXPIRED` restored stock and shelter need exactly once (idempotent on the second run).
- **Live stale-needs & reconfirm test (`backend/scripts/test-stale-needs.mjs`):** Backdated shelter `lastConfirmedAt` by 25 hours, invoked `ExpireClaimsFunction`, confirmed `unverified: true` excluded those shelters from **Most Urgent Run** and blocked new claims (`409`) while an in-progress `COLLECTED` claim still delivered (`200`), and verified `POST /shelters/{id}/reconfirm` (`403` vs `200`).

---

## 5. AI Tools Used
- **Antigravity (Google Deepmind AI Coding Assistant):** Used to plan the DynamoDB transactions and EventBridge expiry architecture, write the CloudFormation/SAM template, `nodejs24.x` Lambda handlers, React components, and automated unit, concurrency, and expiry test scripts, and run live browser verification. Every deployed endpoint, test suite, and UI flow was verified directly against the live AWS stack.
