export const COUNTRIES = {
  mex: { name: 'Mexico', minutes: 26, fare: 2760 },
  cay: { name: 'Kaaimaneilanden', minutes: 35, fare: 3720 },
  can: { name: 'Canada', minutes: 41, fare: 4360 },
  haw: { name: 'Hawaï', minutes: 134, fare: 14250 },
  uni: { name: 'Verenigd Koninkrijk', minutes: 159, fare: 16920 },
  arg: { name: 'Argentinië', minutes: 167, fare: 17770 },
  swi: { name: 'Zwitserland', minutes: 175, fare: 18620 },
  jap: { name: 'Japan', minutes: 225, fare: 23930 },
  chi: { name: 'China', minutes: 242, fare: 25740 },
  uae: { name: 'Verenigde Arabische Emiraten', minutes: 271, fare: 26700 },
  sou: { name: 'Zuid-Afrika', minutes: 297, fare: 31590 },
};

export const MODES = {
  standard: { name: 'Standaard', time: 1, capacity: 5 },
  airstrip: { name: 'Airstrip', time: 0.7, capacity: 15 },
  private: { name: 'Privéjet (WLT)', time: 0.5, capacity: 15 },
  business: { name: 'Business class', time: 0.3, capacity: 15, ticket: 'Business Class Ticket' },
};

const MARKET_FEE = 0.05;
const WIN_STEEPNESS = 6;

const WON = ['Attacked', 'Mugged', 'Hospitalized', 'Arrested', 'Looted', 'Bounty', 'Special'];
const LOST = ['Lost', 'Stalemate', 'Timeout', 'Escape'];
const SHIFT_SPREAD = 0.5;
export const MAX_FAIR_FIGHT = 3;

function winProbability(fairFight, shift) {
  const strengthRatio = Math.max(0, fairFight - 1) * 3 / 8;
  const probability = 1 / (1 + Math.exp(WIN_STEEPNESS * (Math.log(strengthRatio) - shift)));
  return Math.min(0.99, Math.max(0.01, probability));
}

export const winChance = (fairFight, shift = 0) =>
  fairFight == null ? null : Math.round(winProbability(fairFight, shift) * 100);

export function ownRecords(attacks) {
  const records = new Map();
  for (const { defender, result, modifiers } of attacks) {
    const won = WON.includes(result);
    if (!won && !LOST.includes(result)) continue;
    const record = records.get(defender.id) ?? { won: 0, fights: 0, fairFight: null };
    record.fights++;
    if (won) {
      record.won++;
      record.fairFight ??= modifiers.fair_fight;
    }
    records.set(defender.id, record);
  }
  return records;
}

export function learnFromAttacks(attacks, fairFights) {
  const fights = attacks
    .map(({ defender, result }) => ({ fairFight: fairFights.get(defender.id), won: WON.includes(result), counts: WON.includes(result) || LOST.includes(result) }))
    .filter(({ fairFight, counts }) => counts && fairFight != null);
  const likelihood = shift => fights.reduce((sum, { fairFight, won }) => {
    const probability = winProbability(fairFight, shift);
    return sum + Math.log(won ? probability : 1 - probability);
  }, -(shift ** 2) / (2 * SHIFT_SPREAD ** 2));
  const candidates = Array.from({ length: 61 }, (_, index) => (index - 30) / 20);
  const shift = candidates.reduce((best, candidate) => likelihood(candidate) > likelihood(best) ? candidate : best, 0);
  return { shift, count: fights.length };
}

export function soldPerMinute(snapshots, id) {
  const minutes = (snapshots.at(-1).update - snapshots[0].update) / 60;
  if (!minutes) return 0;
  const sold = snapshots.slice(1).reduce((sum, { quantities }, index) =>
    sum + Math.max(0, (snapshots[index].quantities[id] ?? 0) - (quantities[id] ?? 0)), 0);
  return sold / minutes;
}

function tripFare(country, mode, items) {
  if (!mode.ticket) return mode === MODES.standard ? country.fare : 0;
  const ticket = items.find(item => item.name === mode.ticket);
  if (!ticket) throw new Error(`Torn geeft geen prijs voor ${mode.ticket}.`);
  return ticket.value.market_price;
}

function fillLuggage(offers, capacity, money) {
  const purchases = [];
  for (const offer of offers) {
    const count = Math.min(offer.expected, capacity, Math.floor(money / offer.cost));
    if (count < 1) continue;
    purchases.push({ ...offer, count });
    capacity -= count;
    money -= count * offer.cost;
  }
  return purchases;
}

