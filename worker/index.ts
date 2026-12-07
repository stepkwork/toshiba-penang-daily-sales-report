import seedCatalog from '../attached_assets/Pasted-FFC-AW-T26D2000QM-MG-FFC-AW-T26D1800MM-MG-FFC-AW-T26D14_1785926348305.txt';

interface D1Result<T = unknown> {
  results: T[];
  meta: { changes: number; last_row_id: number };
}
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<D1Result<T>>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<D1Result>;
}
interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}
interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  // Set as a Cloudflare secret to override the default admin password.
  ADMIN_PASSWORD?: string;
}

const CATEGORIES = ['FFC', 'COMBO', 'REF', 'KWH', 'MOA', 'SDA', 'RAC'];
const DEFAULT_ADMIN_PASSWORD = 'admin';
const COOKIE_NAME = 'admin_session';
const SESSION_SECONDS = 60 * 60 * 12;
const MAX_NAME_LENGTH = 80;

const encoder = new TextEncoder();
let initPromise: Promise<void> | undefined;

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

function parseSeed() {
  const rows: Array<{ category: string; name: string }> = [];
  seedCatalog.split(/\r?\n/).forEach((line: string) => {
    const [category, name] = line.split('\t', 2);
    if (category && name?.trim() && CATEGORIES.includes(category)) rows.push({ category, name: name.trim() });
  });
  return rows;
}

// Creates the schema and seeds the original catalog once, so no manual migration step is needed.
function ensureSchema(db: D1Database) {
  initPromise ??= (async () => {
    await db.batch([
      db.prepare(
        'CREATE TABLE IF NOT EXISTS models (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (category, name))',
      ),
      db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)'),
    ]);
    const seeded = await db.prepare("SELECT value FROM meta WHERE key = 'seeded'").first();
    // Adds the price column to databases created before prices existed.
    await db.prepare('ALTER TABLE models ADD COLUMN price REAL').run().catch((error) => {
      if (!/duplicate column/i.test(String(error?.message ?? error))) throw error;
    });
    if (seeded) return;
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')"),
      ...parseSeed().map((row) => db.prepare('INSERT OR IGNORE INTO models (category, name) VALUES (?, ?)').bind(row.category, row.name)),
    ]);
  })().catch((error) => {
    initPromise = undefined;
    throw error;
  });
  return initPromise;
}

async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

function bytesEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const adminPassword = (env: Env) => env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;

async function passwordMatches(env: Env, candidate: string) {
  const [a, b] = await Promise.all([hmac('password-check', candidate), hmac('password-check', adminPassword(env))]);
  return bytesEqual(a, b);
}

