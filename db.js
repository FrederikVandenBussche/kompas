const worker = new Worker('db-worker.js', { type: 'module' });
const pending = new Map();
let nextId = 1;

worker.onmessage = ({ data }) => {
  const { resolve, reject } = pending.get(data.id);
  pending.delete(data.id);
  if (data.error) reject(new Error(data.error));
  else resolve(data.result);
};

worker.onerror = event => pending.forEach(({ reject }) => reject(new Error(event.message)));

function call(type, payload) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, payload });
  });
}

export const open = () => call('open');
export const all = (sql, params = []) => call('all', { sql, params });
export const one = async (sql, params) => (await all(sql, params))[0];

const listeners = [];
export const onChange = listener => listeners.push(listener);

async function change(type, payload) {
  const result = await call(type, payload);
  listeners.forEach(listener => listener());
  return result;
}

export const batch = statements => change('batch', statements);
export const run = (sql, params = []) => batch([[sql, params]]);
export const exportFile = () => call('export');
export const importFile = bytes => change('import', bytes);