const total = (purchases, field) => purchases.reduce((sum, purchase) => sum + purchase.count * purchase[field], 0);

function bestLuggage(offers, capacity, money) {
  const byProfit = offers.filter(offer => offer.max > 0).toSorted((a, b) => b.profit - a.profit);
  let best = fillLuggage(byProfit, capacity, money);
  if (money === Infinity) return best;
  for (const first of byProfit) {
    for (let count = 1; count <= first.max; count++) {
      for (const second of byProfit.filter(offer => offer !== first)) {
        const others = byProfit.filter(offer => offer !== first && offer !== second);
        const plan = fillLuggage([{ ...first, expected: count }, second, ...others], capacity, money);
        if (total(plan, 'profit') > total(best, 'profit')) best = plan;
      }
    }
  }
  return best;
}

const sellingPrice = (item, fee) => item.value.market_price * (fee ? 1 - MARKET_FEE : 1);

export function planAbroad({ stocks }, items, { capacity, budget, fee, now }, soldOut, newTripPerHour) {
  const byId = new Map(items.map(item => [item.id, item]));
  const articles = stocks.flatMap(({ id, name, quantity: reported, cost, nextRestock }) => {
    const item = byId.get(id);
    if (!item?.is_tradable || !item.value.market_price) return [];
    const quantity = soldOut.has(id) ? 0 : reported;
    const restockTime = Date.parse(nextRestock) / 1000;
    const restock = !quantity && restockTime > now ? restockTime : null;
    const affordable = Math.min(capacity, Math.floor(budget / cost));
    return [{ id, name, quantity, reported, restock, cost, revenue: sellingPrice(item, fee), profit: sellingPrice(item, fee) - cost,
      expected: quantity, max: Math.min(quantity, affordable), affordable }];
  });
  const profitable = articles.filter(({ profit }) => profit > 0);
  const purchases = bestLuggage(profitable, capacity, budget);
  const profit = total(purchases, 'profit');
  const waits = profitable.filter(({ restock }) => restock).map(article => {
    const restocked = { ...article, expected: capacity, max: article.affordable };
    const later = bestLuggage(profitable.map(other => other === article ? restocked : other), capacity, budget);
    const extra = total(later, 'profit') - profit;
    return { until: article.restock, purchases: later, extra, perHour: extra / (article.restock - now) * 3600 };
  });
  const wait = waits.filter(({ extra }) => extra > 0).toSorted((a, b) => b.perHour - a.perHour)[0] ?? null;
  return { articles: articles.toSorted((a, b) => b.profit - a.profit), purchases, profit, wait, shouldWait: Boolean(wait) && wait.perHour > newTripPerHour };
}

export function planTrip(code, { stocks, update }, snapshots, items, { mode: modeName, capacity, budget, fee, now }) {
  const country = COUNTRIES[code];
  const mode = MODES[modeName];
  const fare = tripFare(country, mode, items);
  const money = budget - (mode.ticket ? 0 : fare);
  const arrival = now + country.minutes * mode.time * 60;
  const byId = new Map(items.map(item => [item.id, item]));
  const offers = stocks.flatMap(({ id, name, quantity, cost, nextRestock }) => {
    const item = byId.get(id);
    if (!item?.is_tradable) return [];
    const revenue = sellingPrice(item, fee);
    const expected = Math.max(0, Math.floor(quantity - soldPerMinute(snapshots, id) * (arrival - update) / 60));
    const restockTime = Date.parse(nextRestock) / 1000;
    const restock = !quantity && restockTime > now && restockTime <= arrival ? restockTime : null;
    const max = Math.min(expected, capacity, Math.floor(money / cost));
    return revenue > cost && (max > 0 || restock) ? [{ name, quantity, expected, restock, cost, revenue, profit: revenue - cost, max, country: country.name }] : [];
  });
  const purchases = bestLuggage(offers, capacity, money);
  const planned = purchases.map(({ name }) => name);
  const fallback = bestLuggage(offers.filter(({ name }) => !planned.includes(name)), capacity, money);
  const cash = Math.max(total(purchases, 'cost'), total(fallback, 'cost'));
  const minutes = 2 * country.minutes * mode.time;
  const profit = total(purchases, 'profit') - fare;
  return {
    code, country: country.name, update, offers, purchases, fallback, fare, minutes, profit,
    cash, needed: cash + fare,
    cost: total(purchases, 'cost'), revenue: total(purchases, 'revenue'), perHour: profit / minutes * 60,
  };
}
