// Rental desk: today's overview, rentals, cars and customers.
(() => {
  const $ = (id) => document.getElementById(id);
  const rupees = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
  const shortDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const today = () => new Date().toLocaleDateString('en-CA');
  const statusLabel = { booked: 'Open', completed: 'Completed', cancelled: 'Cancelled' };

  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n[k] = v; else n.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401) { location.replace('/login'); throw new Error('Signed out.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The server didn’t respond. Try again.');
    return data;
  }

  function flash(text, kind = 'ok') {
    const f = $('flash');
    f.className = `message ${kind}`; f.textContent = text;
    clearTimeout(flash.t); flash.t = setTimeout(() => { f.textContent = ''; }, 5000);
  }

  const emptyRow = (cols, text) => el('tr', {}, el('td', { colspan: String(cols), class: 'muted' }, text));

  // ---------- tabs ----------
  const loaders = {};
  function show(tab) {
    if (!loaders[tab]) tab = 'today';
    document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    document.querySelectorAll('[data-tab]').forEach((a) => {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    loaders[tab]().catch((e) => flash(e.message, 'error'));
  }
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));

  // ---------- confirm dialog ----------
  function confirmAction(title, text, action, run) {
    const d = $('confirmDialog');
    $('confirmTitle').textContent = title; $('confirmText').textContent = text; $('confirmGo').textContent = action;
    $('confirmGo').onclick = async () => {
      d.close();
      try { await run(); } catch (e) { flash(e.message, 'error'); }
    };
    d.showModal();
  }

  // ---------- today ----------
  loaders.today = async () => {
    const [stats, rentals] = await Promise.all([api('/stats'), api('/rentals')]);
    $('todayDate').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const fig = (label, value) => el('div', {}, el('dt', {}, label), el('dd', {}, String(value)));
    $('figures').replaceChildren(
      fig('Cars out today', `${stats.out_today} of ${stats.cars}`),
      fig('Upcoming pick-ups', stats.upcoming),
      fig('Booked this month', rupees(stats.revenue_month)),
      fig('Customers on file', stats.customers),
    );
    const t = today();
    const out = rentals.filter((r) => r.status === 'booked' && r.start_date <= t && r.end_date > t);
    const next = rentals.filter((r) => r.status === 'booked' && r.start_date > t).sort((a, b) => a.start_date.localeCompare(b.start_date)).slice(0, 5);
    const item = (r, when) => el('li', {}, el('span', {}, `${r.car}, ${r.customer_name}`), el('span', { class: 'when' }, when));
    $('outList').replaceChildren(...(out.length ? out.map((r) => item(r, `back ${shortDate(r.end_date)}`)) : [el('li', { class: 'empty' }, 'Every car is at the desk.')]));
    $('nextList').replaceChildren(...(next.length ? next.map((r) => item(r, shortDate(r.start_date))) : [el('li', { class: 'empty' }, 'No upcoming pick-ups. New online bookings will appear here.')]));
  };

  // ---------- rentals ----------
  let rentalCache = [];
  function renderRentals() {
    const filter = $('rentalFilter').value;
    const rows = rentalCache.filter((r) => filter === 'all' || r.status === filter);
    $('rentalRows').replaceChildren(...(rows.length ? rows.map((r) => el('tr', {},
      el('td', {}, el('span', { class: 'ref' }, r.reference), el('span', { class: 'cell-sub' }, r.source === 'online' ? 'Booked online' : 'Booked at desk')),
      el('td', {}, r.customer_name),
      el('td', {}, r.car, el('span', { class: 'cell-sub' }, r.license_plate)),
      el('td', { class: 'num' }, `${shortDate(r.start_date)} to ${shortDate(r.end_date)}`),
      el('td', { class: 'right num' }, rupees(r.total_cost)),
      el('td', {}, el('span', { class: `status ${r.status}` }, statusLabel[r.status])),
      el('td', {}, r.status === 'booked' ? el('div', { class: 'row-actions' },
        el('button', { class: 'btn secondary small', type: 'button', onclick: () => rentalAction(r, 'complete') }, 'Mark returned'),
        el('button', { class: 'btn danger small', type: 'button', onclick: () => rentalAction(r, 'cancel') }, 'Cancel')) : null),
    )) : [emptyRow(7, filter === 'booked' ? 'No open rentals. Create one with New rental.' : 'No rentals to show.')]));
  }
  loaders.rentals = async () => { rentalCache = await api('/rentals'); renderRentals(); };
  $('rentalFilter').addEventListener('change', renderRentals);

  function rentalAction(r, kind) {
    const done = async () => {
      await api(`/rentals/${r.id}/${kind}`, { method: 'POST' });
      flash(kind === 'complete' ? `${r.reference} marked as returned.` : `${r.reference} cancelled.`);
      loaders.rentals();
    };
    if (kind === 'complete') return done().catch((e) => flash(e.message, 'error'));
    confirmAction(`Cancel ${r.reference}?`, `${r.customer_name}’s booking of the ${r.car} will be cancelled and the car released for those dates.`, 'Cancel rental', done);
  }

  // ---------- cars ----------
  loaders.cars = async () => {
    const cars = await api('/cars');
    $('carRows').replaceChildren(...(cars.length ? cars.map((c) => el('tr', {},
      el('td', {}, `${c.make} ${c.model}`, el('span', { class: 'cell-sub' }, `${c.year} ${c.category}`)),
      el('td', { class: 'num' }, c.license_plate),
      el('td', { class: 'num' }, String(c.seats)),
      el('td', {}, c.transmission),
      el('td', {}, c.fuel),
      el('td', { class: 'right num' }, rupees(c.daily_rate)),
      el('td', {}, c.out_until ? el('span', { class: 'status out' }, `Out until ${shortDate(c.out_until)}`) : el('span', { class: 'status booked' }, 'At the desk')),
      el('td', {}, el('div', { class: 'row-actions' }, el('button', {
        class: 'btn danger small', type: 'button',
        onclick: () => confirmAction(`Remove the ${c.make} ${c.model}?`,
          c.rental_count ? 'This car has rental history, so the database will refuse to delete it.' : 'It has no rentals, so it will be removed from the fleet permanently.',
          'Remove car', async () => { await api(`/cars/${c.id}`, { method: 'DELETE' }); flash(`${c.make} ${c.model} removed.`); loaders.cars(); }),
      }, 'Remove'))),
    )) : [emptyRow(8, 'No cars yet. Add your first car to start taking bookings.')]));
  };

  // ---------- customers ----------
  loaders.customers = async () => {
    const list = await api('/customers');
    $('customerRows').replaceChildren(...(list.length ? list.map((c) => el('tr', {},
      el('td', {}, c.name),
      el('td', {}, c.email),
      el('td', { class: 'num' }, c.phone),
      el('td', { class: 'num' }, c.license_number),
      el('td', { class: 'right num' }, String(c.rental_count)),
      el('td', {}, el('div', { class: 'row-actions' }, el('button', {
        class: 'btn danger small', type: 'button',
        onclick: () => confirmAction(`Remove ${c.name}?`,
          c.rental_count ? 'This customer has rentals on file, so the database will refuse to delete them.' : 'They have no rentals, so their details will be deleted permanently.',
          'Remove customer', async () => { await api(`/customers/${c.id}`, { method: 'DELETE' }); flash(`${c.name} removed.`); loaders.customers(); }),
      }, 'Remove'))),
    )) : [emptyRow(6, 'No customers yet.')]));
  };

  // ---------- dialogs & forms ----------
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]');
    if (open) openDialog(open.dataset.open);
    if (e.target.matches('[data-close]')) e.target.closest('dialog').close();
  });

  let rentalCars = [];
  async function openDialog(id) {
    const d = $(id); const form = d.querySelector('form');
    form.reset(); form.querySelector('.message').textContent = '';
    if (id === 'carDialog') $('cYear').value = new Date().getFullYear();
    if (id === 'rentalDialog') {
      const [customers, cars] = await Promise.all([api('/customers'), api('/cars')]).catch((e) => { flash(e.message, 'error'); return [null, null]; });
      if (!customers) return;
      rentalCars = cars;
      $('rCustomer').replaceChildren(el('option', { value: '' }, 'Choose a customer'), ...customers.map((c) => el('option', { value: String(c.id) }, `${c.name} (${c.license_number})`)));
      $('rCar').replaceChildren(el('option', { value: '' }, 'Choose a car'), ...cars.map((c) => el('option', { value: String(c.id) }, `${c.make} ${c.model}, ${c.license_plate}, ${rupees(c.daily_rate)} a day`)));
      $('rStart').value = today();
      const d2 = new Date(); d2.setDate(d2.getDate() + 1); $('rEnd').value = d2.toLocaleDateString('en-CA');
      quote();
    }
    d.showModal();
  }

  function quote() {
    const car = rentalCars.find((c) => String(c.id) === $('rCar').value);
    const days = Math.round((Date.parse($('rEnd').value) - Date.parse($('rStart').value)) / 86400000);
    $('rQuote').textContent = car && days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} at ${rupees(car.daily_rate)}: ${rupees(days * car.daily_rate)} in total.` : '';
  }
  ['rCar', 'rStart', 'rEnd'].forEach((id) => $(id).addEventListener('change', quote));

  const formConfig = {
    rental: { path: '/rentals', done: (r) => `Rental ${r.reference} created.`, reload: () => show('rentals'), hash: 'rentals' },
    car: { path: '/cars', done: () => 'Car added to the fleet.', reload: () => loaders.cars() },
    customer: { path: '/customers', done: () => 'Customer added.', reload: () => loaders.customers() },
  };

  document.querySelectorAll('form[data-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cfg = formConfig[form.dataset.form];
      const btn = form.querySelector('[type=submit]'); const msg = form.querySelector('.message');
      btn.disabled = true; msg.textContent = '';
      try {
        const result = await api(cfg.path, { body: Object.fromEntries(new FormData(form)) });
        form.closest('dialog').close();
        flash(cfg.done(result));
        if (cfg.hash && location.hash !== '#' + cfg.hash) location.hash = cfg.hash; else cfg.reload();
      } catch (err) {
        msg.textContent = err.message;
      } finally { btn.disabled = false; }
    });
  });

  $('signOut').addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.replace('/login');
  });

  // ---------- start ----------
  (async () => {
    const s = await fetch('/api/auth/status').then((r) => r.json()).catch(() => ({}));
    if (!s.authenticated) { location.replace('/login'); return; }
    $('who').textContent = s.user.full_name;
    document.body.hidden = false;
    show(location.hash.slice(1) || 'today');
  })();
})();
