# Nuvpay

A banking app built for learning. Balances are numbers in a database.

- Black and steel theme (dark by default), light and dark mode, all amounts in US dollars
- Sign up with an email code (OTP). A 10-digit account number is created when the code is correct
- Users can add money and see their history. **Users cannot withdraw.** The Withdraw button shows how to contact customer care
- When Withdrawal is ON, customers can attach a photo or PDF (up to 700 KB, 10 files each). The admin sees every file in the **Attachments** tab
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
Default: `admin@nuvpay.example` / `ChangeMe123!`. **Change the password in `.env` before you put the app online.**
Nobody can become admin from the sign-up page.

## Keeping sign-up private

The sign-up form asks for a phone number and address. In `backend/.env`, set `INVITE_CODE=` to a secret word and tell only the people you want. Sign-up then asks for it, so strangers who find the link cannot open an account.

## How the email code (OTP) works

1. Person fills in their details, email and password.
2. The server saves the sign-up as "pending" and emails a 6-digit code. No account exists yet.
3. The person types the code. If it is right, the account and its account number are created. If it is wrong, they get 5 tries, then must ask for a new code.
4. Codes expire after 10 minutes. A new code can be requested every 30 seconds.

### Make the code go to email

The email is sent **from the address in `MAIL_FROM`** (in `backend/.env`), through the mail service in the `SMTP_*` lines. If `SMTP_HOST` is empty, **no email is sent**: the code only appears in the backend window (or on the sign-up screen if `OTP_ON_SCREEN=true`). When the backend starts it prints one line saying which of these is happening.

1. Make a free account with a mail service (Brevo, Resend, Mailgun, or Gmail with an "app password").
2. In that service, verify the sender address you want people to see (for example `no-reply@your-domain.com`).
3. Fill in `backend/.env`. Example for Brevo (your service shows you its own host, login and password):

   ```
   SMTP_HOST=smtp-relay.brevo.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=your-login
   SMTP_PASS=your-smtp-password
   MAIL_FROM="Nuvpay <no-reply@your-domain.com>"
   OTP_ON_SCREEN=false
   ```
   Gmail: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER` is your Gmail address, `SMTP_PASS` is an app password, and `MAIL_FROM` should be that same Gmail address.
4. Test it without signing anyone up:

   ```
   cd backend
   npm run check-email -- you@example.com
   ```
   It sends one test email, or tells you in plain words what is wrong (wrong password, can not reach the host, sender not verified).
5. Restart the backend (`npm start`).

## Database (Supabase)

In the Supabase dashboard click **Connect**, copy the **Session pooler** string and set it as `DATABASE_URL` in `backend/.env`. Tables are created on the first start.
To bring over data from the old SQLite file, run `npm run import-sqlite -- nuvpay.db` in `backend` **before** the first start.
To reset the admin password, or for tests, never wipe your live project.

## Check that everything works

Tests need a separate throwaway project or local Postgres: they **delete the whole public schema** on every run. `TEST_DATABASE_URL=postgres://... npm test`.

```
cd backend
npm test
```

This starts the server with a throwaway database and checks 72 rules: sign-up codes, wrong and expired codes, no withdrawals for users, admin-only routes, the activity log, and more.

## Putting it online

- **Backend:** Render, Railway or Fly.io. Set the same values as `.env.example` there. Create a Postgres database and set `DATABASE_URL`. Set `CLIENT_ORIGIN` to your app's web address.
- **Frontend:** Vercel or Netlify. Set `VITE_API_URL` to your backend's web address, then run `npm run build`.

## Folders