async function createSessionCookie(env: Env) {
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const signature = toHex(await hmac(adminPassword(env), `session:${expires}`));
  return `${COOKIE_NAME}=${expires}.${signature}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

const DEFAULT_PIN = '0000';

async function hashPin(pin: string) {
  return toHex(await hmac('pin-hash', pin));
}

async function pinMatches(env: Env, candidate: string) {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'pin_hash'").first<{ value: string }>();
  const expected = row?.value ?? (await hashPin(DEFAULT_PIN));
  return bytesEqual(encoder.encode(await hashPin(candidate)), encoder.encode(expected));
}

const clearedCookie = `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

async function isAdmin(request: Request, env: Env) {
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=(\\d+)\\.([0-9a-f]+)`));
  if (!match) return false;
  const [, expires, signature] = match;
  if (Number(expires) < Date.now() / 1000) return false;
  const expected = toHex(await hmac(adminPassword(env), `session:${expires}`));
  return bytesEqual(encoder.encode(signature), encoder.encode(expected));
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.headers.get('content-type')?.includes('application/json')) return null;
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function validateModel(body: Record<string, unknown> | null) {
  const category = typeof body?.category === 'string' ? body.category : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!CATEGORIES.includes(category)) return { error: 'Invalid category.' };
  if (!name) return { error: 'Model name is required.' };
  if (name.length > MAX_NAME_LENGTH) return { error: `Model name must be ${MAX_NAME_LENGTH} characters or fewer.` };
  const rawPrice = body?.price;
  let price: number | null = null;
  if (rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== '') {
    price = Number(String(rawPrice).replace(/,/g, ''));
    if (!Number.isFinite(price) || price < 0 || price > 10_000_000) return { error: 'Enter a valid price.' };
    price = Math.round(price * 100) / 100;
  }
  return { category, name, price, hasPrice: body !== null && 'price' in body };
}

function isUniqueError(error: unknown) {
  return error instanceof Error && /UNIQUE/i.test(error.message);
}

async function handleApi(request: Request, env: Env, url: URL) {
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/admin/login' && method === 'POST') {
    const body = await readBody(request);
    if (typeof body?.password !== 'string' || !(await passwordMatches(env, body.password))) {
      return json({ error: 'Incorrect password.' }, 401);
    }
    return json({ admin: true }, 200, { 'set-cookie': await createSessionCookie(env) });
  }

  if (pathname === '/api/admin/logout' && method === 'POST') {
    return json({ admin: false }, 200, { 'set-cookie': clearedCookie });
  }

  if (pathname === '/api/admin/me' && method === 'GET') {
    return json({ admin: await isAdmin(request, env) });
  }

  await ensureSchema(env.DB);

  if (pathname === '/api/pin/verify' && method === 'POST') {
    const body = await readBody(request);
    const pin = typeof body?.pin === 'string' ? body.pin : '';
    return json({ ok: pin.length > 0 && (await pinMatches(env, pin)) });
  }

  if (pathname === '/api/admin/pin' && method === 'PUT') {
    if (!(await isAdmin(request, env))) return json({ error: 'Admin login required.' }, 401);
    const body = await readBody(request);
    const pin = typeof body?.pin === 'string' ? body.pin : '';
    if (!/^\d{4}$/.test(pin)) return json({ error: 'PIN must be exactly 4 digits.' }, 400);
    await env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('pin_hash', ?)").bind(await hashPin(pin)).run();
    return json({ ok: true });
  }
  if (pathname === '/api/models' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, category, name, price FROM models ORDER BY category, id').all();
    return json({ models: results });
  }

  const modelMatch = pathname.match(/^\/api\/models\/(\d+)$/);
  const isModelWrite = (pathname === '/api/models' && method === 'POST') || (modelMatch && (method === 'PUT' || method === 'DELETE'));
  if (!isModelWrite) return json({ error: 'Not found.' }, 404);
  if (!(await isAdmin(request, env))) return json({ error: 'Admin login required.' }, 401);

  try {
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM models WHERE id = ?').bind(Number(modelMatch![1])).run();
      return json({ ok: true });
    }

    const model = validateModel(await readBody(request));
    if ('error' in model) return json({ error: model.error }, 400);

    if (method === 'POST') {
      const result = await env.DB.prepare('INSERT INTO models (category, name, price) VALUES (?, ?, ?)').bind(model.category, model.name, model.price).run();
      return json({ model: { id: result.meta.last_row_id, category: model.category, name: model.name, price: model.price } }, 201);
    }

    const id = Number(modelMatch![1]);
    // Price is only changed when the request includes it, so renames never wipe a saved price.
    const result = model.hasPrice
      ? await env.DB.prepare('UPDATE models SET category = ?, name = ?, price = ? WHERE id = ?').bind(model.category, model.name, model.price, id).run()
      : await env.DB.prepare('UPDATE models SET category = ?, name = ? WHERE id = ?').bind(model.category, model.name, id).run();
    if (!result.meta.changes) return json({ error: 'Model not found.' }, 404);
    return json({ model: { id, category: model.category, name: model.name } });
  } catch (error) {
    if (isUniqueError(error)) return json({ error: 'That model already exists in this category.' }, 409);
    throw error;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await handleApi(request, env, url);
    } catch (error) {
      console.error(error);
      return json({ error: 'Server error.' }, 500);
    }
  },
};
