// Coastline API: public booking endpoints and the staff dashboard API.
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs');
const { db, isoDay, newReference } = require('./db');

const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

// The session cookie is signed with SESSION_SECRET. It must be set in production;
// locally a random one is generated per run so nothing secret lives in the code.
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  if (isProduction) throw new Error('SESSION_SECRET environment variable is required in production.');
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET not set: using a random secret for this run. Sessions reset on restart.');
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));
app.use(cookieSession({
  name: 'coastline_session',
  keys: [sessionSecret],
  httpOnly: true,
  sameSite: 'lax',
  secure: isProduction,
  maxAge: 12 * 60 * 60 * 1000,
}));

// ---------- helpers ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function str(value, field, max = 120) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) throw new HttpError(400, `${field} is required.`);
  if (v.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer.`);
  return v;
}

function int(value, field, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number from ${min} to ${max}.`);
  return n;
}

function dateRange(start, end, { allowPast = false } = {}) {
  if (!DATE_RE.test(start || '') || !DATE_RE.test(end || '')) throw new HttpError(400, 'Choose a pick-up and return date.');
  if (end <= start) throw new HttpError(400, 'The return date must be after the pick-up date.');
  if (!allowPast && start < isoDay(-1)) throw new HttpError(400, 'Pick-up can’t be in the past.');
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000);
  if (days > 60) throw new HttpError(400, 'Rentals can be at most 60 days.');
  return days;
}

function email(value) {
  const v = str(value, 'Email').toLowerCase();
  if (!EMAIL_RE.test(v)) throw new HttpError(400, 'Enter a valid email address.');
  return v;
}

const route = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res);
    if (out && typeof out.then === 'function') out.catch(next);
  } catch (err) { next(err); }
};

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) return next();
  res.status(401).json({ error: 'Sign in to continue.' });
}

// The overlap rule: a car is taken if a booked rental starts before our return and ends after our pick-up.
const overlapStmt = db.prepare(`SELECT COUNT(*) AS n FROM rentals
  WHERE car_id = ? AND status = 'booked' AND start_date < ? AND end_date > ?`);