```
backend/
  server.js            starts the server
  db.js                the database tables and the admin account
  mailer.js            sends the email code
  money.js             turns "10.50" into 1050 cents safely
  attachments.js       photos and PDFs customers attach on the Withdraw screen
  topup.js             the admin's top-up instruction + question boxes, and customers' saved answers
  tokens.js            login tokens (a password change logs other devices out)
  check-email.js       `npm run check-email` sends a test email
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
| topup_answers | what customers typed in the top-up question boxes, with the questions as asked (cannot be edited or deleted) |
| withdrawal_files | photos (JPG/PNG) and PDFs customers attached on the Withdraw screen (cannot be edited or deleted) |
| admin_logs | who changed which balance, before and after, and why (cannot be edited or deleted) |

## If something goes wrong

- **`npm install` fails with "node-gyp" or "gyp ERR" in the backend:** delete `backend/package-lock.json` and `backend/node_modules`, then run `npm install` again.
- **The app says "Cannot reach the server":** the backend terminal is not running, or `VITE_API_URL` in the frontend points to the wrong address.
- **No email code arrives:** run `npm run check-email -- you@example.com` in `backend`. It says what is wrong. Until email is set up, you can set `OTP_ON_SCREEN=true` in `backend/.env` and restart the backend, or read the code in the backend terminal.
- **Forgot the admin password:** if you can still log in, change it in the admin page under **Admin login**. If you can not, (test copies only) empty the database (`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`), set a new `ADMIN_PASSWORD` in `.env`, and restart. This also erases all customers, so only do it on a test copy.

## Savings plans
The **Savings** tab (next to Home) lets a customer lock money for 1 week (0.5%), 2 weeks (1.2%), 3 months (6%) or 6 months (14%). When the time is up the money plus interest returns to their balance automatically. Withdraw still goes to customer care. To test quickly, set `SAVINGS_DAY_SECONDS=60` in `backend/.env`. Rates are in `backend/savings.js`.

The customer care email and phone can also be changed any time in the admin page, under the **Customer care** tab. Values saved there replace the ones in `.env`.

## Withdrawal screen (admin)
In the admin page, the **Withdrawal** tab has four text boxes and an **Enable / Disable** button.
- **Enable:** when a customer taps Withdraw, they see your four boxes, in order. Empty boxes are skipped.
- **Disable:** they see the customer care contact instead (email, phone, account number), as before.
It is off until you press Enable. Changes apply the next time the customer opens Withdraw. The customer's balance is never changed by this screen.

## Top-up questions (admin)
In the admin page, the **Top-up** tab has an **Enable / Disable** button, an instruction box and three question boxes.
- **Enable:** when a customer taps Add money, they see your instruction and one answer box for each question you wrote. They can type numbers, letters and symbols, then press **Save**. A question you leave empty hides its box. While this is ON the normal amount form is closed.
- **Disable:** they see the normal amount form again, as before. Your wording is kept for next time.
Everything customers save appears under **Answers received** on the same tab, with the question as it was asked (newest first). A customer can save up to 20 times.

## Admin login (change email and password)
In the admin page, the **Admin login** tab lets the admin change their own login email and/or password. The current password is always required. After a password change, every other device that was logged in as admin is logged out. Five wrong current-password tries in 15 minutes locks the form for a while. Changing the email here is safe: the `.env` admin is only created when there is no admin at all.

## Forgot password (customers)
On the log-in screen, **Forgot password?** asks for the email, sends a 6-digit code (same email setup as sign-up), then lets the customer choose a new password. The code lasts 10 minutes, allows 5 tries, and can be re-sent after 30 seconds. Other devices are logged out. The screen never reveals whether an email has an account. The admin account cannot be reset this way (use **Admin login** in the admin page).

## Tiers and limits
- **Tier 1** (no egg/glass details): the account may hold up to the Tier 1 limit ($50,000 to start).
- **Tier 2** (all four details: SSN / ITIN / Tax ID, Photo of SSN / ITIN / Tax ID, Valid government ID number, Photo of valid government ID): no limit.
- Admin page, **Limits** tab: switch asking for the details ON/OFF, and set the Tier 1 limit. Customers > Manage > **Limit**: set one customer's tier and custom limit (raise or lower any time).
- The limit is the most an account may hold in total. It is checked when money is added (a customer top-up or the admin sending money).

## Top-up requests and locks (admin)
- **Top-up is now a request.** When a customer asks to top up (say $100) it shows **Pending** and no money moves. In the admin page the **Requests** tab shows a red number for what is waiting. Tap **Review**: you can change the amount, write a detail the customer will see, then **Approve** (the money is added, and it is written to the history and audit log) or **Decline**. A decided request can not be changed. A customer can have 5 waiting at once, and the account limit is checked again when you approve.
- **Locks, one customer at a time.** Customers > **Manage** > **Locks**: set **Top-up** and/or **Withdraw** to *Locked* for that customer only. They see "closed on your account, contact customer care". Everyone else is not affected, and you can still send them money yourself.
- The other features (top-up questions ON/OFF, withdrawal boxes, limits) are unchanged.


## Customer cards (Withdraw 1, Withdraw 2, Top-up 1, Top-up 2)

In the admin page, open **Customers → Manage** and use the **Cards** buttons. Each card has its own title, message, the number in the dotted box (with a Copy button), button text, and the messages shown for Successful and Failed. Cards belong to ONE customer only. When a card is ON, that customer's Withdraw (or Add money) screen shows only the cards.

The customer taps the button and sees **Pending review**. In **Requests → Customer cards**, the admin accepts (Successful) or rejects (Failed) and can edit the message the customer sees. Top-up cards can also add an amount to the balance when accepted.

The older **Withdrawal (all)** and **Top-up (all)** tabs still apply to every customer.

## Amount first: Withdraw and Add money
- **Withdraw:** the customer first types (or taps) the amount. It can **not** be more than their balance: the app says so, and the server refuses it too. Only then do they see what you wrote for them (their Withdraw cards, the boxes, or customer care). Tapping **OK** on a card sends the amount with it, and you see it in **Requests** ("Wants to withdraw $125.50").
- **Add money:** the customer first types the amount, then sees their Top-up cards (or the question boxes). If they have neither, the amount is sent straight away as a top-up request. When you accept a Top-up card, the amount box is pre-filled with what they asked for.
- Everything you type in a customer's cards is for **that customer only**. Other customers never see it.

## Uploads on the Withdrawal screen
Customers can attach a photo (JPG/PNG) or a PDF (up to 700 KB each, 10 files) on the Withdraw screen whenever Withdrawal is ON for them (the boxes, or a Withdrawal card). You see every file in the admin **Attachments** tab, and a withdraw request in **Requests** says how many files that customer uploaded.

**Extra message on Withdraw cards:** in Manage → Cards → Withdraw 1 / Withdraw 2 there is an "Extra message" box. What you write shows to that customer just above the upload (photo / PDF) box. Leave it empty and nothing shows.
