import * as db from './db.js';

const LAST = 'backup:last';
const CHANGED = 'backup:changed';
const WRITE_DELAY_MS = 3000;

export const supportsFile = 'showOpenFilePicker' in window;
export const lastBackup = () => localStorage.getItem(LAST);

const finished = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function handles(mode) {
  const request = indexedDB.open('kompas-backup', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('handles');
  return (await finished(request)).transaction('handles', mode).objectStore('handles');
}

export const linkedFile = async () => finished((await handles('readonly')).get('file'));
export const linkFile = async handle => finished((await handles('readwrite')).put(handle, 'file'));

function markSaved() {
  localStorage.setItem(LAST, new Date().toISOString());
  localStorage.removeItem(CHANGED);
}

export function download(bytes, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.sqlite3' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  markSaved();
}

export async function downloadIfOutdated(today) {
  if (!localStorage.getItem(CHANGED) || lastBackup()?.slice(0, 10) === today) return;
  download(await db.exportFile(), `kompas-${today}.sqlite`);
}

let timer;

export async function writeFile() {
  clearTimeout(timer);
  timer = null;
  const file = await linkedFile();
  if (!file || await file.queryPermission({ mode: 'readwrite' }) !== 'granted') return;
  const change = localStorage.getItem(CHANGED);
  const bytes = await db.exportFile();
  const writable = await file.createWritable();
  await writable.write(bytes);
  await writable.close();
  if (localStorage.getItem(CHANGED) === change) markSaved();
}

export const writePending = async () => { if (timer) await writeFile(); };

let refused = false;

export function start(onError) {
  db.onChange(async () => {
    localStorage.setItem(CHANGED, crypto.randomUUID());
    clearTimeout(timer);
    timer = setTimeout(() => writeFile().catch(onError), WRITE_DELAY_MS);
    try {
      const file = await linkedFile();
      if (!file || refused || !navigator.userActivation.isActive || await file.queryPermission({ mode: 'readwrite' }) !== 'prompt') return;
      refused = await file.requestPermission({ mode: 'readwrite' }) !== 'granted';
      if (refused) throw new Error('Kompas mag het bestand niet bijwerken.');
      await writeFile();
    } catch (error) {
      onError(error);
    }
  });
}
