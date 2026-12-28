import * as backup from './backup.js';
import * as db from './db.js';

const $ = selector => document.querySelector(selector);
const view = $('#view');
const dialog = $('#sheet');

const GROUPS = { sport: 'Sport', gewoonte: 'Gewoontes', gezondheid: 'Gezondheid' };
const KINDS = { sum: 'Optellen', avg: 'Meting (gemiddelde)', check: 'Afvinken' };
const PERIODS = { week: 'per week', month: 'per maand', year: 'per jaar' };
const HUES = [265, 215, 170, 135, 85, 50, 20, 335];
const WIDGETS = {
  sport: 'Sport', taken: 'Taken', notities: 'Notities', gewoonte: 'Gewoontes',
  gezondheid: 'Gezondheid', doelen: 'Doelen', week: 'Deze week',
};

const ICONS = {
  start: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  taken: '<rect x="4" y="4" width="4.5" height="16" rx="1.5"/><rect x="10.5" y="4" width="4.5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/>',
  notities: '<path d="M6 3h9l4 4v14H6zM9 11h7M9 15h7"/>',
  persoonlijk: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>',
  sport: '<path d="M3 13h4l3-8 4 14 3-6h4"/>',
  overzicht: '<path d="M4 20V10M10 20V4M16 20v-8M21 20H3"/>',
  instellingen: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  handle: '<path d="M5 9h14M5 15h14"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = text => String(text ?? '').replace(/[&<>"']/g, char => ESCAPES[char]);
const num = value => Number(value).toLocaleString('nl-BE', { maximumFractionDigits: 2 });
const parseNum = text => Number(String(text).replace(',', '.'));
const numberText = value => String(value ?? '').replace('.', ',');
const amount = (value, activity) => activity.kind === 'check' ? `${num(value)}×` : `${num(value)} ${activity.unit}`;
const amountParts = (value, minutes, activity) => [value || !minutes ? amount(value, activity) : '', minutes ? `${num(minutes)} min` : ''].filter(Boolean);
const amounts = (value, minutes, activity) => amountParts(value, minutes, activity).join(' · ');

const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDate = text => new Date(`${text}T12:00:00`);
const addDays = (text, days) => { const d = parseDate(text); d.setDate(d.getDate() + days); return isoDate(d); };
const today = () => isoDate(new Date());
const mondayOf = text => addDays(text, -((parseDate(text).getDay() + 6) % 7));
const isoYear = text => parseDate(addDays(mondayOf(text), 3)).getFullYear();
const firstMonday = year => mondayOf(`${year}-01-04`);
const isoWeek = text => Math.round((parseDate(mondayOf(text)) - parseDate(firstMonday(isoYear(text)))) / 604800000) + 1;
const formatDate = (text, options) => parseDate(text).toLocaleDateString('nl-BE', options);
const shortDate = text => formatDate(text, { day: 'numeric', month: 'short' });
const periodStart = period => ({ week: mondayOf(today()), month: `${today().slice(0, 7)}-01`, year: `${today().slice(0, 4)}-01-01` })[period];

const NOTES_PAGE = 50;
const ui = { editing: false, column: null, category: null, search: '', year: null, group: '', figures: false, week: null, notesShown: NOTES_PAGE };

const activities = (group, archived = 0) => db.all(
  `SELECT * FROM activity WHERE archived = ? ${group ? 'AND grp = ?' : ''} ORDER BY id`, group ? [archived, group] : [archived]);
const categories = () => db.all('SELECT * FROM category ORDER BY name');
const columns = () => db.all('SELECT * FROM board_column ORDER BY position, id');
const firstColumn = () => db.one('SELECT * FROM board_column WHERE is_done = 0 ORDER BY position, id LIMIT 1');
const TASK_SELECT = `SELECT t.*, c.name AS category, c.hue, b.is_done FROM task t
  JOIN board_column b ON b.id = t.column_id LEFT JOIN category c ON c.id = t.category_id`;

