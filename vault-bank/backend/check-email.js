// Sends one test email so you can see that sign-up codes will really arrive.
//   npm run check-email -- you@example.com
const { checkEmail, emailStatus } = require('./mailer');

(async () => {
  const to = process.argv[2];
  console.log(emailStatus());
  if (!to || !to.includes('@')) {
    console.log('\nTell me where to send the test:  npm run check-email -- you@example.com');
    process.exit(1);
  }
  console.log(`\nSending a test email to ${to} ...`);
  const r = await checkEmail(to);
  if (r.ok) {
    console.log('Done. Check that inbox (and the spam folder). If it arrived, sign-up codes will arrive too.');
    process.exit(0);
  }
  console.log(`\nFAILED: ${r.reason}`);
  process.exit(1);
})();
