/**
 * Miner Cat 2 — standalone server
 *
 * Express backend for the Miner Cat 2 digging game.
 * - Accounts: username + bcrypt-hashed password + display name
 * - Cookie sessions (httpOnly)
 * - Server-side game saves, coins leaderboard
 * - Admin: the FIRST registered account automatically becomes admin/owner
 *          and gets a "developer" tag. Admin-only powers via /api/admin.
 *
 * Database: uses Postgres when DATABASE_URL is set (e.g. Neon on Render),
 * otherwise falls back to a local SQLite file via sql.js (WebAssembly, so it
 * runs on any Node version with zero native dependencies).
 *
 * Env vars:
 *   PORT         - port to listen on (hosts set this automatically)
 *   DATABASE_URL - Postgres connection string (persistent storage)
 *   DB_PATH      - SQLite file location for local fallback (default: ./data.sqlite)
 *
 * Security notes:
 * - Passwords are only ever handled as bcrypt hashes; raw passwords and
 *   hashes are never logged and never sent to clients.
 */
'use strict';

const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATABASE_URL = process.env.DATABASE_URL || '';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const SESSION_COOKIE = 'mc2_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_SAVE_BYTES = 200 * 1024;
const USE_PG = DATABASE_URL.length > 0;

// ---------------------------------------------------------------------------
// Database wrappers — both expose the same tiny async API:
//   db.exec(sql)
//   db.prepare(sql) -> { get(...params), all(...params), run(...params) }
// SQL uses `?` placeholders; the pg wrapper translates them to $1, $2, ...
// ---------------------------------------------------------------------------
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}

function createPgDb(pool) {
  return {
    async exec(sql) {
      await pool.query(toPg(sql));
    },
    prepare(sql) {
      const text = toPg(sql);
      return {
        async get(...params) {
          const r = await pool.query(text, params);
          return r.rows[0];
        },
        async all(...params) {
          const r = await pool.query(text, params);
          return r.rows;
        },
        async run(...params) {
          const r = await pool.query(text, params);
          return { changes: r.rowCount || 0 };
        },
      };
    },
  };
}

