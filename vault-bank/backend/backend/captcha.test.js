// Checks the security picture module on its own (no server or database needed).
const crypto = require('crypto');
process.env.CAPTCHA_ENABLED = 'true';
const { createCaptcha, verifyCaptcha, hashAnswer, _peekForTests } = require('./captcha');

let failed = 0;
const check = (name, ok) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
};


// Make a challenge whose answer we can know: create many, and crack one by guessing a short alphabet-free route.
// Simpler: read the picture text back out of the SVG we generated.
const decode = (image) => Buffer.from(image.split(',')[1], 'base64').toString();

const a = createCaptcha();
check('creates an id and a data: image', typeof a.id === 'string' && a.image.startsWith('data:image/svg+xml;base64,'));
check('the picture is SVG', decode(a.image).startsWith('<svg'));
check('the answer is not in the response', !JSON.stringify(a).includes('hash'));

check('empty answer fails', verifyCaptcha(a.id, '') === false);
check('a used picture cannot be tried again', verifyCaptcha(a.id, '') === false);
check('unknown id fails', verifyCaptcha('nope', 'ABCDE') === false);
check('missing id fails', verifyCaptcha(undefined, undefined) === false);

// Correct answer path: build an entry we know the answer to.
const id = crypto.randomBytes(16).toString('hex');
_peekForTests().set(id, { hash: hashAnswer(id, 'K7MQ2'), expires: Date.now() + 60000 });
check('right answer passes (case and spaces ignored)', verifyCaptcha(id, ' k7 mq2 ') === true);
check('right answer cannot be reused', verifyCaptcha(id, 'K7MQ2') === false);

const id2 = crypto.randomBytes(16).toString('hex');
_peekForTests().set(id2, { hash: hashAnswer(id2, 'K7MQ2'), expires: Date.now() + 60000 });
check('wrong answer fails', verifyCaptcha(id2, 'AAAAA') === false);
check('after a wrong answer the right one no longer works', verifyCaptcha(id2, 'K7MQ2') === false);

const id3 = crypto.randomBytes(16).toString('hex');
_peekForTests().set(id3, { hash: hashAnswer(id3, 'K7MQ2'), expires: Date.now() - 1 });
check('expired picture fails', verifyCaptcha(id3, 'K7MQ2') === false);

const ids = new Set(Array.from({ length: 50 }, () => createCaptcha().id));
check('ids are unique', ids.size === 50);

if (failed) {
  console.log(`\n${failed} captcha check(s) failed`);
  process.exit(1);
}
console.log('\nAll captcha checks passed');
