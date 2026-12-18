// Booking site: search by dates, book a car, look up or cancel a booking.
(() => {
  const $ = (id) => document.getElementById(id);
  const rupees = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
  const longDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toLocaleDateString('en-CA'); };
  const nights = (s, e) => Math.round((Date.parse(e) - Date.parse(s)) / 86400000);

  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n[k] = v; else n.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }

  async function api(path, body) {
    const res = await fetch('/api' + path, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : undefined);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The server didn’t respond. Check your connection and try again.');
    return data;
  }

  // ----- dates -----
  const start = $('start'), end = $('end');
  start.min = day(0); start.value = day(1);
  end.min = day(2); end.value = day(3);
  start.addEventListener('change', () => {
    if (!start.value) return;
    const next = new Date(Date.parse(start.value) + 86400000).toISOString().slice(0, 10);
    end.min = next;
    if (end.value <= start.value) end.value = next;
  });

  let trip = { start: start.value, end: end.value };
  let chosen = null;

  async function loadCars() {
    const rows = $('carRows');
    try {
      const cars = await api(`/public/cars?start=${trip.start}&end=${trip.end}`);
      const n = nights(trip.start, trip.end);
      $('tripSummary').textContent = `${longDate(trip.start)} to ${longDate(trip.end)}, ${n} ${n === 1 ? 'day' : 'days'}.`;
      rows.replaceChildren(...cars.map((car) => {
        const name = `${car.make} ${car.model}`;
        const specs = `${car.seats} seats, ${car.transmission.toLowerCase()}, ${car.fuel.toLowerCase()}`;
        return el('div', { class: 'rate-row' + (car.available ? '' : ' taken'), role: 'row' },
          el('div', { class: 'car', role: 'cell' }, el('div', { class: 'car-name' }, name), el('div', { class: 'car-meta' }, `${car.year} ${car.category}`)),
          el('div', { class: 'specs car-meta' }, specs),
          el('span', { class: 'cell-seats num', role: 'cell' }, String(car.seats)),
          el('span', { class: 'cell-gear', role: 'cell' }, car.transmission),
          el('span', { class: 'cell-fuel', role: 'cell' }, car.fuel),
          el('span', { class: 'price', role: 'cell' }, rupees(car.daily_rate)),
          car.available
            ? el('span', { class: 'total', role: 'cell' }, rupees(car.total))
            : el('span', { class: 'taken-note', role: 'cell' }, 'Booked on these dates'),
          el('span', { class: 'book', role: 'cell' }, car.available
            ? el('button', { class: 'btn small', type: 'button', 'aria-label': `Book the ${name}`, onclick: () => openBooking(car) }, 'Book')
            : null),
        );
      }));
    } catch (err) {
      rows.replaceChildren(el('p', { class: 'message error' }, err.message));
    }
  }

  $('search').addEventListener('submit', (e) => {
    e.preventDefault();
    $('searchError').textContent = '';
    if (end.value <= start.value) { $('searchError').textContent = 'The return date must be after the pick-up date.'; return; }
    trip = { start: start.value, end: end.value };
    loadCars().then(() => $('cars').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  });

  // ----- booking dialog -----
  const dialog = $('bookDialog');
  dialog.addEventListener('click', (e) => { if (e.target.matches('[data-close]')) dialog.close(); });
  dialog.addEventListener('close', () => { if (!$('bookDone').hidden) loadCars(); });

  function openBooking(car) {
    chosen = car;
    const n = nights(trip.start, trip.end);
    $('bookTitle').textContent = `Book the ${car.make} ${car.model}`;
    $('bookQuote').textContent = `${longDate(trip.start)} to ${longDate(trip.end)}: ${n} ${n === 1 ? 'day' : 'days'} at ${rupees(car.daily_rate)}, ${rupees(car.total)} in total. You pay at the desk when you collect the car.`;
    $('bookError').textContent = '';
    $('bookForm').hidden = false; $('bookDone').hidden = true;
    dialog.showModal();
    $('bName').focus();
  }

  $('bookForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('bookSubmit');
    btn.disabled = true; btn.textContent = 'Booking…'; $('bookError').textContent = '';
    try {
      const r = await api('/public/bookings', {
        car_id: chosen.id, start: trip.start, end: trip.end,
        name: $('bName').value, email: $('bEmail').value, phone: $('bPhone').value, license_number: $('bLicence').value,
      });
      $('doneText').textContent = `The ${r.car} is yours from ${longDate(trip.start)} to ${longDate(trip.end)}. Total ${rupees(r.total)}, paid at pick-up.`;
      $('doneRef').textContent = r.reference;
      $('lookupRef').value = r.reference; $('lookupEmail').value = $('bEmail').value;
      $('bookForm').hidden = true; $('bookDone').hidden = false;
      $('bookDone').querySelector('[data-close]').focus();
    } catch (err) {
      $('bookError').textContent = err.message;
    } finally {
      btn.disabled = false; btn.textContent = 'Confirm booking';
    }
  });

  // ----- manage -----
  function renderBooking(b) {
    const box = $('lookupResult');
    const label = { booked: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' }[b.status];
    const canCancel = b.status === 'booked' && b.start_date > day(0);
    box.replaceChildren(
      el('div', { class: 'section-head' }, el('h3', {}, b.car), el('span', { class: `status ${b.status}` }, label)),
      el('dl', {},
        el('dt', {}, 'Reference'), el('dd', {}, b.reference),
        el('dt', {}, 'Name'), el('dd', {}, b.name),
        el('dt', {}, 'Dates'), el('dd', {}, `${longDate(b.start_date)} to ${longDate(b.end_date)}`),
        el('dt', {}, 'Total'), el('dd', {}, rupees(b.total_cost))),
      canCancel ? el('div', { class: 'dialog-actions', style: 'justify-content:flex-start' }, el('button', { class: 'btn danger', type: 'button', onclick: (e) => askCancel(e.currentTarget.parentNode, b) }, 'Cancel this booking')) : null,
    );
    box.hidden = false;
  }

  // Two-step cancel: the first click asks, the second one cancels.
  function askCancel(holder, b) {
    holder.replaceChildren(
      el('p', { class: 'small', style: 'flex-basis:100%' }, `Cancel the ${b.car} for ${longDate(b.start_date)}? The car is released for other people to book.`),
      el('button', { class: 'btn danger', type: 'button', onclick: () => cancelBooking(b) }, 'Yes, cancel booking'),
      el('button', { class: 'btn secondary', type: 'button', onclick: () => renderBooking(b) }, 'Keep booking'),
    );
    holder.querySelector('.btn').focus();
  }

  async function cancelBooking(b) {
    try {
      renderBooking(await api('/public/bookings/cancel', { reference: b.reference, email: $('lookupEmail').value }));
      loadCars();
    } catch (err) { $('lookupError').textContent = err.message; }
  }

  $('lookup').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('lookupError').textContent = ''; $('lookupResult').hidden = true;
    try {
      renderBooking(await api('/public/bookings/lookup', { reference: $('lookupRef').value, email: $('lookupEmail').value }));
    } catch (err) { $('lookupError').textContent = err.message; }
  });

  loadCars();
})();
