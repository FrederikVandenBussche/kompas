import { t as sqlite3InitModule } from './vendor/sqlite3.mjs';

const FILE = '/kompas.db';
const RESTORE_FILE = '/restore.db';

const MIGRATIONS = [`
  CREATE TABLE category (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, hue INTEGER NOT NULL
  );
  CREATE TABLE activity (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL,
    grp TEXT NOT NULL CHECK (grp IN ('sport', 'gewoonte', 'gezondheid')),
    kind TEXT NOT NULL CHECK (kind IN ('sum', 'avg', 'check')),
    unit TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE board_column (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL,
    position INTEGER NOT NULL, is_done INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE task (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    column_id INTEGER NOT NULL REFERENCES board_column(id),
    position INTEGER NOT NULL DEFAULT 0,
    category_id INTEGER REFERENCES category(id),
    due TEXT, weekly INTEGER NOT NULL DEFAULT 0,
    activity_id INTEGER REFERENCES activity(id), amount REAL, done_at TEXT
  );
  CREATE TABLE completion (
    id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES task(id),
    title TEXT NOT NULL, date TEXT NOT NULL
  );
  CREATE TABLE log (
    id INTEGER PRIMARY KEY, activity_id INTEGER NOT NULL REFERENCES activity(id),
    date TEXT NOT NULL, value REAL NOT NULL, note TEXT NOT NULL DEFAULT '',
    task_id INTEGER REFERENCES task(id)
  );
  CREATE INDEX log_date ON log(date);
  CREATE INDEX log_activity ON log(activity_id, date);
  CREATE TABLE note (
    id INTEGER PRIMARY KEY, body TEXT NOT NULL, category_id INTEGER REFERENCES category(id),
    pinned INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  );
  CREATE TABLE goal (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, activity_id INTEGER REFERENCES activity(id),
    target REAL, period TEXT NOT NULL DEFAULT 'week', done_at TEXT
  );
  CREATE TABLE widget (
    id INTEGER PRIMARY KEY, type TEXT NOT NULL UNIQUE,
    position INTEGER NOT NULL, wide INTEGER NOT NULL DEFAULT 1
  );
  INSERT INTO activity (name, grp, kind, unit) VALUES
    ('Fietsen', 'sport', 'sum', 'km'), ('Wandelen', 'sport', 'sum', 'km'),
    ('Zwemmen', 'sport', 'sum', 'm'), ('Planken', 'sport', 'sum', 's'),
    ('Sit-ups', 'sport', 'sum', '×'), ('Push-ups', 'sport', 'sum', '×');
  INSERT INTO board_column (name, position, is_done) VALUES
    ('Te doen', 0, 0), ('Bezig', 1, 0), ('Klaar', 2, 1);
  INSERT INTO widget (type, position, wide) VALUES
    ('sport', 0, 1), ('taken', 1, 1), ('notities', 2, 1), ('week', 3, 1);
`, `
  UPDATE board_column SET name = 'Todo' WHERE name = 'Te doen';
  UPDATE board_column SET name = 'In progress' WHERE name = 'Bezig';
  UPDATE board_column SET name = 'Done' WHERE name = 'Klaar';
`, `
  ALTER TABLE task DROP COLUMN weekly;
  ALTER TABLE task DROP COLUMN activity_id;
  ALTER TABLE task DROP COLUMN amount;
  ALTER TABLE log DROP COLUMN task_id;
`, `
  CREATE TABLE highlight (
    id INTEGER PRIMARY KEY, week TEXT NOT NULL, text TEXT NOT NULL
  );
  CREATE INDEX highlight_week ON highlight(week);
  INSERT INTO widget (type, position) SELECT 'week', COALESCE(MIN(position), 0) - 1 FROM widget WHERE true
    ON CONFLICT (type) DO UPDATE SET position = excluded.position;
`, `
  UPDATE widget SET position = CASE type WHEN 'sport' THEN -4 WHEN 'notities' THEN -3 WHEN 'taken' THEN -2 ELSE -1 END
    WHERE type IN ('sport', 'notities', 'taken', 'week');
`, `
  ALTER TABLE activity ADD COLUMN timed INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE log ADD COLUMN minutes REAL;
  UPDATE activity SET timed = 1 WHERE name IN ('Fietsen', 'Wandelen') AND kind = 'sum' AND unit = 'km';
`, `
  INSERT INTO activity (name, grp, kind, unit) SELECT 'Single leg stand', 'sport', 'sum', 's'
    WHERE NOT EXISTS (SELECT 1 FROM activity WHERE name = 'Single leg stand' COLLATE NOCASE);
`];

let pool;
let db;

function migrate(database) {
  for (let next = database.selectValue('PRAGMA user_version'); next < MIGRATIONS.length; next++) {
    database.transaction(() => {
      database.exec(MIGRATIONS[next]);
      database.exec(`PRAGMA user_version = ${next + 1}`);
    });
  }
}

function assertKompasBackup(database) {
  if (database.selectValue('PRAGMA integrity_check') !== 'ok') throw new Error('De back-up is beschadigd.');
  const version = database.selectValue('PRAGMA user_version');
  const coreTables = database.selectValue("SELECT COUNT(*) FROM sqlite_schema WHERE type = 'table' AND name IN ('task', 'log', 'note', 'board_column')");
  if (version < 1 || coreTables !== 4) throw new Error('Dit is geen back-up van Kompas.');
  if (version > MIGRATIONS.length) throw new Error('Deze back-up komt uit een nieuwere versie van de app.');
}

function prepareBackup() {
  const backup = new pool.OpfsSAHPoolDb(RESTORE_FILE);
  try {
    assertKompasBackup(backup);
    migrate(backup);
  } finally {
    backup.close();
  }
}

function replaceData() {
  const tables = db.selectValues("SELECT name FROM main.sqlite_schema WHERE type = 'table'");
  db.exec(`ATTACH '${RESTORE_FILE}' AS backup; PRAGMA foreign_keys = OFF`);
  try {
    db.transaction(() => tables.forEach(table => db.exec(`DELETE FROM main.${table}; INSERT INTO main.${table} SELECT * FROM backup.${table}`)));
  } finally {
    db.exec('PRAGMA foreign_keys = ON; DETACH backup');
  }
}

const handlers = {
  async open() {
    const sqlite3 = await sqlite3InitModule();
    pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'kompas' });
    db = new pool.OpfsSAHPoolDb(FILE);
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db);
  },
  all: ({ sql, params }) => db.selectObjects(sql, params),
  batch: statements => db.transaction(() => statements.forEach(([sql, params]) => db.exec({ sql, bind: params?.length ? params : undefined }))),
  export: () => pool.exportFile(FILE),
  async import(bytes) {
    pool.unlink(`${RESTORE_FILE}-journal`);
    await pool.importDb(RESTORE_FILE, bytes);
    try {
      prepareBackup();
      replaceData();
    } finally {
      pool.unlink(RESTORE_FILE);
    }
  },
};

let queue = Promise.resolve();
self.onmessage = ({ data: { id, type, payload } }) => {
  queue = queue.then(async () => {
    try {
      self.postMessage({ id, result: await handlers[type](payload) });
    } catch (error) {
      self.postMessage({ id, error: error.message });
    }
  });
};
