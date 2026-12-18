// Database setup: schema, constraints and demo data.
// Uses Node's built-in SQLite driver (node:sqlite), so there is no native module to compile.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');

// Vercel functions can only write to /tmp. Locally the database lives in ./data (git-ignored).
const DB_PATH = process.env.DB_PATH
  || (process.env.VERCEL ? '/tmp/coastline.db' : path.join(__dirname, '..', 'data', 'coastline.db'));

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

// SQLite ignores FOREIGN KEY clauses unless this is switched on for every connection.
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('staff', 'admin')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cars (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  make          TEXT NOT NULL,
  model         TEXT NOT NULL,
  year          INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  category      TEXT NOT NULL,
  seats         INTEGER NOT NULL CHECK (seats BETWEEN 2 AND 9),
  transmission  TEXT NOT NULL CHECK (transmission IN ('Manual', 'Automatic')),
  fuel          TEXT NOT NULL CHECK (fuel IN ('Petrol', 'Diesel', 'Electric', 'CNG')),
  license_plate TEXT NOT NULL UNIQUE,
  daily_rate    INTEGER NOT NULL CHECK (daily_rate > 0),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  phone          TEXT NOT NULL,
  license_number TEXT NOT NULL UNIQUE,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rentals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reference   TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
  car_id      INTEGER NOT NULL REFERENCES cars (id) ON DELETE RESTRICT,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  daily_rate  INTEGER NOT NULL,
  total_cost  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'completed', 'cancelled')),
  source      TEXT NOT NULL DEFAULT 'counter' CHECK (source IN ('counter', 'online')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (end_date > start_date)
);

CREATE INDEX IF NOT EXISTS rentals_car_dates ON rentals (car_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS rentals_customer ON rentals (customer_id);
`);

function isoDay(offset = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function newReference() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let ref = 'CL-';
  for (let i = 0; i < 6; i++) ref += alphabet[Math.floor(Math.random() * alphabet.length)];
  return ref;
}

function seed() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM cars').get();
  if (n > 0) return;

  const insertCar = db.prepare(`INSERT INTO cars
    (make, model, year, category, seats, transmission, fuel, license_plate, daily_rate)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const cars = [
    ['Maruti Suzuki', 'Swift', 2023, 'Hatchback', 5, 'Manual', 'Petrol', 'KA 47 M 2104', 1800],
    ['Honda', 'City', 2022, 'Sedan', 5, 'Automatic', 'Petrol', 'KA 47 N 3318', 2600],
    ['Tata', 'Nexon EV', 2024, 'Compact SUV', 5, 'Automatic', 'Electric', 'KA 47 EV 0412', 2900],
    ['Hyundai', 'Creta', 2023, 'SUV', 5, 'Automatic', 'Diesel', 'KA 47 P 7781', 3200],
    ['Mahindra', 'Thar', 2023, '4x4', 4, 'Manual', 'Diesel', 'KA 47 Q 5520', 3800],
    ['Toyota', 'Innova Crysta', 2022, 'People carrier', 7, 'Manual', 'Diesel', 'KA 47 R 9046', 4500],
  ];
  const insertCustomer = db.prepare('INSERT INTO customers (name, email, phone, license_number) VALUES (?, ?, ?, ?)');
  const customers = [
    ['Ayesha Kola', 'ayesha.k@example.com', '+91 98450 11234', 'KA4720190012345'],
    ['Rohan Shanbhag', 'rohan.s@example.com', '+91 99000 22871', 'KA3020170098765'],
    ['Farhan Siddibapa', 'farhan.s@example.com', '+91 97410 55602', 'KA4720210044321'],
  ];
  const insertRental = db.prepare(`INSERT INTO rentals
    (reference, customer_id, car_id, start_date, end_date, daily_rate, total_cost, status, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  db.exec('BEGIN');
  try {
    const carIds = cars.map((c) => Number(insertCar.run(...c).lastInsertRowid));
    const custIds = customers.map((c) => Number(insertCustomer.run(...c).lastInsertRowid));
    // [customerIdx, carIdx, startOffset, endOffset, status, source]
    const rentals = [
      [0, 1, -12, -9, 'completed', 'counter'],
      [1, 3, -6, -3, 'completed', 'online'],
      [2, 4, -1, 2, 'booked', 'counter'],
      [0, 5, 3, 6, 'booked', 'online'],
      [1, 0, 1, 2, 'cancelled', 'online'],
    ];
    for (const [cu, ca, s, e, status, source] of rentals) {
      const rate = cars[ca][8];
      insertRental.run(newReference(), custIds[cu], carIds[ca], isoDay(s), isoDay(e), rate, rate * (e - s), status, source);
    }
    db.prepare('INSERT INTO users (username, email, password_hash, full_name, role) VALUES (?, ?, ?, ?, ?)')
      .run('demo', 'demo@coastline.example', bcrypt.hashSync('coastline-demo', 10), 'Demo Staff', 'admin');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

seed();

module.exports = { db, isoDay, newReference };
