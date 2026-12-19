# Blanket Run — Demo Video Script (Target: ~2 min 45 sec)

> **Before recording:** Run `npm run seed` inside `backend/` so the live board starts with clean demo data (`North Station`, `Old Town`, `Riverside`). Keep a second browser tab or terminal ready for the two-claims-at-once test, and have your organiser passkey ready if showing Organiser Tools.

---

### 0:00 – 0:25 | Who It Is For & The Problem
**On screen:** Live app (`https://prod.d2onp7pksnac5f.amplifyapp.com`) showing the winter header, city warmth counters, **Most Urgent Run** card, Collection Points, and Nearby Shelters.

**Say:**
> "Hi! This is **Blanket Run**, built for Winter Hacks. Every winter, volunteer groups collect donated blankets and jackets at community drop-off spots—but coordinating deliveries in group chats leads to double pickups, forgotten holds, and wasted trips. Blanket Run gives any volunteer one mobile-friendly board to spot the most urgent neighborhood run, lock items safely, and track every delivery."

---

### 0:25 – 1:15 | Live Flow: Most Urgent Run, Claim Code, Timer, Collect, Deliver & Cancel
**On screen:**
1. Point out the **Most Urgent Run** card (*Evergreen Sports Annex → Lantern Creek Haven*, `High` urgency, score `60`) and explain the formula (`20 needed items × 3 High urgency`).
2. Click **North Station** area pill, then claim `2` blankets and `1` jacket from *Snowbell Roasters Depot* → *Snowdrop Night Shelter*.
3. Show the private 6-character **claim code** returned once to you, and the **`~2h left to collect`** countdown pill on the `CLAIMED` card.
4. Click **Mark Collected** (note **Cancel Claim** disappears once `COLLECTED`), optionally tap **Add delivery photo** to attach a resized JPEG proof (showing the **Photo proof added** badge), then click **Mark Delivered** (top warmth counters and shelter progress bar increase).
5. *(Optional 10s)* Show **+ Organiser Tools** adding a new stock/shelter item with the organiser code, or show **Cancel Claim** returning stock while `CLAIMED`.

**Say:**
> "At the top, Blanket Run highlights the **Most Urgent Run** using a clear score: deliverable items in the same area times urgency weight (`High = 3`, `Medium = 2`, `Low = 1`). When I claim 2 blankets and 1 jacket in North Station, stock locks immediately, only I get a private 6-character claim code, and a 2-hour pickup countdown starts. I tap **Mark Collected** on pickup—after that, cancel is locked—optionally attach a resized delivery photo directly to a private S3 bucket, and tap **Mark Delivered** at the shelter to update the live warmth totals. Organisers can also add new stock or shelter requests behind a server-verified organiser code."

---

### 1:15 – 1:55 | Stopping Double-Claims (Two Claims at Once)
**On screen:** Terminal running `npm run test:live` inside `backend/` (showing `Volunteer A -> HTTP 201` and `Volunteer B -> HTTP 409`) or two browser tabs claiming the last 4 blankets at *Snowbell Roasters Depot* simultaneously.

**Say:**
> "What happens if two volunteers claim the last 4 blankets at the exact same millisecond? Here we fire two simultaneous `POST /claims` requests against our live AWS API. One gets `201 Created` with a claim code, and the second gets `409 Conflict`—stock stops at zero and never goes negative."

---

### 1:55 – 2:45 | Where AWS Fits & Auto-Expiry Wrap-Up
**On screen:** Briefly show the architecture diagram in `README.md` (and/or `npm run test:expiry` output + AWS Console).

**Say:**
> "Under the hood, Blanket Run runs 100% serverless on AWS: React on **AWS Amplify**, **Amazon API Gateway**, **Node.js 24 AWS Lambda** functions, **Amazon S3** for optional 7-day-expiring delivery proof photos (uploaded via JPEG-only presigned POST and verified with `HeadObject` while keeping `GET /board` limited to a boolean `hasProof` flag), and three **Amazon DynamoDB** tables. Claims, cancellations, and deliveries use **DynamoDB transactions (`TransactWriteItems`)** with **conditional writes** checking stock, shelter need, area match, and the hashed private claim code. Plus, every 5 minutes **Amazon EventBridge** triggers a Lambda that expires any uncollected `CLAIMED` run older than 2 hours and restores stock and shelter need in one conditional transaction. Thanks for watching Blanket Run!"
