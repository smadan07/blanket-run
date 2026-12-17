# Blanket Run — Demo Video Script (Target: ~2 min 30 sec)

> **Before recording:** Click **Reset Demo Data** on https://prod.d2onp7pksnac5f.amplifyapp.com so the board starts fresh. Optionally keep a second browser tab (or terminal ready to run `test-concurrency.mjs`) open for the live race-condition demo.

---

### 0:00 – 0:25 | Who It Is For & The Problem
**On screen:** Live app on mobile/desktop view (`https://prod.d2onp7pksnac5f.amplifyapp.com`), showing the winter header, impact counters, Collection Points, and Nearby Shelters.

**Say:**
> "Hi! This is **Blanket Run**, built for Winter Hacks. Every winter, local volunteer groups collect donated blankets and warm jackets at community drop-off points—but coordinating deliveries in group chats leads to double pickups and wasted trips. Blanket Run gives any volunteer one simple board to see what each collection point has, match it to a nearby shelter in the same area, and lock items so two volunteers never claim the same stock."

---

### 0:25 – 1:15 | Live Demo: Area Match, Claim Code, Collect, Deliver & Cancel
**On screen:**
1. Click **North Station** area pill → show *Pinecone Community Hall*, *Snowbell Roasters Depot*, and *Snowdrop Night Shelter*.
2. Enter your name (e.g., `Maya`), pick *Snowbell Roasters Depot* → *Snowdrop Night Shelter*, set `2` blankets and `1` jacket, click **Claim Pickup & Get Code**.
3. Point to the green banner + **My Pickups** card showing the 6-character **private claim code** and updated depot counts (`2` blankets, `4` jackets left).
4. Click **Mark Collected** (show status changes to `COLLECTED` and **Cancel Claim** disappears—cancel is only allowed while `CLAIMED`).
5. Click **Mark Delivered** (show `DELIVERED` and top **Blankets delivered** / **Jackets delivered** counters go up).
6. *(Quick 10-sec cancel check)* Claim `1` blanket from *Pinecone Community Hall*, click **Cancel Claim**, and show the blanket count return from `11` back to `12`.

**Say:**
> "A first-time volunteer picks an area like North Station—notice the app only lets you match collection points and shelters in the same neighborhood. When I claim 2 blankets and 1 jacket, stock drops right away and only I receive a private 6-character claim code—that code is hashed in DynamoDB and never shown on the public board. I tap **Mark Collected** when I pick them up—notice **Cancel** disappears once items are collected—and **Mark Delivered** when I drop them at the shelter, updating the live warmth counters. If I ever need to cancel before pickup, **Cancel Claim** safely puts the items back."

---

### 1:15 – 1:55 | Stopping Double-Claims (Two Claims at Once)
**On screen:** Either:
- **Option A (Two browser tabs side-by-side):** Reset demo data, select *Snowbell Roasters Depot* (`4` blankets) in both tabs, click **Claim** for `4` blankets in Tab 1 then Tab 2 → Tab 1 gets a code, Tab 2 shows the red `409 Conflict` banner and refreshes stock to `0`.
- **Option B (Terminal live test):** Run `node backend/scripts/test-concurrency.mjs https://mv1b7kwv32.execute-api.us-east-1.amazonaws.com` and highlight `Volunteer A -> HTTP 201` and `Volunteer B -> HTTP 409`.

**Say:**
> "What if two volunteers try to claim the last 4 blankets at the exact same millisecond? Here we fire two simultaneous `POST /claims` requests against our live AWS API. Volunteer A gets `201 Created` with a claim code, and Volunteer B gets `409 Conflict`—remaining stock stays at zero and never goes negative."

---

### 1:55 – 2:30 | Where AWS Fits & Wrap-Up
**On screen:** Briefly show the architecture diagram in `README.md` (or AWS Console tabs for Amplify, API Gateway, Lambda, and DynamoDB).

**Say:**
> "Under the hood, Blanket Run is 100% serverless on AWS: the React app is hosted on **AWS Amplify**, talking to **Amazon API Gateway** and **AWS Lambda** functions backed by three **Amazon DynamoDB** tables. Every claim uses a DynamoDB **transaction (`TransactWriteItems`)** with **conditional writes** checking available stock, shelter need, area match, and the hashed private claim code—so stock stays accurate even under race conditions. Thanks for watching Blanket Run!"
