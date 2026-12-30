import { esc, num } from '../shared/format.js';
import * as api from './api.js';
import { COUNTRIES, MAX_FAIR_FIGHT, MODES, learnFromAttacks, ownRecords, planAbroad, planTrip, winChance } from './calc.js';

const $ = selector => document.querySelector(selector);
const money = value => value == null ? '–' : `${value < 0 ? '-' : ''}$${num(Math.round(Math.abs(value)))}`;
const duration = exactMinutes => {
  const minutes = Math.ceil(exactMinutes);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} u ${minutes % 60} min`;
};
const clock = timestamp => new Date(timestamp * 1000).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
const minutesUntil = timestamp => (timestamp * 1000 - Date.now()) / 60000;

const MEMBER_ORDERS = {
  level: { label: 'Level', value: row => row.level },
  chance: { label: 'Slaagkans', value: row => row.chance, descending: true },
  stats: { label: 'Battle stats', value: row => row.stats, descending: true },
  status: { label: 'Status', value: row => row.status.state === 'Okay' ? 0 : row.status.until ?? Infinity },
};

function sortMembers(rows) {
  const { value } = MEMBER_ORDERS[memberSort.order];
  const direction = memberSort.descending ? -1 : 1;
  return rows.toSorted((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === y) return 0;
    if (x == null || y == null) return (x == null) - (y == null);
    return direction * (x - y);
  });
}

function memberHtml({ id, name, level, status, last_action, chance, atMost, stats, record, life }) {
  const left = status.until ? minutesUntil(status.until) : 0;
  return `<article class="card member">
    <a href="https://www.torn.com/profiles.php?XID=${Number(id)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>
    <span class="gain">Level ${num(level)}<button type="button" class="flag" data-flag="${Number(id)}" aria-pressed="${flagged.has(id)}" aria-label="Markeer ${esc(name)}">🚩</button></span>
    <span>${esc(status.description)}<small>${esc(last_action.status)}${left > 0 ? `, nog ${duration(left)}` : ''}</small></span>
    <span class="gain">${chance == null ? '' : `<strong>${atMost ? 'hoogstens ' : ''}${chance}% kans</strong>`}${stats == null ? '' : `<small>${num(stats)} stats</small>`}${record ? `<small>${record.won} van ${record.fights} gewonnen</small>` : ''}</span>
    <button type="button" class="button-soft" data-life="${Number(id)}">${life ? `Leven ${num(life.current)} van ${num(life.maximum)}` : 'Toon leven'}</button></article>`;
}

const luggage = purchases => purchases.map(({ count, name }) => `${count}× ${esc(name)}`).join('<br>');

const arrivalText = flightMinutes => `aankomst om ${clock(Date.now() / 1000 + flightMinutes * 60)} als je nu vertrekt`;

const TRIP_ORDERS = { profit: 'per reis', perHour: 'per uur' };

const offerHtml = ({ name, profit, quantity, expected, restock, cost, revenue, max }) => `<li>
  <span><strong>${esc(name)}</strong><small>inkoop ${money(cost)}, verkoop ${money(revenue)}</small>
    <small>nu ${num(quantity)}, ${restock ? `aanvulling rond ${clock(restock)}` : `bij aankomst ongeveer ${num(expected)}`}, maximaal ${num(max)} mee</small></span>
  <span class="gain"><strong>${money(profit)}</strong><small>per stuk</small></span></li>`;

function tripHtml(trip) {
  const other = tripOrder === 'perHour' ? 'profit' : 'perHour';
  return `<details class="card trip"><summary>
      <span><strong>${esc(trip.country)}</strong><small>${duration(trip.minutes)} heen en terug</small></span>
      <span class="gain"><strong>${money(trip[tripOrder])}</strong><small>${money(trip[other])} ${TRIP_ORDERS[other]}</small></span>
      <small class="wide" data-flight="${trip.minutes / 2}">${arrivalText(trip.minutes / 2)}</small>
      <span class="wide">${luggage(trip.purchases) || 'Niets winstgevends'}</span>
      <span>Totaal nodig<small>${money(trip.cash)} cash meenemen + ${money(trip.fare)} vliegticket</small></span>
      <strong class="gain needed">${money(trip.needed)}</strong>
    </summary>
    <dl><dt>Als dat op is</dt><dd>${luggage(trip.fallback) || '–'}</dd>
      <dt>Inkoop</dt><dd>${money(trip.cost)}</dd><dt>Verkoop</dt><dd>${money(trip.revenue)}</dd>
      <dt>Vliegticket</dt><dd>${money(trip.fare)}</dd><dt>Voorraad gemeten</dt><dd>${duration(-minutesUntil(trip.update))} geleden</dd></dl>
    <button type="button" class="button-soft" data-abroad="${trip.code}">Ik ben hier, wat koop ik nu?</button>
    <ul>${trip.offers.toSorted((a, b) => b.profit - a.profit).map(offerHtml).join('')}</ul></details>`;
}

function adviceHtml({ purchases, profit, wait, shouldWait }, newTripPerHour) {
  const buy = purchases.length ? `<strong>${luggage(purchases)}</strong><small>${money(profit)} winst</small>` : '';
  const comparison = wait && `Wachten tot ${clock(wait.until)} levert ${money(wait.extra)} extra op, ofwel ${money(wait.perHour)} per uur wachten. Een nieuwe reis brengt ${money(newTripPerHour)} per uur op.`;
  if (shouldWait) {
    return `<h3>Wacht tot ongeveer ${clock(wait.until)}</h3><strong>${luggage(wait.purchases)}</strong><small>${comparison}</small>
      ${buy && `<small>Toch nu vertrekken? Koop dan:</small>${buy}`}`;
  }
  return `<h3>${buy ? 'Koop nu' : 'Koop niets en vlieg terug'}</h3>${buy || '<small>Alles met winst is op of te duur voor je budget.</small>'}
    <small>${comparison ?? 'Er is geen aanvulling bekend waarop wachten meer oplevert.'}</small>`;
}

const articleHtml = ({ id, name, quantity, reported, restock, cost, revenue, profit }) => `<li class="${profit > 0 ? '' : 'loss'}">
  <span><strong>${esc(name)}</strong><small>inkoop ${money(cost)}, verkoop ${money(revenue)}</small>
    <small>${quantity ? `voorraad ${num(quantity)}` : `op${restock ? `, aanvulling rond ${clock(restock)}` : ', aanvulling onbekend'}`}</small></span>
  <span class="gain"><strong>${money(profit)}</strong><small>${profit > 0 ? 'winst' : 'verlies'} per stuk</small></span>
  ${reported && profit > 0 ? `<button type="button" class="button-soft" data-sold-out="${Number(id)}" aria-pressed="${!quantity}">${quantity ? 'Is op' : 'Toch niet op'}</button>` : ''}</li>`;

function showAbroad(options, newTripPerHour) {
  const stock = market.stocks[abroad];
  const plan = planAbroad(stock, market.items, options, soldOut, newTripPerHour);
  $('#trips').innerHTML = `<div class="bar"><h2>In ${esc(COUNTRIES[abroad].name)}</h2><button type="button" class="button-soft" data-abroad="">Alle bestemmingen</button></div>
    <small>Voorraad van ${duration(-minutesUntil(stock.update))} geleden. Is iets intussen uitverkocht, tik dan op Is op. Je budget telt hier als de cash die je bij hebt.</small>
    <div class="card abroad advice">${adviceHtml(plan, newTripPerHour)}</div>
    <ul class="card abroad">${plan.articles.map(articleHtml).join('')}</ul>`;
}

const settings = $('#settings');
const travel = $('#travel');
const memberSort = { order: 'level', descending: false };
const SNAPSHOT_SECONDS = 3 * 3600;
const MAX_SNAPSHOTS = 20;
let market;
let learned;
const flagged = new Set(JSON.parse(localStorage.getItem('torn:flags')));
let onlyAttackable = true;
let tripOrder = 'profit';
let abroad = '';
const soldOut = new Set();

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

async function learn(key, attacks) {
  const ids = [...new Set(attacks.map(attack => attack.defender.id))];
  if (!ids.length) return { shift: 0, count: 0 };
  const players = await scout(key, ids);
  return learnFromAttacks(attacks, new Map([...players].map(([id, player]) => [id, player.fair_fight])));
}

async function showOwnState() {
  const key = settings.key.value.trim();
  const attackKey = settings.attackKey.value.trim();
  $('#own-state').textContent = '';
  if (!key) return;
  const level = `Je bent level ${num((await api.ownProfile(key)).level)}.`;
  $('#own-state').textContent = level;
  if (!attackKey) return;
  try {
    const { life, energy } = await api.ownBars(attackKey);
    $('#own-state').textContent = `${level} Leven ${num(life.current)} van ${num(life.maximum)}, energie ${num(energy.current)} van ${num(energy.maximum)}.`;
  } catch (error) {
    showError(error.message);
  }
}

async function showFaction(key, faction) {
  $('#matches').innerHTML = '';
  const [members] = await Promise.all([api.factionMembers(key, faction.id), showOwnState()]);
  const attackKey = settings.attackKey.value.trim();
  let attacks = [];
  if (attackKey && members.length) {
    try {
      attacks = await api.ownAttacks(attackKey);
    } catch (error) {
      showError(error.message);
    }
  }
  const records = ownRecords(attacks);
  let scouted = new Map();
  if (settings.scouter.checked && members.length) {
    try {
      scouted = await scout(key, members.map(member => member.id));
      if (attacks.length) learned ??= await learn(key, attacks);
    } catch (error) {
      showError(error.message);
    }
  }
  const rows = members.map(member => {
    const stats = scouted.get(member.id);
    const record = records.get(member.id);
    const fairFight = stats?.fair_fight ?? record?.fairFight;
    return {
      ...member, record, stats: stats?.bs_estimate, chance: winChance(fairFight, learned?.shift),
      atMost: stats?.fair_fight == null && fairFight >= MAX_FAIR_FIGHT,
    };
  });
  $('#members').innerHTML = `<h2>${esc(faction.name)} (${rows.length} leden)</h2>
    <div class="bar"><label class="switch"><input type="checkbox" ${onlyAttackable ? 'checked' : ''}><span>Alleen nu aanvalbaar</span></label>
    <button type="button" class="primary">Ververs</button></div>
    ${rows.some(row => row.chance != null) ? '<small>Slaagkans en battle stats zijn schattingen.</small>' : ''}
    ${learned ? `<small>Slaagkans bijgesteld met ${learned.count} eigen gevechten.</small>` : ''}
    <div id="member-orders" class="segments"></div><div id="member-cards" class="cards"></div>`;
  const showRows = () => {
    $('#member-orders').innerHTML = Object.entries(MEMBER_ORDERS).map(([order, { label }]) => {
      const active = order === memberSort.order;
      return `<button type="button" data-order="${order}" aria-pressed="${active}">${label}${active ? (memberSort.descending ? ' ↓' : ' ↑') : ''}</button>`;
    }).join('');
    $('#member-cards').innerHTML = sortMembers(rows.filter(row => !onlyAttackable || row.status.state === 'Okay')).map(memberHtml).join('')
      || '<p>Niemand is nu aanvalbaar.</p>';
  };
  $('#member-orders').onclick = event => {
    const order = event.target.closest('[data-order]')?.dataset.order;
    if (!order) return;
    const descending = order === memberSort.order ? !memberSort.descending : Boolean(MEMBER_ORDERS[order].descending);
    Object.assign(memberSort, { order, descending });
    showRows();
  };
  $('#member-cards').onclick = event => {
    const flag = event.target.closest('[data-flag]');
    if (flag) {
      const id = Number(flag.dataset.flag);
      if (!flagged.delete(id)) flagged.add(id);
      localStorage.setItem('torn:flags', JSON.stringify([...flagged]));
      flag.setAttribute('aria-pressed', flagged.has(id));
      return;
    }
    const button = event.target.closest('[data-life]');
    if (!button) return;
    const row = rows.find(member => member.id === Number(button.dataset.life));
    run(async newKey => {
      row.life = await api.playerLife(newKey, row.id);
      showRows();
    });
  };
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
  if (codes.includes(abroad)) return showAbroad(options, Math.max(0, ...trips.map(trip => trip.perHour)));
  const measured = codes.some(code => market.history[code].length > 1);
  $('#trips').innerHTML = `<h2>Beste bestemming</h2>
    <small>${measured ? 'De voorraad bij aankomst volgt uit de verkoop sinds je vorige berekeningen.' : 'Tik over enkele minuten opnieuw op Bereken: dan is te zien hoe snel de voorraad daalt.'}</small>
    <div class="segments">${Object.entries(TRIP_ORDERS).map(([order, label]) => `<button type="button" data-order="${order}" aria-pressed="${order === tripOrder}">Winst ${label}</button>`).join('')}</div>
    <div class="cards">${trips.toSorted((a, b) => b[tripOrder] - a[tripOrder]).map(tripHtml).join('')}</div>`;
}

function showPage() {
  const page = (location.hash || localStorage.getItem('torn:page')) === '#reizen' ? 'reizen' : 'war';
  localStorage.setItem('torn:page', `#${page}`);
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
  showOwnState().catch(error => showError(error.message));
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
    if (stocks[abroad]?.update !== market?.stocks[abroad]?.update) soldOut.clear();
    market = { stocks, items, history: rememberStocks(stocks) };
    showTrips();
  });
};
$('#trips').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { order, abroad: country, soldOut: article } = button.dataset;
  if (order) tripOrder = order;
  if (country !== undefined) {
    abroad = country;
    soldOut.clear();
  }
  if (article && !soldOut.delete(Number(article))) soldOut.add(Number(article));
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
setInterval(() => document.querySelectorAll('[data-flight]').forEach(element => {
  element.textContent = arrivalText(Number(element.dataset.flight));
}), 10000);
window.onhashchange = showPage;
showPage();
showOwnState().catch(error => showError(error.message));
navigator.serviceWorker.register('sw.js');
