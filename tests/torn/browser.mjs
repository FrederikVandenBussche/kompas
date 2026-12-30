import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 5198;
const DEBUG = 9398;
const folder = mkdtempSync(join(tmpdir(), 'torn-test-'));
console.log('screenshots:', folder);
const server = spawn('node', [fileURLToPath(new URL('../../serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${join(folder, 'profile')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const stop = code => { chrome.kill(); server.kill(); process.exit(code); };
setTimeout(() => { console.log('TIMEOUT'); stop(1); }, 50000).unref();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let targets;
while (!targets) { await sleep(150); targets = await fetch(`http://127.0.0.1:${DEBUG}/json`).then(r => r.json()).catch(() => null); }
const socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
await new Promise(resolve => { socket.onopen = resolve; });
const pending = new Map();
let fails = 0;
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) pending.get(message.id)(message.result);
  else if (message.method === 'Runtime.exceptionThrown') { fails++; console.log('PAGE EXC', message.params.exceptionDetails.exception?.description); }
};
const cdp = (method, params = {}) => new Promise(resolve => { const id = pending.size + 1; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
const js = async code => {
  const result = await cdp('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
  return result.exceptionDetails ? result.exceptionDetails.exception.description : result.result.value;
};

const mockApis = () => {
  const now = Math.floor(Date.now() / 1000);
  const member = (id, name, level, state, until = null) => ({ id, name, level, status: { state, description: state, until }, last_action: { status: 'Online' } });
  const answers = {
    '/v2/faction/7/basic': { basic: { id: 7, name: 'Zeven' } },
    '/v2/faction/7/members': { members: [member(1, '<b>An</b>', 5, 'Okay'), member(2, 'Bo', 90, 'Hospital', now + 600), member(3, 'Cy', 40, 'Okay')] },
    '/v2/faction/8/members': { members: [member(4, 'Di', 1, 'Okay')] },
    '/v2/faction/search': { search: [{ id: 7, name: 'Zeven', members: 3 }, { id: 8, name: 'Zevenbergen', members: 1 }] },
    '/v2/torn/items': { items: [{ id: 258, name: 'Jaguar Plushie', is_tradable: true, value: { market_price: 30000 } }, { id: 1, name: 'Dure Bloem', is_tradable: true, value: { market_price: 400 } }] },
    '/api/v1/get-stats': [{ player_id: 1, fair_fight: 1.5, bs_estimate: 1000 }, { player_id: 2, fair_fight: 9, bs_estimate: 900000 }, { player_id: 3, fair_fight: null, bs_estimate: null }],
    '/v2/user/basic': { profile: { id: 99, name: 'Ik', level: 23 } },
    '/v2/user/3/profile': { profile: { life: { current: 250, maximum: 5000 } } },
    '/v2/user/bars': { bars: { life: { current: 600, maximum: 1000 }, energy: { current: 75, maximum: 150 } } },
    '/v2/user/attacks': { attacks: Array.from({ length: 30 }, () => ({ defender: { id: 1 }, result: 'Lost', modifiers: { fair_fight: 1 } })) },
    '/api/travel': { stocks: { mex: { update: now - 300, stocks: [{ id: 258, name: 'Jaguar Plushie', quantity: 40, cost: 10000, nextRestock: new Date((now + 900) * 1000).toISOString() }, { id: 1, name: 'Dure Bloem', quantity: 5, cost: 500 }] }, jap: { update: now, stocks: [] } } },
  };
  window.requests = [];
  window.answers = answers;
  window.fetch = async address => {
    const url = new URL(address);
    window.requests.push(url);
    if (window.offline) throw new TypeError('Failed to fetch');
    if (url.searchParams.get('key') === 'fout') return Response.json({ error: { code: 2, error: 'Incorrect key' } });
    return Response.json(answers[url.pathname]);
  };
};
const helpers = `const $=s=>document.querySelector(s);const wait=()=>new Promise(r=>setTimeout(r,150));
  const set=(s,v)=>{const e=$(s);if(e.type==='checkbox')e.checked=v;else e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}))};
  const search=async v=>{set('[name=faction]',v);$('#faction').requestSubmit();await wait()};
  const cards=s=>[...document.querySelectorAll('#members .member')].map(c=>c.querySelector(s)?.textContent??'–');const names=()=>cards('a');const chances=()=>cards('.gain strong');
  const order=o=>$('#members [data-order='+o+']').click();`;
const test = async (name, code) => {
  const result = await js(helpers + code);
  if (result !== true) fails++;
  console.log(result === true ? 'ok  ' : 'FAIL', name, result === true ? '' : JSON.stringify(result));
};
const shot = async name => {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(folder, `${name}.png`), Buffer.from(data, 'base64'));
};

await cdp('Runtime.enable');
await cdp('Page.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 900, deviceScaleFactor: 1, mobile: false });
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${mockApis})()` });
await cdp('Page.navigate', { url: `http://localhost:${PORT}/torn/` });
await sleep(1200);

await test('zonder sleutel gaat er niets naar buiten en staat het sleutelveld open', `const first=$('#keys').open;$('#keys').open=false;await search('7');return first&&$('#keys').open&&requests.length===0`);
await test('factie toont eerst enkel wie nu aanvalbaar is', `set('[name=key]','geheim');await search('7');
  const shown=names();return $('#members input').checked&&shown.join()==='<b>An</b>,Cy'||shown`);
await test('je eigen level staat op de factietab en volgt bij verversen', `const first=$('#own-state').textContent;answers['/v2/user/basic'].profile.level=24;$('#members .bar button').click();await wait();
  const second=$('#own-state').textContent;return first==='Je bent level 23.'&&second==='Je bent level 24.'||[first,second]`);
await test('zonder filter staan alle leden er, laagste level eerst, zonder FFScouter', `$('#members input').click();
  const shown=names();return shown.join()==='<b>An</b>,Cy,Bo'&&chances().every(c=>c==='–')&&!requests.some(u=>u.host==='ffscouter.com')||[shown,$('#error').textContent]`);
await test('FFScouter vult battle stats en slaagkans aan', `set('[name=scouter]',true);await search('7');
  const chance=chances();return chance.join()==='99% kans,–,1% kans'||chance`);
await test('sorteren zet onbekende waarden altijd onderaan', `const click=async()=>{order('chance');return names().join()};
  const a=await click(),b=await click();return a==='<b>An</b>,Bo,Cy'&&b==='Bo,<b>An</b>,Cy'||[a,b]`);
await test('sorteren op status zet aanvalbare spelers eerst', `order('status');return names().at(-1)==='Bo'`);
await test('tik op de naam opent het echte profiel in een nieuw tabblad', `const a=[...document.querySelectorAll('#members .member a')].find(e=>e.textContent==='Cy');return a.href==='https://www.torn.com/profiles.php?XID=3'&&a.target==='_blank'`);
await test('filter toont enkel wie nu aanvalbaar is en blijft staan na verversen', `$('#members input').click();const a=names();
  $('#members .bar button').click();await wait();const b=names();const ok=a.length===2&&!a.includes('Bo')&&b.join()===a.join();$('#members input').click();return ok&&names().length===3||[a,b]`);
await test('eigen gevechten stellen de slaagkans bij, en die sleutel gaat enkel naar Torn', `set('[name=attackKey]','eigen');await search('7');
  const chance=parseInt(chances()[names().indexOf('<b>An</b>')]);const sent=requests.filter(u=>u.searchParams.get('key')==='eigen').map(u=>u.host+u.pathname);
  return chance<99&&[...new Set(sent)].sort().join()==='api.torn.com/v2/user/attacks,api.torn.com/v2/user/bars'&&$('#members').textContent.includes('30 eigen gevechten')||[chance,sent]`);
await test('met de tweede sleutel staan leven en energie naast je level', `const text=$('#own-state').textContent;return text==='Je bent level 24. Leven 600 van 1.000, energie 75 van 150.'||text`);
await test('mag de tweede sleutel je leven niet lezen, dan blijven level en ledenlijst staan', `const saved=answers['/v2/user/bars'];answers['/v2/user/bars']={error:{code:16,error:'Access level'}};await search('7');
  const text=$('#own-state').textContent,error=$('#error').textContent;answers['/v2/user/bars']=saved;return text==='Je bent level 24.'&&names().length===3&&error==='Torn: Access level'||[text,error]`);
await test('Toon leven vraagt enkel dat lid op, blijft staan bij sorteren en haalt bij een nieuwe tik de laatste waarde op', `const button=()=>$('#members [data-life="3"]');const before=button().textContent;const start=requests.length;
  button().click();await wait();const sent=requests.slice(start).map(u=>u.pathname+' '+u.searchParams.get('key')).join();order('chance');const first=button().textContent;
  answers['/v2/user/3/profile'].profile.life.current=100;button().click();await wait();const second=button().textContent;
  return before==='Toon leven'&&sent==='/v2/user/3/profile geheim'&&first==='Leven 250 van 5.000'&&second==='Leven 100 van 5.000'&&$('#members [data-life="1"]').textContent==='Toon leven'||[before,sent,first,second]`);
await test('een vlaggetje markeert een speler, blijft staan bij verversen en gaat er met een tweede tik af', `const flags=()=>[...document.querySelectorAll('#members .flag[aria-pressed=true]')].map(e=>e.dataset.flag).join();const tap=id=>$('#members [data-flag="'+id+'"]').click();
  tap(3);tap(1);tap(1);const marked=flags();$('#members .bar button').click();await wait();return marked==='3'&&flags()==='3'||[marked,flags()]`);
await test('zonder FFScouter komt de slaagkans uit gewonnen gevechten, met een bovengrens als Torn de fair fight begrenst', `const fight=(id,result,fair_fight)=>({defender:{id},result,modifiers:{fair_fight}});
  const saved=answers['/v2/user/attacks'];answers['/v2/user/attacks']={attacks:[fight(1,'Lost',1),fight(3,'Mugged',2),fight(2,'Attacked',3)]};
  set('[name=scouter]',false);order('level');await search('7');const shown=chances();const lost=$('#members .member').textContent;
  answers['/v2/user/attacks']=saved;set('[name=scouter]',true);await search('7');return shown.join()==='–,99% kans,hoogstens 85% kans'&&lost.includes('0 van 1 gewonnen')||[shown,lost]`);
await shot('factie');
await test('exacte naam opent meteen, een deel van de naam geeft een keuze', `await search('zeven');const direct=names().length===3;
  await search('zev');const choices=[...document.querySelectorAll('#matches button')];choices[1].click();await wait();return direct&&choices.length===2&&choices[1].textContent==='Zevenbergen [8], 1 leden'&&names().join()==='Di'`);
await test('foute sleutel en geen netwerk geven een duidelijke melding', `set('[name=key]','fout');await search('7');const wrong=$('#error').textContent;
  set('[name=key]','geheim');window.offline=true;await search('7');const offline=$('#error').textContent;window.offline=false;return wrong==='Torn: Incorrect key'&&offline.includes('niet bereikbaar')&&!$('main').inert||[wrong,offline]`);
const trips = "const digits=e=>e.textContent.replace(/\\D/g,'');const best=()=>$('#trips .trip');const gain=()=>digits(best().querySelector('.gain strong'));";
await test('reisplanner zet de beste bestemming bovenaan en rekent opnieuw bij een andere capaciteit', trips + `location.hash='reizen';await wait();set('[name=fee]',false);$('#travel').requestSubmit();await wait();
  const country=best().querySelector('strong').textContent;const first=gain();$('[data-order=perHour]').click();const perHour=gain();$('[data-order=profit]').click();set('[name=capacity]',10);const second=gain();
  return country==='Mexico'&&perHour==='112200'&&first==='97240'&&second==='197240'||[country,perHour,first,second,$('#error').textContent]`);
await test('reisplanner toont het totaal dat je nodig hebt, opgesplitst in cash en vliegticket', trips + `const needed=best().querySelector('.needed');const split=needed.previousElementSibling.querySelector('small').textContent;
  return digits(needed)==='102760'&&split.replace(/[^\\d+]/g,'')==='100000+2760'||[needed.textContent,split]`);
await test('reisplanner toont het uur van aankomst als je nu vertrekt, ook als de pagina open blijft', `const at=t=>new Date(t+26*60000).toLocaleTimeString('nl-BE',{hour:'2-digit',minute:'2-digit'});
  const text=()=>$('#trips .trip [data-flight]').textContent;const first=text().includes(at(Date.now()));const real=Date.now;Date.now=()=>real()+3600000;
  await new Promise(r=>setTimeout(r,10500));const later=text().includes(at(Date.now()));Date.now=real;return first&&later||text()`);
await test('tweede berekening schat de voorraad bij aankomst', `const mex=answers['/api/travel'].stocks.mex;mex.update+=300;mex.stocks[0].quantity=39;$('#travel').requestSubmit();await wait();
  const text=$('#trips .trip li').textContent;return /nu 39, bij aankomst ongeveer 3[34],/.test(text)||text`);
await test('een andere reiswijze past het aantal stuks aan', `$('[name=mode][value=airstrip]').click();const airstrip=$('[name=capacity]').value;$('[name=mode][value=standard]').click();
  const standard=$('[name=capacity]').value;set('[name=capacity]',10);return airstrip==='15'&&standard==='5'||[airstrip,standard]`);
await shot('reizen');
await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
await test('geen horizontale overloop op 360 px', `await wait();return document.documentElement.scrollWidth<=innerWidth||document.documentElement.scrollWidth`);
await shot('gsm');
await js(helpers + `location.hash='war';await search('7');$('#members').scrollIntoView()`);
await test('geen horizontale overloop in de ledenlijst op 360 px', `return names().length===3&&document.documentElement.scrollWidth<=innerWidth`);
await shot('gsm-leden');
await js(helpers + `location.hash='reizen';await wait()`);
await js(`document.querySelector('#trips .trip').open=true;document.querySelector('#trips').scrollIntoView()`);
await test('geen horizontale overloop met een open bestemming', `await wait();return document.documentElement.scrollWidth<=innerWidth`);
await shot('gsm-open');
await test('ter plaatse: koopadvies, verlies gemarkeerd, en wachten als het beste op is', `$('#trips [data-abroad=mex]').click();const advice=()=>$('.advice').textContent;const first=advice();
  const loss=$('#trips .loss').textContent;$('#trips [data-sold-out]').click();const second=advice();$('#trips').scrollIntoView();
  return first.includes('Koop nu')&&first.includes('10× Jaguar Plushie')&&loss.includes('Dure Bloem')&&loss.includes('verlies')&&second.includes('Wacht tot ongeveer')&&document.documentElement.scrollWidth<=innerWidth||[first,loss,second]`);
await shot('gsm-ter-plaatse');
await test('ter plaatse: terug naar alle bestemmingen', `$('#trips [data-abroad=""]').click();return document.querySelectorAll('#trips .trip').length===2`);
await cdp('Page.navigate', { url: `http://localhost:${PORT}/torn/#reizen` });
await cdp('Page.reload');
await sleep(800);
await test('instellingen blijven bewaard', `return $('[name=key]').value==='geheim'&&$('[name=capacity]').value==='10'&&$('[name=scouter]').checked&&$('[name=faction]').value==='7'`);
await test('het vlaggetje staat er nog na het herladen', `await search('7');return $('#members .flag[aria-pressed=true]')?.dataset.flag==='3'`);
await test('je level staat er meteen bij het openen', `return $('#own-state').textContent.startsWith('Je bent level 23. Leven')`);
await test('met een bewaarde sleutel is het sleutelveld dichtgeklapt', `return !$('#keys').open&&!$('[name=key]').checkVisibility()`);
await shot('sleutel-dicht');
await test('Kompas en Torn hebben elk hun eigen adres', `const page=async p=>new DOMParser().parseFromString(await new Promise(r=>{const x=new XMLHttpRequest();x.onload=()=>r(x.responseText);x.open('GET',p);x.send()}),'text/html').title;
  return (await page('/'))==='Kompas'&&(await page('/torn/'))==='Torn War Assistant'`);
await cdp('Page.navigate', { url: `http://localhost:${PORT}/` });
await sleep(2000);
await cdp('Page.navigate', { url: `http://localhost:${PORT}/torn/` });
await sleep(800);
await test('de laatst geopende tab staat weer open', `const travel=location.hash===''&&!$('#reizen').hidden;location.hash='war';await wait();return travel&&localStorage.getItem('torn:page')==='#war'`);
await test('Kompas bewaart geen bestanden van Torn', `const kept=(await (await caches.open('kompas')).keys()).map(r=>new URL(r.url).pathname);
  return Boolean(navigator.serviceWorker.controller)&&kept.includes('/shared/base.css')&&!kept.some(p=>p.startsWith('/torn/'))||kept`);
let version = 0;
const cachingServer = createServer(({ url }, response) => {
  const worker = url.endsWith('/sw.js');
  response.writeHead(200, { 'Content-Type': worker ? 'text/javascript' : 'text/html', 'Cache-Control': 'max-age=600' });
  response.end(worker ? readFileSync(new URL('../../apps/torn/sw.js', import.meta.url)) : String(url.endsWith('/versie') ? ++version : ''));
}).listen(PORT + 1);
await cdp('Page.navigate', { url: `http://localhost:${PORT + 1}/torn/` });
await sleep(500);
await test('een nieuwe versie komt meteen door, ook als de server bewaren toelaat', `const get=()=>new Promise(r=>{const x=new XMLHttpRequest();x.onload=()=>r(x.responseText);x.open('GET','versie');x.send()});
  const without=[await get(),await get()];const taken=new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r));await navigator.serviceWorker.register('sw.js');await taken;
  const after=[await get(),await get()];return without.join()==='1,1'&&after.join()==='2,3'||[without,after]`);
cachingServer.close();
console.log('fails', fails);
stop(fails ? 1 : 0);
