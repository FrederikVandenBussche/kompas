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

const TRIP_COLUMNS = [
  { label: 'Bestemming', value: row => row.country, html: row => `${esc(row.country)}<small>voorraad ${duration(-minutesUntil(row.update))} oud</small>` },
  { label: 'Winst', value: row => row.profit, html: row => money(row.profit), descending: true },
  { label: 'Winst per uur', value: row => row.perHour, html: row => money(row.perHour), descending: true },
  { label: 'Heen en terug', value: row => row.minutes, html: row => duration(row.minutes) },
  { label: 'Kopen', html: row => luggage(row.purchases) || 'Niets winstgevends' },
  { label: 'Als dat op is', html: row => luggage(row.fallback) || '–' },
  { label: 'Cash meenemen', value: row => row.cash, html: row => money(row.cash) },
  { label: 'Inkoop', value: row => row.cost, html: row => money(row.cost) },
  { label: 'Verkoop', value: row => row.revenue, html: row => money(row.revenue), descending: true },
  { label: 'Reiskosten', value: row => row.fare, html: row => money(row.fare) },
];

const OFFER_COLUMNS = [
  { label: 'Artikel', value: row => row.name, html: row => esc(row.name) },
  { label: 'Bestemming', value: row => row.country, html: row => esc(row.country) },
  { label: 'Winst per stuk', value: row => row.profit, html: row => money(row.profit), descending: true },
  { label: 'Inkoop', value: row => row.cost, html: row => money(row.cost) },
  { label: 'Verkoop', value: row => row.revenue, html: row => money(row.revenue), descending: true },
  { label: 'Voorraad nu', value: row => row.quantity, html: row => num(row.quantity), descending: true },
  { label: 'Bij aankomst (schatting)', value: row => row.expected, html: row => row.restock ? `aanvulling rond ${clock(row.restock)}` : num(row.expected), descending: true },
  { label: 'Maximaal mee', value: row => row.max, html: row => num(row.max), descending: true },
];

const settings = $('#settings');
const travel = $('#travel');
const memberSort = { column: 1, descending: false };
const tripSort = { column: 2, descending: true };
const offerSort = { column: 2, descending: true };
const SNAPSHOT_SECONDS = 3 * 3600;
const MAX_SNAPSHOTS = 20;
let market;
let learned;
let onlyAttackable = true;

function showError(message = '') {
  $('#error').textContent = message;
  $('#error').hidden = !message;
}

async function run(task) {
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
    <div class="result"></div><h2>Interessante artikelen</h2><div class="result"></div>`;
  const [tripTable, offerTable] = document.querySelectorAll('#trips .result');
  showTable(tripTable, TRIP_COLUMNS, trips, tripSort);
  showTable(offerTable, OFFER_COLUMNS, trips.flatMap(trip => trip.offers), offerSort);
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
travel.mode.onchange = () => { travel.capacity.value = MODES[travel.mode.value].capacity; };
travel.onchange = () => {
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
$('#faction').faction.value = localStorage.getItem('torn:faction') ?? '';
travel.mode.innerHTML = Object.entries(MODES).map(([value, { name }]) => `<option value="${value}">${name}</option>`).join('');
const saved = JSON.parse(localStorage.getItem('torn:travel')) ?? { mode: 'standard', capacity: MODES.standard.capacity, budget: '', fee: 'on' };
travel.mode.value = saved.mode;
travel.capacity.value = saved.capacity;
travel.budget.value = saved.budget;
travel.fee.checked = Boolean(saved.fee);
window.onhashchange = showPage;
showPage();
