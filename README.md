# Coastline: car rental management

**Live site: [coastline-rentals.vercel.app](https://coastline-rentals.vercel.app)**

A database systems project by **Mohammed Jawwad Nagarmat**. Coastline is a self-drive rental service in Bhatkal with two faces on one SQLite database:

- **Booking site** (`/`): customers pick dates, see which cars are free and what the trip costs in total, book a car, then look up or cancel the booking with its reference and email.
- **Rental desk** (`/login`, `/dashboard`): staff see today's cars on the road and upcoming pick-ups, create counter rentals, mark cars returned, and manage the fleet and customer records.

Demo staff account: `demo` / `coastline-demo`.

## Database design

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `cars` | The fleet | Unique number plate, `CHECK` on year, seats, gearbox, fuel and a positive daily rate |
| `customers` | People who rent | Unique email and unique driving licence number |
| `rentals` | One customer renting one car for a date range | Foreign keys to `cars` and `customers` with `ON DELETE RESTRICT`, `CHECK (end_date > start_date)`, status `booked` / `completed` / `cancelled` |
| `users` | Staff accounts | Unique username and email, bcrypt password hashes |

Things worth looking at in `lib/`:

- **Foreign keys are enforced.** SQLite ignores `FOREIGN KEY` clauses unless `PRAGMA foreign_keys = ON` is set on the connection, so deleting a car or customer with rental history is refused by the database itself.
- **No double booking.** A car is unavailable when a booked rental overlaps the requested dates (`start_date < requested_end AND end_date > requested_start`). The check and the insert run in one `BEGIN IMMEDIATE` transaction, so two requests can't book the same car at once.
- **All-or-nothing online bookings.** The customer record and the rental are written in the same transaction. If the car turns out to be taken, no orphan customer is left behind.
- **Availability is derived, not stored.** Whether a car is out today comes from the rentals table, so it can't drift out of sync with a separate status flag.

## Run it locally

Requires Node.js 22.13 or newer (it uses the built-in `node:sqlite` module).

```sh
npm install
npm start
```

Open <http://localhost:3000>. The database is created in `data/` on first run with sample cars, customers and rentals. Delete that folder to start fresh.

Set `SESSION_SECRET` (see `.env.example`) to keep sessions across restarts. Without it, a random secret is used for each run.

## Deploying to Vercel

`api/index.js` runs the Express API as a serverless function and `public/` is served as static files. Optionally set a `SESSION_SECRET` environment variable in the Vercel project so sign-ins survive function restarts.

On Vercel the database lives in `/tmp`, which is temporary. The demo data resets whenever the function restarts, which suits a portfolio demo. A production version would use a hosted database such as Turso or Postgres.

## Project layout

```
api/index.js        Vercel function entry
lib/app.js          Express routes and validation
lib/db.js           Schema, constraints and sample data
public/             Booking site, sign-in pages and the rental desk
scripts/dev.js      Local server
```
