async function getJson(url, site) {
  let body;
  try {
    body = await (await fetch(url)).json();
  } catch {
    throw new Error(`${site} is niet bereikbaar. Sommige netwerken, zoals dat van een bedrijf, blokkeren Torn-sites.`);
  }
  if (body.error) throw new Error(`${site}: ${body.error.error ?? body.error}`);
  return body;
}

const torn = (key, path, params = {}) =>
  getJson(`https://api.torn.com/v2/${path}?${new URLSearchParams({ ...params, comment: 'WarAssistant', key })}`, 'Torn');

export async function findFactions(key, text) {
  if (/^\d+$/.test(text)) return [(await torn(key, `faction/${text}/basic`)).basic];
  const { search } = await torn(key, 'faction/search', { name: text, limit: '100' });
  const exact = search.filter(faction => faction.name.toLowerCase() === text.toLowerCase());
  return exact.length === 1 ? exact : search;
}

export const ownProfile = async key => (await torn(key, 'user/basic')).profile;

export const ownBars = async key => (await torn(key, 'user/bars')).bars;

export const playerLife = async (key, id) => (await torn(key, `user/${id}/profile`)).profile.life;

export const factionMembers = async (key, id) =>
  (await torn(key, `faction/${id}/members`, { striptags: 'true' })).members;

export const scoutedStats = (key, ids) =>
  getJson(`https://ffscouter.com/api/v1/get-stats?${new URLSearchParams({ key, targets: ids.join() })}`, 'FFScouter');

export const ownAttacks = async key =>
  (await torn(key, 'user/attacks', { filters: 'outgoing', limit: '100' })).attacks;

export const items = async key => (await torn(key, 'torn/items')).items;

export const foreignStocks = async () => (await getJson('https://api.prombot.co.uk/api/travel', 'Prometheus')).stocks;
