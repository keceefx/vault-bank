// Files (a photo or a PDF) that customers attach on the Withdraw screen.
// The admin sees every one of them. Customers only ever see their own list.
//  - Only JPEG, PNG and PDF are accepted. The type is read from the file's first bytes,
//    never from what the browser says, so a renamed file cannot slip through.
//  - Files are kept in the database as base64 text. They can be added, never edited or deleted.
const { db, ready } = require('./db');

const MAX_BYTES = 700 * 1024; // size of the file itself (it travels as ~930 KB of text)
const MAX_FILES = 10; // per customer
const MAX_NAME = 120;

async function initAttachmentsTable() {
  await ready;
  await db.query(`
    CREATE TABLE IF NOT EXISTS withdrawal_files (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      name       TEXT NOT NULL,
      mime       TEXT NOT NULL,
      size       INTEGER NOT NULL,
      data       TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE OR REPLACE FUNCTION prevent_withdrawal_files_mutation()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'withdrawal_files is append-only';
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS withdrawal_files_no_update ON withdrawal_files;
    CREATE TRIGGER withdrawal_files_no_update
      BEFORE UPDATE ON withdrawal_files
      FOR EACH ROW EXECUTE FUNCTION prevent_withdrawal_files_mutation();

    DROP TRIGGER IF EXISTS withdrawal_files_no_delete ON withdrawal_files;
    CREATE TRIGGER withdrawal_files_no_delete
      BEFORE DELETE ON withdrawal_files
      FOR EACH ROW EXECUTE FUNCTION prevent_withdrawal_files_mutation();
  `);
}

const attachmentsReady = initAttachmentsTable();

// What kind of file is this, going by its first bytes? Returns a mime type or null.
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

const cleanName = (s) =>
  String(s || '').replace(/[\\/\u0000-\u001f<>"]/g, '').trim().slice(0, MAX_NAME) || 'attachment';

// Checks and stores one file. `input` is a data URL ("data:image/jpeg;base64,...") or plain base64.
// Returns { error } or { file }.
async function addFile(userId, name, input) {
  if (typeof input !== 'string' || !input) return { error: 'Choose a file to attach.' };
  const b64 = input.replace(/^data:[^;,]*;base64,/, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { error: 'That file could not be read. Try another.' };
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0) return { error: 'That file is empty.' };
  if (buf.length > MAX_BYTES) return { error: 'That file is too large. The limit is 700 KB.' };
  const mime = sniff(buf);
  if (!mime) return { error: 'Only photos (JPG or PNG) and PDF files are allowed.' };

  await attachmentsReady;
  const { rows: countRows } = await db.query(
    'SELECT COUNT(*)::int AS n FROM withdrawal_files WHERE user_id = $1',
    [userId]
  );
  const count = Number(countRows[0]?.n || 0);
  if (count >= MAX_FILES) return { error: `You can attach up to ${MAX_FILES} files.` };

  const { rows } = await db.query(
    'INSERT INTO withdrawal_files (user_id, name, mime, size, data) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, mime, size, created_at',
    [userId, cleanName(name), mime, buf.length, b64]
  );
  return { file: { ...rows[0], size: Number(rows[0].size) } };
}

async function listFor(userId) {
  await attachmentsReady;
  const { rows } = await db.query(
    'SELECT id, name, mime, size, created_at FROM withdrawal_files WHERE user_id = $1 ORDER BY id DESC',
    [userId]
  );
  return rows.map((r) => ({ ...r, size: Number(r.size) }));
}

async function listAll() {
  await attachmentsReady;
  const { rows } = await db.query(
    `SELECT f.id, f.name, f.mime, f.size, f.created_at, u.name AS user_name, u.email, a.account_number
       FROM withdrawal_files f
       JOIN users u ON u.id = f.user_id
       LEFT JOIN accounts a ON a.user_id = f.user_id
      ORDER BY f.id DESC LIMIT 500`
  );
  return rows.map((r) => ({ ...r, size: Number(r.size) }));
}

async function getOne(id) {
  if (!/^\d{1,12}$/.test(String(id))) return null; // junk ids are simply "not found"
  await attachmentsReady;
  const { rows } = await db.query(
    'SELECT id, name, mime, size, data, created_at FROM withdrawal_files WHERE id = $1',
    [Number(id)]
  );
  const f = rows[0];
  return f
    ? {
        id: f.id,
        name: f.name,
        mime: f.mime,
        size: Number(f.size),
        created_at: f.created_at,
        data: `data:${f.mime};base64,${f.data}`,
      }
    : null;
}

module.exports = { addFile, listFor, listAll, getOne, MAX_BYTES, MAX_FILES, attachmentsReady };