# Vault Bank (demo)

A practice banking app. **All money is fake.** Nothing here moves real money.

- Purple and white theme, light and dark mode, all amounts in US dollars
- Sign up with an email code (OTP). A 10-digit account number is created when the code is correct
- Users can add money and see their history. **Users cannot withdraw.** The Withdraw button shows how to contact customer care
- The admin can send money in, deduct, or set any balance, at any time. Every change is saved in an activity log that cannot be edited or deleted

## What you need

- [Node.js](https://nodejs.org) (version 20 or newer)
- VS Code (to open and edit the files)

## Run it on your computer

You need two terminals in VS Code (Terminal > New Terminal, then the "+" button for a second one).

**Terminal 1: the backend (the server and database)**

```
cd backend
npm install
copy .env.example .env      (Windows)     or     cp .env.example .env      (Mac/Linux)
npm start
```

Open `backend/.env` and set `OTP_ON_SCREEN=true` while testing. This shows the email code on the sign-up screen, so you do not need an email service yet.

**Terminal 2: the app (what people see)**

```
cd frontend
npm install
npm run dev
```

Open the link it prints (usually http://localhost:5173).

## Log in as admin

The admin account is created automatically the first time the backend starts, using `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `backend/.env`.
Default: `admin@vaultbank.example` / `ChangeMe123!`. **Change the password in `.env` before you put the app online.**
Nobody can become admin from the sign-up page.

## Testing with a private group of friends

By default the app shows a yellow "Demo app, fake money only" bar. For a group of testers who already know it is fake, you can hide it:

1. In `frontend/`, copy `.env.example` to `.env` and set `VITE_SHOW_DEMO_NOTICE=false`. On a host like Vercel or Netlify, add the same setting there, then build again.
2. In `backend/.env`, set `INVITE_CODE=` to a secret word and tell only your friends. Sign-up then asks for it, so strangers who find the link cannot open an account.

The sign-up form asks for a phone number and address, so the invite code matters. Keep the app private while the label is hidden.

## How the email code (OTP) works

1. Person fills in their details, email and password.
2. The server saves the sign-up as "pending" and emails a 6-digit code. No account exists yet.
3. The person types the code. If it is right, the account and its account number are created. If it is wrong, they get 5 tries, then must ask for a new code.
4. Codes expire after 10 minutes. A new code can be requested every 30 seconds.

**Sending real emails:** fill in the `SMTP_*` lines in `backend/.env` (Brevo, Resend, Mailgun or a Gmail app password all work), and set `OTP_ON_SCREEN=false`. If you leave `SMTP_HOST` empty, the code is printed in the backend terminal instead.

## Check that everything works

```
cd backend
npm test
```

This starts the server with a throwaway database and checks 72 rules: sign-up codes, wrong and expired codes, no withdrawals for users, admin-only routes, the activity log, and more.

## Putting it online (still a demo)

- **Backend:** Render, Railway or Fly.io. Set the same values as `.env.example` there. Use a persistent disk or the host's database, because free hosts can wipe a SQLite file on restart. Set `CLIENT_ORIGIN` to your app's web address.
- **Frontend:** Vercel or Netlify. Set `VITE_API_URL` to your backend's web address, then run `npm run build`.
- Do not use this as a real bank or tell anyone it is real. The money is only numbers in a database.

## Folders

```
backend/
  server.js            starts the server
  db.js                the database tables and the admin account
  mailer.js            sends the email code
  money.js             turns "10.50" into 1050 cents safely
  middleware/          auth.js (logged in?) and adminOnly.js (is admin?)
  routes/              auth.js (sign-up, code, login), user.js, admin.js
  test.js              the checks
frontend/src/
  App.jsx              chooses which screen to show
  pages/               Auth, Dashboard, AdminPanel
  components/          Header, Sheet, CopyButton, Icons
  styles.css           purple and white theme, light and dark
```

## Database tables

| Table | What it holds |
|---|---|
| users | name, email, password (hashed), role, age, phone, country, address, situation |
| pending_registrations | sign-ups waiting for their email code |
| accounts | account number, balance in cents, currency (USD) |
| transactions | deposits, admin credits, admin debits (cannot be edited or deleted) |
| admin_logs | who changed which balance, before and after, and why (cannot be edited or deleted) |

## If something goes wrong

- **`npm install` fails with "node-gyp" or "gyp ERR" in the backend:** delete `backend/package-lock.json` and `backend/node_modules`, then run `npm install` again.
- **The app says "Cannot reach the server":** the backend terminal is not running, or `VITE_API_URL` in the frontend points to the wrong address.
- **No email code arrives:** set `OTP_ON_SCREEN=true` in `backend/.env` and restart the backend (stop with Ctrl+C, then `npm start`). Or read the code in the backend terminal.
- **Forgot the admin password:** delete `backend/vault.db`, set a new `ADMIN_PASSWORD` in `.env`, and restart. This also erases all customers, so only do it on a demo.
