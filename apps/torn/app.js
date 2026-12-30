import { esc, num } from '../shared/format.js';
import * as api from './api.js';
import { COUNTRIES, MODES, learnFromAttacks, planTrip, winChance } from './calc.js';

const $ = selector => document.querySelector(selector);
const money = value => value == null ? '–' : `${value < 0 ? '-' : ''}$${num(Math.round(Math.abs(value)))}`;
const duration = exactMinutes => {
  const minutes = Math.ceil(exactMinutes);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} u ${minutes % 60} min`;
};
const clock = timestamp => new Date(timestamp * 1000).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
const minutesUntil = timestamp => (timestamp * 1000 - Date.now()) / 60000;

function showTable(target, columns, rows, sort) {
  const { value } = columns[sort.column];
  const direction = sort.descending ? -1 : 1;
  const sorted = rows.toSorted((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x == null || y == null) return (x == null) - (y == null);
    return direction * (typeof x === 'string' ? x.localeCompare(y) : x - y);
  });
  const heading = ({ label, value }, index) => {
    if (!value) return `<th>${label}</th>`;
    const order = sort.descending ? 'descending' : 'ascending';
    return `<th ${index === sort.column ? `aria-sort="${order}"` : ''}><button type="button" data-column="${index}">${label}</button></th>`;
  };
  target.innerHTML = `<div class="table"><table><thead><tr>${columns.map(heading).join('')}</tr></thead>
    <tbody>${sorted.map(row => `<tr>${columns.map(({ html }) => `<td>${html(row)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  target.onclick = event => {
    const button = event.target.closest('[data-column]');
    if (!button) return;
    const column = Number(button.dataset.column);
    const descending = column === sort.column ? !sort.descending : Boolean(columns[column].descending);
    Object.assign(sort, { column, descending });
    showTable(target, columns, rows, sort);
  };
}

function statusHtml({ status, last_action }) {
  const left = status.until ? minutesUntil(status.until) : 0;
  return `${esc(status.description)}<small>${esc(last_action.status)}${left > 0 ? `, nog ${duration(left)}` : ''}</small>`;
}

const MEMBER_COLUMNS = [
  { label: 'Speler', value: row => row.name, html: row => `<a href="https://www.torn.com/profiles.php?XID=${Number(row.id)}" target="_blank" rel="noopener noreferrer">${esc(row.name)}</a>` },
  { label: 'Level', value: row => row.level, html: row => num(row.level) },
  { label: 'Battle stats (schatting)', value: row => row.stats, html: row => row.stats == null ? '–' : num(row.stats), descending: true },
  { label: 'Slaagkans (schatting)', value: row => row.chance, html: row => row.chance == null ? '–' : `${row.chance}%`, descending: true },
  { label: 'Status', value: row => row.status.state === 'Okay' ? 0 : row.status.until ?? Infinity, html: statusHtml },
];

const luggage = purchases => purchases.map(({ count, name }) => `${count}× ${esc(name)}`).join('<br>');

const TRIP_ORDERS = { perHour: 'per uur', profit: 'per reis' };

const offerHtml = ({ name, profit, quantity, expected, restock, cost, revenue, max }) => `<li>
  <span><strong>${esc(name)}</strong><small>inkoop ${money(cost)}, verkoop ${money(revenue)}</small>
    <small>nu ${num(quantity)}, ${restock ? `aanvulling rond ${clock(restock)}` : `bij aankomst ongeveer ${num(expected)}`}, maximaal ${num(max)} mee</small></span>
  <span class="gain"><strong>${money(profit)}</strong><small>per stuk</small></span></li>`;

function tripHtml(trip) {
  const other = tripOrder === 'perHour' ? 'profit' : 'perHour';
  return `<details class="card trip"><summary>
      <span><strong>${esc(trip.country)}</strong><small>${duration(trip.minutes)} heen en terug</small></span>
      <span class="gain"><strong>${money(trip[tripOrder])}</strong><small>${money(trip[other])} ${TRIP_ORDERS[other]}</small></span>
      <span>${luggage(trip.purchases) || 'Niets winstgevends'}</span>
      <span class="gain"><small>Cash meenemen</small>${money(trip.cash)}</span>
    </summary>
    <dl><dt>Als dat op is</dt><dd>${luggage(trip.fallback) || '–'}</dd>
      <dt>Inkoop</dt><dd>${money(trip.cost)}</dd><dt>Verkoop</dt><dd>${money(trip.revenue)}</dd>
      <dt>Reiskosten</dt><dd>${money(trip.fare)}</dd><dt>Voorraad gemeten</dt><dd>${duration(-minutesUntil(trip.update))} geleden</dd></dl>
    <ul>${trip.offers.toSorted((a, b) => b.profit - a.profit).map(offerHtml).join('')}</ul></details>`;
}

const settings = $('#settings');
const travel = $('#travel');
const memberSort = { column: 1, descending: false };
const SNAPSHOT_SECONDS = 3 * 3600;
const MAX_SNAPSHOTS = 20;
let market;
let learned;
let onlyAttackable = true;
let tripOrder = 'perHour';

function showError(message = '') {
  $('#error').textContent = message;
  $('#error').hidden = !message;
}

async function run(task) {
  if (!settings.checkValidity()) $('#keys').open = true;
  if (!settings.reportValidity()) return;
  showError();
  $('main').inert = true;
  try {
    await task(settings.key.value.trim());
  } catch (error) {
    showError(error.message);
  } finally {
    $('main').inert = false;
  }
}

async function scout(key, ids) {
  const stats = await api.scoutedStats(key, ids);
  return new Map(stats.map(player => [player.player_id, player]));
}

async function learn(key) {
  const attacks = await api.ownAttacks(settings.attackKey.value.trim());
  const ids = [...new Set(attacks.map(attack => attack.defender.id))];
  if (!ids.length) return { shift: 0, count: 0 };
  const players = await scout(key, ids);
  return learnFromAttacks(attacks, new Map([...players].map(([id, player]) => [id, player.fair_fight])));
}

async function showFaction(key, faction) {
  $('#matches').innerHTML = '';
  const members = await api.factionMembers(key, faction.id);
  let scouted = new Map();
  if (settings.scouter.checked && members.length) {
    try {
      scouted = await scout(key, members.map(member => member.id));
      if (settings.attackKey.value.trim()) learned ??= await learn(key);
    } catch (error) {
      showError(error.message);
    }
  }
  const rows = members.map(member => {
    const stats = scouted.get(member.id);
    return { ...member, stats: stats?.bs_estimate, chance: winChance(stats?.fair_fight, learned?.shift) };
  });
  $('#members').innerHTML = `<h2>${esc(faction.name)} (${rows.length} leden)</h2>
    <div class="bar"><label class="switch"><input type="checkbox" ${onlyAttackable ? 'checked' : ''}><span>Alleen nu aanvalbaar</span></label>
    <button type="button" class="primary">Ververs</button></div>
    ${learned ? `<small>Slaagkans bijgesteld met ${learned.count} eigen gevechten.</small>` : ''}<div class="result"></div>`;
  const showRows = () => showTable($('#members .result'), MEMBER_COLUMNS,
    rows.filter(row => !onlyAttackable || row.status.state === 'Okay'), memberSort);
  $('#members input').onchange = event => {
    onlyAttackable = event.target.checked;
    showRows();
  };
  $('#members .bar button').onclick = () => run(newKey => showFaction(newKey, faction));
  showRows();
}

function rememberStocks(stocks) {
  const history = JSON.parse(localStorage.getItem('torn:stocks')) ?? {};
  for (const [code, { update, stocks: articles }] of Object.entries(stocks)) {
    const snapshots = (history[code] ?? []).filter(snapshot => snapshot.update < update && snapshot.update > update - SNAPSHOT_SECONDS);
    const quantities = Object.fromEntries(articles.map(({ id, quantity }) => [id, quantity]));
    history[code] = [...snapshots, { update, quantities }].slice(-MAX_SNAPSHOTS);
  }
  localStorage.setItem('torn:stocks', JSON.stringify(history));
  return history;
}

function showTrips() {
  if (!market || !travel.checkValidity()) return;
  const options = {
    mode: travel.mode.value, capacity: Number(travel.capacity.value), now: Date.now() / 1000,
    budget: travel.budget.value === '' ? Infinity : Number(travel.budget.value), fee: travel.fee.checked,
  };
  const codes = Object.keys(COUNTRIES).filter(code => market.stocks[code]);
  const trips = codes.map(code => planTrip(code, market.stocks[code], market.history[code], market.items, options));
  const measured = codes.some(code => market.history[code].length > 1);
  $('#trips').innerHTML = `<h2>Beste bestemming</h2>
    <small>${measured ? 'De voorraad bij aankomst volgt uit de verkoop sinds je vorige berekeningen.' : 'Tik over enkele minuten opnieuw op Bereken: dan is te zien hoe snel de voorraad daalt.'}</small>
    <div class="segments">${Object.entries(TRIP_ORDERS).map(([order, label]) => `<button type="button" data-order="${order}" aria-pressed="${order === tripOrder}">Winst ${label}</button>`).join('')}</div>
    <div class="trips">${trips.toSorted((a, b) => b[tripOrder] - a[tripOrder]).map(tripHtml).join('')}</div>`;
}

function showPage() {
  const page = location.hash === '#reizen' ? 'reizen' : 'war';
  document.querySelectorAll('section').forEach(section => { section.hidden = section.id !== page; });
  document.querySelectorAll('.tabs a').forEach(link => link.toggleAttribute('aria-current', link.hash === `#${page}`));
  showError();
}

settings.onsubmit = event => event.preventDefault();
settings.onchange = () => {
  learned = undefined;
  localStorage.setItem('torn:attackKey', settings.attackKey.value.trim());
  localStorage.setItem('torn:key', settings.key.value.trim());
  localStorage.setItem('torn:scouter', settings.scouter.checked ? '1' : '');
};
$('#faction').onsubmit = event => {
  event.preventDefault();
  const text = event.target.faction.value.trim();
  localStorage.setItem('torn:faction', text);
  run(async key => {
    $('#members').innerHTML = '';
    const factions = await api.findFactions(key, text);
    if (!factions.length) throw new Error('Geen factie gevonden.');
    if (factions.length === 1) return showFaction(key, factions[0]);
    $('#matches').innerHTML = factions.map(({ id, name, members }) => `<button type="button">${esc(name)} [${Number(id)}], ${num(members)} leden</button>`).join('');
    [...$('#matches').children].forEach((button, index) => {
      button.onclick = () => run(newKey => showFaction(newKey, factions[index]));
    });
  });
};
travel.onsubmit = event => {
  event.preventDefault();
  run(async key => {
    const [stocks, items] = await Promise.all([api.foreignStocks(), api.items(key)]);
    market = { stocks, items, history: rememberStocks(stocks) };
    showTrips();
  });
};
$('#trips').onclick = event => {
  const button = event.target.closest('[data-order]');
  if (!button) return;
  tripOrder = button.dataset.order;
  showTrips();
};
travel.onchange = event => {
  if (event.target.name === 'mode') travel.capacity.value = MODES[travel.mode.value].capacity;
  localStorage.setItem('torn:travel', JSON.stringify(Object.fromEntries(new FormData(travel))));
  showError();
  try {
    showTrips();
  } catch (error) {
    showError(error.message);
  }
};

settings.key.value = localStorage.getItem('torn:key') ?? '';
settings.attackKey.value = localStorage.getItem('torn:attackKey') ?? '';
settings.scouter.checked = Boolean(localStorage.getItem('torn:scouter'));
$('#keys').open = !settings.key.value;
$('#faction').faction.value = localStorage.getItem('torn:faction') ?? '';
$('#modes').innerHTML = Object.entries(MODES).map(([value, { name }]) => `<label><input type="radio" name="mode" value="${value}">${name}</label>`).join('');
const saved = JSON.parse(localStorage.getItem('torn:travel')) ?? { mode: 'standard', capacity: MODES.standard.capacity, budget: '', fee: 'on' };
travel.mode.value = saved.mode;
travel.capacity.value = saved.capacity;
travel.budget.value = saved.budget;
travel.fee.checked = Boolean(saved.fee);
window.onhashchange = showPage;
showPage();
