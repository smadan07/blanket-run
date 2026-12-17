# Blanket Run — Winter Hacks Project Writeup

## 1. The Problem
During winter cold snaps and the festive season, local volunteer groups receive donated blankets and winter jackets at community drop-off spots and rush to deliver them to nearby shelters. Without a shared live tracker, two volunteers often drive to the same collection point for the same items—wasting fuel and time while another shelter stays short—or someone accidentally edits another volunteer's pickup.

**Blanket Run** gives volunteer coordinators and first-time helpers a single, zero-login mobile web board where anyone can see exact stock, match it to a shelter in the same neighborhood, lock items safely, and track every delivery from pickup to drop-off.

---

## 2. What We Built
Blanket Run centers on one reliable end-to-end flow:
- **Area-Matched Board (`GET /board`):** Filter by neighborhood (*North Station*, *Old Town*, *Riverside*) to compare **Collection Points** (available blankets & jackets) with **Nearby Shelters** (remaining need, urgency, and delivery progress).
- **Atomic Pickup Claims (`POST /claims`):** Volunteers enter their name, choose a collection point and shelter in the **same area** (enforced both in the UI and on the server), and pick whole, non-negative quantities (not both zero).
- **Private Claim Codes:** When a claim succeeds, the server returns a 6-character private claim code to that volunteer only. The database stores only its SHA-256 hash (`claimCodeHash`), and `GET /board` uses a projection + sanitizer so codes never leak publicly.
- **Full Pickup Lifecycle:**
  - **Collected (`POST /claims/{id}/collect`):** Moves status `CLAIMED → COLLECTED` (requires claim code).
  - **Delivered (`POST /claims/{id}/deliver`):** Moves status `COLLECTED → DELIVERED` and increments the shelter's delivered totals and the city-wide warmth counters.
  - **Cancel (`POST /claims/{id}/cancel`):** Allowed **only** while status is `CLAIMED` (requires claim code); atomically returns the blankets and jackets back to the collection point and shelter request.

---

## 3. Where AWS Fits
Every layer runs on serverless, pay-per-request AWS services suited for seasonal community bursts:
- **AWS Amplify Hosting:** Hosts the mobile-first React + Vite single-page app over HTTPS (`https://prod.d2onp7pksnac5f.amplifyapp.com`).
- **Amazon API Gateway (HTTP API):** Exposes clean REST endpoints (`GET /board`, `POST /claims`, `POST /claims/{id}/collect`, `POST /claims/{id}/deliver`, `POST /claims/{id}/cancel`) with CORS enabled. Demo data seeding runs via a local AWS CLI script (`backend/scripts/seed.mjs`) with no public reset endpoint.
- **AWS Lambda (Node.js 24):** Runs focused, stateless handlers for validation, area matching, code hashing, and DynamoDB operations.
- **Amazon DynamoDB:** Stores `PointsTable`, `SheltersTable`, and `ClaimsTable` (`PAY_PER_REQUEST`).
  - **`TransactWriteCommand`** guarantees that claiming items decrements point stock, decrements shelter need, and creates the claim record as **one all-or-nothing atomic operation**—and cancelling while `CLAIMED` restores both counts atomically.
  - **`ConditionExpression`** (`blanketsAvailable >= :b AND jacketsAvailable >= :j`, `#status = :expected`, `claimCodeHash = :codeHash`) prevents race conditions when two volunteers claim the last items at the same millisecond and blocks invalid state transitions or unauthorized updates.

---

## 4. Verification & Testing
- **Unit tests (`backend/tests/validation.test.mjs`):** Verified rejection of negative, fractional, and `0/0` quantities, case-insensitive claim code hashing, and stripping of `claimCodeHash`.
- **Live concurrency test (`backend/scripts/test-concurrency.mjs`):** Fired two simultaneous `POST /claims` requests for the last 4 blankets at *Snowbell Roasters Depot* against the live AWS API Gateway endpoint—confirming **one `201 Created`**, **one `409 Conflict`**, `0` remaining blankets (never negative), and no leaked codes in `GET /board`.
- **Live browser end-to-end test:** Verified the full flow (`North Station` filter → claim + private code → `COLLECTED` → `DELIVERED` → second claim + `CANCELLED` → `Reset Demo Data`) on the live Amplify URL in both desktop and mobile (`390×844`) viewports with zero console or network errors.

---

## 5. AI Tools Used
- **Antigravity (Google Deepmind AI Coding Assistant):** Used throughout the hackathon to plan the DynamoDB transaction model, scaffold the AWS SAM/CloudFormation template, Node.js Lambda handlers, and React frontend, write and run the live two-claims-at-once concurrency test script, diagnose a Windows zip backslash asset issue during Amplify deployment, and run automated desktop/mobile end-to-end browser verification. All code, API endpoints, and AWS resources were reviewed and verified live.
