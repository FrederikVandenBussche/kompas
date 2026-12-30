import assert from 'node:assert/strict';
import { test } from 'node:test';
import { learnFromAttacks, planTrip, winChance } from '../../apps/torn/calc.js';

const item = (id, market_price, is_tradable = true) => ({ id, name: `item ${id}`, is_tradable, value: { market_price } });
const stock = (id, quantity, cost) => ({ id, name: `item ${id}`, quantity, cost });
const snapshot = (update, stocks) => ({ update, quantities: Object.fromEntries(stocks.map(({ id, quantity }) => [id, quantity])) });
const plan = (stocks, items, { earlier = [], ...options } = {}) =>
  planTrip('mex', { stocks, update: 0 }, [...earlier, snapshot(0, stocks)], items,
    { mode: 'standard', capacity: 10, budget: Infinity, fee: false, now: 0, ...options });
const bought = trip => trip.purchases.map(({ name, count }) => [name, count]);

test('een even sterke tegenstander geeft 50% kans, een zwakkere meer en een sterkere minder', () => {
  const evenlyMatched = 1 + 8 / 3;
  assert.equal(winChance(evenlyMatched), 50);
  assert.ok(winChance(2) > 90);
  assert.ok(winChance(6) < 10);
});

test('winst is nooit zeker, en zonder gegevens is er geen kans', () => {
  assert.equal(winChance(1), 99);
  assert.equal(winChance(100), 1);
  assert.equal(winChance(null), null);
  assert.equal(winChance(undefined), null);
});

test('de koffer wordt gevuld met het winstgevendste artikel, daarna met het volgende', () => {
  const trip = plan([stock(1, 50, 100), stock(2, 4, 100)], [item(1, 1100), item(2, 5100)]);
  assert.deepEqual(bought(trip), [['item 2', 4], ['item 1', 6]]);
  assert.equal(trip.profit, 4 * 5000 + 6 * 1000 - 2760);
  assert.equal(trip.minutes, 52);
});

test('de cash dekt de duurste van de eerste en de tweede keuze, en het vliegticket komt daar bovenop', () => {
  const items = [item(1, 9000), item(2, 7000)];
  const dearFallback = plan([stock(1, 50, 1000), stock(2, 50, 3000)], items);
  assert.deepEqual(bought(dearFallback), [['item 1', 10]]);
  assert.deepEqual(dearFallback.fallback.map(({ name, count }) => [name, count]), [['item 2', 10]]);
  assert.equal(dearFallback.cash, 10 * 3000);
  assert.equal(dearFallback.needed, 10 * 3000 + 2760);
  const cheapFallback = plan([stock(1, 50, 1000), stock(2, 50, 500)], items);
  assert.equal(cheapFallback.cash, 10 * 1000);
});

test('met een budget past ook de tweede keuze met het vliegticket erbij', () => {
  const trip = plan([stock(1, 50, 1000), stock(2, 50, 3000)], [item(1, 9000), item(2, 7000)], { budget: 14760 });
  assert.deepEqual(trip.fallback.map(({ count }) => count), [4]);
  assert.equal(trip.needed, 14760);
});

test('een businessticket telt mee in het totaal dat je nodig hebt', () => {
  const ticket = { ...item(9, 5_000_000), name: 'Business Class Ticket' };
  assert.equal(plan([stock(1, 50, 1000)], [item(1, 9000), ticket], { mode: 'business' }).needed, 10 * 1000 + 5_000_000);
});

test('verlies, uitverkocht en niet verhandelbaar worden overgeslagen', () => {
  const trip = plan([stock(1, 5, 100), stock(2, 0, 100), stock(3, 5, 100)], [item(1, 90), item(2, 900), item(3, 900, false)]);
  assert.deepEqual(bought(trip), []);
});

test('de marktkosten kunnen een kleine marge verlieslatend maken', () => {
  assert.deepEqual(bought(plan([stock(1, 5, 100)], [item(1, 104)], { fee: true })), []);
});

test('een klein budget gaat naar het artikel dat per dollar het meest oplevert', () => {
  const trip = plan([stock(1, 10, 10000), stock(2, 10, 1000)], [item(1, 13000), item(2, 2000)], { budget: 12760 });
  assert.deepEqual(bought(trip), [['item 2', 10]]);
});

test('business class kost een ticket, airstrip vliegt gratis en 30% sneller', () => {
  const ticket = { ...item(9, 5_000_000), name: 'Business Class Ticket' };
  assert.equal(plan([], [ticket], { mode: 'business' }).fare, 5_000_000);
  const airstrip = plan([], [], { mode: 'airstrip' });
  assert.equal(airstrip.fare, 0);
  assert.equal(Math.round(airstrip.minutes * 10) / 10, 36.4);
});

test('de voorraad daalt tijdens de vlucht even snel als bij de vorige metingen', () => {
  const tenMinutesAgo = snapshot(-600, [stock(1, 60, 100)]);
  const trip = plan([stock(1, 30, 100)], [item(1, 1100)], { earlier: [tenMinutesAgo], mode: 'airstrip' });
  assert.deepEqual(bought(trip), []);
  const slower = snapshot(-600, [stock(1, 32, 100)]);
  assert.equal(plan([stock(1, 30, 100)], [item(1, 1100)], { earlier: [slower] }).offers[0].expected, 24);
});

test('een aanvulling telt niet als verkoop', () => {
  const earlier = [snapshot(-600, [stock(1, 0, 100)])];
  assert.equal(plan([stock(1, 500, 100)], [item(1, 1100)], { earlier }).offers[0].expected, 500);
});

test('een aanvulling voor aankomst wordt gemeld, maar telt niet mee in de winst', () => {
  const restockAfter = minutes => [{ ...stock(1, 0, 100), nextRestock: new Date(minutes * 60000).toISOString() }];
  const onTime = plan(restockAfter(20), [item(1, 1100)]);
  assert.equal(onTime.offers[0].restock, 1200);
  assert.deepEqual(bought(onTime), []);
  assert.deepEqual(plan(restockAfter(30), [item(1, 1100)]).offers, []);
});

test('eigen gevechten verschuiven de slaagkans, en een onderbroken aanval telt niet', () => {
  const evenlyMatched = 1 + 8 / 3;
  const fights = (result, count) => Array.from({ length: count }, () => ({ defender: { id: 1 }, result }));
  const learn = attacks => learnFromAttacks(attacks, new Map([[1, evenlyMatched]]));
  assert.ok(winChance(evenlyMatched, learn(fights('Hospitalized', 20)).shift) > 75);
  assert.ok(winChance(evenlyMatched, learn(fights('Lost', 20)).shift) < 25);
  assert.deepEqual(learn(fights('Interrupted', 20)), { shift: 0, count: 0 });
});

test('met een krap budget winnen twee goedkopere stuks van één duur stuk', () => {
  const trip = plan([stock(1, 1, 70), stock(2, 2, 50)], [item(1, 140), item(2, 99)], { mode: 'airstrip', capacity: 2, budget: 100 });
  assert.deepEqual(bought(trip), [['item 2', 2]]);
});

test('met een krap budget worden dure en goedkope stuks gemengd', () => {
  const trip = plan([stock(1, 9, 70), stock(2, 9, 10)], [item(1, 170), item(2, 30)], { mode: 'airstrip', capacity: 3, budget: 100 });
  assert.deepEqual(bought(trip), [['item 1', 1], ['item 2', 2]]);
});