function insertStatement(table, row) {
  const keys = Object.keys(row);
  return [`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, Object.values(row)];
}

function saveStatement(table, id, row) {
  if (!id) return insertStatement(table, row);
  return [`UPDATE ${table} SET ${Object.keys(row).map(key => `${key} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), id]];
}

const save = (table, id, row) => db.batch([saveStatement(table, id, row)]);

async function removeWithUndo(message, table, id, { references = [], replacement = null, widget } = {}) {
  const { id: rowId, ...row } = await db.one(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  const keys = Object.keys(row);
  const detach = [];
  const restore = [[`INSERT INTO ${table} (id, ${keys.join(', ')})
    VALUES ((SELECT ? WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ?)), ${keys.map(() => '?').join(', ')})`, [rowId, rowId, ...Object.values(row)]]];
  for (const [child, column] of references) {
    for (const { id: childId } of await db.all(`SELECT id FROM ${child} WHERE ${column} = ?`, [id])) {
      detach.push([`UPDATE ${child} SET ${column} = ? WHERE id = ?`, [replacement, childId]]);
      restore.push([`UPDATE ${child} SET ${column} = last_insert_rowid() WHERE id = ? AND ${column} IS ?`, [childId, replacement]]);
    }
  }
  const placed = widget && await db.one('SELECT * FROM widget WHERE type = ?', [`${widget}:${id}`]);
  if (placed) {
    detach.push(['DELETE FROM widget WHERE id = ?', [placed.id]]);
    restore.push(["INSERT INTO widget (type, position, wide) VALUES (? || ':' || last_insert_rowid(), ?, ?)", [widget, placed.position, placed.wide]]);
  }
  await db.batch([...detach, [`DELETE FROM ${table} WHERE id = ?`, [id]]]);
  toast(message, () => db.batch(restore));
}

let undo;
let toastTimer;
function toast(message, onUndo, duration = 6000) {
  undo = onUndo;
  $('#toast').innerHTML = `<span>${esc(message)}</span>${onUndo ? '<button data-act="undo">Ongedaan maken</button>' : ''}`;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, duration);
}

let sheetSave;
let sheetClosed;
function sheet(title, body, { onSave, onClose, remove, saveLabel = 'Bewaar' } = {}) {
  sheetSave = onSave;
  sheetClosed = onClose;
  dialog.innerHTML = `<form method="dialog" data-form="sheet">
    <header><h2 id="sheet-title">${esc(title)}</h2><button type="button" class="quiet" data-act="closeSheet" aria-label="Sluiten">✕</button></header>
    ${body}
    <p class="error" role="alert" hidden></p>
    <footer>${remove ? `<button type="button" class="quiet danger" data-act="${remove.act}" data-id="${remove.id}">${remove.label ?? 'Verwijder'}</button>` : ''}
    ${onSave ? `<button class="primary">${saveLabel}</button>` : ''}</footer></form>`;
  if (!dialog.open) dialog.showModal();
}

const sheetData = () => Object.fromEntries(new FormData(dialog.querySelector('form')));

const NUMBER_INPUT = 'inputmode="decimal" pattern="\\s*[0-9]+([.,][0-9]+)?\\s*" title="Een getal, bijvoorbeeld 5,2" autocomplete="off"';
const NAME_INPUT = 'required pattern=".*\\S.*" title="Vul iets in" autocomplete="off"';
const field = (label, control) => `<label class="field"><span>${label}</span>${control}</label>`;
const amountFields = (row, log) => {
  const label = esc(row.unit) || 'Aantal';
  const input = (name, value, attributes = '') => `<input class="big" name="${name}" ${NUMBER_INPUT} value="${numberText(value)}" ${attributes}>`;
  const focus = log ? '' : 'autofocus';
  if (!row.timed && !log?.minutes) return field(label, input('value', log?.value, `required ${focus}`));
  return `<div class="pair">${field(label, input('value', log?.value || '', focus))}${field('min', input('minutes', log?.minutes))}</div>`;
};
const amountData = ({ value, minutes }) => ({
  ...(value === undefined ? {} : { value: parseNum(value) }),
  ...(minutes === undefined ? {} : { minutes: parseNum(minutes) || null }),
});
const options = (entries, selected) => entries.map(([value, label]) =>
  `<option value="${esc(value)}" ${String(value) === String(selected ?? '') ? 'selected' : ''}>${esc(label)}</option>`).join('');
const rowOptions = (rows, selected) => options(rows.map(row => [row.id, row.name]), selected);
const tag = row => row.category ? `<span class="tag" style="--hue:${row.hue}">${esc(row.category)}</span>` : '';

const categoryField = async selected => {
  const rows = await categories();
  return rows.length ? field('Categorie', `<select name="category_id"><option value="">Geen</option>${rowOptions(rows, selected)}</select>`) : '';
};

function taskRow(task) {
  const late = !task.is_done && task.due && task.due < today();
  const meta = [tag(task), task.due ? `<span class="${late ? 'late' : ''}">${shortDate(task.due)}</span>` : ''].join('');
  return `<li class="task ${task.is_done ? 'done' : ''}" data-id="${task.id}">
    <button class="check" data-act="toggleTask" data-id="${task.id}" aria-label="${task.is_done ? 'Zet terug' : 'Klaar'}: ${esc(task.title)}"></button>
    <button class="task-body" data-act="editTask" data-id="${task.id}"><span>${esc(task.title)}</span>${meta ? `<small>${meta}</small>` : ''}</button></li>`;
}

const quickAdd = (form, placeholder, data = '') => `<form class="quick" data-form="${form}" ${data}>
  <input name="text" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off" data-keep="${esc(form + data)}"><button aria-label="Toevoegen">＋</button></form>`;

async function tiles(rows) {
  if (!rows.length) return '';
  const totals = await db.all('SELECT activity_id, SUM(value) AS total, AVG(value) AS mean, SUM(minutes) AS minutes FROM log WHERE date >= ? GROUP BY activity_id', [mondayOf(today())]);
  return `<div class="tiles">${rows.map(activity => {
    const total = totals.find(row => row.activity_id === activity.id);
    const value = total && (activity.kind === 'avg' ? total.mean : total.total);
    const minutes = total?.minutes;
    const main = minutes && !value ? `${num(minutes)}<em>min</em>` : `${total ? num(value) : '–'}<em>${esc(activity.unit)}</em>`;
    return `<button class="tile" data-act="log" data-id="${activity.id}"><span>${esc(activity.name)}</span>
      <strong>${main}</strong>${minutes && value ? `<small>${num(minutes)} min</small>` : ''}</button>`;
  }).join('')}</div>`;
}

async function weekGrid(rows) {
  if (!rows.length) return '';
  const monday = mondayOf(today());
  const days = [...Array(7).keys()].map(day => addDays(monday, day));
  const logs = await db.all('SELECT DISTINCT activity_id, date FROM log WHERE date BETWEEN ? AND ?', [monday, days[6]]);
  return `<div class="habits">${rows.map(activity => `<div class="habit">
    <button class="habit-name" data-act="editActivity" data-id="${activity.id}">${esc(activity.name)}</button>
    <div class="days">${days.map(day => {
      const logged = logs.some(log => log.activity_id === activity.id && log.date === day);
      return `<button class="day ${logged ? 'on' : ''} ${day === today() ? 'now' : ''}" data-act="day" data-id="${activity.id}" data-date="${day}"
        aria-pressed="${logged}" aria-label="${esc(activity.name)}, ${formatDate(day, { weekday: 'long' })}" ${day > today() ? 'disabled' : ''}>${formatDate(day, { weekday: 'narrow' })}</button>`;
    }).join('')}</div></div>`).join('')}</div>`;
}

async function groupSection(group) {
  const rows = await activities(group);
  const asGrid = activity => group === 'gewoonte' || activity.kind === 'check';
  return await tiles(rows.filter(activity => !asGrid(activity))) + await weekGrid(rows.filter(asGrid));
}

async function goalList() {
  const goals = await db.all(`SELECT g.*, a.kind, a.unit FROM goal g LEFT JOIN activity a ON a.id = g.activity_id ORDER BY g.done_at IS NOT NULL, g.id`);
  const rows = await Promise.all(goals.map(async goal => {
    if (!goal.activity_id) {
      return `<li class="task ${goal.done_at ? 'done' : ''}"><button class="check" data-act="toggleGoal" data-id="${goal.id}" aria-label="Bereikt: ${esc(goal.name)}" aria-pressed="${Boolean(goal.done_at)}"></button>
        <button class="task-body" data-act="editGoal" data-id="${goal.id}"><span>${esc(goal.name)}</span></button></li>`;
    }
    const { total } = await db.one(`SELECT ${goal.kind === 'check' ? 'COUNT(DISTINCT date)' : 'COALESCE(SUM(value), 0)'} AS total FROM log WHERE activity_id = ? AND date >= ?`,
      [goal.activity_id, periodStart(goal.period)]);
    return `<li><button class="goal" data-act="editGoal" data-id="${goal.id}"><span>${esc(goal.name)}</span>
      <small>${num(total)} / ${esc(amount(goal.target, goal))} ${PERIODS[goal.period]}</small>
      <progress max="${goal.target}" value="${total}"></progress></button></li>`;
  }));
  return rows.length ? `<ul class="list">${rows.join('')}</ul>` : '';
}

const noteCard = note => {
  const [title, ...rest] = note.body.trim().split('\n');
  return `<button class="note" data-act="editNote" data-id="${note.id}"><strong>${esc(title)}</strong>
    ${rest.length ? `<span>${esc(rest.join('\n').trim())}</span>` : ''}
    <small>${tag(note)}${note.pinned ? '<span>vastgezet</span>' : ''}<span>${shortDate(note.updated_at.slice(0, 10))}</span></small></button>`;
};
const NOTE_SELECT = 'SELECT n.*, c.name AS category, c.hue FROM note n LEFT JOIN category c ON c.id = n.category_id';
const NOTE_ORDER = 'ORDER BY n.pinned DESC, n.updated_at DESC';
const noteQuickAdd = `<form class="quick" data-form="addNote"><textarea name="text" rows="2" placeholder="Snel iets noteren" aria-label="Snel iets noteren" data-keep="note"></textarea><button aria-label="Notitie bewaren">＋</button></form>`;

async function noteResults() {
  const notes = await db.all(`${NOTE_SELECT} WHERE n.body LIKE '%' || ? || '%' ${ui.category ? 'AND n.category_id = ?' : ''} ${NOTE_ORDER} LIMIT ?`,
    [ui.search, ...(ui.category ? [ui.category] : []), ui.notesShown + 1]);
  if (!notes.length) return '<p class="empty">Geen notities gevonden.</p>';
  return `<div class="notes">${notes.slice(0, ui.notesShown).map(noteCard).join('')}</div>
    ${notes.length > ui.notesShown ? '<button class="button" data-act="moreNotes">Meer</button>' : ''}`;
}

async function searchNotes(text) {
  ui.search = text;
  ui.notesShown = NOTES_PAGE;
  const html = await noteResults();
  if (ui.search === text && $('#notes')) $('#notes').innerHTML = html;
}

const emptyAdd = (text, act, data = '') => `<p class="empty">${text} <button class="link" data-act="${act}" ${data}>Toevoegen</button></p>`;
const openTasks = (where, params) => db.all(`${TASK_SELECT} WHERE b.is_done = 0 AND ${where} ORDER BY t.due IS NULL, t.due, b.position, t.position, t.id`, params);

async function isEmpty() {
  const tables = ['task', 'log', 'note', 'highlight', 'goal', 'category', 'completion'];
  const { filled } = await db.one(`SELECT ${tables.map(table => `EXISTS (SELECT 1 FROM ${table})`).join(' OR ')} AS filled`);
  return !filled;
}

async function backupStatus() {
  const last = backup.lastBackup();
  const moment = last ? new Date(last).toLocaleString('nl-BE', { dateStyle: 'medium', timeStyle: 'short' }) : 'nog geen';
  const file = backup.supportsFile && await backup.linkedFile();
  const automatic = file ? `Na elke wijziging bijgewerkt in <strong>${esc(file.name)}</strong>.` : 'Is er iets veranderd, dan downloadt Kompas zelf een back-up als je de app opent, hoogstens één per dag.';
  return `<p class="spaced">Laatste back-up: <strong>${moment}</strong>. ${automatic}</p>
    ${backup.supportsFile ? `<button class="link" data-act="setupBackupFile">${file ? 'Ander back-upbestand kiezen' : 'Eén vast bestand laten bijwerken'}</button>` : ''}`;
}

const highlightList = rows => rows.length ? `<ul class="highlights">${rows.map(row =>
  `<li><button data-act="editHighlight" data-id="${row.id}">${esc(row.text)}</button></li>`).join('')}</ul>` : '';
const highlightAdd = week => quickAdd('addHighlight', 'Wat heb je gedaan?', `data-week="${week}"`);

async function weekTotals() {
  const monday = mondayOf(today());
  const rows = await db.all(`SELECT a.*, SUM(l.value) AS total, AVG(l.value) AS mean, COUNT(DISTINCT l.date) AS days, SUM(l.minutes) AS minutes
    FROM log l JOIN activity a ON a.id = l.activity_id WHERE l.date >= ? GROUP BY a.id ORDER BY a.id`, [monday]);
  const { done } = await db.one('SELECT COUNT(*) AS done FROM completion WHERE date >= ?', [monday]);
  if (!rows.length && !done) return '';
  const items = rows.map(row => {
    const [main, minutes] = amountParts({ sum: row.total, avg: row.mean, check: row.days }[row.kind], row.minutes, row);
    return `<div><dt>${esc(row.name)}</dt><dd>${esc(main)}${minutes ? `<small>${minutes}</small>` : ''}</dd></div>`;
  });
  if (done) items.push(`<div><dt>Taken klaar</dt><dd>${done}</dd></div>`);
  return `<dl class="totals">${items.join('')}</dl>`;
}

async function widgetContent(type) {
  const [kind, id] = type.split(':');
  if (kind in GROUPS) {
    return { title: GROUPS[kind], page: kind === 'sport' ? 'sport' : 'persoonlijk',
      html: await groupSection(kind) || emptyAdd('Nog leeg.', 'editActivity', `data-group="${kind}"`) };
  }
  if (kind === 'taken') {
    const tasks = await openTasks('1');
    const more = tasks.length > 7 ? `<a class="link" href="#taken">Nog ${tasks.length - 7} taken</a>` : '';
    return { title: 'Taken', page: 'taken', html: `<ul class="list">${tasks.slice(0, 7).map(taskRow).join('')}</ul>${more}${quickAdd('addTask', 'Nieuwe taak')}` };
  }
  if (kind === 'kolom') {
    const column = await db.one('SELECT * FROM board_column WHERE id = ?', [id]);
    const tasks = await openTasks('t.column_id = ?', [id]);
    return { title: column.name, page: 'taken', html: `<ul class="list">${tasks.map(taskRow).join('')}</ul>${quickAdd('addTask', 'Nieuwe taak', `data-column="${id}"`)}` };
  }
  if (kind === 'categorie') {
    const category = await db.one('SELECT * FROM category WHERE id = ?', [id]);
    const tasks = await openTasks('t.category_id = ?', [id]);
    const notes = await db.all(`${NOTE_SELECT} WHERE n.category_id = ? ${NOTE_ORDER} LIMIT 4`, [id]);
    return { title: category.name, page: 'taken', html: `<ul class="list">${tasks.map(taskRow).join('')}</ul>${notes.map(noteCard).join('')}${quickAdd('addTask', 'Nieuwe taak', `data-category="${id}"`)}` };
  }
  if (kind === 'notities') {
    const notes = await db.all(`${NOTE_SELECT} ${NOTE_ORDER} LIMIT 3`);
    return { title: 'Notities', page: 'notities', html: noteQuickAdd + notes.map(noteCard).join('') };
  }
  if (kind === 'doelen') return { title: 'Doelen', page: 'persoonlijk', html: await goalList() || emptyAdd('Nog geen doelen.', 'editGoal') };
  return { title: 'Deze week', page: 'overzicht', html: highlightList(await db.all('SELECT * FROM highlight WHERE week = ? ORDER BY id', [mondayOf(today())])) + highlightAdd(mondayOf(today())) + await weekTotals() };
}

async function availableWidgets(used) {
  const choices = [
    ...Object.entries(WIDGETS),
    ...(await columns()).filter(column => !column.is_done).map(column => [`kolom:${column.id}`, `Kolom ${column.name}`]),
    ...(await categories()).map(category => [`categorie:${category.id}`, `Categorie ${category.name}`]),
  ];
  return choices.filter(([type]) => !used.includes(type));
}

const head = (title, extra = '') => `<header class="page-head"><h1>${title}</h1><div class="head-actions">${extra}
  <a class="icon-link top-only" href="#overzicht" aria-label="Overzicht">${icon('overzicht')}</a><a class="icon-link top-only" href="#instellingen" aria-label="Instellingen">${icon('instellingen')}</a></div></header>`;
const section = (title, act, data, html) => `<section class="card"><header><h2>${title}</h2><button class="quiet" data-act="${act}" ${data}>＋ Nieuw</button></header>${html}</section>`;

const categoryFilter = async () => {
  const rows = await categories();
  if (!rows.length) return '';
  const chip = (id, name, hue) => `<button class="chip" aria-pressed="${ui.category === id}" data-act="filter" data-id="${id ?? ''}" ${hue === undefined ? '' : `style="--hue:${hue}"`}>${esc(name)}</button>`;
  return `<div class="chips">${chip(null, 'Alles')}${rows.map(row => chip(row.id, row.name, row.hue)).join('')}</div>`;
};

const pages = {
  start: {
    label: 'Start',
    async html() {
      const widgets = await db.all('SELECT * FROM widget ORDER BY position, id');
      const cards = await Promise.all(widgets.map(async widget => {
        const { title, page, html } = await widgetContent(widget.type);
        const controls = ui.editing
          ? `<button class="quiet" data-act="resizeWidget" data-id="${widget.id}">${widget.wide ? 'Smal' : 'Breed'}</button>
             <button class="quiet" data-act="removeWidget" data-id="${widget.id}" aria-label="${esc(title)} weghalen">✕</button><span class="handle">${icon('handle')}</span>` : '';
        return `<section class="card ${widget.wide ? 'wide' : ''}" data-id="${widget.id}"><header><h2><a href="#${page}">${esc(title)}</a></h2>${controls}</header>
          <div ${ui.editing ? 'inert' : ''}>${html}</div></section>`;
      }));
      const tray = ui.editing ? `<div class="tray"><p>Tik om toe te voegen, sleep om te verplaatsen.</p><div class="chips">${
        (await availableWidgets(widgets.map(widget => widget.type))).map(([type, label]) => `<button class="chip" data-act="addWidget" data-type="${type}">＋ ${esc(label)}</button>`).join('')}</div></div>` : '';
      return `${head(`${formatDate(today(), { weekday: 'long', day: 'numeric', month: 'long' })}<small>week ${isoWeek(today())}</small>`,
        `<button class="quiet" data-act="toggleEditing">${ui.editing ? 'Klaar' : 'Indelen'}</button>`)}
        ${await isEmpty() ? `<section class="card"><header><h2>Kompas is leeg</h2></header><p>Heb je een back-up? Kies het nieuwste bestand uit je downloads.</p>
          <div class="actions"><button class="primary" data-act="pickBackup">Back-up terugzetten</button></div></section>` : ''}
        ${tray}<div id="widgets" class="widgets ${ui.editing ? 'editing' : ''}">${cards.join('') || '<p class="empty">Leeg startscherm. Kies Indelen om widgets te plaatsen.</p>'}</div>`;
    },
    ready() {
      if (!ui.editing) return;
      makeSortable($('#widgets'), { handle: '.handle', animation: 150, onEnd: () => guard(savePositions('widget', $('#widgets'))) });
    },
  },
  taken: {
    label: 'Taken',
    async html() {
      const [board, filter] = [await columns(), await categoryFilter()];
      const shown = board.find(column => column.id === ui.column) ?? board[0];
      const tasks = await db.all(`${TASK_SELECT} WHERE (b.is_done = 0 OR t.done_at >= ?) ${ui.category ? 'AND t.category_id = ?' : ''} ORDER BY t.position, t.id`,
        ui.category ? [mondayOf(today()), ui.category] : [mondayOf(today())]);
      return `${head('Taken', '<button class="quiet" data-act="editColumn">＋ Kolom</button>')}${filter}
        <div class="tabs">${board.map(column => `<button data-act="showColumn" data-column="${column.id}" aria-pressed="${column.id === shown.id}">
          <span>${esc(column.name)} <small>${tasks.filter(task => task.column_id === column.id).length}</small></span></button>`).join('')}</div>
        <div id="board" class="board">${board.map(column => {
          const rows = tasks.filter(task => task.column_id === column.id);
          return `<section class="column ${column.id === shown.id ? 'shown' : ''}"><header><button class="column-name" data-act="editColumn" data-id="${column.id}">${esc(column.name)}</button>
            <small>${column.is_done ? 'deze week ' : ''}${rows.length}</small></header>
            <ul class="list" data-column="${column.id}">${rows.map(taskRow).join('')}</ul>
            ${column.is_done ? '' : quickAdd('addTask', 'Nieuwe taak', `data-column="${column.id}"`)}</section>`;
        }).join('')}</div>`;
    },
    ready() {
      view.querySelectorAll('.tabs button').forEach(tab => makeSortable(tab, { group: { name: 'taken', pull: false }, draggable: '.task' }));
      enableSwipe($('#board'));
      $('#board').querySelectorAll('ul').forEach(list => makeSortable(list, {
        group: 'taken', animation: 150, delay: 180, delayOnTouchOnly: true,
        onEnd: event => guard(dropTask(event)),
      }));
    },
  },
  notities: {
    label: 'Notities',
    async html() {
      return `${head('Notities')}<div class="card">${noteQuickAdd}</div>
        <input type="search" id="search" placeholder="Zoeken" aria-label="Zoeken in notities" value="${esc(ui.search)}">
        ${await categoryFilter()}<div id="notes">${await noteResults()}</div>`;
    },
  },
  persoonlijk: {
    label: 'Persoonlijk',
    html: async () => head('Persoonlijk')
      + section('Gewoontes', 'editActivity', 'data-group="gewoonte"', await groupSection('gewoonte') || '<p class="empty">Wat wil je bijhouden? Bijvoorbeeld lezen of op tijd slapen.</p>')
      + section('Gezondheid', 'editActivity', 'data-group="gezondheid"', await groupSection('gezondheid') || '<p class="empty">Bijvoorbeeld gewicht, slaap of bloeddruk.</p>')
      + section('Doelen', 'editGoal', '', await goalList() || '<p class="empty">Een vrij doel, of een aantal per week, maand of jaar.</p>'),
  },
  sport: {
    label: 'Sport',
    async html() {
      const recent = await db.all(`SELECT l.*, a.name, a.unit, a.kind FROM log l JOIN activity a ON a.id = l.activity_id WHERE a.grp = 'sport' ORDER BY l.date DESC, l.id DESC LIMIT 12`);
      return head('Sport') + section('Deze week', 'editActivity', 'data-group="sport"', await groupSection('sport') || '<p class="empty">Nog geen sporten.</p>')
        + `<section class="card"><header><h2>Laatst gedaan</h2></header>${recent.length ? logList(recent) : '<p class="empty">Tik hierboven op een sport om te loggen.</p>'}</section>`;
    },
  },
  overzicht: { label: 'Overzicht', html: overviewPage },
  instellingen: {
    label: 'Instellingen',
    async html() {
      const archived = await activities('', 1);
      return `${head('Instellingen')}
        ${section('Categorieën', 'editCategory', '', `<div class="chips">${(await categories()).map(row =>
          `<button class="chip" style="--hue:${row.hue}" data-act="editCategory" data-id="${row.id}">${esc(row.name)}</button>`).join('') || '<p class="empty">Categorieën gelden voor taken en notities.</p>'}</div>`)}
        <section class="card"><header><h2>Back-up</h2></header><p>Je gegevens staan alleen op dit toestel. Bewaar af en toe een kopie op een andere plek: ${window.Capacitor ? 'de app verwijderen' : 'browsergegevens wissen'} wist ook je gegevens.</p>
          ${window.Capacitor ? '' : await backupStatus()}
          <div class="actions"><button class="primary" data-act="exportBackup">Back-up bewaren</button><button class="button" data-act="pickBackup">Back-up terugzetten</button></div></section>
        ${archived.length ? `<section class="card"><header><h2>Gearchiveerd</h2></header><p>Tik om terug te halen.</p><div class="chips">${archived.map(row =>
          `<button class="chip" data-act="restoreActivity" data-id="${row.id}">${esc(row.name)}</button>`).join('')}</div></section>` : ''}`;
    },
  },
};

const logList = logs => `<ul class="list">${logs.map(log => `<li><button class="log" data-act="editLog" data-id="${log.id}">
  <span>${esc(log.name)}${log.note ? `<small>${esc(log.note)}</small>` : ''}</span><strong>${log.kind === 'check' ? '✓' : esc(amounts(log.value, log.minutes, log))}</strong><small>${shortDate(log.date)}</small></button></li>`).join('')}</ul>`;

const WEEK_YEAR = "strftime('%Y', date(l.date, 'weekday 0', '-3 days'))";
const WEEK_MONDAY = "date(l.date, 'weekday 0', '-6 days')";
const AGGREGATE = "CASE a.kind WHEN 'avg' THEN AVG(l.value) WHEN 'check' THEN COUNT(DISTINCT l.date) ELSE SUM(l.value) END";

function weeksOf(year) {
  const weeks = [];
  for (let week = firstMonday(year); week < firstMonday(year + 1) && week <= today(); week = addDays(week, 7)) weeks.unshift(week);
  return weeks;
}

async function overviewPage() {
  const year = ui.year ?? isoYear(today());
  return `${head('Overzicht', `<button class="quiet" data-act="year" data-step="-1" aria-label="Vorig jaar">‹</button><strong>${year}</strong>
    <button class="quiet" data-act="year" data-step="1" aria-label="Volgend jaar" ${year >= isoYear(today()) ? 'disabled' : ''}>›</button>`)}
    <div class="tabs always"><button data-act="showHighlights" aria-pressed="${!ui.figures}">Wat ik deed</button><button data-act="showFigures" aria-pressed="${ui.figures}">Cijfers</button></div>
    ${ui.figures ? await figures(year) : await highlights(year)}`;
}

async function highlights(year) {
  const rows = await db.all('SELECT * FROM highlight WHERE week >= ? AND week < ? ORDER BY id', [firstMonday(year), firstMonday(year + 1)]);
  const open = ui.week ?? mondayOf(today());
  return `<div class="card weeks">${weeksOf(year).map(week => `<section>
    <button class="week" data-act="openWeek" data-week="${week}" aria-expanded="${week === open}"><strong>Week ${isoWeek(week)}</strong><small>${shortDate(week)} – ${shortDate(addDays(week, 6))}</small><span aria-hidden="true">${week === open ? '' : '＋'}</span></button>
    ${highlightList(rows.filter(row => row.week === week))}${week === open ? highlightAdd(week) : ''}</section>`).join('')}</div>`;
}

async function figures(year) {
  const params = [String(year), ui.group, ui.group];
  const from = `FROM log l JOIN activity a ON a.id = l.activity_id WHERE ${WEEK_YEAR} = ? AND (? = '' OR a.grp = ?)`;
  const totals = await db.all(`SELECT a.*, ${AGGREGATE} AS value, SUM(l.minutes) AS minutes ${from} GROUP BY a.id ORDER BY a.grp = 'sport' DESC, a.grp, a.id`, params);
  const weekly = await db.all(`SELECT a.id, ${WEEK_MONDAY} AS week, ${AGGREGATE} AS value, SUM(l.minutes) AS minutes ${from} GROUP BY a.id, week`, params);
  const done = ui.group ? [] : await db.all(`SELECT ${WEEK_MONDAY} AS week, COUNT(*) AS value FROM completion l WHERE ${WEEK_YEAR} = ? GROUP BY week`, [String(year)]);
  const values = new Map(weekly.map(row => [`${row.week}:${row.id}`, row]));
  const doneByWeek = new Map(done.map(row => [row.week, row.value]));
  const weeks = weeksOf(year);
  const cell = ({ value, minutes } = {}, unit) => `<td>${value === undefined || (minutes && !value) ? '' : `${num(value)}${unit ? `<em>${esc(unit)}</em>` : ''}`}${minutes ? `<small>${num(minutes)} min</small>` : ''}</td>`;
  const chips = Object.entries({ '': 'Alles', ...GROUPS }).map(([group, label]) =>
    `<button class="chip" aria-pressed="${ui.group === group}" data-act="overviewGroup" data-group="${group}">${label}</button>`).join('');
  const table = totals.length || done.length ? `<div class="table"><table><thead><tr><th>Week</th>${totals.map(row => `<th>${esc(row.name)}</th>`).join('')}${done.length ? '<th>Taken</th>' : ''}</tr>
    <tr><th>Heel ${year}</th>${totals.map(row => cell(row, row.kind === 'check' ? '×' : row.unit)).join('')}${done.length ? cell({ value: done.reduce((sum, row) => sum + row.value, 0) }) : ''}</tr></thead>
    <tbody>${weeks.map(week => `<tr><th><button data-act="weekDetail" data-week="${week}">${isoWeek(week)}<small>${shortDate(week)} – ${shortDate(addDays(week, 6))}</small></button></th>
      ${totals.map(row => cell(values.get(`${week}:${row.id}`))).join('')}${done.length ? cell({ value: doneByWeek.get(week) }) : ''}</tr>`).join('')}</tbody></table></div>`
    : `<p class="empty">Niets gelogd in ${year}.</p>`;
  return `<div class="chips">${chips}</div>${table}`;
}

async function savePositions(table, list) {
  const visible = [...list.children].map(item => Number(item.dataset.id));
  const rows = await db.all(`SELECT id, position FROM ${table} ${table === 'task' ? 'WHERE column_id = ?' : ''} ORDER BY position, id`,
    table === 'task' ? [Number(list.dataset.column)] : []);
  const next = [...visible];
  const order = rows.map(row => visible.includes(row.id) ? next.shift() : row.id);
  const current = new Map(rows.map(row => [row.id, row.position]));
  await db.batch(order.map((id, index) => [`UPDATE ${table} SET position = ? WHERE id = ?`, [index, id]]).filter(([, [index, id]]) => current.get(id) !== index));
}

async function dropTask({ item, to }) {
  await moveTask(Number(item.dataset.id), Number(to.dataset.column));
  if (to.matches('ul')) await savePositions('task', to);
  await render();
}

async function moveTask(id, columnId, position) {
  const task = await db.one(`${TASK_SELECT} WHERE t.id = ?`, [id]);
  const column = await db.one('SELECT * FROM board_column WHERE id = ?', [columnId]);
  if (task.column_id === columnId) return;
  const statements = [['UPDATE task SET column_id = ?, position = COALESCE(?, (SELECT MAX(position) + 1 FROM task WHERE column_id = ?), 0) WHERE id = ?',
    [columnId, position ?? null, columnId, id]]];
  if (column.is_done && !task.is_done) {
    statements.push(['UPDATE task SET done_at = ? WHERE id = ?', [today(), id]]);
    statements.push(insertStatement('completion', { task_id: id, title: task.title, date: today() }));
  }
  if (!column.is_done && task.is_done) {
    statements.push(['DELETE FROM completion WHERE task_id = ? AND date = ?', [id, task.done_at]]);
    statements.push(['UPDATE task SET done_at = NULL WHERE id = ?', [id]]);
  }
  await db.batch(statements);
}

const SWIPE_START = 10;
const SWIPE_DISTANCE = 80;

function enableSwipe(board) {
  const tabs = [...view.querySelectorAll('.tabs button')];
  let swipe;

  const reset = () => {
    if (!swipe) return;
    swipe.card.style.transform = '';
    swipe.card.classList.remove('swiping');
    tabs.forEach(tab => tab.classList.remove('target'));
    swipe = null;
  };

  board.addEventListener('pointerdown', event => {
    const card = event.target.closest('.task');
    if (!card || event.pointerType !== 'touch' || !event.isPrimary) return;
    const index = tabs.findIndex(tab => tab.dataset.column === card.parentElement.dataset.column);
    swipe = { card, index, x: event.clientX, y: event.clientY, target: undefined };
  });
  board.addEventListener('pointermove', event => {
    if (!swipe || !event.isPrimary) return;
    if (Sortable.active) return reset();
    const dx = event.clientX - swipe.x;
    if (!swipe.card.classList.contains('swiping')) {
      if (Math.abs(dx) < SWIPE_START || Math.abs(dx) < Math.abs(event.clientY - swipe.y)) return;
      swipe.card.classList.add('swiping');
    }
    const neighbour = tabs[swipe.index + Math.sign(dx)];
    swipe.target = Math.abs(dx) >= SWIPE_DISTANCE ? neighbour : undefined;
    swipe.card.style.transform = `translateX(${neighbour ? dx : dx / 6}px)`;
    tabs.forEach(tab => tab.classList.toggle('target', tab === swipe.target));
  });
  board.addEventListener('pointerup', event => {
    if (!swipe || !event.isPrimary) return;
    const { card, target } = swipe;
    reset();
    if (target) guard(swipeTask(Number(card.dataset.id), Number(target.dataset.column)));
  });
  board.addEventListener('pointercancel', reset);
}

async function swipeTask(id, columnId) {
  const task = await db.one('SELECT title, column_id, position FROM task WHERE id = ?', [id]);
  const column = await db.one('SELECT name FROM board_column WHERE id = ?', [columnId]);
  await moveTask(id, columnId);
  toast(`${task.title} → ${column.name}`, () => moveTask(id, task.column_id, task.position));
  await render();
}

async function logSheet(activity, date = today()) {
  const recent = await db.all('SELECT value, minutes FROM log WHERE activity_id = ? AND (? OR minutes IS NULL) GROUP BY value, minutes ORDER BY MAX(id) DESC LIMIT 4', [activity.id, activity.timed]);
  const chips = recent.length ? `<div class="chips">${recent.map(row => `<button type="button" class="chip" data-act="quickLog" data-value="${row.value}" data-minutes="${row.minutes ?? ''}">${esc(amounts(row.value, row.minutes, activity))}</button>`).join('')}</div>` : '';
  sheet(activity.name, `${chips}
    ${amountFields(activity)}
    ${field('Datum', `<input type="date" name="date" value="${date}" max="${today()}" required>`)}
    ${field('Notitie', '<input name="note" autocomplete="off">')}
    <button type="button" class="link" data-act="editActivity" data-id="${activity.id}">${esc(activity.name)} aanpassen</button>`, {
    saveLabel: 'Log',
    onSave: async data => {
      const row = { activity_id: activity.id, date: data.date, note: data.note.trim(), ...amountData(data) };
      await db.run(...insertStatement('log', row));
      const { id } = await db.one('SELECT MAX(id) AS id FROM log');
      toast(`${activity.name}: ${amounts(row.value, row.minutes, activity)}`, () => db.run('DELETE FROM log WHERE id = ?', [id]));
    },
  });
}

const getActivity = id => db.one('SELECT * FROM activity WHERE id = ?', [id]);

const actions = {
  closeSheet: () => dialog.close(),
  undo: async () => { $('#toast').hidden = true; await undo(); render(); },
  moreNotes: () => { ui.notesShown += NOTES_PAGE; render(); },
  toggleEditing: () => { ui.editing = !ui.editing; render(); },
  addWidget: async ({ type }) => { await db.run('INSERT INTO widget (type, position) SELECT ?, COALESCE(MAX(position), 0) + 1 FROM widget', [type]); render(); },
  resizeWidget: async ({ id }) => { await db.run('UPDATE widget SET wide = 1 - wide WHERE id = ?', [id]); render(); },
  removeWidget: async ({ id }) => { await db.run('DELETE FROM widget WHERE id = ?', [id]); render(); },
  showColumn: ({ column }) => { ui.column = Number(column); render(); },
  filter: ({ id }) => { ui.category = Number(id) || null; render(); },
  overviewGroup: ({ group }) => { ui.group = group; render(); },
  showHighlights: () => { ui.figures = false; render(); },
  showFigures: () => { ui.figures = true; render(); },
  async openWeek({ week }) {
    ui.week = week;
    await render();
    view.querySelector('[data-form=addHighlight] input')?.focus();
  },
  async editHighlight({ id }) {
    const highlight = await db.one('SELECT * FROM highlight WHERE id = ?', [id]);
    sheet('Wat ik deed', `<textarea class="editor" name="text" rows="3" aria-label="Wat ik deed" required>${esc(highlight.text)}</textarea>
      ${field('In de week van', `<input type="date" name="date" value="${highlight.week}" max="${today()}" required>`)}`, {
      remove: { act: 'removeHighlight', id },
      onSave: async data => {
        if (!data.text.trim()) throw new Error('vul iets in.');
        await save('highlight', id, { text: data.text.trim(), week: mondayOf(data.date) });
      },
    });
  },
  async removeHighlight({ id }) {
    dialog.close();
    await removeWithUndo('Verwijderd', 'highlight', id);
    render();
  },
  year: ({ step }) => { ui.year = (ui.year ?? isoYear(today())) + Number(step); render(); },

  async toggleTask({ id }) {
    const task = await db.one(`${TASK_SELECT} WHERE t.id = ?`, [id]);
    const target = task.is_done ? await firstColumn() : await db.one('SELECT * FROM board_column WHERE is_done = 1');
    await moveTask(task.id, target.id);
    if (!task.is_done) toast(`Klaar: ${task.title}`, () => moveTask(task.id, task.column_id, task.position));
    render();
  },
  async editTask({ id }) {
    const task = await db.one('SELECT * FROM task WHERE id = ?', [id]);
    sheet('Taak', `${field('Taak', `<input name="title" value="${esc(task.title)}" ${NAME_INPUT}>`)}
      ${await categoryField(task.category_id)}
      ${field('Kolom', `<select name="column_id">${rowOptions(await columns(), task.column_id)}</select>`)}
      ${field('Tegen', `<input type="date" name="due" value="${task.due ?? ''}">`)}
      ${field('Notitie', `<textarea name="note" rows="3">${esc(task.note)}</textarea>`)}`, {
      remove: { act: 'removeTask', id },
      onSave: async data => {
        await save('task', id, {
          title: data.title.trim(), note: data.note.trim(), due: data.due || null,
          ...('category_id' in data && { category_id: data.category_id || null }),
        });
        await moveTask(Number(id), Number(data.column_id));
      },
    });
  },
  async removeTask({ id }) {
    dialog.close();
    await removeWithUndo('Taak verwijderd', 'task', id, { references: [['completion', 'task_id']] });
    render();
  },
  async editColumn({ id }) {
    const board = await columns();
    const column = board.find(row => row.id === Number(id));
    const removable = column && !column.is_done && board.filter(row => !row.is_done).length > 1;
    const position = column ? board.indexOf(column) : board.length - 1;
    sheet(column ? 'Kolom' : 'Nieuwe kolom', `${field('Naam', `<input name="name" value="${esc(column?.name)}" ${NAME_INPUT}>`)}
      ${field('Plaats', `<select name="position">${options([...Array(board.length + (column ? 0 : 1)).keys()].map(index => [index, index + 1]), position)}</select>`)}`, {
      remove: removable && { act: 'removeColumn', id },
      onSave: async data => {
        await save('board_column', id, { name: data.name.trim(), position: Number(data.position) });
        const saved = id ? Number(id) : (await db.one('SELECT MAX(id) AS id FROM board_column')).id;
        const order = board.map(row => row.id).filter(other => other !== saved);
        order.splice(Number(data.position), 0, saved);
        await db.batch(order.map((columnId, index) => ['UPDATE board_column SET position = ? WHERE id = ?', [index, columnId]]));
      },
    });
  },
  async removeColumn({ id }) {
    dialog.close();
    const target = await db.one('SELECT id FROM board_column WHERE is_done = 0 AND id <> ? ORDER BY position LIMIT 1', [id]);
    await removeWithUndo('Kolom verwijderd, taken verplaatst', 'board_column', id, { references: [['task', 'column_id']], replacement: target.id, widget: 'kolom' });
    render();
  },

  async editNote({ id }) {
    const note = await db.one('SELECT * FROM note WHERE id = ?', [id]);
    sheet('Notitie', `<textarea class="editor" name="body" rows="12" aria-label="Notitie">${esc(note.body)}</textarea>
      ${await categoryField(note.category_id)}
      <label class="switch"><input type="checkbox" name="pinned" ${note.pinned ? 'checked' : ''}><span>Bovenaan vastzetten</span></label>`, {
      remove: { act: 'removeNote', id },
      onClose: async data => {
        const row = { body: data.body.trim(), pinned: data.pinned ? 1 : 0, category_id: Number(data.category_id) || null };
        if (!row.body || (row.body === note.body && row.pinned === note.pinned && row.category_id === note.category_id)) return;
        await save('note', id, row.body === note.body ? row : { ...row, updated_at: new Date().toISOString() });
        Object.assign(note, row);
      },
    });
  },
  async removeNote({ id }) {
    sheetClosed = null;
    dialog.close();
    await removeWithUndo('Notitie verwijderd', 'note', id);
    render();
  },

  log: async ({ id }) => logSheet(await getActivity(id)),
  quickLog({ value, minutes }) {
    const form = dialog.querySelector('form');
    form.elements.value.value = numberText(value);
    form.elements.value.setCustomValidity('');
    if (form.elements.minutes) form.elements.minutes.value = numberText(minutes);
    form.requestSubmit();
  },
  async day({ id, date }) {
    const activity = await getActivity(id);
    if (activity.kind !== 'check') return logSheet(activity, date);
    const logs = await db.all('SELECT * FROM log WHERE activity_id = ? AND date = ?', [id, date]);
    if (logs.length) {
      await db.run('DELETE FROM log WHERE activity_id = ? AND date = ?', [id, date]);
      toast(`${activity.name} uitgevinkt`, () => db.batch(logs.map(log => insertStatement('log', { ...log, id: null }))));
    } else {
      await db.run(...insertStatement('log', { activity_id: id, date, value: 1 }));
    }
    render();
  },
  async editLog({ id }) {
    const log = await db.one('SELECT l.*, a.name, a.unit, a.kind, a.timed FROM log l JOIN activity a ON a.id = l.activity_id WHERE l.id = ?', [id]);
    sheet(log.name, `${log.kind === 'check' ? '' : amountFields(log, log)}
      ${field('Datum', `<input type="date" name="date" value="${log.date}" max="${today()}" required>`)}
      ${field('Notitie', `<input name="note" value="${esc(log.note)}" autocomplete="off">`)}`, {
      remove: { act: 'removeLog', id },
      onSave: data => save('log', id, { date: data.date, note: data.note.trim(), ...amountData(data) }),
    });
  },
  async removeLog({ id }) {
    dialog.close();
    await removeWithUndo('Log verwijderd', 'log', id);
    render();
  },
  async editActivity({ id, group }) {
    const activity = id ? await getActivity(id) : { grp: group, kind: { sport: 'sum', gewoonte: 'check', gezondheid: 'avg' }[group], unit: '' };
    sheet(id ? 'Aanpassen' : 'Nieuw', `${field('Naam', `<input name="name" value="${esc(activity.name)}" ${NAME_INPUT}>`)}
      ${field('Hoort bij', `<select name="grp">${options(Object.entries(GROUPS), activity.grp)}</select>`)}
      ${field('Soort', `<select name="kind">${options(Object.entries(KINDS), activity.kind)}</select>`)}
      ${field('Eenheid', `<input name="unit" value="${esc(activity.unit)}" list="units" placeholder="km, min, kg… (niet nodig bij afvinken)" autocomplete="off">
        <datalist id="units">${['km', 'm', 'min', 's', '×', 'uur', 'kg', 'l'].map(unit => `<option>${unit}</option>`).join('')}</datalist>`)}
      <label class="switch sum-only"><input type="checkbox" name="timed" ${activity.timed ? 'checked' : ''}><span>Ook in minuten</span></label>`, {
      remove: id && { act: 'archiveActivity', id, label: 'Archiveer' },
      onSave: data => save('activity', id, { name: data.name.trim(), grp: data.grp, kind: data.kind, unit: data.unit.trim(), timed: data.kind === 'sum' && data.timed ? 1 : 0 }),
    });
  },
  async archiveActivity({ id }) {
    dialog.close();
    await db.run('UPDATE activity SET archived = 1 WHERE id = ?', [id]);
    toast('Gearchiveerd, je logs blijven in het overzicht', () => actions.restoreActivity({ id }));
    render();
  },
  async restoreActivity({ id }) {
    await db.run('UPDATE activity SET archived = 0 WHERE id = ?', [id]);
    render();
  },

  async editGoal({ id }) {
    const goal = id ? await db.one('SELECT * FROM goal WHERE id = ?', [id]) : {};
    const linkable = await db.all("SELECT * FROM activity WHERE (archived = 0 AND kind <> 'avg') OR id = ? ORDER BY id", [goal.activity_id ?? null]);
    sheet(id ? 'Doel' : 'Nieuw doel', `${field('Doel', `<input name="name" value="${esc(goal.name)}" ${NAME_INPUT}>`)}
      ${field('Meet met', `<select name="activity_id"><option value="">Niets, ik vink het zelf af</option>${rowOptions(linkable, goal.activity_id)}</select>`)}
      <div class="measured">${field('Hoeveel', `<input name="target" ${NUMBER_INPUT} value="${numberText(goal.target)}" required>`)}
      ${field('Periode', `<select name="period">${options(Object.entries(PERIODS), goal.period)}</select>`)}</div>`, {
      remove: id && { act: 'removeGoal', id },
      onSave: data => save('goal', id, {
        name: data.name.trim(), activity_id: data.activity_id || null,
        target: data.activity_id ? parseNum(data.target) : null, period: data.period ?? 'week',
      }),
    });
    toggleMeasured();
  },
  async toggleGoal({ id }) {
    await db.run('UPDATE goal SET done_at = CASE WHEN done_at IS NULL THEN ? END WHERE id = ?', [today(), id]);
    render();
  },
  async removeGoal({ id }) {
    dialog.close();
    await removeWithUndo('Doel verwijderd', 'goal', id);
    render();
  },

  async editCategory({ id }) {
    const category = id ? await db.one('SELECT * FROM category WHERE id = ?', [id]) : { hue: HUES[(await categories()).length % HUES.length] };
    sheet(id ? 'Categorie' : 'Nieuwe categorie', `${field('Naam', `<input name="name" value="${esc(category.name)}" ${NAME_INPUT}>`)}
      <fieldset class="hues"><legend>Kleur</legend>${HUES.map((hue, index) => `<input type="radio" name="hue" value="${hue}" style="--hue:${hue}" aria-label="Kleur ${index + 1}" ${hue === category.hue ? 'checked' : ''}>`).join('')}</fieldset>`, {
      remove: id && { act: 'removeCategory', id },
      onSave: data => save('category', id, { name: data.name.trim(), hue: Number(data.hue) }),
    });
  },
  async removeCategory({ id }) {
    dialog.close();
    if (ui.category === Number(id)) ui.category = null;
    await removeWithUndo('Categorie verwijderd', 'category', id, { references: [['task', 'category_id'], ['note', 'category_id']], widget: 'categorie' });
    render();
  },

  async weekDetail({ week }) {
    const range = [week, addDays(week, 6)];
    const logs = await db.all('SELECT l.*, a.name, a.unit, a.kind FROM log l JOIN activity a ON a.id = l.activity_id WHERE l.date BETWEEN ? AND ? ORDER BY l.date, l.id', range);
    const done = await db.all('SELECT * FROM completion WHERE date BETWEEN ? AND ? ORDER BY date, id', range);
    sheet(`Week ${isoWeek(week)}`, `${logs.length ? logList(logs) : ''}
      ${done.length ? `<h3>Taken klaar</h3><ul class="list">${done.map(row => `<li class="log"><span>${esc(row.title)}</span><small>${shortDate(row.date)}</small></li>`).join('')}</ul>` : ''}
      ${logs.length || done.length ? '' : '<p class="empty">Niets in deze week.</p>'}`);
  },

  pickBackup: () => $('#import').click(),
  async exportBackup() {
    const bytes = await db.exportFile();
    if (window.Capacitor) return shareBackup(bytes);
    backup.download(bytes, `kompas-${today()}.sqlite`);
    render();
  },
  setupBackupFile() {
    sheet('Vast back-upbestand', `<p>Kompas werkt dit bestand bij na elke wijziging.</p>
      <p>1. Heb je nog geen back-upbestand, bewaar er dan eerst een.</p><button type="button" class="button" data-act="downloadBackupFile">Bestand bewaren</button>
      <p>2. Kies daarna dat bestand.</p><button type="button" class="button" data-act="chooseBackupFile">Bestand kiezen</button>`);
  },
  downloadBackupFile: async () => backup.download(await db.exportFile(), 'kompas-backup.sqlite'),
  async chooseBackupFile() {
    try {
      [chosenFile] = await window.showOpenFilePicker();
    } catch (error) {
      if (error.name === 'AbortError') return;
      throw error;
    }
    const file = await chosenFile.getFile();
    sheet('Dit bestand gebruiken?', `<p><strong>${esc(file.name)}</strong>, laatst gewijzigd op ${new Date(file.lastModified).toLocaleString('nl-BE', { dateStyle: 'medium', timeStyle: 'short' })}.</p>
      <p>Kompas overschrijft dit bestand met wat nu in de app staat. Is de app leeg of is het bestand recenter? Zet het dan eerst terug en kies het daarna opnieuw.</p>
      <button type="button" class="button" data-act="restoreChosenFile">Eerst terugzetten in de app</button>`, {
      saveLabel: 'Overschrijf en gebruik',
      onSave: useChosenFile,
    });
  },
  restoreChosenFile: async () => confirmImport(await chosenFile.getFile()),
};

let chosenFile;

async function useChosenFile() {
  if (await chosenFile.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Kompas mag dit bestand niet bijwerken.');
  await backup.linkFile(chosenFile);
  await backup.writeFile();
  toast('Back-up wordt voortaan bijgewerkt');
}

const base64 = bytes => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(new Blob([bytes]));
});

async function shareBackup(bytes) {
  const time = new Date().toTimeString().slice(0, 8).replaceAll(':', '');
  const { uri } = await Capacitor.nativePromise('Filesystem', 'writeFile', {
    path: `Kompas/kompas-${today()}-${time}.sqlite`, directory: 'DOCUMENTS', data: await base64(bytes), recursive: true,
  });
  toast('Bewaard in Documenten/Kompas');
  await Capacitor.nativePromise('Share', 'share', { files: [uri] }).catch(error => {
    if (!/cancel/i.test(error.message)) throw error;
  });
}

function goBack({ canGoBack }) {
  if (dialog.open) dialog.close();
  else if (canGoBack) history.back();
  else Capacitor.nativePromise('App', 'minimizeApp', {});
}

function toggleMeasured() {
  const block = dialog.querySelector('.measured');
  if (!block) return;
  block.hidden = !dialog.querySelector('[name=activity_id]').value;
  block.querySelectorAll('input, select').forEach(control => { control.disabled = block.hidden; });
}

const forms = {
  async sheet(form) {
    const { value, minutes } = form.elements;
    if (minutes && !parseNum(value.value) && !parseNum(minutes.value)) {
      value.setCustomValidity('Vul één van beide velden in, of allebei');
      return value.reportValidity();
    }
    await sheetSave?.(Object.fromEntries(new FormData(form)));
    dialog.close();
    render();
  },
  async addTask(form) {
    const title = form.text.value.trim();
    if (!title) return;
    const columnId = form.dataset.column ?? (await firstColumn()).id;
    const categoryId = form.dataset.category ?? (page() === 'taken' ? ui.category : null);
    await db.run(`INSERT INTO task (title, column_id, category_id, position) SELECT ?, ?, ?, COALESCE(MAX(position), 0) + 1 FROM task WHERE column_id = ?`,
      [title, columnId, categoryId, columnId]);
    clearDraft(form);
    const key = form.text.dataset.keep;
    await render();
    document.querySelector(`[data-keep="${CSS.escape(key)}"]`)?.focus();
  },
  async addHighlight(form) {
    const text = form.text.value.trim();
    if (!text) return;
    await db.run(...insertStatement('highlight', { week: form.dataset.week, text }));
    clearDraft(form);
    await render();
    view.querySelector('[data-form=addHighlight] input')?.focus();
  },
  async addNote(form) {
    const body = form.text.value.trim();
    if (!body) return;
    await db.run(...insertStatement('note', { body, category_id: page() === 'notities' ? ui.category : null, updated_at: new Date().toISOString() }));
    clearDraft(form);
    render();
  },
};

const page = () => pages[location.hash.slice(1)] ? location.hash.slice(1) : 'start';

const draftKey = input => `draft:${input.dataset.keep}`;

function clearDraft(form) {
  localStorage.removeItem(draftKey(form.text));
  form.reset();
}

const sortables = [];
const makeSortable = (element, settings) => sortables.push(new Sortable(element, settings));

let renderId = 0;
let shownPage;
async function render() {
  const current = ++renderId;
  const name = page();
  const html = await pages[name].html();
  if (current !== renderId) return;
  const scroll = shownPage === name ? { top: scrollY, left: $('#board')?.scrollLeft ?? 0 } : { top: 0, left: 0 };
  const focused = view.contains(document.activeElement) && (document.activeElement.dataset.act || document.activeElement.dataset.keep)
    ? Object.entries(document.activeElement.dataset).map(([key, value]) => `[data-${key}="${CSS.escape(value)}"]`).join('') : null;
  sortables.splice(0).forEach(sortable => sortable.destroy());
  view.innerHTML = html;
  view.querySelectorAll('[data-keep]').forEach(input => { input.value = localStorage.getItem(draftKey(input)) ?? ''; });
  $('#nav').innerHTML = Object.entries(pages).map(([key, { label }]) =>
    `<a href="#${key}" class="${['overzicht', 'instellingen'].includes(key) ? 'side-only' : ''}" ${key === name ? 'aria-current="page"' : ''}>${icon(key)}<span>${label}</span></a>`).join('');
  pages[name].ready?.();
  if ($('#board')) $('#board').scrollLeft = scroll.left;
  if (focused) view.querySelector(focused)?.focus({ preventScroll: true });
  scrollTo(0, scroll.top);
  shownPage = name;
}

const guard = promise => Promise.resolve(promise).catch(error => {
  console.error(error);
  const message = `Dat lukte niet: ${error.message}`;
  if (!dialog.open) return toast(message);
  dialog.querySelector('.error').textContent = message;
  dialog.querySelector('.error').hidden = false;
});

let backdropPressed = false;
document.addEventListener('pointerdown', event => { backdropPressed = event.target === dialog; });
document.addEventListener('click', event => {
  if (event.target === dialog) return backdropPressed && dialog.close();
  const target = event.target.closest('[data-act]');
  if (target) guard(actions[target.dataset.act](target.dataset));
});
document.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.busy) return;
  form.dataset.busy = 'true';
  guard(forms[form.dataset.form](form)).finally(() => delete form.dataset.busy);
});
document.addEventListener('input', event => {
  if (event.target.dataset.keep) localStorage.setItem(draftKey(event.target), event.target.value);
  if (event.target.id === 'search') guard(searchNotes(event.target.value));
  if (event.target.name === 'minutes') event.target.form.elements.value.setCustomValidity('');
  if (event.target.name === 'value') event.target.setCustomValidity('');
});
document.addEventListener('change', event => {
  if (event.target.name === 'activity_id') toggleMeasured();
  if (event.target.id === 'import' && event.target.files.length) {
    guard(restoreFile(event.target.files[0]));
    event.target.value = '';
  }
});
dialog.addEventListener('close', () => {
  const closed = sheetClosed;
  sheetClosed = null;
  if (closed) guard(closed(sheetData()).then(render));
});
window.addEventListener('hashchange', () => { ui.editing = false; ui.notesShown = NOTES_PAGE; guard(render()); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (sheetClosed) guard(sheetClosed(sheetData()));
    guard(backup.writePending());
  } else if (!dialog.open && shownPage) {
    guard(render());
    if (!window.Capacitor) guard(backup.downloadIfOutdated(today()));
  }
});