function createRental({ customerId, resolveCustomer, carId, start, end, source }) {
  const days = dateRange(start, end, { allowPast: source === 'counter' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const car = db.prepare('SELECT * FROM cars WHERE id = ?').get(carId);
    if (!car) throw new HttpError(404, 'That car no longer exists.');
    if (overlapStmt.get(carId, end, start).n > 0) throw new HttpError(409, `The ${car.make} ${car.model} is already booked for some of those dates.`);
    if (resolveCustomer) customerId = resolveCustomer();
    const reference = newReference();
    const total = car.daily_rate * days;
    const info = db.prepare(`INSERT INTO rentals (reference, customer_id, car_id, start_date, end_date, daily_rate, total_cost, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(reference, customerId, carId, start, end, car.daily_rate, total, source);
    db.exec('COMMIT');
    return { id: Number(info.lastInsertRowid), reference, total, days, car: `${car.make} ${car.model}` };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ---------- auth ----------
app.post('/api/register', route(async (req, res) => {
  const username = str(req.body.username, 'Username', 40);
  const fullName = str(req.body.full_name, 'Full name', 80);
  const mail = email(req.body.email);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(username, mail)) {
    throw new HttpError(409, 'That username or email is already registered.');
  }
  const hash = await bcrypt.hash(password, 10);
  const info = db.prepare('INSERT INTO users (username, email, password_hash, full_name) VALUES (?, ?, ?, ?)')
    .run(username, mail, hash, fullName);
  req.session = { userId: Number(info.lastInsertRowid), username, fullName, role: 'staff' };
  res.status(201).json({ user: { username, full_name: fullName, role: 'staff' } });
}));

app.post('/api/login', route(async (req, res) => {
  const username = str(req.body.username, 'Username', 40);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const ok = user && await bcrypt.compare(password, user.password_hash);
  if (!ok) throw new HttpError(401, 'That username and password don’t match.');
  req.session = { userId: user.id, username: user.username, fullName: user.full_name, role: user.role };
  res.json({ user: { username: user.username, full_name: user.full_name, role: user.role } });
}));

app.post('/api/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.get('/api/auth/status', (req, res) => {
  const s = req.session || {};
  if (!s.userId) return res.json({ authenticated: false });
  res.json({ authenticated: true, user: { username: s.username, full_name: s.fullName, role: s.role } });
});

// ---------- public booking ----------
app.get('/api/public/cars', route((req, res) => {
  const { start, end } = req.query;
  const days = start && end ? dateRange(start, end) : null;
  const cars = db.prepare('SELECT id, make, model, year, category, seats, transmission, fuel, daily_rate FROM cars ORDER BY daily_rate').all();
  res.json(cars.map((c) => ({
    ...c,
    available: days ? overlapStmt.get(c.id, end, start).n === 0 : true,
    total: days ? c.daily_rate * days : null,
  })));
}));

app.post('/api/public/bookings', route((req, res) => {
  const b = req.body || {};
  const name = str(b.name, 'Name', 80);
  const mail = email(b.email);
  const phone = str(b.phone, 'Phone', 20);
  const licence = str(b.license_number, 'Driving licence number', 20).toUpperCase().replace(/\s+/g, '');
  const carId = int(b.car_id, 'Car', 1, 1e9);

  // The customer row is only written inside the rental transaction, so a failed booking leaves nothing behind.
  const resolveCustomer = () => {
    const existing = db.prepare('SELECT * FROM customers WHERE email = ?').get(mail);
    if (existing) {
      if (existing.license_number !== licence) {
        throw new HttpError(409, 'That email is already on file with a different licence number. Ask the counter to update it.');
      }
      return existing.id;
    }
    if (db.prepare('SELECT 1 FROM customers WHERE license_number = ?').get(licence)) {
      throw new HttpError(409, 'That licence number is already on file with a different email.');
    }
    return Number(db.prepare('INSERT INTO customers (name, email, phone, license_number) VALUES (?, ?, ?, ?)').run(name, mail, phone, licence).lastInsertRowid);
  };
  const rental = createRental({ resolveCustomer, carId, start: b.start, end: b.end, source: 'online' });
  res.status(201).json(rental);
}));

const publicBookingStmt = db.prepare(`SELECT r.reference, r.start_date, r.end_date, r.total_cost, r.daily_rate, r.status,
    c.make || ' ' || c.model AS car, cu.name
  FROM rentals r JOIN cars c ON c.id = r.car_id JOIN customers cu ON cu.id = r.customer_id
  WHERE r.reference = ? AND cu.email = ?`);

app.post('/api/public/bookings/lookup', route((req, res) => {
  const ref = str(req.body.reference, 'Booking reference', 12).toUpperCase();
  const row = publicBookingStmt.get(ref, email(req.body.email));
  if (!row) throw new HttpError(404, 'No booking matches that reference and email.');
  res.json(row);
}));

app.post('/api/public/bookings/cancel', route((req, res) => {
  const ref = str(req.body.reference, 'Booking reference', 12).toUpperCase();
  const row = publicBookingStmt.get(ref, email(req.body.email));
  if (!row) throw new HttpError(404, 'No booking matches that reference and email.');
  if (row.status !== 'booked') throw new HttpError(409, `This booking is already ${row.status}.`);
  if (row.start_date <= isoDay()) throw new HttpError(409, 'Trips that have started can only be changed at the counter.');
  db.prepare("UPDATE rentals SET status = 'cancelled' WHERE reference = ?").run(ref);
  res.json({ ...row, status: 'cancelled' });
}));

// ---------- staff API ----------
app.get('/api/stats', requireAuth, route((req, res) => {
  const today = isoDay();
  const monthStart = today.slice(0, 8) + '01';
  res.json({
    cars: db.prepare('SELECT COUNT(*) AS n FROM cars').get().n,
    out_today: db.prepare("SELECT COUNT(*) AS n FROM rentals WHERE status = 'booked' AND start_date <= ? AND end_date > ?").get(today, today).n,
    upcoming: db.prepare("SELECT COUNT(*) AS n FROM rentals WHERE status = 'booked' AND start_date > ?").get(today).n,
    revenue_month: db.prepare("SELECT COALESCE(SUM(total_cost), 0) AS n FROM rentals WHERE status != 'cancelled' AND start_date >= ?").get(monthStart).n,
    customers: db.prepare('SELECT COUNT(*) AS n FROM customers').get().n,
  });
}));

app.get('/api/cars', requireAuth, route((req, res) => {
  const today = isoDay();
  res.json(db.prepare(`SELECT c.*,
      (SELECT r.end_date FROM rentals r WHERE r.car_id = c.id AND r.status = 'booked'
         AND r.start_date <= ? AND r.end_date > ? LIMIT 1) AS out_until,
      (SELECT COUNT(*) FROM rentals r WHERE r.car_id = c.id AND r.status != 'cancelled') AS rental_count
    FROM cars c ORDER BY c.make, c.model`).all(today, today));
}));

app.post('/api/cars', requireAuth, route((req, res) => {
  const b = req.body || {};
  const transmission = ['Manual', 'Automatic'].includes(b.transmission) ? b.transmission : null;
  const fuel = ['Petrol', 'Diesel', 'Electric', 'CNG'].includes(b.fuel) ? b.fuel : null;
  if (!transmission || !fuel) throw new HttpError(400, 'Choose a transmission and fuel type.');
  const values = [str(b.make, 'Make', 40), str(b.model, 'Model', 40), int(b.year, 'Year', 2000, 2100),
    str(b.category, 'Category', 30), int(b.seats, 'Seats', 2, 9), transmission, fuel,
    str(b.license_plate, 'Number plate', 20).toUpperCase(), int(b.daily_rate, 'Daily rate', 1, 100000)];
  const info = db.prepare(`INSERT INTO cars (make, model, year, category, seats, transmission, fuel, license_plate, daily_rate)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...values);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/cars/:id', requireAuth, route((req, res) => {
  db.prepare('DELETE FROM cars WHERE id = ?').run(int(req.params.id, 'Car', 1, 1e9));
  res.json({ ok: true });
}));

