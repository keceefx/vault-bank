# HANDOFF: read this first (for the next AI or developer)

Nuvpay: a small banking demo. `backend/` is Node + Express + Postgres (pg; schema in backend/schema.sql). `frontend/` is React + Vite.
Money is stored in cents. Read `README.md` for how to run it.

## State at this checkpoint
Backend: 318 checks pass (`cd backend && npm test`). Frontend builds. Real-browser checks pass (sign-up with country/phone rules,
tiers + limits, admin Limits tab, forgot password, top-up questions, attachments, admin login).

## What the owner asked for (latest request) and where it lives
| Request | Where | Status |
|---|---|---|
| Forgot password: recover the account with an email code (OTP) | `backend/routes/auth.js` (reset routes), `backend/db.js` (`password_resets`), `backend/mailer.js` (`sendResetEmail`), `frontend/src/pages/Auth.jsx` (`Forgot`) | built, tests pass |
| Egg/glass details are optional and labelled "(optional)"; number comes BEFORE the photo for egg and for glass | `frontend/src/components/DetailsFields.jsx`, `Auth.jsx` | built |
| No details = Tier 1 (limit $50,000). All four details = Tier 2 (no limit) | `backend/tiers.js`, `backend/db.js` (`accounts.tier`, `accounts.limit_cents`) | built, tests pass |
| Admin ON/OFF switch for asking for the details; when OFF customers do not see them | admin tab "Limits" (`AdminPanel.jsx` `TierSettings`), `GET /config` | built |
| Admin raises or lowers any customer's limit (and tier) | admin Manage panel `LimitControl`, `PUT /admin/users/:id/limit` | built |
| Customer can upgrade later ("Increase limit") | `Dashboard.jsx` (Increase your limit sheet), `POST /me/upgrade` in `routes/user.js` | built |
| Upload pictures and PDF must be small everywhere; admin taps a picture to see it full size | `frontend/src/components/Photo.jsx` (`PhotoThumb`, `ImageViewer`) | built |
| Phone numbers follow each country's digit rules; full country names, flags, dial codes, compact picker | `backend/countries.js`, `frontend/src/phone.js`, `components/CountryPicker.jsx` | built, tests pass |

Other features already in the project: top-up instruction + 3 question boxes (admin ON/OFF), withdrawal boxes (1-4) + file
attachments (photo/PDF), admin login change (email/password), savings plans, email OTP sign-up.

## Rules to keep
* Never edit or delete `transactions`, `admin_logs`, `withdrawal_files`, `topup_answers` (append-only triggers).
* Phone length rules are in `backend/countries.js`; if you change them keep the frontend copy in sync.
* Wrong password on the admin credentials route must return 400, not 401 (a 401 logs the user out in the app).
* New settings live in the `settings` table (key/value), like `withdrawal.js` and `topup.js`.

## How to run the tests (and a sandbox tip)
`cd backend && npm install && npm test`. If you cannot install packages (no network), the tests need express, cors, dotenv,
jsonwebtoken, bcryptjs, nodemailer, better-sqlite3. Tests also need pg and TEST_DATABASE_URL (a throwaway Postgres database, wiped on each run).

## Latest request (done): top-up approval + locks
* `POST /deposit` now creates a PENDING request (`backend/topups.js`, table `topup_requests`). Admin: `GET /admin/topup-requests`, `POST .../:id/approve` (optional amount + note), `POST .../:id/decline`.
* Per-customer locks: `PUT /admin/users/:id/locks {topup, withdraw}` (columns `accounts.topup_locked/withdraw_locked`). Customers see "closed on your account".
* UI: admin tabs "Requests" (red counter) and the "Locks" box in Manage (`AdminPanel.jsx`); customer Pending/Declined rows (`Dashboard.jsx` `RequestRow`).
* Tests: 378+ backend checks. In `test.js` the old instant deposits go through the `deposit()` helper (request then approve).

## Latest request (done): amount first
* `POST /withdraw/amount` (balance rule), `POST /screens/:slot/ok` now REQUIRES `amount` (stored as `screen_requests.asked_cents`; withdraw > balance is refused, top-up must fit the limit), `POST /topup/answers` accepts `amount`.
* `Dashboard.jsx`: `AmountStep` + `AmountSummary`; `AddMoney` and `WithdrawView` ask the amount first, then show the customer's cards/boxes/questions.
* `AdminPanel.jsx`: card requests show "Wants to withdraw/top up $X" and pre-fill the accept amount.
* Per-customer cards live in `backend/screens.js` (added by an earlier session; tests prove one customer never sees another's).
* Sandbox build helper (not part of the project): bundle with esbuild; the logo is a PNG so use `--loader:.png=dataurl`.

## Latest request (done): "Withdrawal" heading + uploads on the card screen
* Customers see the heading **Withdrawal** on withdraw cards (`cardTitle()` in `Dashboard.jsx`; old "Withdraw 1/2" titles are shown as "Withdrawal"). The admin still sees Withdraw 1 / Withdraw 2 to tell the slots apart.
* The Withdraw screen (cards mode) now has the small photo/PDF upload (`Attach`). `POST /withdrawal/files` is allowed when the global boxes are ON **or** the customer has a Withdrawal card ON.
* Admin: files are in the **Attachments** tab; withdraw requests in **Requests** say "Uploaded N files · See them".

## Fixed in the last session
* Forgot-password code now shows on screen in test mode (`OTP_ON_SCREEN=true`); unknown emails get a decoy so nothing leaks.
* Admin limit panel lost its "Saved" message right after saving (it re-rendered). Fixed in `AdminPanel.jsx` `LimitControl`.
* Admin Attachments: tapping a photo did nothing (viewer was never rendered). Fixed.
* Tier 1 hint text on the Profile card was squeezed into a narrow column. Fixed.

## Known limits / ideas for next time
* Phone digit rules are typical MOBILE lengths in `backend/countries.js` (233 countries). For production use a real library (libphonenumber).
* The limit counts balance + money locked in savings and applies to customer top-ups AND admin credits.
* Email is untested against a real mail service from this sandbox: run `npm run check-email -- you@example.com` on your machine.

## Latest fixes (v12)
* "Invalid Date" removed: `frontend/src/utils.js` date helpers return '' for missing/bad values; `Dashboard.jsx` `TxRow`/`RequestRow` skip empty day/time parts.
* Withdraw 1/2 and Top-up 1/2 "Server error": old databases lacked columns. `backend/schema.sql` now has `ADD COLUMN IF NOT EXISTS` upgrades; `supabase-fix.sql` is the same SQL to run once in Supabase SQL Editor.