async function restoreFile(file) {
  if (!await isEmpty()) return confirmImport(file);
  await db.importFile(new Uint8Array(await file.arrayBuffer()));
  toast('Back-up teruggezet');
  await render();
}

function confirmImport(file) {
  sheet('Back-up terugzetten?', `<p>Alles in de app wordt vervangen door <strong>${esc(file.name)}</strong>.</p>`, {
    saveLabel: 'Vervang alles',
    onSave: async () => {
      const previous = await db.exportFile();
      await db.importFile(new Uint8Array(await file.arrayBuffer()));
      ui.category = null;
      toast('Back-up teruggezet', () => db.importFile(previous), 60000);
    },
  });
}

async function start() {
  try {
    await db.open();
  } catch (error) {
    console.error(error);
    view.innerHTML = '<p class="empty">Kompas kan de gegevens niet openen. Staat de app nog open in een ander tabblad? Sluit dat en herlaad.</p>';
    return;
  }
  await render();
  navigator.storage.persist();
  if (window.Capacitor) {
    Capacitor.addListener('App', 'backButton', goBack);
    return;
  }
  navigator.serviceWorker.register('sw.js');
  backup.start(error => toast(`Back-up mislukt: ${error.message}`));
  guard(backup.downloadIfOutdated(today()));
}

start();