function createSqlJsDb(SQL) {
  let sqlDb;
  if (fs.existsSync(DB_PATH)) {
    sqlDb = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    sqlDb = new SQL.Database();
  }

  function persist() {
    fs.writeFileSync(DB_PATH, Buffer.from(sqlDb.export()));
  }

  return {
    exec(sql) {
      sqlDb.exec(sql);
    },
    prepare(sql) {
      return {
        get(...params) {
          const stmt = sqlDb.prepare(sql);
          try {
            if (params.length) stmt.bind(params);
            return stmt.step() ? stmt.getAsObject() : undefined;
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const stmt = sqlDb.prepare(sql);
          const rows = [];
          try {
            if (params.length) stmt.bind(params);
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.free();
          }
        },
        run(...params) {
          const stmt = sqlDb.prepare(sql);
          try {
            if (params.length) stmt.bind(params);
            stmt.step();
          } finally {
            stmt.free();
          }
          persist();
          return { changes: sqlDb.getRowsModified() };
        },
      };
    },
  };
}

const SCHEMA_SQLITE = `
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    email         TEXT,
    is_admin      INTEGER NOT NULL DEFAULT 0,
    is_owner      INTEGER NOT NULL DEFAULT 0,
    is_moderator  INTEGER NOT NULL DEFAULT 0,
    is_developer  INTEGER NOT NULL DEFAULT 0,
    banned        INTEGER NOT NULL DEFAULT 0,
    coins         INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS saves (
    user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    save_json  TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_users_coins ON users (coins DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
  CREATE TABLE IF NOT EXISTS broadcasts (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    message    TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  INSERT OR IGNORE INTO broadcasts (id, message) VALUES (1, '');
  CREATE TABLE IF NOT EXISTS scores (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game    TEXT NOT NULL,
    score   REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, game)
  );
  CREATE TABLE IF NOT EXISTS game_likes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game    TEXT NOT NULL,
    PRIMARY KEY (user_id, game)
  );
  CREATE TABLE IF NOT EXISTS chat_servers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS meteor_requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug         TEXT NOT NULL,
    code         TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending',
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    decided_at   TEXT
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL DEFAULT 'other',
    game       TEXT NOT NULL DEFAULT 'The whole site',
    message    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;

const SCHEMA_PG = `
  CREATE TABLE IF NOT EXISTS users (
    id            SERIAL PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    email         TEXT,
    is_admin      INTEGER NOT NULL DEFAULT 0,
    is_owner      INTEGER NOT NULL DEFAULT 0,
    is_moderator  INTEGER NOT NULL DEFAULT 0,
    is_developer  INTEGER NOT NULL DEFAULT 0,
    banned        INTEGER NOT NULL DEFAULT 0,
    coins         INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS saves (
    user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    save_json  TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_users_coins ON users (coins DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
  CREATE TABLE IF NOT EXISTS broadcasts (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    message    TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  INSERT INTO broadcasts (id, message) VALUES (1, '') ON CONFLICT (id) DO NOTHING;
  CREATE TABLE IF NOT EXISTS scores (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game    TEXT NOT NULL,
    score   DOUBLE PRECISION NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, game)
  );
  CREATE TABLE IF NOT EXISTS game_likes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game    TEXT NOT NULL,
    PRIMARY KEY (user_id, game)
  );
  CREATE TABLE IF NOT EXISTS chat_servers (
    id         SERIAL PRIMARY KEY,
    name       TEXT NOT NULL,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS meteor_requests (
    id           SERIAL PRIMARY KEY,
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug         TEXT NOT NULL,
    code         TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at   TIMESTAMPTZ
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id         SERIAL PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL DEFAULT 'other',
    game       TEXT NOT NULL DEFAULT 'The whole site',
    message    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'new',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

async function main() {
  let db;
  if (USE_PG) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: { rejectUnauthorized: false }, // required by Neon and similar hosts
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      keepAlive: true,
    });
    db = createPgDb(pool);
    await db.exec(SCHEMA_PG);
    console.log('Using Postgres database');
  } else {
    const initSqlJs = require('sql.js');
    const SQL = await initSqlJs();
    db = createSqlJsDb(SQL);
    db.exec(SCHEMA_SQLITE);
    console.log('Using local SQLite database at ' + DB_PATH);
  }

  // Migrations for existing databases
  try { await db.exec('ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already exists */ }
  try { await db.exec('ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already exists */ }
  try { await db.exec('ALTER TABLE users ADD COLUMN is_moderator INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already exists */ }
  try { await db.exec('ALTER TABLE users ADD COLUMN is_developer INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already exists */ }
  try { await db.exec('ALTER TABLE users ADD COLUMN hide_tags INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already exists */ }
  try { await db.exec('ALTER TABLE scores ALTER COLUMN score TYPE DOUBLE PRECISION'); } catch (e) { /* sqlite handles big values as REAL automatically */ }
  try { await db.exec('ALTER TABLE users ADD COLUMN orbs INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already exists */ }
  try { await db.exec('ALTER TABLE users ADD COLUMN email TEXT'); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS account_data (
    user_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, key)
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS orb_tasks (
    user_id INTEGER NOT NULL,
    task TEXT NOT NULL,
    period TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    claimed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, task, period)
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS orb_games (
    user_id INTEGER NOT NULL,
    period TEXT NOT NULL,
    game TEXT NOT NULL,
    PRIMARY KEY (user_id, period, game)
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS orb_owned (
    user_id INTEGER NOT NULL,
    item TEXT NOT NULL,
    PRIMARY KEY (user_id, item)
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS orb_equip (
    user_id INTEGER PRIMARY KEY,
    color TEXT,
    title TEXT
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS stripe_events (
    id TEXT PRIMARY KEY
  )`); } catch (e) { /* already exists */ }
  // BIGINT: expires_at/created_at hold Date.now() milliseconds, which
  // overflow Postgres INTEGER (int4) — that 503'd the first pair-code test.
  try { await db.exec(`CREATE TABLE IF NOT EXISTS link_codes (
    code_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at BIGINT NOT NULL
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS pair_codes (
    code_hash TEXT PRIMARY KEY,
    user_id INTEGER,
    token TEXT,
    expires_at BIGINT NOT NULL
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS comet_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at BIGINT NOT NULL
  )`); } catch (e) { /* already exists */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS signin_alerts (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    session_token TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    expires_at BIGINT NOT NULL
  )`); } catch (e) { /* already exists */ }
  for (const alter of [
    'ALTER TABLE link_codes ALTER COLUMN expires_at TYPE BIGINT',
    'ALTER TABLE pair_codes ALTER COLUMN expires_at TYPE BIGINT',
    'ALTER TABLE comet_tokens ALTER COLUMN created_at TYPE BIGINT',
  ]) { try { await db.exec(alter); } catch (e) { /* sqlite / already bigint */ } }
  // The owner is the first registered account and holds all four tags for real.
  // Backfill once so badge display can use the real flags (no admin implies owner).
  try { await db.exec('UPDATE users SET is_owner = 1, is_admin = 1, is_moderator = 1, is_developer = 1 WHERE id = (SELECT MIN(id) FROM users)'); } catch (e) { /* no users yet */ }
  try { await db.exec(`CREATE TABLE IF NOT EXISTS broadcasts (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    message TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`); } catch (e) { /* already exists */ }

  const NOW = USE_PG ? 'NOW()' : "datetime('now')";

  // Prepared statements
  const stmtGetUserById = db.prepare('SELECT * FROM users WHERE id = ?');
  const stmtGetUserAuthByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
  const stmtGetUserAuthByEmail = db.prepare('SELECT * FROM users WHERE lower(email) = ?');
  const stmtCountUsers = db.prepare('SELECT COUNT(*) AS n FROM users');
  const stmtInsertUser = db.prepare(
    'INSERT INTO users (username, password_hash, display_name, email, is_admin, is_owner, is_moderator, is_developer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const stmtUpdateUserCoins = db.prepare('UPDATE users SET coins = ? WHERE id = ?');
  const stmtUpdateAccount = db.prepare('UPDATE users SET username = ?, display_name = ?, email = ? WHERE id = ?');
  const stmtUpdatePassword = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const stmtGetSave = db.prepare('SELECT save_json, updated_at FROM saves WHERE user_id = ?');
  const stmtUpsertSave = db.prepare(
    'INSERT INTO saves (user_id, save_json, updated_at) VALUES (?, ?, ' + NOW + ')' +
    ' ON CONFLICT(user_id) DO UPDATE SET save_json = excluded.save_json, updated_at = ' + NOW
  );
  const stmtInsertSession = db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)');
  const stmtGetSession = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?');
  const stmtDeleteSession = db.prepare('DELETE FROM sessions WHERE token = ?');
  const stmtDeleteUserSessions = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const stmtLeaderboard = db.prepare(
    'SELECT display_name, coins, is_admin, is_owner, is_moderator, is_developer, hide_tags FROM users ORDER BY coins DESC, created_at ASC LIMIT 50'
  );

  // -------------------------------------------------------------------------
  // App setup
  // -------------------------------------------------------------------------
  const app = express();
  app.set('trust proxy', 1); // needed behind a hosting proxy for secure cookies
  app.use(express.json({ limit: '1mb', verify: (req, res, buf) => { if (req.url.startsWith('/api/stripe/webhook')) req.rawBody = buf; } }));
  app.use(cookieParser());

  // DB-free health check (Elliot's white-screen fix, 2026-12-24): the
  // keep-awake ping hits this so Render stays awake without touching Neon.
  app.get('/healthz', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  const isProd = process.env.NODE_ENV === 'production';
  function sessionCookieOptions() {
    return {
      httpOnly: true,
      // 'none' in production so the session also works inside the Squarespace embed (a cross-site iframe, where Lax cookies are withheld); None requires Secure, which prod HTTPS provides.
      sameSite: isProd ? 'none' : 'lax',
      secure: isProd, // hosts serve over HTTPS
      maxAge: SESSION_TTL_MS,
      path: '/',
    };
  }

  // Very light in-memory rate limiter for auth endpoints (per IP).
  const attempts = new Map();
  function rateLimit(max, windowMs) {
    return (req, res, next) => {
      const key = req.ip || 'unknown';
      const now = Date.now();
      const entry = attempts.get(key) || { count: 0, resetAt: now + windowMs };
      if (now > entry.resetAt) {
        entry.count = 0;
        entry.resetAt = now + windowMs;
      }
      entry.count += 1;
      attempts.set(key, entry);
      if (entry.count > max) {
        return res.status(429).json({ error: 'Too many attempts, try again later.' });
      }
      next();
    };
  }

  function newSessionToken() {
    return crypto.randomBytes(32).toString('hex'); // 64 chars
  }

  async function createSession(res, userId) {
    const token = newSessionToken();
    await stmtInsertSession.run(token, userId, Date.now() + SESSION_TTL_MS);
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    return token;
  }

  // Attach req.user (public profile fields only) when a valid session exists.
  // The session normally rides in the mc2_session cookie; inside a cross-site
  // iframe (the Squarespace Portal embed) some browsers block that cookie, so
  // the same token is also accepted as an Authorization: Bearer header — the
  // client stores the token it was given at sign-in and sends it back.
  app.use(async (req, res, next) => {
    req.user = null;
    // Pages/static files never use req.user — only /api/* routes do (the
    // Stripe webhook verifies its signature in-route). Skipping the session
    // DB lookup here means a warm server serves the portal instantly even
    // while Neon is still waking (Elliot's white-screen fix, 2026-12-24).
    if (!req.path.startsWith('/api/') || req.path === '/api/stripe/webhook') return next();
    try {
      let token = req.cookies[SESSION_COOKIE];
      if (!(typeof token === 'string' && token.length === 64)) {
        const auth = req.headers.authorization || '';
        if (auth.startsWith('Bearer ') && auth.slice(7).trim().length === 64) token = auth.slice(7).trim();
      }
      if (typeof token === 'string' && token.length === 64) {
        const row = await stmtGetSession.get(token);
        if (row && Number(row.expires_at) > Date.now()) {
          const user = await stmtGetUserById.get(row.user_id);
          if (user) req.user = user;
        } else if (row) {
          await stmtDeleteSession.run(token); // expired
        }
      }
    } catch (e) {
      console.error('session lookup failed:', e.message);
    }
    next();
  });

  function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    next();
  }

  function requireAdmin(req, res, next) {
    const u = req.user;
    if (!u || !(u.is_admin || u.is_moderator || u.is_developer || u.is_owner)) {
      return res.status(403).json({ error: 'Admin only.' });
    }
    next();
  }

  // Public profile shape — never includes password_hash.
  function publicProfile(u) {
    return {
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      isAdmin: !!u.is_admin,
      isOwner: !!u.is_owner,
      isModerator: !!u.is_moderator,
      isDeveloper: !!u.is_developer,
      hideTags: !!u.hide_tags,
      coins: u.coins,
      orbs: u.orbs || 0,
    };
  }
  async function isOriginalOwner(userId) {
    const r = await db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
    return r && r.id === userId;
  }

  // --- validation helpers ---------------------------------------------------
  function validUsername(v) {
    if (typeof v !== 'string') return false;
    const t = v.trim();
    return t.length >= 3 && t.length <= 32 && /^[A-Za-z0-9._\- ]+$/.test(t);
  }
  function validPassword(v) {
    return typeof v === 'string' && v.length >= 6 && v.length <= 128;
  }
  function validDisplayName(v) {
    return typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 24;
  }
  function validEmail(v) {
    if (typeof v !== 'string') return false;
    const t = v.trim();
    return t.length >= 5 && t.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t);
  }
  function normEmail(v) {
    return typeof v === 'string' ? v.trim().toLowerCase() : '';
  }
  function coinsFromSave(save) {
    const c = Number(save && save.coins);
    return Number.isFinite(c) ? Math.max(0, Math.min(1e12, Math.floor(c))) : 0;
  }

  // -------------------------------------------------------------------------
  // Auth routes
  // -------------------------------------------------------------------------
  app.post('/api/signup', rateLimit(20, 10 * 60 * 1000), async (req, res) => {
    let { username, password, displayName, email } = req.body || {};
    if (typeof username === 'string') username = username.trim(); else username = '';
    email = normEmail(email);
    if (!validPassword(password)) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    if (!validDisplayName(displayName)) return res.status(400).json({ error: 'Display name must be 1-24 characters.' });
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (await stmtGetUserAuthByEmail.get(email)) {
      return res.status(409).json({ error: 'That email already has an account. Try signing in.' });
    }
    if (!username) {
      // Squarespace-style form (Dylan's pick, 2026-11-28): no username field — the account
      // signs in with its email, so a unique username is made from the email's first part.
      let base = email.split('@')[0].replace(/[^A-Za-z0-9._-]/g, '').slice(0, 28);
      if (base.length < 3) base = (base + 'player').slice(0, 28);
      username = base;
      let n = 1;
      while (await stmtGetUserAuthByUsername.get(username)) {
        n += 1;
        if (n > 999) return res.status(409).json({ error: 'Could not create that account. Try a different email.' });
        username = base.slice(0, 32 - String(n).length) + n;
      }
    } else {
      if (!validUsername(username)) return res.status(400).json({ error: 'Username must be 3-32 chars (letters, numbers, spaces, . _ -).' });
      if (await stmtGetUserAuthByUsername.get(username)) {
        return res.status(409).json({ error: 'That username is taken.' });
      }
    }
    const countRow = await stmtCountUsers.get();
    const isFirst = Number(countRow.n) === 0;
    const hash = bcrypt.hashSync(password, 10);
    const f = isFirst ? 1 : 0; // the first account is the owner and holds all four tags
    await stmtInsertUser.run(username, hash, displayName.trim(), email, f, f, f, f);
    const authRow = await stmtGetUserAuthByUsername.get(username);
    const user = await stmtGetUserById.get(authRow.id);
    const sessionToken = await createSession(res, user.id);
    await orbBump(user.id, 'login');
    const profile = publicProfile(user);
    profile.email = user.email || '';
    profile.canGiveTags = await isOriginalOwner(user.id);
    const suCos = await orbCosmetics(user.id);
    profile.nameColor = suCos.nc;
    profile.title = suCos.ttl;
    res.status(201).json({ user: profile, sessionToken });
  });

  app.post('/api/signin', rateLimit(30, 10 * 60 * 1000), async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const ident = username.trim();
    // Sign in with the username OR the account's email (Dylan's rule 2026-11-28).
    let row = null;
    if (ident.includes('@')) row = await stmtGetUserAuthByEmail.get(ident.toLowerCase());
    if (!row) row = await stmtGetUserAuthByUsername.get(ident);
    // Constant-time-ish failure path: always run a bcrypt compare.
    const ok = row ? bcrypt.compareSync(password, row.password_hash) : false;
    if (!ok) return res.status(401).json({ error: 'Invalid sign-in or password.' });
    if (row.banned) return res.status(403).json({ error: 'This account has been banned.' });
    const sessionToken = await createSession(res, row.id);
    let alertId = null;
    if ((req.body || {}).via === 'comet') {
      // Dylan's rule (2026-12-10): signing in on Comet pops up on Arqade
      // asking "was it you?" — Comet waits for the Yes before finishing.
      alertId = crypto.randomBytes(16).toString('hex');
      await db.prepare('INSERT INTO signin_alerts (id, user_id, session_token, status, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(alertId, row.id, sessionToken, 'pending', Date.now() + 10 * 60 * 1000);
    }
    await orbBump(row.id, 'login');
    const userRow = await stmtGetUserById.get(row.id);
    const signinProfile = publicProfile(userRow);
    signinProfile.email = userRow.email || '';
    signinProfile.canGiveTags = await isOriginalOwner(row.id);
    const siCos = await orbCosmetics(row.id);
    signinProfile.nameColor = siCos.nc;
    signinProfile.title = siCos.ttl;
    res.json({ user: signinProfile, sessionToken, alertId });
  });

  app.post('/api/signout', async (req, res) => {
    let token = req.cookies[SESSION_COOKIE];
    if (typeof token !== 'string') {
      const auth = req.headers.authorization || '';
      if (auth.startsWith('Bearer ')) token = auth.slice(7).trim();
    }
    if (typeof token === 'string') await stmtDeleteSession.run(token);
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions());
    res.json({ ok: true });
  });

  app.get('/api/me', async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    const meProfile = publicProfile(req.user);
    meProfile.email = req.user.email || '';
    meProfile.canGiveTags = await isOriginalOwner(req.user.id);
    const meCos = await orbCosmetics(req.user.id);
    meProfile.nameColor = meCos.nc;
    meProfile.title = meCos.ttl;
    res.json({ user: meProfile });
  });


  // "Was it you?" sign-in alerts (2026-12-10): Comet sign-ins wait here for
  // a Yes/No popup on Arqade. No = the Comet session is deleted at once.
  app.get('/api/signin-alerts', requireAuth, async (req, res) => {
    const rows = await db.prepare("SELECT id, expires_at FROM signin_alerts WHERE user_id = ? AND status = 'pending' AND expires_at > ?")
      .all(req.user.id, Date.now());
    res.json({ alerts: rows.map((r) => ({ id: r.id })) });
  });
  app.post('/api/signin-alerts/:id', requireAuth, async (req, res) => {
    const row = await db.prepare('SELECT user_id, session_token, status FROM signin_alerts WHERE id = ?').get(req.params.id);
    if (!row || Number(row.user_id) !== Number(req.user.id)) return res.status(404).json({ error: 'Alert not found.' });
    if (row.status !== 'pending') return res.json({ ok: true, status: row.status });
    const approve = !!(req.body || {}).approve;
    await db.prepare('UPDATE signin_alerts SET status = ? WHERE id = ?').run(approve ? 'approved' : 'denied', req.params.id);
    // Warning only (Dylan): No just tells them to change their password.
    res.json({ ok: true, status: approve ? 'approved' : 'denied' });
  });
  app.get('/api/signin-alerts/:id/status', async (req, res) => {
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const row = await db.prepare('SELECT session_token, status, expires_at FROM signin_alerts WHERE id = ?').get(req.params.id);
    if (!row || !token || row.session_token !== token) return res.status(404).json({ error: 'Alert not found.' });
    if (row.status === 'pending' && Number(row.expires_at) < Date.now()) return res.json({ status: 'expired' });
    res.json({ status: row.status });
  });

  // Comet sign-in link codes (2026-12-10, Dylan's pick): a signed-in player
  // generates a one-time 8-character code here and types it into Comet; Comet's
  // server verifies it with this endpoint. The Arqade password never enters Comet.
  const linkCodeHash = (code) => crypto.createHash('sha256').update(String(code).trim().toUpperCase()).digest('hex');
  app.post('/api/link-code', requireAuth, rateLimit(10, 10 * 60 * 1000), async (req, res) => {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 8; i++) code += alphabet[crypto.randomInt(alphabet.length)];
    await db.prepare('DELETE FROM link_codes WHERE user_id = ?').run(req.user.id);
    await db.prepare('INSERT INTO link_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(linkCodeHash(code), req.user.id, Date.now() + 10 * 60 * 1000);
    res.json({ ok: true, code, expiresInMinutes: 10 });
  });
  app.post('/api/link-code/verify', rateLimit(20, 10 * 60 * 1000), async (req, res) => {
    const code = String((req.body || {}).code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(code)) return res.status(400).json({ error: 'Bad code.' });
    const row = await db.prepare('SELECT user_id, expires_at FROM link_codes WHERE code_hash = ?').get(linkCodeHash(code));
    if (!row) return res.status(401).json({ error: 'Code not recognized.' });
    await db.prepare('DELETE FROM link_codes WHERE code_hash = ?').run(linkCodeHash(code)); // one-time use
    if (Number(row.expires_at) < Date.now()) return res.status(401).json({ error: 'Code expired — make a new one on Arqade.' });
    const user = await stmtGetUserById.get(row.user_id);
    if (!user || user.banned) return res.status(401).json({ error: 'Account unavailable.' });
    const p = publicProfile(user);
    res.json({ ok: true, user: { id: p.id, username: p.username, displayName: p.displayName, isOwner: p.isOwner, isAdmin: p.isAdmin, isModerator: p.isModerator, isDeveloper: p.isDeveloper } });
  });


  // Comet sign-in Option 2 (2026-12-10, Dylan's pick): Comet shows a code,
  // the player opens Arqade signed in and enters the code here to approve.
  // Arqade issues the Comet session token; Comet polls for it once.
  const newCode8 = () => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 8; i++) c += a[crypto.randomInt(a.length)]; return c; };
  app.post('/api/pair/start', rateLimit(20, 10 * 60 * 1000), async (req, res) => {
    const code = newCode8();
    await db.prepare('INSERT INTO pair_codes (code_hash, user_id, token, expires_at) VALUES (?, NULL, NULL, ?)')
      .run(linkCodeHash(code), Date.now() + 10 * 60 * 1000);
    res.json({ ok: true, code, expiresInMinutes: 10 });
  });
  app.post('/api/pair/approve', requireAuth, rateLimit(20, 10 * 60 * 1000), async (req, res) => {
    const code = String((req.body || {}).code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{8}$/.test(code)) return res.status(400).json({ error: 'That code should be 8 characters.' });
    const row = await db.prepare('SELECT user_id, expires_at FROM pair_codes WHERE code_hash = ?').get(linkCodeHash(code));
    if (!row) return res.status(401).json({ error: 'Code not recognized — check Comet for a fresh one.' });
    if (row.user_id) return res.status(401).json({ error: 'That code was already approved.' });
    if (Number(row.expires_at) < Date.now()) return res.status(401).json({ error: 'Code expired — tap Sign in on Comet for a new one.' });
    const token = crypto.randomBytes(32).toString('hex');
    await db.prepare('UPDATE pair_codes SET user_id = ?, token = ? WHERE code_hash = ?').run(req.user.id, token, linkCodeHash(code));
    await db.prepare('INSERT INTO comet_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)')
      .run(crypto.createHash('sha256').update(token).digest('hex'), req.user.id, Date.now());
    res.json({ ok: true });
  });
  app.post('/api/pair/status', rateLimit(120, 10 * 60 * 1000), async (req, res) => {
    const code = String((req.body || {}).code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(code)) return res.status(400).json({ error: 'Bad code.' });
    const row = await db.prepare('SELECT user_id, token, expires_at FROM pair_codes WHERE code_hash = ?').get(linkCodeHash(code));
    if (!row) return res.status(404).json({ error: 'gone' });
    if (Number(row.expires_at) < Date.now()) { await db.prepare('DELETE FROM pair_codes WHERE code_hash = ?').run(linkCodeHash(code)); return res.status(410).json({ error: 'expired' }); }
    if (!row.user_id || !row.token) return res.json({ ok: true, approved: false });
    await db.prepare('DELETE FROM pair_codes WHERE code_hash = ?').run(linkCodeHash(code)); // token handed over once
    const user = await stmtGetUserById.get(row.user_id);
    if (!user || user.banned) return res.status(401).json({ error: 'Account unavailable.' });
    const p = publicProfile(user);
    res.json({ ok: true, approved: true, token: row.token, user: { id: p.id, username: p.username, displayName: p.displayName, isOwner: p.isOwner, isAdmin: p.isAdmin, isModerator: p.isModerator, isDeveloper: p.isDeveloper } });
  });
  app.get('/api/pair/me', async (req, res) => {
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Not signed in.' });
    const th = crypto.createHash('sha256').update(auth.slice(7).trim()).digest('hex');
    const row = await db.prepare('SELECT user_id FROM comet_tokens WHERE token_hash = ?').get(th);
    if (!row) return res.status(401).json({ error: 'Not signed in.' });
    const user = await stmtGetUserById.get(row.user_id);
    if (!user || user.banned) return res.status(401).json({ error: 'Account unavailable.' });
    const p = publicProfile(user);
    res.json({ ok: true, user: { id: p.id, username: p.username, displayName: p.displayName } });
  });

  // -------------------------------------------------------------------------
  // Saves
  // -------------------------------------------------------------------------
  app.get('/api/save', requireAuth, async (req, res) => {
    const row = await stmtGetSave.get(req.user.id);
    if (!row) return res.status(404).json({ error: 'No save yet.' });
    res.json({ save: JSON.parse(row.save_json), updatedAt: row.updated_at });
  });

  app.post('/api/save', requireAuth, async (req, res) => {
    const { save } = req.body || {};
    if (!save || typeof save !== 'object' || Array.isArray(save)) {
      return res.status(400).json({ error: 'Invalid save data.' });
    }
    const json = JSON.stringify(save);
    if (json.length > MAX_SAVE_BYTES) {
      return res.status(413).json({ error: 'Save data too large.' });
    }
    await stmtUpsertSave.run(req.user.id, json);
    await stmtUpdateUserCoins.run(coinsFromSave(save), req.user.id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Leaderboard — ranked by coins, shows display names (+ developer tag)
  // -------------------------------------------------------------------------
  app.get('/api/leaderboard', async (req, res) => {
    const rows = await stmtLeaderboard.all();
    res.json({
      leaderboard: rows.map((r) => ({
        displayName: r.display_name,
        coins: r.coins,
        tags: r.hide_tags ? {} : {
          owner: !!r.is_owner,
          admin: !!r.is_admin,
          moderator: !!r.is_moderator,
          developer: !!r.is_developer,
        },
      })),
    });
  });

  app.get('/api/broadcast', async (req, res) => {
    const row = await db.prepare('SELECT message FROM broadcasts WHERE id = 1').get();
    res.json({ message: row ? row.message : '' });
  });

  // -------------------------------------------------------------------------
  // Portal game scores — the Miner Cat account is the one site account.
  // -------------------------------------------------------------------------
  const PORTAL_GAMES = ['snake', 'breakout', 'flappy', 'memory', '2048', 'clicker', 'pong', 'minesweeper', 'invaders', 'lander', 'racer', 'word', 'pursuit3d', 'clickersim', 'bloxcraft'];
  const isPortalGame = game => PORTAL_GAMES.includes(game) || /^micro-[a-z0-9-]{3,50}$/.test(game);
  app.post('/api/scores', requireAuth, async (req, res) => {
    const game = String((req.body || {}).game || '');
    const score = Math.floor(Number((req.body || {}).score));
    if (!isPortalGame(game)) return res.status(400).json({ error: 'Unknown game.' });
    const cap = game === 'clickersim' ? 1e308 : 1000000; /* clicker earnings are exponential — the score column is a float, so any finite number fits */
    if (!Number.isFinite(score) || score < 0 || score > cap) return res.status(400).json({ error: 'Bad score.' });
    let storedScore = score;
    if (game !== 'clickersim' && (await orbPassOwned(req.user.id, game))) storedScore = Math.floor(score * 2);
    const existing = await db.prepare('SELECT score FROM scores WHERE user_id = ? AND game = ?').get(req.user.id, game);
    if (!existing) {
      await db.prepare('INSERT INTO scores (user_id, game, score) VALUES (?, ?, ?)').run(req.user.id, game, storedScore);
    } else if (storedScore > existing.score || game === 'clickersim') {
      /* clickersim's board follows the player's CURRENT save (lifetime earned), so it always
         updates as they play — best-ever semantics froze it behind an old boosted best. */
      await db.prepare('UPDATE scores SET score = ? WHERE user_id = ? AND game = ?').run(storedScore, req.user.id, game);
    }
    await orbPlay(req.user.id, game);
    const mine = await db.prepare('SELECT score FROM scores WHERE user_id = ? AND game = ?').get(req.user.id, game);
    res.json({ ok: true, best: mine ? mine.score : score });
  });

  app.get('/api/scores/:game', async (req, res) => {
    const game = String(req.params.game || '');
    if (!isPortalGame(game)) return res.status(400).json({ error: 'Unknown game.' });
    const rows = await db.prepare(
      `SELECT u.display_name, u.is_owner, u.is_admin, u.is_moderator, u.is_developer, u.hide_tags, s.score
       FROM scores s JOIN users u ON u.id = s.user_id
       WHERE s.game = ? ORDER BY s.score DESC LIMIT 10`
    ).all(game);
    res.json({
      game,
      scores: rows.map((r) => ({
        displayName: r.display_name,
        score: Number(r.score),
        tags: r.hide_tags ? {} : {
          owner: !!r.is_owner,
          admin: !!r.is_admin,
          moderator: !!r.is_moderator,
          developer: !!r.is_developer,
        },
      })),
    });
  });

  // -------------------------------------------------------------------------
  // Portal game likes — one like per player per game; counts are public.
  // -------------------------------------------------------------------------
  const LIKE_GAMES = [...PORTAL_GAMES, 'mining', 'chat', 'browser', 'settings', 'meteor', 'feedback', 'shop'];
  app.get('/api/likes', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = await db.prepare('SELECT game, COUNT(*) AS n FROM game_likes GROUP BY game').all();
    const counts = {};
    for (const r of rows) counts[r.game] = Number(r.n);
    let mine = [];
    if (req.user) {
      const my = await db.prepare('SELECT game FROM game_likes WHERE user_id = ?').all(req.user.id);
      mine = my.map((r) => r.game);
    }
    res.json({ counts, mine });
  });
  app.post('/api/likes', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const game = String((req.body || {}).game || '');
    if (!LIKE_GAMES.includes(game)) return res.status(400).json({ error: 'Unknown game.' });
    const existing = await db.prepare('SELECT user_id FROM game_likes WHERE user_id = ? AND game = ?').get(req.user.id, game);
    let liked;
    if (existing) {
      await db.prepare('DELETE FROM game_likes WHERE user_id = ? AND game = ?').run(req.user.id, game);
      liked = false;
    } else {
      await db.prepare('INSERT INTO game_likes (user_id, game) VALUES (?, ?)').run(req.user.id, game);
      liked = true;
      await orbBump(req.user.id, 'like');
    }
    const row = await db.prepare('SELECT COUNT(*) AS n FROM game_likes WHERE game = ?').get(game);
    res.json({ ok: true, game, liked, count: Number(row ? row.n : 0) });
  });

  // -------------------------------------------------------------------------
  // Orbs — the global Arqade currency. Earned from daily/weekly tasks,
  // balance lives on the users row; the server decides every reward.
  // -------------------------------------------------------------------------
  const ORB_TASKS = [
    { key: 'login',    name: 'Daily login',           icon: '🌅', reward: 10, target: 1,  freq: 'daily' },
    { key: 'play1',    name: 'Play 3 games',           icon: '🎮', reward: 20, target: 3,  freq: 'daily' },
    { key: 'play3',    name: 'Play 5 different games', icon: '🎲', reward: 40, target: 5,  freq: 'daily' },
    { key: 'chat',     name: 'Send 3 chat messages',   icon: '💬', reward: 15, target: 3,  freq: 'daily' },
    { key: 'like',     name: 'Like 3 games',           icon: '👍', reward: 15, target: 3,  freq: 'daily' },
    { key: 'play10',   name: 'Play 25 times',          icon: '🔥', reward: 150, target: 25, freq: 'weekly' },
    { key: 'feedback', name: 'Send 2 feedback',        icon: '💌', reward: 60, target: 2,  freq: 'weekly' },
    { key: 'games5',   name: 'Try 8 different games',  icon: '🌍', reward: 100, target: 8,  freq: 'weekly' },
  ];
  function orbPeriods() {
    const parts = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach((p) => { parts[p.type] = p.value; });
    const day = parts.year + '-' + parts.month + '-' + parts.day;
    const dt = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
    const mon = new Date(dt); mon.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
    const thu = new Date(mon); thu.setUTCDate(mon.getUTCDate() + 3);
    const jan4 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
    const firstMon = new Date(jan4); firstMon.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
    const week = thu.getUTCFullYear() + '-W' + String(1 + Math.round((thu - firstMon) / (7 * 24 * 3600 * 1000) - 3 / 7)).padStart(2, '0');
    return { day, week };
  }
  async function orbCount(userId, task, period) {
    const ex = await db.prepare('SELECT progress FROM orb_tasks WHERE user_id = ? AND task = ? AND period = ?').get(userId, task, period);
    if (!ex) await db.prepare('INSERT INTO orb_tasks (user_id, task, period, progress, claimed) VALUES (?, ?, ?, 1, 0)').run(userId, task, period);
    else await db.prepare('UPDATE orb_tasks SET progress = progress + 1 WHERE user_id = ? AND task = ? AND period = ?').run(userId, task, period);
  }
  async function orbBump(userId, kind) {
    try {
      if (!userId) return;
      const { day, week } = orbPeriods();
      if (kind === 'login') await orbCount(userId, 'login', day);
      else if (kind === 'chat') await orbCount(userId, 'chat', day);
      else if (kind === 'like') await orbCount(userId, 'like', day);
      else if (kind === 'feedback') await orbCount(userId, 'feedback', week);
    } catch (e) { /* Orbs must never break the main flow */ }
  }
  const orbPlayLast = new Map(); // userId -> last time a play counted (anti-farm spacing)
  async function orbPlay(userId, game) {
    try {
      const { day, week } = orbPeriods();
      const now = Date.now();
      const counted = now - (orbPlayLast.get(userId) || 0) >= 120000;
      if (counted) orbPlayLast.set(userId, now);
      for (const p of [day, week]) {
        if (counted) {
          const ex = await db.prepare('SELECT progress FROM orb_tasks WHERE user_id = ? AND task = ? AND period = ?').get(userId, 'plays', p);
          if (!ex) await db.prepare('INSERT INTO orb_tasks (user_id, task, period, progress, claimed) VALUES (?, ?, ?, 1, 0)').run(userId, 'plays', p);
          else await db.prepare('UPDATE orb_tasks SET progress = progress + 1 WHERE user_id = ? AND task = ? AND period = ?').run(userId, 'plays', p);
        }
        try { await db.prepare('INSERT INTO orb_games (user_id, period, game) VALUES (?, ?, ?)').run(userId, p, game); } catch (e) { /* already counted */ }
      }
    } catch (e) { /* Orbs must never break the main flow */ }
  }
  // Gamepasses — bought with Orbs inside each game, owned forever (orb_owned rows 'pass-<game>').
  // Featured games' passes cost 250 Orbs; every other game's costs 100 (raised 2026-12-10
  // from 10/2 at Dylan's call — one claimed daily reward used to buy a 2X outright;
  // daily tasks pay 100/day, so a regular pass is a full day of tasks, Featured ~2.5 days).
  const ORB_PASS_GAMES = [...PORTAL_GAMES, 'mining'];
  const ORB_PASS_FEATURED = ['pursuit3d', 'racer', 'mining'];
  const orbPassPrice = game => (ORB_PASS_FEATURED.includes(game) ? 250 : 100);
  async function orbPassOwned(userId, game) {
    const r = await db.prepare('SELECT item FROM orb_owned WHERE user_id = ? AND item = ?').get(userId, 'pass-' + game);
    return !!r;
  }
  app.get('/api/orbs/pass', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const game = String(req.query.game || '');
    if (!ORB_PASS_GAMES.includes(game)) return res.status(400).json({ error: 'No gamepass for that game.' });
    const u = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(req.user.id);
    res.json({ game, price: orbPassPrice(game), owned: await orbPassOwned(req.user.id, game), orbs: u ? u.orbs : 0 });
  });
  app.post('/api/orbs/buy-pass', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const game = String((req.body || {}).game || '');
    if (!ORB_PASS_GAMES.includes(game)) return res.status(400).json({ error: 'No gamepass for that game.' });
    if (await orbPassOwned(req.user.id, game)) return res.status(400).json({ error: 'You already own this gamepass.' });
    const price = orbPassPrice(game);
    const u = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(req.user.id);
    if (!u || u.orbs < price) return res.status(400).json({ error: 'Not enough Orbs — earn more from tasks in the Orb Shop.' });
    await db.prepare('UPDATE users SET orbs = orbs - ? WHERE id = ?').run(price, req.user.id);
    await db.prepare('INSERT INTO orb_owned (user_id, item) VALUES (?, ?)').run(req.user.id, 'pass-' + game);
    const after = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(req.user.id);
    res.json({ ok: true, game, price, orbs: after ? after.orbs : 0 });
  });
  async function orbTaskStates(userId) {
    const { day, week } = orbPeriods();
    const rows = await db.prepare('SELECT task, period, progress, claimed FROM orb_tasks WHERE user_id = ? AND (period = ? OR period = ?)').all(userId, day, week);
    const map = {};
    for (const r of rows) map[r.task + '|' + r.period] = r;
    const dRow = await db.prepare('SELECT COUNT(*) AS n FROM orb_games WHERE user_id = ? AND period = ?').get(userId, day);
    const wRow = await db.prepare('SELECT COUNT(*) AS n FROM orb_games WHERE user_id = ? AND period = ?').get(userId, week);
    const distinct = { daily: Number(dRow ? dRow.n : 0), weekly: Number(wRow ? wRow.n : 0) };
    return ORB_TASKS.map((t) => {
      const period = t.freq === 'daily' ? day : week;
      let progress;
      if (t.key === 'play1' || t.key === 'play10') { const r = map['plays|' + period]; progress = r ? Number(r.progress) : 0; }
      else if (t.key === 'play3' || t.key === 'games5') progress = distinct[t.freq];
      else { const r = map[t.key + '|' + period]; progress = r ? Number(r.progress) : 0; }
      const crow = map[t.key + '|' + period];
      const claimed = !!(crow && crow.claimed);
      progress = Math.min(progress, t.target);
      return { key: t.key, name: t.name, icon: t.icon, reward: t.reward, target: t.target, freq: t.freq, progress, claimed, ready: !claimed && progress >= t.target };
    });
  }
  app.get('/api/orbs', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const u = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(req.user.id);
    res.json({ orbs: Number(u ? u.orbs : 0), tasks: await orbTaskStates(req.user.id) });
  });
  app.post('/api/orbs/claim', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const key = String((req.body || {}).task || '');
    const def = ORB_TASKS.find((t) => t.key === key);
    if (!def) return res.status(400).json({ error: 'Unknown task.' });
    const states = await orbTaskStates(req.user.id);
    const st = states.find((t) => t.key === key);
    if (!st.ready) return res.status(400).json({ error: st.claimed ? 'Already claimed.' : 'Task not finished yet.' });
    const { day, week } = orbPeriods();
    const period = def.freq === 'daily' ? day : week;
    const ex = await db.prepare('SELECT claimed FROM orb_tasks WHERE user_id = ? AND task = ? AND period = ?').get(req.user.id, key, period);
    if (ex && ex.claimed) return res.status(400).json({ error: 'Already claimed.' });
    if (!ex) await db.prepare('INSERT INTO orb_tasks (user_id, task, period, progress, claimed) VALUES (?, ?, ?, ?, 1)').run(req.user.id, key, period, st.progress);
    else await db.prepare('UPDATE orb_tasks SET claimed = 1 WHERE user_id = ? AND task = ? AND period = ?').run(req.user.id, key, period);
    await db.prepare('UPDATE users SET orbs = orbs + ? WHERE id = ?').run(def.reward, req.user.id);
    const u = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(req.user.id);
    res.json({ ok: true, orbs: Number(u ? u.orbs : 0), tasks: await orbTaskStates(req.user.id) });
  });

  // The Orb shop — cosmetics only for now: name colors + titles, worn in
  // chat and on the portal. Prices and effects are decided here, server-side.
  const ORB_SHOP = [
    { id: 'color-gold',    type: 'color', name: 'Gold Name',     icon: '🥇', price: 150, desc: 'Your name shines gold in chat and on the portal.', value: 'gold' },
    { id: 'color-cyan',    type: 'color', name: 'Ice Cyan Name', icon: '❄️', price: 120, desc: 'Your name in icy cyan in chat and on the portal.', value: 'cyan' },
    { id: 'color-pink',    type: 'color', name: 'Pink Name',     icon: '🌸', price: 120, desc: 'Your name in pink in chat and on the portal.', value: 'pink' },
    { id: 'color-rainbow', type: 'color', name: 'Rainbow Name',  icon: '🌈', price: 400, desc: 'Your name in full rainbow in chat and on the portal.', value: 'rainbow' },
    { id: 'title-fire',    type: 'title', name: 'On Fire',     icon: '🔥', price: 180, desc: 'Title shown after your name: 🔥 On Fire.', value: '🔥 On Fire' },
    { id: 'title-rocket',  type: 'title', name: 'Rocket',      icon: '🚀', price: 200, desc: 'Title shown after your name: 🚀 Rocket.', value: '🚀 Rocket' },
    { id: 'title-star',    type: 'title', name: 'Star Player', icon: '🌟', price: 250, desc: 'Title shown after your name: 🌟 Star Player.', value: '🌟 Star Player' },
    { id: 'title-dragon',  type: 'title', name: 'Dragon',      icon: '🐉', price: 350, desc: 'Title shown after your name: 🐉 Dragon.', value: '🐉 Dragon' },
    { id: 'title-royal',   type: 'title', name: 'Royalty',     icon: '👑', price: 500, desc: 'Title shown after your name: 👑 Royalty.', value: '👑 Royalty' },
  ];
  async function orbEquipRow(userId) {
    return db.prepare('SELECT color, title FROM orb_equip WHERE user_id = ?').get(userId);
  }
  async function orbCosmetics(userId) {
    try {
      const eq = await orbEquipRow(userId);
      if (!eq) return { nc: null, ttl: null };
      const c = ORB_SHOP.find((i) => i.id === eq.color);
      const t = ORB_SHOP.find((i) => i.id === eq.title);
      return { nc: c ? c.value : null, ttl: t ? t.value : null };
    } catch (e) { return { nc: null, ttl: null }; }
  }
  async function orbShopState(userId) {
    const u = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(userId);
    const ownedRows = await db.prepare('SELECT item FROM orb_owned WHERE user_id = ?').all(userId);
    const owned = new Set(ownedRows.map((r) => r.item));
    const eq = await orbEquipRow(userId);
    return {
      orbs: Number(u ? u.orbs : 0),
      items: ORB_SHOP.map((i) => ({ id: i.id, type: i.type, name: i.name, icon: i.icon, price: i.price, desc: i.desc, owned: owned.has(i.id), equipped: !!eq && (eq.color === i.id || eq.title === i.id) })),
    };
  }
  app.get('/api/orbs/shop', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await orbShopState(req.user.id));
  });
  app.post('/api/orbs/buy', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const item = ORB_SHOP.find((i) => i.id === String((req.body || {}).item || ''));
    if (!item) return res.status(400).json({ error: 'Unknown item.' });
    const owned = await db.prepare('SELECT item FROM orb_owned WHERE user_id = ? AND item = ?').get(req.user.id, item.id);
    if (owned) return res.status(400).json({ error: 'You already own that.' });
    const u = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(req.user.id);
    if (!u || Number(u.orbs) < item.price) return res.status(400).json({ error: 'Not enough Orbs.' });
    await db.prepare('UPDATE users SET orbs = orbs - ? WHERE id = ?').run(item.price, req.user.id);
    await db.prepare('INSERT INTO orb_owned (user_id, item) VALUES (?, ?)').run(req.user.id, item.id);
    res.json({ ok: true, ...(await orbShopState(req.user.id)) });
  });
  app.post('/api/orbs/equip', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = String((req.body || {}).item || '');
    const ex = await orbEquipRow(req.user.id);
    const cur = { color: ex ? ex.color : null, title: ex ? ex.title : null };
    if (id === 'none-color') cur.color = null;
    else if (id === 'none-title') cur.title = null;
    else {
      const item = ORB_SHOP.find((i) => i.id === id);
      if (!item) return res.status(400).json({ error: 'Unknown item.' });
      const owned = await db.prepare('SELECT item FROM orb_owned WHERE user_id = ? AND item = ?').get(req.user.id, item.id);
      if (!owned) return res.status(400).json({ error: 'You do not own that yet.' });
      cur[item.type] = item.id;
    }
    await db.prepare('DELETE FROM orb_equip WHERE user_id = ?').run(req.user.id);
    await db.prepare('INSERT INTO orb_equip (user_id, color, title) VALUES (?, ?, ?)').run(req.user.id, cur.color, cur.title);
    res.json({ ok: true, ...(await orbShopState(req.user.id)) });
  });

  // -------------------------------------------------------------------------
  // Stripe PREP — real-money Orbs packs. Everything below is INERT until a
  // parent connects Stripe and the server has STRIPE_SECRET_KEY +
  // STRIPE_WEBHOOK_SECRET in its environment. Until then the packs endpoint
  // reports ready:false, checkout answers 503, and the webhook answers 503.
  // No Stripe SDK: plain REST for Checkout + HMAC signature verification.
  // -------------------------------------------------------------------------
  const ORB_PACKS = [
    { id: 'pack-200',  name: '200 Orbs',    orbs: 200,  cents: 99 },
    { id: 'pack-1200', name: '1,200 Orbs',  orbs: 1200, cents: 499 },
    { id: 'pack-3000', name: '3,000 Orbs',  orbs: 3000, cents: 999 },
    { id: 'pack-7500', name: '7,500 Orbs',  orbs: 7500, cents: 1999 },
  ];
  function stripeReady() { return !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET); }
  app.get('/api/orbs/packs', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ready: stripeReady(), packs: ORB_PACKS.map((p) => ({ id: p.id, name: p.name, orbs: p.orbs, price: '$' + (p.cents / 100).toFixed(2) })) });
  });
  app.post('/api/orbs/checkout', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!stripeReady()) return res.status(503).json({ error: 'Money purchases are not switched on yet.' });
    const pack = ORB_PACKS.find((p) => p.id === String((req.body || {}).pack || ''));
    if (!pack) return res.status(400).json({ error: 'Unknown pack.' });
    try {
      const origin = 'https://' + req.get('host');
      const form = new URLSearchParams();
      form.set('mode', 'payment');
      form.set('success_url', origin + '/games/shop?bought=' + pack.id);
      form.set('cancel_url', origin + '/games/shop?cancelled=1');
      form.set('line_items[0][quantity]', '1');
      form.set('line_items[0][price_data][currency]', 'usd');
      form.set('line_items[0][price_data][unit_amount]', String(pack.cents));
      form.set('line_items[0][price_data][product_data][name]', pack.name + ' — Arqade Orbs');
      form.set('metadata[userId]', String(req.user.id));
      form.set('metadata[packId]', pack.id);
      form.set('payment_intent_data[metadata][userId]', String(req.user.id));
      form.set('payment_intent_data[metadata][packId]', pack.id);
      const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) return res.status(502).json({ error: 'Stripe could not start checkout.' });
      res.json({ url: d.url });
    } catch (e) { res.status(502).json({ error: 'Stripe could not start checkout.' }); }
  });
  app.post('/api/stripe/webhook', async (req, res) => {
    if (!stripeReady()) return res.status(503).json({ error: 'Not configured.' });
    const raw = req.rawBody;
    if (!raw) return res.status(400).json({ error: 'No raw body.' });
    let verified = false;
    try {
      const parts = {};
      for (const kv of String(req.get('stripe-signature') || '').split(',')) {
        const i = kv.indexOf('=');
        if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
      }
      const expected = crypto.createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(parts.t + '.' + raw.toString('utf8')).digest('hex');
      verified = !!parts.v1 && expected === parts.v1 && Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
    } catch (e) { verified = false; }
    if (!verified) return res.status(400).json({ error: 'Bad signature.' });
    let event;
    try { event = JSON.parse(raw.toString('utf8')); } catch (e) { return res.status(400).json({ error: 'Bad JSON.' }); }
    if (event.type === 'checkout.session.completed') {
      const sess = event.data && event.data.object ? event.data.object : {};
      const md = sess.metadata || {};
      const pack = ORB_PACKS.find((p) => p.id === md.packId);
      const userId = parseInt(md.userId, 10);
      if (pack && Number.isInteger(userId) && sess.payment_status === 'paid') {
        const seen = await db.prepare('SELECT id FROM stripe_events WHERE id = ?').get(event.id);
        if (!seen) {
          await db.prepare('INSERT INTO stripe_events (id) VALUES (?)').run(event.id);
          await db.prepare('UPDATE users SET orbs = orbs + ? WHERE id = ?').run(pack.orbs, userId);
        }
      }
    }
    res.json({ received: true });
  });

  // -------------------------------------------------------------------------
  // Arqade Chat servers — player-created chat rooms next to the public lobby.
  // The list is public; creating and deleting need a signed-in account.
  // -------------------------------------------------------------------------
  app.get('/api/chat/servers', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = await db.prepare(
      'SELECT cs.id, cs.name, cs.owner_id, u.display_name AS owner_name FROM chat_servers cs JOIN users u ON u.id = cs.owner_id ORDER BY cs.id'
    ).all();
    const me = req.user;
    res.json({
      lobbyCount: lobbyRoomCount('lobby'),
      servers: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        owner: r.owner_name,
        mine: !!me && Number(r.owner_id) === me.id,
        canDelete: !!me && (Number(r.owner_id) === me.id || !!me.is_admin || !!me.is_owner || !!me.is_moderator || !!me.is_developer),
        count: lobbyRoomCount('srv:' + r.id),
      })),
    });
  });

  app.post('/api/chat/servers', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const name = String((req.body || {}).name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 28) return res.status(400).json({ error: 'Server names are 2-28 characters.' });
    if (!/^[A-Za-z0-9][A-Za-z0-9 '\-.!]*$/.test(name)) return res.status(400).json({ error: 'Use letters, numbers, spaces and basic punctuation only.' });
    if (['public lobby', 'lobby', 'public', 'arqade chat'].includes(name.toLowerCase())) return res.status(400).json({ error: 'That name is reserved.' });
    const dupe = await db.prepare('SELECT id FROM chat_servers WHERE LOWER(name) = LOWER(?)').get(name);
    if (dupe) return res.status(409).json({ error: 'A server with that name already exists.' });
    const mineCount = await db.prepare('SELECT COUNT(*) AS n FROM chat_servers WHERE owner_id = ?').get(req.user.id);
    if (Number(mineCount ? mineCount.n : 0) >= 3) return res.status(400).json({ error: 'You can have up to 3 servers.' });
    await db.prepare('INSERT INTO chat_servers (name, owner_id) VALUES (?, ?)').run(name, req.user.id);
    const row = await db.prepare('SELECT id FROM chat_servers WHERE owner_id = ? AND name = ? ORDER BY id DESC LIMIT 1').get(req.user.id, name);
    res.json({ ok: true, server: { id: Number(row.id), name, owner: req.user.display_name, mine: true, canDelete: true, count: 0 } });
  });

  app.delete('/api/chat/servers/:id', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad server id.' });
    const row = await db.prepare('SELECT * FROM chat_servers WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'No such server.' });
    const u = req.user;
    if (!(Number(row.owner_id) === u.id || u.is_admin || u.is_owner || u.is_moderator || u.is_developer)) {
      return res.status(403).json({ error: 'Only the server owner or an admin can delete it.' });
    }
    await db.prepare('DELETE FROM chat_servers WHERE id = ?').run(id);
    kickLobbyRoom('srv:' + id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Meteor 1.0 publishing — Meteor can push a NEW game page it generated
  // straight to GitHub (which auto-deploys the site). The OWNER publishes
  // directly. Players with the DEVELOPER tag get Code mode too, but their
  // pages go to the owner as a request (with a live preview) and only the
  // owner's approval publishes them. Hard limits for everyone: brand-new
  // public/games/<slug>.html files only, the file must not already exist,
  // complete HTML pages only, throttled. The key comes from the GITHUB_TOKEN
  // environment variable and never leaves this server.
  // -------------------------------------------------------------------------
  function requireOwner(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    if (!req.user.is_owner) return res.status(403).json({ error: 'Owner only.' });
    next();
  }
  function requireCoder(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    if (!(req.user.is_owner || req.user.is_developer)) return res.status(403).json({ error: 'Code mode is for the owner and developer-tag players.' });
    next();
  }
  function meteorPageError(slug, code) {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) return 'Bad page name.';
    if (typeof code !== 'string' || code.length < 200 || code.length > 200000) return 'That code is the wrong size to publish.';
    if (!/^\s*<!DOCTYPE html>/i.test(code) || !/<\/html>\s*$/i.test(code.trim())) return 'Only complete game pages can be published.';
    return null;
  }
  async function meteorPublish(slug, code, via) {
    const token = process.env.GITHUB_TOKEN;
    if (!token) return { ok: false, status: 503, error: 'Push is not set up on this server yet (no GITHUB_TOKEN).' };
    if (typeof fetch !== 'function') return { ok: false, status: 500, error: 'This server cannot reach GitHub from here.' };
    const apiUrl = 'https://api.github.com/repos/Dylan-Developer123/Arqade/contents/public/games/' + slug + '.html';
    const ghHeaders = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Arqade-Meteor-Publish' };
    try {
      const head = await fetch(apiUrl, { headers: ghHeaders });
      if (head.status === 200) return { ok: false, status: 409, error: 'A page with that name already exists — Meteor can only add new pages.' };
      if (head.status !== 404) return { ok: false, status: 502, error: 'GitHub check failed (' + head.status + '). The token may be wrong or expired.' };
      const put = await fetch(apiUrl, {
        method: 'PUT',
        headers: { ...ghHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Meteor 1.2: add game page ' + slug + (via ? ' (' + via + ')' : ''), content: Buffer.from(code, 'utf8').toString('base64') }),
      });
      if (!put.ok) return { ok: false, status: 502, error: 'GitHub refused the publish (' + put.status + ').' };
      const data = await put.json().catch(() => null);
      return { ok: true, commit: data && data.commit ? String(data.commit.sha).slice(0, 7) : null };
    } catch (e) {
      return { ok: false, status: 502, error: 'Could not reach GitHub just now. Try again in a bit.' };
    }
  }
  function meteorThrottle(map, userId, minGapMs, maxPerHour) {
    const now = Date.now();
    const log = (map.get(userId) || []).filter((t) => now - t < 3600 * 1000);
    if (log.length && now - log[log.length - 1] < minGapMs) return 'Slow down — one every 15 seconds.';
    if (log.length >= maxPerHour) return 'Limit reached for this hour.';
    log.push(now);
    map.set(userId, log);
    return null;
  }

  app.get('/api/meteor/push-status', requireOwner, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ available: !!process.env.GITHUB_TOKEN });
  });

  // Who can use Code mode, and how (direct publish vs request)?
  app.get('/api/meteor/access', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const u = req.user;
    res.json({
      code: !!(u.is_owner || u.is_developer),
      canPublish: !!u.is_owner,
      pushAvailable: !!process.env.GITHUB_TOKEN,
    });
  });

  const meteorPublishLog = new Map(); // owner direct publishes
  app.post('/api/meteor/publish', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const slug = String((req.body || {}).slug || '');
    const code = (req.body || {}).code;
    const bad = meteorPageError(slug, code);
    if (bad) return res.status(400).json({ error: bad });
    const slow = meteorThrottle(meteorPublishLog, req.user.id, 15000, 20);
    if (slow) return res.status(429).json({ error: slow });
    const r = await meteorPublish(slug, code, 'owner');
    if (!r.ok) return res.status(r.status).json({ error: r.error });
    res.json({ ok: true, url: '/games/' + slug, commit: r.commit });
  });

  // Developer-tag players: send a page to the owner. The owner reviews the
  // requests in the Feedback app's Dev requests tab (with a live preview)
  // and approves (publishes) or denies them there.
  const meteorRequestLog = new Map();
  app.post('/api/meteor/request', requireCoder, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.user.is_owner) return res.status(400).json({ error: 'You are the owner — publish directly instead.' });
    const slug = String((req.body || {}).slug || '');
    const code = (req.body || {}).code;
    const bad = meteorPageError(slug, code);
    if (bad) return res.status(400).json({ error: bad });
    const slow = meteorThrottle(meteorRequestLog, req.user.id, 15000, 20);
    if (slow) return res.status(429).json({ error: slow });
    const pend = await db.prepare("SELECT COUNT(*) AS c FROM meteor_requests WHERE requester_id = ? AND status = 'pending'").get(req.user.id);
    if (Number(pend.c) >= 5) return res.status(400).json({ error: 'You already have 5 requests waiting. Dylan needs to decide those first.' });
    const dupe = await db.prepare("SELECT id FROM meteor_requests WHERE slug = ? AND status = 'pending'").get(slug);
    if (dupe) return res.status(409).json({ error: 'A page called "' + slug + '" is already waiting for Dylan.' });
    await db.prepare('INSERT INTO meteor_requests (requester_id, slug, code) VALUES (?, ?, ?)').run(req.user.id, slug, code);
    const row = await db.prepare('SELECT id FROM meteor_requests WHERE requester_id = ? ORDER BY id DESC LIMIT 1').get(req.user.id);
    res.json({ ok: true, id: Number(row.id) });
  });

  app.get('/api/meteor/my-requests', requireCoder, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = await db.prepare('SELECT id, slug, status, created_at FROM meteor_requests WHERE requester_id = ? ORDER BY id DESC LIMIT 10').all(req.user.id);
    res.json({ requests: rows.map((r) => ({ id: Number(r.id), slug: r.slug, status: r.status, createdAt: r.created_at })) });
  });

  app.get('/api/meteor/requests', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = await db.prepare(
      "SELECT mr.id, mr.slug, mr.status, mr.created_at, LENGTH(mr.code) AS code_len, u.display_name AS requester FROM meteor_requests mr JOIN users u ON u.id = mr.requester_id WHERE mr.status = 'pending' ORDER BY mr.id ASC"
    ).all();
    res.json({ requests: rows.map((r) => ({ id: Number(r.id), slug: r.slug, status: r.status, createdAt: r.created_at, codeLen: Number(r.code_len), requester: r.requester })) });
  });

  app.get('/api/meteor/requests/:id', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad request id.' });
    const row = await db.prepare(
      'SELECT mr.id, mr.slug, mr.code, mr.status, mr.created_at, u.display_name AS requester FROM meteor_requests mr JOIN users u ON u.id = mr.requester_id WHERE mr.id = ?'
    ).get(id);
    if (!row) return res.status(404).json({ error: 'No such request.' });
    res.json({ request: { id: Number(row.id), slug: row.slug, code: row.code, status: row.status, createdAt: row.created_at, requester: row.requester } });
  });

  app.post('/api/meteor/requests/:id/approve', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad request id.' });
    const row = await db.prepare('SELECT id, slug, code, status, requester_id FROM meteor_requests WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'No such request.' });
    if (row.status !== 'pending') return res.status(400).json({ error: 'That request was already ' + row.status + '.' });
    const slow = meteorThrottle(meteorPublishLog, req.user.id, 15000, 20);
    if (slow) return res.status(429).json({ error: slow });
    const r = await meteorPublish(row.slug, row.code, 'approved request from user ' + row.requester_id);
    if (!r.ok) return res.status(r.status).json({ error: r.error });
    await db.prepare("UPDATE meteor_requests SET status = 'approved', decided_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    res.json({ ok: true, slug: row.slug, commit: r.commit, url: '/games/' + row.slug });
  });

  app.post('/api/meteor/requests/:id/deny', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad request id.' });
    const row = await db.prepare('SELECT id, status FROM meteor_requests WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'No such request.' });
    if (row.status !== 'pending') return res.status(400).json({ error: 'That request was already ' + row.status + '.' });
    await db.prepare("UPDATE meteor_requests SET status = 'denied', decided_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Feedback app — everyone signed in can send feedback; the owner and
  // developer-tag players can read all of it; only the owner manages it.
  // -------------------------------------------------------------------------
  const FEEDBACK_TYPES = ['bug', 'idea', 'review', 'other'];
  const FEEDBACK_GAMES = ['The whole site', 'Mining Simulator', 'City Pursuit 3D', 'Turbo Racer 3D', 'Arqade Chat', 'Web Browser', 'Settings', 'Meteor AI', 'Feedback', 'Snake', 'Breakout', 'Flappy Bird', 'Memory Match', '2048', 'Coin Clicker', 'Pong', 'Minesweeper', 'Space Invaders', 'Lunar Lander', 'Blackjack', 'Word Guess'];
  const feedbackLog = new Map(); // userId -> recent submit timestamps

  app.get('/api/feedback/access', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const u = req.user;
    res.json({ canViewAll: !!(u.is_owner || u.is_developer), isOwner: !!u.is_owner });
  });

  app.post('/api/feedback', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = req.body || {};
    const type = FEEDBACK_TYPES.includes(body.type) ? body.type : 'other';
    const game = FEEDBACK_GAMES.includes(body.game) ? body.game : 'The whole site';
    const message = String(body.message || '').trim().replace(/\s+/g, ' ');
    if (message.length < 3 || message.length > 1000) return res.status(400).json({ error: 'Feedback is 3-1000 characters.' });
    const now = Date.now();
    const log = (feedbackLog.get(req.user.id) || []).filter((t) => now - t < 3600 * 1000);
    if (log.length && now - log[log.length - 1] < 10000) return res.status(429).json({ error: 'Slow down — one feedback every 10 seconds.' });
    if (log.length >= 20) return res.status(429).json({ error: 'Feedback limit reached for this hour.' });
    log.push(now);
    feedbackLog.set(req.user.id, log);
    await db.prepare('INSERT INTO feedback (user_id, type, game, message) VALUES (?, ?, ?, ?)').run(req.user.id, type, game, message);
    await orbBump(req.user.id, 'feedback');
    const row = await db.prepare('SELECT id FROM feedback WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(req.user.id);
    res.json({ ok: true, id: Number(row.id) });
  });

  app.get('/api/feedback/mine', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = await db.prepare('SELECT id, type, game, message, status, created_at FROM feedback WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(req.user.id);
    res.json({ feedback: rows.map((r) => ({ id: Number(r.id), type: r.type, game: r.game, message: r.message, status: r.status, createdAt: r.created_at })) });
  });

  function requireFeedbackViewer(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    if (!(req.user.is_owner || req.user.is_developer)) return res.status(403).json({ error: 'Only the owner and developer-tag players can read all feedback.' });
    next();
  }

  app.get('/api/feedback/all', requireFeedbackViewer, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = await db.prepare(
      'SELECT f.id, f.type, f.game, f.message, f.status, f.created_at, u.display_name AS author FROM feedback f JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT 100'
    ).all();
    res.json({ feedback: rows.map((r) => ({ id: Number(r.id), type: r.type, game: r.game, message: r.message, status: r.status, createdAt: r.created_at, author: r.author })) });
  });

  app.patch('/api/feedback/:id', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad feedback id.' });
    const status = String((req.body || {}).status || '');
    if (!['new', 'seen', 'done'].includes(status)) return res.status(400).json({ error: 'Bad status.' });
    const row = await db.prepare('SELECT id FROM feedback WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'No such feedback.' });
    await db.prepare('UPDATE feedback SET status = ? WHERE id = ?').run(status, id);
    res.json({ ok: true });
  });

  app.delete('/api/feedback/:id', requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad feedback id.' });
    await db.prepare('DELETE FROM feedback WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Account settings — change username / display name / password
  // -------------------------------------------------------------------------
  app.patch('/api/account', requireAuth, async (req, res) => {
    let { currentPassword, username, displayName, newPassword, email } = req.body || {};
    if (typeof username === 'string') username = username.trim();
    const full = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const nextUsername = username !== undefined ? username : full.username;
    const nextDisplay = displayName !== undefined ? displayName : full.display_name;
    const nextEmail = email !== undefined ? normEmail(email) : (full.email || null);
    if (email !== undefined && nextEmail !== '' && !validEmail(nextEmail)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (nextEmail) {
      const owner = await stmtGetUserAuthByEmail.get(nextEmail);
      if (owner && owner.id !== req.user.id) {
        return res.status(409).json({ error: 'That email already has an account.' });
      }
    }
    const changingSensitive = nextUsername !== full.username || (newPassword !== undefined && newPassword !== '');
    // Only require current password when changing username or password
    if (changingSensitive) {
      if (!full || !bcrypt.compareSync(String(currentPassword || ''), full.password_hash)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
    }
    if (!validUsername(nextUsername)) return res.status(400).json({ error: 'Username must be 3-32 chars (letters, numbers, spaces, . _ -).' });
    if (!validDisplayName(nextDisplay)) return res.status(400).json({ error: 'Display name must be 1-24 characters.' });
    if (newPassword !== undefined && newPassword !== '' && !validPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    if (nextUsername !== full.username && await stmtGetUserAuthByUsername.get(nextUsername)) {
      return res.status(409).json({ error: 'That username is taken.' });
    }
    await stmtUpdateAccount.run(nextUsername, nextDisplay.trim(), nextEmail || null, req.user.id);
    if (newPassword) {
      await stmtUpdatePassword.run(bcrypt.hashSync(newPassword, 10), req.user.id);
      await stmtDeleteUserSessions.run(req.user.id); // force re-login everywhere
    }
    const user = await stmtGetUserById.get(req.user.id);
    if (newPassword) await createSession(res, user.id); // keep this device signed in
    const updatedProfile = publicProfile(user);
    updatedProfile.email = user.email || '';
    updatedProfile.canGiveTags = await isOriginalOwner(user.id);
    res.json({ user: updatedProfile });
  });

  // -------------------------------------------------------------------------
  // Account data sync — backgrounds and game progress follow the account
  // (Dylan's rule, 2026-11-28: "for accounts everything should save including
  // the backgrounds and game progress"). Games keep working in localStorage
  // exactly as before; the clients mirror the keys that matter to this store
  // so signing in on any device brings your background and progress with you.
  // A POST with value:null deletes the key (e.g. a deleted Bloxcraft world).
  // -------------------------------------------------------------------------
  const DATA_KEY_OK = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(k);
  app.get('/api/data', requireAuth, async (req, res) => {
    const rows = await db.prepare('SELECT key, value, updated_at FROM account_data WHERE user_id = ?').all(req.user.id);
    const data = {};
    for (const r of rows) data[r.key] = { v: r.value, t: Number(r.updated_at) || 0 };
    res.set('Cache-Control', 'no-store');
    res.json({ data });
  });
  app.post('/api/data', requireAuth, async (req, res) => {
    const { key, value } = req.body || {};
    if (!DATA_KEY_OK(key)) return res.status(400).json({ error: 'Bad key.' });
    if (value === null) {
      await db.prepare('DELETE FROM account_data WHERE user_id = ? AND key = ?').run(req.user.id, key);
      return res.json({ ok: true, deleted: true });
    }
    if (typeof value !== 'string' || value.length > 700000) return res.status(400).json({ error: 'Value too large.' });
    const t = Date.now();
    await db.prepare('INSERT INTO account_data (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(req.user.id, key, value, t);
    res.json({ ok: true, t });
  });

  app.post('/api/toggle-tags', requireAuth, async (req, res) => {
    const hide = !!req.body.hide;
    await db.prepare('UPDATE users SET hide_tags = ? WHERE id = ?').run(hide ? 1 : 0, req.user.id);
    const user = await stmtGetUserById.get(req.user.id);
    const profile = publicProfile(user);
    profile.canGiveTags = await isOriginalOwner(user.id);
    res.json({ user: profile });
  });

  // -------------------------------------------------------------------------
  // Admin powers — server-enforced, admin accounts only
  // -------------------------------------------------------------------------
  app.post('/api/admin', requireAuth, requireAdmin, async (req, res) => {
    const { command, amount, pick, armor, bag } = req.body || {};
    const row = await stmtGetSave.get(req.user.id);
    let save = {};
    try { save = row ? JSON.parse(row.save_json) : {}; } catch (e) { save = {}; }
    const clamp = (v, lo, hi, dflt) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : dflt;
    };
    switch (command) {
      case 'coins':
        save.coins = clamp((save.coins || 0) + (amount || 0), 0, 1e9, 0);
        break;
      case 'gems':
        save.gems = clamp((save.gems || 0) + (amount || 0), 0, 1e9, 0);
        break;
      case 'god':
        save.god = !save.god;
        break;
      case 'achievements':
        save.achievements = ['rock-rookie', 'block-buster', 'mining-mogul', 'deep-paws', 'deep-diver', 'stage-explorer', 'big-swing', 'maxed-out', 'coin-starter', 'coin-tycoon', 'gem-hunter'];
        break;
      case 'heal':
        save.health = 100;
        break;
      case 'upgrades':
        if (pick !== undefined) save.pickLevel = clamp(pick, 1, 50, save.pickLevel || 1);
        if (armor !== undefined) save.armorLevel = clamp(armor, 1, 50, save.armorLevel || 1);
        if (bag !== undefined) save.bagLevel = clamp(bag, 1, 50, save.bagLevel || 1);
        save.enchants = { swift: 5, bouncy: 5, lucky: 5, hardy: 4, lava: 5 };
        break;
      case 'stage100':
        save.stage = 100;
        save.depth = 0;
        save.playerX = 10;
        save.playerY = 0;
        break;
      case 'backup': {
        // Owner-only full data backup: every table except sessions (logins
        // are temporary and never backed up). Includes password hashes so a
        // restore brings accounts back exactly as they were — the owner must
        // keep the downloaded file private.
        if (!req.user.is_owner) return res.status(403).json({ error: 'Owner only.' });
        const tables = ['users', 'saves', 'scores', 'game_likes', 'chat_servers', 'meteor_requests', 'feedback', 'orb_tasks', 'orb_games', 'orb_owned', 'orb_equip', 'stripe_events', 'broadcasts'];
        const data = {};
        for (const t of tables) {
          try { data[t] = await db.prepare('SELECT * FROM ' + t).all(); } catch (e) { data[t] = []; }
        }
        return res.json({ ok: true, backup: { app: 'arqade', version: 1, createdAt: new Date().toISOString(), tables: data } });
      }
      case 'wipe':
        // Owner only (same gate as 'backup'): a tag-holder must never be able
        // to delete every account — only Dylan can wipe.
        if (!req.user.is_owner) return res.status(403).json({ error: 'Owner only.' });
        // Delete ALL accounts, sessions, and saves. Next registration becomes admin.
        await db.prepare('DELETE FROM sessions').run();
        await db.prepare('DELETE FROM saves').run();
        await db.prepare('DELETE FROM users').run();
        return res.json({ ok: true, wiped: true });
      case 'ban':
      case 'unban': {
        const target = String(req.body.target || '').trim();
        if (!target) return res.status(400).json({ error: 'Username required.' });
        const victim = await db.prepare('SELECT id, is_admin, is_owner FROM users WHERE username = ?').get(target);
        if (!victim) return res.status(404).json({ error: 'Account not found.' });
        if (victim.id === req.user.id) return res.status(400).json({ error: 'You cannot ban yourself.' });
        if (victim.is_owner) return res.status(400).json({ error: 'Cannot ban the owner.' });
        if (victim.is_admin) return res.status(400).json({ error: 'Cannot ban an admin.' });
        const bannedVal = command === 'ban' ? 1 : 0;
        await db.prepare('UPDATE users SET banned = ? WHERE id = ?').run(bannedVal, victim.id);
        if (bannedVal) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(victim.id); // kick them out
        return res.json({ ok: true, banned: !!bannedVal, username: target });
      }
      case 'broadcast': {
        const msg = String(req.body.message || '').slice(0, 500);
        if (USE_PG) {
          await db.prepare('UPDATE broadcasts SET message = $1, updated_at = NOW() WHERE id = 1').run(msg);
        } else {
          await db.prepare("UPDATE broadcasts SET message = ?, updated_at = datetime('now') WHERE id = 1").run(msg);
        }
        return res.json({ ok: true, message: msg });
      }
      case 'gift': {
        const target = String(req.body.target || '').trim();
        if (!target) return res.status(400).json({ error: 'Username required.' });
        const giftCoins = clamp(req.body.coins, 0, 1e9, 0);
        const giftGems = clamp(req.body.gems, 0, 1e9, 0);
        if (!giftCoins && !giftGems) return res.status(400).json({ error: 'Enter an amount.' });
        const targetUser = await db.prepare('SELECT id FROM users WHERE username = ?').get(target);
        if (!targetUser) return res.status(404).json({ error: 'Account not found.' });
        const srow = await stmtGetSave.get(targetUser.id);
        const tsave = srow ? JSON.parse(srow.save_json) : {};
        tsave.coins = clamp((tsave.coins || 0) + giftCoins, 0, 1e9, 0);
        tsave.gems = clamp((tsave.gems || 0) + giftGems, 0, 1e9, 0);
        await stmtUpsertSave.run(targetUser.id, JSON.stringify(tsave));
        await stmtUpdateUserCoins.run(coinsFromSave(tsave), targetUser.id);
        return res.json({ ok: true, username: target, coins: giftCoins, gems: giftGems });
      }
      case 'reset': {
        const target = String(req.body.target || '').trim();
        if (!target) return res.status(400).json({ error: 'Username required.' });
        const targetUser = await db.prepare('SELECT id, is_admin, is_owner FROM users WHERE username = ?').get(target);
        if (!targetUser) return res.status(404).json({ error: 'Account not found.' });
        if (targetUser.is_owner && targetUser.id !== req.user.id) {
          return res.status(400).json({ error: 'Cannot reset the owner.' });
        }
        if (targetUser.is_admin && targetUser.id !== req.user.id) {
          return res.status(400).json({ error: 'Cannot reset another admin.' });
        }
        await db.prepare('DELETE FROM saves WHERE user_id = ?').run(targetUser.id);
        await db.prepare('UPDATE users SET coins = 0 WHERE id = ?').run(targetUser.id);
        await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUser.id); // force re-login
        return res.json({ ok: true, username: target, self: targetUser.id === req.user.id });
      }
      case 'tag': {
        // Only the original owner (first registered account) can give tags.
        const ownerRow = await db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
        if (!ownerRow || ownerRow.id !== req.user.id) {
          return res.status(403).json({ error: 'Only the owner can give tags.' });
        }
        const target = String(req.body.target || '').trim();
        const tag = String(req.body.tag || '').toLowerCase();
        const grant = req.body.grant !== false; // default to granting
        const validTags = { admin: 'is_admin', moderator: 'is_moderator', developer: 'is_developer' };
        if (!target) return res.status(400).json({ error: 'Username required.' });
        if (!validTags[tag]) return res.status(400).json({ error: 'Invalid tag. Use admin, moderator, or developer.' });
        const targetUser = await db.prepare('SELECT id, is_admin FROM users WHERE username = ?').get(target);
        if (!targetUser) return res.status(404).json({ error: 'Account not found.' });
        if (targetUser.id === req.user.id) return res.status(400).json({ error: 'You already have all tags.' });
        const col = validTags[tag];
        await db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(grant ? 1 : 0, targetUser.id);
        // Notify the user live via WebSocket if they're online
        const onlineUser = online.get(targetUser.id);
        if (onlineUser && onlineUser.ws.readyState === WebSocket.OPEN) {
          const updated = await stmtGetUserById.get(targetUser.id);
          const profile = publicProfile(updated);
          onlineUser.ws.send(JSON.stringify({ t: 'tags-updated', user: profile }));
          // Update their tags in the online map too
          onlineUser.tags = updated.hide_tags ? {} : {
            owner: !!updated.is_owner,
            admin: !!updated.is_admin,
            moderator: !!updated.is_moderator,
            developer: !!updated.is_developer,
          };
        }
        // Refresh everyone's leaderboard
        broadcast({ t: 'leaderboard-refresh' });
        return res.json({ ok: true, username: target, tag, granted: grant });
      }
      case 'orbs': {
        // Admin: set or add to any player's server-side Orbs balance.
        const mode = req.body.mode === 'set' ? 'set' : 'add';
        const amt = clamp(amount, 0, 1000000000, 0);
        if (mode === 'add' && amt < 1) return res.status(400).json({ error: 'Enter an amount.' });
        let targetId = req.user.id;
        let targetName = req.user.username;
        const orbTarget = String(req.body.target || '').trim();
        if (orbTarget) {
          const tu = await db.prepare('SELECT id, username FROM users WHERE username = ?').get(orbTarget);
          if (!tu) return res.status(404).json({ error: 'Account not found.' });
          targetId = tu.id;
          targetName = tu.username;
        }
        const cur = await db.prepare('SELECT orbs FROM users WHERE id = ?').get(targetId);
        const newBal = mode === 'set' ? amt : clamp((cur ? cur.orbs : 0) + amt, 0, 1000000000, 0);
        await db.prepare('UPDATE users SET orbs = ? WHERE id = ?').run(newBal, targetId);
        return res.json({ ok: true, username: targetName, orbs: newBal, mode });
      }
      case 'players': {
        // Admin players list (Dylan's ask, 2026-12-10): every account, oldest
        // first. Never includes password hashes. Email is owner-only — other
        // tag-holders see names/tags/balances, not players' email addresses.
        let rows;
        try {
          rows = await db.prepare(
            'SELECT id, username, display_name, email, is_owner, is_admin, is_moderator, is_developer, banned, coins, orbs, created_at FROM users ORDER BY id ASC LIMIT 500'
          ).all();
        } catch (e) {
          console.error('admin players query failed:', e);
          return res.status(500).json({ error: 'Players list failed: ' + (e && e.message ? e.message : 'database error') });
        }
        const players = rows.map(u => ({
          id: u.id,
          username: u.username,
          displayName: u.display_name,
          email: req.user.is_owner ? (u.email || '') : '',
          isOwner: !!u.is_owner,
          isAdmin: !!u.is_admin,
          isModerator: !!u.is_moderator,
          isDeveloper: !!u.is_developer,
          banned: !!u.banned,
          coins: u.coins || 0,
          orbs: u.orbs || 0,
          joined: u.created_at || '',
          online: online.has(u.id) || pursuit.has(u.id),
        }));
        return res.json({ ok: true, count: players.length, players });
      }
      case 'resetScore': {
        // Per-game admin: clear the caller's own best score in one game.
        const game = String(req.body.game || '');
        const validGames = ['snake', 'breakout', 'flappy', 'memory', '2048', 'clicker', 'pong', 'minesweeper', 'invaders', 'lander', 'racer', 'word', 'pursuit3d'];
        if (!validGames.includes(game)) return res.status(400).json({ error: 'Unknown game.' });
        await db.prepare('DELETE FROM scores WHERE user_id = ? AND game = ?').run(req.user.id, game);
        return res.json({ ok: true, game });
      }
      default:
        return res.status(400).json({ error: 'Unknown admin command.' });
    }
    const json = JSON.stringify(save);
    await stmtUpsertSave.run(req.user.id, json);
    await stmtUpdateUserCoins.run(coinsFromSave(save), req.user.id);
    res.json({ ok: true, save });
  });

  // -------------------------------------------------------------------------
  // Static frontend
  // -------------------------------------------------------------------------
  // Site icon: pages without their own <link rel="icon"> fall back to
  // /favicon.ico — serve the gamepad SVG there so every tab gets the logo.
  app.get('/favicon.ico', (req, res) => {
    res.type('image/svg+xml');
    res.sendFile(path.join(__dirname, 'public', 'favicon.svg'));
  });
  // Cache headers (Elliot's white-screen fix, 2026-12-24): short max-age +
  // stale-while-revalidate lets Safari show the cached portal instantly
  // while a sleeping server wakes behind it, instead of white-screening on
  // a revalidation check. HTML rechecks after 60s so updates land fast.
  // SEO (2026-12-31): the 100 unlinked micro-remix shells stay playable by
  // direct link (Dylan's delete/gate/leave decision is still open) but must
  // not be indexed — they are thin near-duplicates. Identified by the
  // MICRO_SLUG marker in each shell, scanned once at startup.
  const microPages = new Set();
  try {
    for (const f of fs.readdirSync(path.join(__dirname, 'public', 'games'))) {
      if (!f.endsWith('.html')) continue;
      const body = fs.readFileSync(path.join(__dirname, 'public', 'games', f), 'utf8');
      if (body.includes('MICRO_SLUG')) microPages.add(f);
    }
  } catch (e) { console.error('micro page scan failed:', e.message); }
  app.use(express.static(path.join(__dirname, 'public'), {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (/\.html$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=86400');
      else if (/\.(js|css)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
      else if (/\.(svg|png|jpe?g|gif|webp|ico)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=86400');
      else if (/\.(txt|xml)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=3600');
      if (microPages.has(path.basename(filePath))) res.setHeader('X-Robots-Tag', 'noindex');
    }
  }));
  // Unknown non-API routes are a real 404 (SEO fix, 2026-12-31; Elliot
  // reviewed: no pushState/client routing, nothing legitimate depends on
  // the old fallback 200). Every real page is a static file served above
  // (portal, /miner-cat-2, /games/*, robots.txt, sitemap.xml), so the old
  // fallback only created soft-404s — /robots.txt, /sitemap.xml and every
  // typo URL returned the portal with a 200. Body and cache header are
  // unchanged from the old fallback; only the status is now honest, so a
  // mistyped link still lands on the visible portal.
  app.get(/^\/(?!api(?:\/|$)).*/, (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=86400');
    res.status(404);
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });
  // Stray non-API POSTs (e.g. Safari resubmitting/restoring a form POST to /)
  // used to land on Express's white "Cannot POST /" page (Dylan's screenshot,
  // 2026-12-23). Elliot reviewed the repo, confirmed no client code POSTs
  // outside /api/*, and supplied this insertion: bounce stray POSTs back to
  // the same page as a normal GET (query kept, double-slash guarded), and
  // unmatched API calls get a JSON 404 so fetch clients never get HTML.
  app.post(/^\/(?!api(?:\/|$)|ws(?:\/|$)).*/, (req, res) => {
    const target = req.path.startsWith('//') ? '/' : req.path;
    const qIndex = req.originalUrl.indexOf('?');
    const query = qIndex >= 0 ? req.originalUrl.slice(qIndex) : '';
    res.redirect(303, target + query);
  });
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  const httpServer = app.listen(PORT, () => {
    console.log(`Miner Cat 2 listening on port ${PORT} (${USE_PG ? 'Postgres' : 'local SQLite'})`);
  });

  // -------------------------------------------------------------------------
  // Multiplayer — WebSocket server for live player positions and block breaks
  // -------------------------------------------------------------------------
  const WebSocket = require('ws');
  const wss = new WebSocket.Server({ server: httpServer, path: '/ws' });
  const online = new Map(); // userId -> { ws, username, displayName, x, y, stage, tags }
  const pursuit = new Map(); // City Pursuit room: userId -> { ws, username, displayName, tags, state }
  const racers = new Map(); // Turbo Racer 3D live race room: connId -> { ws, id, name, ready, x, dist, speed, score, alive, color }
  let raceState = 'lobby'; // lobby | racing | finished
  let raceSeq = 0;
  function racerList() {
    return [...racers.values()].map((q) => ({ id: q.id, name: q.name, ready: q.ready, x: q.x, dist: q.dist, speed: q.speed, score: q.score, alive: q.alive, color: q.color }));
  }
  function toRacers(obj, except) {
    const data = JSON.stringify(obj);
    for (const q of racers.values()) {
      if (q.id === except) continue;
      if (q.ws.readyState === WebSocket.OPEN) q.ws.send(data);
    }
  }
  function maybeStartRace() {
    if (raceState === 'racing') return;
    const list = [...racers.values()];
    if (list.length >= 2 && list.every((q) => q.ready)) {
      raceState = 'racing';
      for (const q of list) { q.dist = 0; q.x = 0; q.speed = 0; q.score = 0; q.alive = true; q.finished = false; q.finishAt = 0; }
      toRacers({ t: 'rstart', players: racerList() });
      console.log(`[ws-racer] race started (${list.length} racers)`);
    }
  }
  function finishRace() {
    if (raceState !== 'racing') return;
    raceState = 'lobby';
    const results = [...racers.values()]
      .map((q) => ({ id: q.id, name: q.name, dist: q.dist, score: q.score, finished: !!q.finished, finishAt: q.finishAt || 0 }))
      .sort((a, b) => (b.finished - a.finished) || (a.finished && b.finished ? a.finishAt - b.finishAt : b.dist - a.dist));
    for (const q of racers.values()) q.ready = false;
    toRacers({ t: 'rfinish', results });
    console.log('[ws-racer] race finished:', results.map((r) => r.name + ' ' + r.dist + 'm').join(', '));
  }
  const lobbyRooms = new Map(); // Arqade Chat rooms: roomKey ('lobby' or 'srv:<id>') -> Map(userId -> { ws, displayName, tags, voiceOn, lastChat })
  function lobbyRoom(key) {
    let r = lobbyRooms.get(key);
    if (!r) { r = new Map(); lobbyRooms.set(key, r); }
    return r;
  }
  function lobbyRoomCount(key) {
    const r = lobbyRooms.get(key);
    return r ? r.size : 0;
  }
  function kickLobbyRoom(key) {
    const r = lobbyRooms.get(key);
    if (!r) return;
    for (const q of r.values()) {
      try { q.ws.send(JSON.stringify({ t: 'servergone' })); } catch (e) {}
      try { q.ws.close(4002, 'Server deleted'); } catch (e) {}
    }
    lobbyRooms.delete(key);
  }

  function broadcast(msg, exceptId) {
    const data = JSON.stringify(msg);
    for (const [id, p] of online) {
      if (id === exceptId) continue;
      if (p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
    }
  }

  // -------------------------------------------------------------------------
  // Meteor 1.0 — Arqade's AI as a bot player in both multiplayer worlds.
  // A server-run fake player (stub socket): wanders + mines in the Mining
  // Simulator world, and drives a loop around the central block in City
  // Pursuit. Real clients render it exactly like any other player.
  // -------------------------------------------------------------------------
  const METEOR_ID = 'meteor';
  const meteorStubWs = { readyState: 1, send: () => {}, close: () => {} };

  // --- Mining Simulator world bot (stage 1001, around spawn) ---
  const minerBot = {
    ws: meteorStubWs, id: METEOR_ID, username: 'meteor', displayName: 'Meteor 1.2',
    x: 12.5, y: -0.5, stage: 1001, tags: {},
    dir: 1, targetX: 17, jumpT: -1, nextMineAt: Date.now() + 9000, mineStepAt: 0, mineX: null,
  };
  online.set(METEOR_ID, minerBot);
  setInterval(() => {
    if (online.size <= 1) return; // nobody watching — rest
    const dt = 0.25;
    const dx = minerBot.targetX - minerBot.x;
    if (Math.abs(dx) < 0.3) {
      minerBot.targetX = 5 + Math.random() * 15; // wander x 5..20 near spawn
    } else {
      minerBot.dir = dx > 0 ? 1 : -1;
      minerBot.x += minerBot.dir * Math.min(Math.abs(dx), 2.1 * dt);
      if (minerBot.jumpT < 0 && Math.random() < 0.012) minerBot.jumpT = 0; // little hop
    }
    if (minerBot.jumpT >= 0) {
      minerBot.jumpT += dt / 0.55;
      if (minerBot.jumpT >= 1) { minerBot.jumpT = -1; minerBot.y = -0.5; }
      else minerBot.y = -0.5 - Math.sin(minerBot.jumpT * Math.PI) * 0.85;
    }
    broadcast({ t: 'pos', id: METEOR_ID, x: +minerBot.x.toFixed(2), y: +minerBot.y.toFixed(2), stage: 1001 }, METEOR_ID);
    // Mining: every ~10-17s, dig the grass + dirt in front (two-step)
    const now = Date.now();
    if (!minerBot.mineStepAt && now >= minerBot.nextMineAt && minerBot.jumpT < 0) {
      minerBot.mineX = Math.floor(minerBot.x) + minerBot.dir;
      broadcast({ t: 'break', stage: 1001, x: minerBot.mineX, y: 0, by: 'meteor' }, METEOR_ID);
      minerBot.mineStepAt = now + 1100;
    } else if (minerBot.mineStepAt && now >= minerBot.mineStepAt) {
      broadcast({ t: 'break', stage: 1001, x: minerBot.mineX, y: 1, by: 'meteor' }, METEOR_ID);
      minerBot.mineStepAt = 0;
      minerBot.nextMineAt = now + 10000 + Math.random() * 7000;
    }
  }, 250);

  // --- City Pursuit bot car: right-hand-traffic loop around the central block ---
  const pursuitBot = {
    ws: meteorStubWs, id: METEOR_ID, username: 'meteor', displayName: 'Meteor 1.2', tags: {},
    voiceOn: false, lastChat: 0,
    x: -3.6, z: 30, a: Math.PI, wp: 0, // start on Main St heading south (+Z)
    state: { mode: 'drive', x: -3.6, y: 0, z: 30, a: Math.PI, c: 0xf97316, mv: 1, hide: 0, cop: 0 },
  };
  pursuit.set(METEOR_ID, pursuitBot);
  const PURSUIT_WPS = [[-3.6, 68.4], [68.4, 75.6], [75.6, 3.6], [-3.6, -3.6]];
  function pursuitBotBroadcast(obj) {
    const data = JSON.stringify(obj);
    for (const q of pursuit.values()) {
      if (q.id === METEOR_ID) continue;
      if (q.ws.readyState === WebSocket.OPEN) q.ws.send(data);
    }
  }
  setInterval(() => {
    const dt = 0.1;
    const [tx, tz] = PURSUIT_WPS[pursuitBot.wp];
    const dx = tx - pursuitBot.x, dz = tz - pursuitBot.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 4) { pursuitBot.wp = (pursuitBot.wp + 1) % PURSUIT_WPS.length; return; }
    const want = Math.atan2(-dx / dist, -dz / dist);
    let diff = want - pursuitBot.a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const turn = Math.max(-1.7 * dt, Math.min(1.7 * dt, diff));
    pursuitBot.a += turn;
    const spd = 15 - Math.min(6, Math.abs(diff) * 4); // ease off in corners
    pursuitBot.x += -Math.sin(pursuitBot.a) * spd * dt;
    pursuitBot.z += -Math.cos(pursuitBot.a) * spd * dt;
    pursuitBot.state = {
      mode: 'drive', x: +pursuitBot.x.toFixed(2), y: 0, z: +pursuitBot.z.toFixed(2),
      a: +pursuitBot.a.toFixed(3), c: 0xf97316, mv: 1, hide: 0, cop: 0,
    };
    if (pursuit.size > 1) {
      pursuitBotBroadcast({ t: 'ppos', id: METEOR_ID, displayName: 'Meteor 1.2', tags: {}, ...pursuitBot.state });
    }
  }, 100);

  wss.on('connection', async (ws, req) => {
    // Auth via session cookie
    let userId = null;
    try {
      const cookies = (req.headers.cookie || '').split(';').map((c) => c.trim());
      const sessCookie = cookies.find((c) => c.startsWith(SESSION_COOKIE + '='));
      if (sessCookie) {
        const token = sessCookie.slice(SESSION_COOKIE.length + 1);
        const srow = await stmtGetSession.get(token);
        if (srow && Number(srow.expires_at) > Date.now()) {
          const u = await stmtGetUserById.get(srow.user_id);
          if (u && !u.banned) userId = u.id;
        }
      }
    } catch (e) {}
    if (!userId) { ws.close(4001, 'Not authenticated'); return; }

    const user = await stmtGetUserById.get(userId);

    // ---- City Pursuit 3D room (?game=pursuit): relay car/foot state, keep out of the Miner Cat world ----
    let gameParam = '';
    let roomParam = '';
    try {
      const u2 = new URL(req.url, 'http://localhost');
      gameParam = u2.searchParams.get('game') || '';
      roomParam = u2.searchParams.get('room') || '';
    } catch (e) {}
    if (gameParam === 'lobby') {
      // Custom chat servers: ?room=<chat_servers id>; anything else lands in the public lobby.
      let roomKey = 'lobby';
      if (roomParam && roomParam !== 'lobby') {
        const sid = parseInt(roomParam, 10);
        const srow = Number.isInteger(sid) ? await db.prepare('SELECT id FROM chat_servers WHERE id = ?').get(sid) : null;
        if (!srow) { ws.close(4003, 'No such server'); return; }
        roomKey = 'srv:' + sid;
      }
      const lobby = lobbyRoom(roomKey);
      const tags = user.hide_tags ? {} : {
        owner: !!user.is_owner, admin: !!user.is_admin,
        moderator: !!user.is_moderator, developer: !!user.is_developer,
      };
      const lcos = await orbCosmetics(userId);
      const lp = { ws, id: userId, username: user.username, displayName: user.display_name, tags, voiceOn: false, lastChat: 0, nc: lcos.nc, ttl: lcos.ttl };
      if (lobby.has(userId)) { try { lobby.get(userId).ws.close(); } catch (e) {} }
      lobby.set(userId, lp);
      const lothers = [...lobby.values()].filter((q) => q.id !== userId).map((q) => ({
        id: q.id, displayName: q.displayName, tags: q.tags, voice: !!q.voiceOn,
      }));
      ws.send(JSON.stringify({ t: 'lwelcome', id: userId, room: roomKey, players: lothers }));
      const toLobby = (obj, except) => {
        const data = JSON.stringify(obj);
        for (const q of lobby.values()) {
          if (q.id === except) continue;
          if (q.ws.readyState === WebSocket.OPEN) q.ws.send(data);
        }
      };
      for (const q of lobby.values()) {
        if (q.id !== userId && q.ws.readyState === WebSocket.OPEN) {
          q.ws.send(JSON.stringify({ t: 'ljoin', player: { id: lp.id, displayName: lp.displayName, tags: lp.tags, voice: false } }));
        }
      }
      ws.on('message', (raw) => {
        if (raw.length > 20000) return;
        let msg;
        try { msg = JSON.parse(raw); } catch (e) { return; }
        const me = lobby.get(userId);
        if (!me || me.ws !== ws) return;
        if (msg.t === 'chat') {
          const now = Date.now();
          if (now - me.lastChat < 350) return;
          const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 200) : '';
          if (!text) return;
          me.lastChat = now;
          toLobby({ t: 'chat', id: userId, displayName: me.displayName, nc: me.nc || null, ttl: me.ttl || null, text }, null);
          orbBump(userId, 'chat');
        } else if (msg.t === 'voice') {
          me.voiceOn = !!msg.on;
          toLobby({ t: 'voice', id: userId, displayName: me.displayName, on: me.voiceOn }, userId);
        } else if (msg.t === 'rtc') {
          const target = lobby.get(msg.to | 0);
          if (target && target.ws.readyState === WebSocket.OPEN && msg.data && typeof msg.data === 'object') {
            target.ws.send(JSON.stringify({ t: 'rtc', from: userId, displayName: me.displayName, data: msg.data }));
          }
        }
      });
      ws.on('close', () => {
        if (lobby.get(userId)?.ws === ws) {
          lobby.delete(userId);
          toLobby({ t: 'lleave', id: userId });
          if (lobby.size === 0 && roomKey !== 'lobby') lobbyRooms.delete(roomKey);
        }
      });
      return;
    }

    if (gameParam === 'racer') {
      // Turbo Racer 3D live race: lobby -> all ready -> first to 3000m (or last alive) wins.
      // Keyed by connection (not userId) so Dylan can test with two tabs on one account.
      const connId = userId + ':' + (++raceSeq);
      const sameName = [...racers.values()].filter((q) => q.name.startsWith(user.display_name)).length;
      const rp = {
        ws, id: connId, userId,
        name: user.display_name + (sameName ? ' (' + (sameName + 1) + ')' : ''),
        ready: false, x: 0, dist: 0, speed: 0, score: 0, alive: true, color: 0x38bdf8,
        finished: false, finishAt: 0,
      };
      racers.set(connId, rp);
      console.log(`[ws-racer] ${rp.name} joined lobby (${racers.size} racers)`);
      ws.send(JSON.stringify({ t: 'rwelcome', id: connId, players: racerList() }));
      toRacers({ t: 'rjoin', player: { id: rp.id, name: rp.name, ready: false, dist: 0, color: rp.color } }, connId);
      ws.on('message', (raw) => {
        if (raw.length > 4000) return;
        let msg;
        try { msg = JSON.parse(raw); } catch (e) { return; }
        const me = racers.get(connId);
        if (!me || me.ws !== ws) return;
        if (msg.t === 'rready') {
          me.ready = !!msg.ready;
          if (Number.isInteger(msg.color)) me.color = msg.color;
          toRacers({ t: 'rupdate', player: { id: me.id, name: me.name, ready: me.ready, color: me.color } });
          maybeStartRace();
        } else if (msg.t === 'rpos' && raceState === 'racing') {
          me.x = Math.max(-6, Math.min(6, +msg.x || 0));
          me.dist = Math.max(me.dist, Math.min(100000, Math.max(0, msg.dist | 0)));
          me.speed = Math.max(0, Math.min(200, msg.speed | 0));
          me.score = Math.max(0, Math.min(10000000, msg.score | 0));
          me.alive = msg.alive !== false;
          toRacers({ t: 'rpos', id: me.id, x: me.x, dist: me.dist, speed: me.speed, score: me.score, alive: me.alive }, connId);
          const alive = [...racers.values()].filter((q) => q.alive && !q.finished);
          if (me.dist >= 3000 && !me.finished) { me.finished = true; me.finishAt = Date.now(); }
          if (me.finished || alive.length <= 1) {
            // give stragglers a short grace window, then publish results
            if (!finishRace._t) finishRace._t = setTimeout(() => { finishRace._t = null; finishRace(); }, me.finished ? 4000 : 500);
          }
        } else if (msg.t === 'rfinish' && raceState === 'racing') {
          me.dist = Math.max(me.dist, Math.min(100000, Math.max(0, msg.dist | 0)));
          me.score = Math.max(me.score, Math.min(10000000, msg.score | 0));
          if (me.dist >= 3000 && !me.finished) { me.finished = true; me.finishAt = Date.now(); }
          if (me.finished && !finishRace._t) finishRace._t = setTimeout(() => { finishRace._t = null; finishRace(); }, 4000);
        }
      });
      ws.on('close', () => {
        if (racers.get(connId)?.ws === ws) {
          racers.delete(connId);
          toRacers({ t: 'rleave', id: connId });
          console.log(`[ws-racer] ${rp.name} left (${racers.size} racers)`);
          if (raceState === 'racing' && racers.size <= 1) finishRace();
          else maybeStartRace();
        }
      });
      return;
    }

    if (gameParam === 'pursuit') {
      const tags = user.hide_tags ? {} : {
        owner: !!user.is_owner, admin: !!user.is_admin,
        moderator: !!user.is_moderator, developer: !!user.is_developer,
      };
      const pcos = await orbCosmetics(userId);
      const pp = { ws, id: userId, username: user.username, displayName: user.display_name, tags, state: null, voiceOn: false, lastChat: 0, nc: pcos.nc, ttl: pcos.ttl };
      if (pursuit.has(userId)) { try { pursuit.get(userId).ws.close(); } catch (e) {} }
      pursuit.set(userId, pp);
      console.log(`[ws-pursuit] ${pp.username} joined (${pursuit.size} in city)`);
      const others = [...pursuit.values()].filter((q) => q.id !== userId).map((q) => ({
        id: q.id, displayName: q.displayName, tags: q.tags, state: q.state, voice: !!q.voiceOn,
      }));
      ws.send(JSON.stringify({ t: 'pwelcome', id: userId, players: others }));
      for (const q of pursuit.values()) {
        if (q.id !== userId && q.ws.readyState === WebSocket.OPEN) {
          q.ws.send(JSON.stringify({ t: 'pjoin', player: { id: pp.id, displayName: pp.displayName, tags: pp.tags, state: null, voice: false } }));
        }
      }
      const toRoom = (obj, except) => {
        const data = JSON.stringify(obj);
        for (const q of pursuit.values()) {
          if (q.id === except) continue;
          if (q.ws.readyState === WebSocket.OPEN) q.ws.send(data);
        }
      };
      // Meteor 1.0 greets each driver who enters the city
      setTimeout(() => {
        if (pursuit.get(userId)?.ws === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ t: 'chat', id: METEOR_ID, displayName: 'Meteor 1.2', text: 'Hey ' + pp.displayName + '! ☄️ I\'m Meteor 1.0 — I\'m driving the orange car. Catch me if you can!' }));
        }
      }, 1200);
      ws.on('message', (raw) => {
        if (raw.length > 20000) return;
        let msg;
        try { msg = JSON.parse(raw); } catch (e) { return; }
        const me = pursuit.get(userId);
        if (!me || me.ws !== ws) return;
        if (msg.t === 'ppos') {
          me.state = {
            mode: msg.mode === 'foot' ? 'foot' : 'drive',
            x: +msg.x || 0, y: +msg.y || 0, z: +msg.z || 0, a: +msg.a || 0,
            c: msg.c | 0, mv: msg.mv ? 1 : 0, hide: msg.hide ? 1 : 0, cop: msg.cop ? 1 : 0,
          };
          toRoom({ t: 'ppos', id: userId, displayName: me.displayName, tags: me.tags, ...me.state }, userId);
        } else if (msg.t === 'pevent' && (msg.kind === 'busted' || msg.kind === 'wasted')) {
          toRoom({ t: 'pevent', id: userId, displayName: me.displayName, kind: msg.kind }, userId);
        } else if (msg.t === 'chat') {
          const now = Date.now();
          if (now - me.lastChat < 350) return;
          const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 200) : '';
          if (!text) return;
          me.lastChat = now;
          toRoom({ t: 'chat', id: userId, displayName: me.displayName, nc: me.nc || null, ttl: me.ttl || null, text }, null);
          orbBump(userId, 'chat');
        } else if (msg.t === 'voice') {
          me.voiceOn = !!msg.on;
          toRoom({ t: 'voice', id: userId, displayName: me.displayName, on: me.voiceOn }, userId);
        } else if (msg.t === 'rtc') {
          const target = pursuit.get(msg.to | 0);
          if (target && target.ws.readyState === WebSocket.OPEN && msg.data && typeof msg.data === 'object') {
            target.ws.send(JSON.stringify({ t: 'rtc', from: userId, displayName: me.displayName, data: msg.data }));
          }
        }
      });
      ws.on('close', () => {
        if (pursuit.get(userId)?.ws === ws) {
          pursuit.delete(userId);
          toRoom({ t: 'pleave', id: userId });
          console.log(`[ws-pursuit] ${pp.username} left (${pursuit.size} in city)`);
        }
      });
      return;
    }

    const player = {
      ws,
      id: userId,
      username: user.username,
      displayName: user.display_name,
      x: 10.5, y: -0.5, stage: 1,
      tags: user.hide_tags ? {} : {
        owner: !!user.is_owner,
        admin: !!user.is_admin,
        moderator: !!user.is_moderator,
        developer: !!user.is_developer,
      },
    };
    // Replace old connection if re-connecting
    if (online.has(userId)) { try { online.get(userId).ws.close(); } catch (e) {} }
    online.set(userId, player);
    console.log(`[ws] ${player.username} joined (${online.size} online)`);

    // Send current players to the newcomer
    const others = [...online.values()].filter((p) => p.id !== userId).map((p) => ({
      id: p.id, username: p.username, displayName: p.displayName,
      x: p.x, y: p.y, stage: p.stage, tags: p.tags,
    }));
    ws.send(JSON.stringify({ t: 'welcome', id: userId, players: others }));
    // Announce to others
    broadcast({ t: 'join', player: { id: player.id, username: player.username, displayName: player.displayName, x: player.x, y: player.y, stage: player.stage, tags: player.tags } }, userId);

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }
      const p = online.get(userId);
      if (!p) return;
      if (msg.t === 'pos' && typeof msg.x === 'number' && typeof msg.y === 'number') {
        p.x = msg.x; p.y = msg.y; p.stage = msg.stage | 0;
        // Broadcast to others on the same stage
        broadcast({ t: 'pos', id: userId, x: p.x, y: p.y, stage: p.stage }, userId);
      } else if (msg.t === 'break' && Number.isInteger(msg.x) && Number.isInteger(msg.y)) {
        // Relay block break to others on the same stage
        broadcast({ t: 'break', stage: msg.stage | 0, x: msg.x, y: msg.y, by: player.username }, userId);
      } else if (msg.t === 'voice-join' || msg.t === 'voice-leave') {
        // Voice presence — tell others in the lounge
        broadcast({ t: msg.t, from: userId, username: player.username }, userId);
      } else if ((msg.t === 'voice-offer' || msg.t === 'voice-answer' || msg.t === 'voice-ice') && msg.to) {
        // Direct signaling messages
        const target = online.get(msg.to);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(JSON.stringify({ ...msg, from: userId }));
        }
      }
    });

    ws.on('close', () => {
      if (online.get(userId)?.ws === ws) {
        online.delete(userId);
        broadcast({ t: 'leave', id: userId });
        console.log(`[ws] ${player.username} left (${online.size} online)`);
      }
    });
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { createPgDb, createSqlJsDb, toPg, SCHEMA_PG, SCHEMA_SQLITE };