app.get('/api/customers', requireAuth, route((req, res) => {
  res.json(db.prepare(`SELECT cu.*, (SELECT COUNT(*) FROM rentals r WHERE r.customer_id = cu.id) AS rental_count
    FROM customers cu ORDER BY cu.name`).all());
}));

app.post('/api/customers', requireAuth, route((req, res) => {
  const b = req.body || {};
  const info = db.prepare('INSERT INTO customers (name, email, phone, license_number) VALUES (?, ?, ?, ?)')
    .run(str(b.name, 'Name', 80), email(b.email), str(b.phone, 'Phone', 20), str(b.license_number, 'Licence number', 20).toUpperCase().replace(/\s+/g, ''));
  res.status(201).json({ id: Number(info.lastInsertRowid) });
}));

app.delete('/api/customers/:id', requireAuth, route((req, res) => {
  db.prepare('DELETE FROM customers WHERE id = ?').run(int(req.params.id, 'Customer', 1, 1e9));
  res.json({ ok: true });
}));

app.get('/api/rentals', requireAuth, route((req, res) => {
  res.json(db.prepare(`SELECT r.*, cu.name AS customer_name, c.make || ' ' || c.model AS car, c.license_plate
    FROM rentals r JOIN customers cu ON cu.id = r.customer_id JOIN cars c ON c.id = r.car_id
    ORDER BY r.start_date DESC, r.id DESC`).all());
}));

app.post('/api/rentals', requireAuth, route((req, res) => {
  const b = req.body || {};
  const customerId = int(b.customer_id, 'Customer', 1, 1e9);
  if (!db.prepare('SELECT 1 FROM customers WHERE id = ?').get(customerId)) throw new HttpError(404, 'That customer no longer exists.');
  res.status(201).json(createRental({ customerId, carId: int(b.car_id, 'Car', 1, 1e9), start: b.start_date, end: b.end_date, source: 'counter' }));
}));

function setStatus(status) {
  return route((req, res) => {
    const id = int(req.params.id, 'Rental', 1, 1e9);
    const info = db.prepare("UPDATE rentals SET status = ? WHERE id = ? AND status = 'booked'").run(status, id);
    if (info.changes === 0) throw new HttpError(409, 'Only open rentals can be changed.');
    res.json({ ok: true });
  });
}
app.post('/api/rentals/:id/complete', requireAuth, setStatus('completed'));
app.post('/api/rentals/:id/cancel', requireAuth, setStatus('cancelled'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------- errors ----------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  const msg = String(err && err.message || '');
  if (msg.includes('FOREIGN KEY constraint failed')) {
    return res.status(409).json({ error: 'This record has rentals attached, so it can’t be deleted. Its rental history would be lost.' });
  }
  if (msg.includes('UNIQUE constraint failed')) {
    const field = msg.split('.').pop();
    const labels = { license_plate: 'number plate', email: 'email', license_number: 'licence number', username: 'username' };
    return res.status(409).json({ error: `Another record already uses that ${labels[field] || field}.` });
  }
  if (msg.includes('CHECK constraint failed')) return res.status(400).json({ error: 'One of the values is outside the allowed range.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body isn’t valid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Try again.' });
});

// Local development serves the static site too; on Vercel the CDN serves /public.
if (!process.env.VERCEL) {
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
}

module.exports = app;
