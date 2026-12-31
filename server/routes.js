import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  db, COLUMNS, CARD_COLORS, LINK_KINDS, nextPosition, safeUrl, defaultBoardId, cleanDate,
  createBoard, createProject, takeCardRef, projectKeyIssue, boardKeyIssue, inTransaction, recordEvent,
  boardCategories, boardProjects,
} from './db.js';
import { createToken, requireOwner } from './auth.js';
import { cleanKey, cleanProjectKey, parseRef, parseCardId } from './refs.js';
import { buildInsights } from './insights.js';

export const api = Router();

const bad = (res, msg) => res.status(400).json({ error: msg });
/** An error with a code from ERRORS.md: the code leads the message too, so an agent sees it. */
const refused = (res, status, code, reason) => res.status(status).json({ code, error: `${code}: ${reason}` });
const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const NOW = "datetime('now')";

/** Who is doing this — you, or one of your agent keys by name. */
const actorOf = (req) => [req.actor?.name ?? 'you', req.actor?.kind ?? 'owner'];

/** A card's ref, from its project key and its number there: "CRC-3". */
const REF = "c.ref_key || '-' || c.ref_number";
/** A card with its ref, and its old board ref (`legacy_ref`, a column) when it had one. */
const CARD_SELECT = `SELECT c.*, ${REF} AS ref FROM cards c`;
const cardById = (id) => db.prepare(`${CARD_SELECT} WHERE c.id = ?`).get(id);

/**
 * The card a URL names: by its id ("300" or "#300"), by its ref ("CRC-3"), or
 * by the board ref it had before per-project refs ("MB-223").
 */
function findCard(param) {
  const id = parseCardId(param);
  if (id !== null) return cardById(id);
  const ref = parseRef(param);
  if (!ref) return undefined;
  return db.prepare(`${CARD_SELECT} WHERE c.ref_key = ? AND c.ref_number = ?`).get(ref.key, ref.number)
    ?? db.prepare(`${CARD_SELECT} WHERE c.legacy_ref = ?`).get(`${ref.key}-${ref.number}`);
}

/**
 * A board key from a request: `{ key }` when it can be used, `{ error }` (and
 * `code`) when not. A board key is for display; it must not be a project key.
 */
function checkKey(value, boardId) {
  const key = cleanKey(value);
  if (!key) return { error: 'key must be 2 to 6 letters or digits, starting with a letter, like SCH' };
  const owner = db.prepare('SELECT id, name FROM boards WHERE key = ?').get(key);
  if (owner && owner.id !== boardId) return { error: `key ${key} is already used by the board "${owner.name}"` };
  const clash = boardKeyIssue(key);
  if (clash) return { code: clash.code, error: `${clash.code}: ${clash.reason}` };
  return { key };
}

/** Records who last touched a card, so an agent's work is visible as such. */
function stamp(req, cardId) {
  const [name, kind] = actorOf(req);
  db.prepare('UPDATE cards SET last_actor = ?, last_actor_kind = ? WHERE id = ?')
    .run(name, kind, cardId);
}

/** Writes the move history for a card, as whoever made the request. */
function logEvent(req, cardId, kind, from = null, to = null) {
  const [actor, actorKind] = actorOf(req);
  recordEvent({ cardId, kind, from, to, actor, actorKind });
}

/* ---------------- agent tokens ---------------- */

// requireOwner on every one of these: an agent token can use the board, but it
// can never see, create or revoke tokens — including its own.
api.get('/tokens', requireOwner, (req, res) => {
  res.json(db.prepare(
    `SELECT id, name, prefix, created_at, last_used_at, revoked_at
       FROM tokens ORDER BY revoked_at IS NOT NULL, id DESC`
  ).all());
});

api.post('/tokens', requireOwner, (req, res) => {
  const name = clean(req.body?.name, 60);
  if (!name) return bad(res, 'name is required');
  const { id, token } = createToken(name);
  const row = db.prepare('SELECT id, name, prefix, created_at FROM tokens WHERE id = ?').get(id);
  // `token` is returned once and never again — only its hash is kept.
  res.status(201).json({ ...row, token });
});

api.delete('/tokens/:id', requireOwner, (req, res) => {
  const info = db
    .prepare("UPDATE tokens SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL")
    .run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'no live token with that id' });
  res.json({ revoked: true });
});

/* ---------------- about ---------------- */

// Read once at start. The About panel shows this, so it cannot drift from
// what is actually installed.
const pkg = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')
);
const repo = String(pkg.repository?.url || '').replace(/^git\+/, '').replace(/\.git$/, '');
// Until the repo is real, the About panel hides the links rather than
// showing ones that 404.
const published = Boolean(repo);

api.get('/about', (req, res) => {
  res.json({
    name: 'Pandan',
    version: pkg.version,
    description: pkg.description,
    license: pkg.license,
    node: process.version,
    repo: published ? repo : null,
    issues: published ? `${repo}/issues` : null,
    contributing: published ? `${repo}/blob/main/CONTRIBUTING.md` : null,
    columns: COLUMNS,
    actor: req.actor || null,
    counts: {
      boards: db.prepare('SELECT COUNT(*) AS n FROM boards').get().n,
      projects: db.prepare('SELECT COUNT(*) AS n FROM projects WHERE archived = 0').get().n,
      cards: db.prepare('SELECT COUNT(*) AS n FROM cards').get().n,
    },
  });
});

/* ---------------- boards ---------------- */

api.get('/boards', (req, res) => {
  res.json(db.prepare(
    `SELECT b.id, b.name, b.key, b.position, b.created_at,
            (SELECT COUNT(*) FROM projects p WHERE p.board_id = b.id AND p.archived = 0) AS projects
       FROM boards b ORDER BY b.position, b.id`
  ).all());
});

/** Leave `key` out and one is made from the name. */
api.post('/boards', (req, res) => {
  const name = clean(req.body?.name, 120);
  if (!name) return bad(res, 'name is required');
  let key;
  if (clean(req.body?.key, 20)) {
    const checked = checkKey(req.body.key, null);
    if (checked.error) return res.status(400).json({ code: checked.code, error: checked.error });
    key = checked.key;
  }
  const id = createBoard(name, key);
  res.status(201).json(db.prepare('SELECT * FROM boards WHERE id = ?').get(id));
});

/** A board key is for display only: changing it changes no card's ref. */
api.patch('/boards/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM boards WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'board not found' });
  const name = req.body?.name === undefined ? row.name : clean(req.body.name, 120);
  if (!name) return bad(res, 'name cannot be empty');
  const position = req.body?.position === undefined ? row.position : Number(req.body.position);
  let key = row.key;
  if (req.body?.key !== undefined) {
    const checked = checkKey(req.body.key, row.id);
    if (checked.error) return res.status(400).json({ code: checked.code, error: checked.error });
    key = checked.key;
  }
  db.prepare('UPDATE boards SET name = ?, position = ?, key = ? WHERE id = ?').run(name, position, key, row.id);
  res.json(db.prepare('SELECT * FROM boards WHERE id = ?').get(row.id));
});

api.delete('/boards/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT id FROM boards WHERE id = ?').get(id)) {
    return res.status(404).json({ error: 'board not found' });
  }
  // There must always be somewhere for projects to live.
  if (db.prepare('SELECT COUNT(*) AS n FROM boards').get().n <= 1) {
    return bad(res, 'this is your only board, so it cannot be deleted');
  }
  db.prepare('DELETE FROM boards WHERE id = ?').run(id);
  res.json({ deleted: true });
});

/* ---------------- board contents ---------------- */

/** Everything the UI needs for one board in one round trip. */
api.get('/board', (req, res) => {
  const boardId = req.query.board_id ? Number(req.query.board_id) : defaultBoardId();
  const board = db.prepare('SELECT id, name, key FROM boards WHERE id = ?').get(boardId);
  if (!board) return res.status(404).json({ error: 'board not found' });

  const categories = boardCategories(board.id);
  const projects = boardProjects(board.id);
  const cards = db.prepare(
    `SELECT c.id, ${REF} AS ref, c.legacy_ref,
            c.project_id, c.column_key, c.title, c.notes, c.color, c.flagged, c.position,
            c.due_date, c.last_actor, c.last_actor_kind, c.updated_at,
            (SELECT COUNT(*) FROM checks k WHERE k.card_id = c.id)                AS checks_total,
            (SELECT COUNT(*) FROM checks k WHERE k.card_id = c.id AND k.done = 1) AS checks_done
       FROM cards c
       JOIN projects p ON p.id = c.project_id
      WHERE p.archived = 0 AND p.board_id = ? AND c.archived_at IS NULL
      ORDER BY c.position`
  ).all(board.id);

  const labels = Object.fromEntries(
    db.prepare('SELECT color, name FROM labels WHERE board_id = ?').all(board.id)
      .map((l) => [l.color, l.name])
  );

  res.json({ columns: COLUMNS, board, categories, projects, cards, labels });
});

/** The dashboard's numbers for one board. `tz` is the browser's getTimezoneOffset(). */
api.get('/insights', (req, res) => {
  const boardId = req.query.board_id ? Number(req.query.board_id) : defaultBoardId();
  const tz = req.query.tz === undefined ? 0 : Number(req.query.tz);
  if (!Number.isInteger(tz) || Math.abs(tz) > 14 * 60) {
    return bad(res, 'tz must be whole minutes, as from getTimezoneOffset()');
  }
  const data = buildInsights(boardId, { tz });
  if (!data) return res.status(404).json({ error: 'board not found' });
  res.json(data);
});

/* ---------------- categories ---------------- */

const categoryById = (id) => db.prepare('SELECT id, board_id, name, color, position FROM categories WHERE id = ?').get(id);
/** A slot in a list: left out means the end. */
const badIndex = (index) => index !== undefined && (!Number.isInteger(index) || index < 0);
/** Whether a project on this board may sit under `value`: one of the board's categories, or null for none. */
const categoryFits = (value, boardId) => value === null
  || (Number.isInteger(value) && categoryById(value)?.board_id === boardId);
const NOT_ON_BOARD = 'category_id must be a category on the project\'s own board, or null for none';

/** A heading that groups projects on one board. */
api.post('/boards/:id/categories', (req, res) => {
  const boardId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId)) {
    return refused(res, 404, 'PND-CAT-001', 'no board with that id');
  }
  const name = clean(req.body?.name, 120);
  if (!name) return refused(res, 400, 'PND-CAT-002', 'a category needs a name');
  const info = db.prepare('INSERT INTO categories (board_id, name, color, position) VALUES (?, ?, ?, ?)')
    .run(boardId, name, clean(req.body?.color, 20), nextPosition('categories', 'board_id = ?', [boardId]));
  res.status(201).json(categoryById(Number(info.lastInsertRowid)));
});

/** Rename or recolour a category, or move it to a slot among its board's categories. */
api.patch('/categories/:id', (req, res) => {
  const row = categoryById(Number(req.params.id));
  if (!row) return refused(res, 404, 'PND-CAT-003', 'no category with that id');
  const name = req.body?.name === undefined ? row.name : clean(req.body.name, 120);
  if (!name) return refused(res, 400, 'PND-CAT-002', 'a category needs a name');
  const color = req.body?.color === undefined ? row.color : clean(req.body.color, 20);
  const index = req.body?.index;
  if (badIndex(index)) return refused(res, 400, 'PND-CAT-004', 'index must be a whole number, 0 or more');

  inTransaction(() => {
    db.prepare('UPDATE categories SET name = ?, color = ? WHERE id = ?').run(name, color, row.id);
    if (index === undefined) return;
    const order = boardCategories(row.board_id).map((c) => c.id).filter((id) => id !== row.id);
    order.splice(index, 0, row.id);
    const place = db.prepare('UPDATE categories SET position = ? WHERE id = ?');
    order.forEach((id, i) => place.run((i + 1) * 1000, id));
  });
  res.json(categoryById(row.id));
});

/** Its projects stay on the board, with no category. */
api.delete('/categories/:id', (req, res) => {
  const info = db.prepare('DELETE FROM categories WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return refused(res, 404, 'PND-CAT-003', 'no category with that id');
  res.json({ deleted: true });
});

/* ---------------- projects ---------------- */

/** Active projects by default; `?archived=true` lists the ones put away instead. */
api.get('/projects', (req, res) => {
  const boardId = req.query.board_id ? Number(req.query.board_id) : null;
  const archived = req.query.archived === 'true' ? 1 : 0;
  res.json(boardId
    ? db.prepare('SELECT * FROM projects WHERE archived = ? AND board_id = ? ORDER BY position').all(archived, boardId)
    : db.prepare('SELECT * FROM projects WHERE archived = ? ORDER BY position').all(archived));
});

/** Everything about one project: its details, its cards, and a few counts. */
api.get('/projects/:id', (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!project) return res.status(404).json({ error: 'project not found' });

  const cards = db.prepare(
    `SELECT c.id, ${REF} AS ref, c.legacy_ref,
            c.column_key, c.title, c.notes, c.color, c.flagged, c.position,
            c.created_at, c.updated_at,
            (SELECT COUNT(*) FROM checks k WHERE k.card_id = c.id)                AS checks_total,
            (SELECT COUNT(*) FROM checks k WHERE k.card_id = c.id AND k.done = 1) AS checks_done
       FROM cards c
      WHERE c.project_id = ? AND c.archived_at IS NULL
      ORDER BY c.position`
  ).all(project.id);

  const by_column = Object.fromEntries(COLUMNS.map((k) => [k, 0]));
  let flagged = 0;
  let checks_total = 0;
  let checks_done = 0;
  for (const card of cards) {
    by_column[card.column_key] += 1;
    if (card.flagged) flagged += 1;
    checks_total += card.checks_total;
    checks_done += card.checks_done;
  }

  const links = db.prepare(
    'SELECT id, kind, label, value, position FROM project_links WHERE project_id = ? ORDER BY kind, position'
  ).all(project.id).map((l) => ({ ...l, href: safeUrl(l.value) }));

  const updates = db.prepare(
    'SELECT id, text, actor, created_at FROM project_updates WHERE project_id = ? ORDER BY id DESC LIMIT 50'
  ).all(project.id);

  const open = cards.length - by_column.done;
  res.json({
    ...project,
    cards,
    links: links.filter((l) => l.kind === 'link'),
    contacts: links.filter((l) => l.kind === 'contact'),
    updates,
    stats: {
      total: cards.length,
      open,
      by_column,
      flagged,
      checks_total,
      checks_done,
      percent_done: cards.length ? Math.round((by_column.done / cards.length) * 100) : 0,
      last_activity: cards.reduce((max, c) => (c.updated_at > max ? c.updated_at : max), project.created_at),
    },
  });
});

/** Leave `key` out and one is made from the name. A project's key never changes. */
api.post('/projects', (req, res) => {
  const name = clean(req.body?.name, 120);
  if (!name) return bad(res, 'name is required');
  const color = clean(req.body?.color, 20) || '#94a3b8';
  const boardId = req.body?.board_id ? Number(req.body.board_id) : defaultBoardId();
  if (!db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId)) {
    return bad(res, 'board_id must be an existing board');
  }
  const categoryId = req.body?.category_id ?? null;
  if (!categoryFits(categoryId, boardId)) return refused(res, 400, 'PND-CAT-005', NOT_ON_BOARD);
  let key;
  if (clean(req.body?.key, 20)) {
    const problem = projectKeyIssue(clean(req.body.key, 20));
    if (problem) return refused(res, 400, problem.code, problem.reason);
    key = cleanProjectKey(req.body.key);
  }
  const id = createProject({
    boardId, categoryId, name, color, key,
    description: clean(req.body?.description, 5000),
    repoUrl: clean(req.body?.repo_url, 500),
  });
  res.status(201).json(db.prepare('SELECT * FROM projects WHERE id = ?').get(id));
});

api.patch('/projects/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'project not found' });
  if (req.body?.key !== undefined && cleanProjectKey(req.body.key) !== row.key) {
    return refused(res, 400, 'PND-REF-008', `a project's key never changes; ${row.key} stays, so its cards keep their refs`);
  }
  const name = req.body?.name === undefined ? row.name : clean(req.body.name, 120);
  if (!name) return bad(res, 'name cannot be empty');
  const color = req.body?.color === undefined ? row.color : clean(req.body.color, 20);
  const archived = req.body?.archived === undefined ? row.archived : (req.body.archived ? 1 : 0);
  if (req.body?.board_id !== undefined &&
      !db.prepare('SELECT id FROM boards WHERE id = ?').get(Number(req.body.board_id))) {
    return bad(res, 'board_id must be an existing board');
  }
  const boardId = req.body?.board_id === undefined ? row.board_id : Number(req.body.board_id);
  // A category belongs to one board, so a project that changes board leaves it behind.
  const categoryId = req.body?.category_id !== undefined ? req.body.category_id
    : boardId === row.board_id ? row.category_id : null;
  if (!categoryFits(categoryId, boardId)) return refused(res, 400, 'PND-CAT-005', NOT_ON_BOARD);
  const position = req.body?.position !== undefined ? Number(req.body.position)
    : categoryId !== row.category_id
      ? nextPosition('projects', 'archived = 0 AND board_id = ? AND category_id IS ?', [boardId, categoryId])
      : row.position;
  const description = req.body?.description === undefined ? row.description : clean(req.body.description, 5000);
  const repoUrl = req.body?.repo_url === undefined ? row.repo_url : clean(req.body.repo_url, 500);
  // Its cards go with it to another board, archived ones too, and keep their refs.
  db.prepare(
    `UPDATE projects SET name=?, color=?, position=?, archived=?, description=?, repo_url=?, board_id=?, category_id=?
      WHERE id=?`
  ).run(name, color, position, archived, description, repoUrl, boardId, categoryId, row.id);
  res.json(db.prepare('SELECT * FROM projects WHERE id = ?').get(row.id));
});

api.delete('/projects/:id', (req, res) => {
  const info = db.prepare('DELETE FROM projects WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'project not found' });
  res.json({ deleted: true });
});

/**
 * Drop a project at a slot in its category, or in another one; `category_id`
 * null means no category. The whole category is renumbered in one go, so the
 * order holds even when some projects shared a position.
 */
api.post('/projects/:id/move', (req, res) => {
  const row = db.prepare('SELECT * FROM projects WHERE id = ? AND archived = 0').get(Number(req.params.id));
  if (!row) return refused(res, 404, 'PND-PRJ-001', 'no active project with that id');
  const index = req.body?.index;
  if (badIndex(index)) return refused(res, 400, 'PND-PRJ-002', 'index must be a whole number, 0 or more');
  const categoryId = req.body?.category_id === undefined ? row.category_id : req.body.category_id;
  if (!categoryFits(categoryId, row.board_id)) return refused(res, 400, 'PND-CAT-005', NOT_ON_BOARD);

  inTransaction(() => {
    const order = boardProjects(row.board_id)
      .filter((p) => p.category_id === categoryId && p.id !== row.id).map((p) => p.id);
    order.splice(index ?? order.length, 0, row.id);
    const place = db.prepare('UPDATE projects SET position = ?, category_id = ? WHERE id = ?');
    order.forEach((id, i) => place.run((i + 1) * 1000, categoryId, id));
  });
  res.json(db.prepare('SELECT * FROM projects WHERE id = ?').get(row.id));
});

/* ---------------- project links and contacts ---------------- */

/** A link and a contact are the same row shape; `kind` tells them apart. */
api.post('/projects/:id/links', (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    return res.status(404).json({ error: 'project not found' });
  }
  const kind = clean(req.body?.kind, 20) || 'link';
  if (!LINK_KINDS.includes(kind)) return bad(res, `kind must be one of: ${LINK_KINDS.join(', ')}`);
  const label = clean(req.body?.label, 120);
  const value = clean(req.body?.value, 500);
  if (!label) return bad(res, 'label is required');
  if (!value) return bad(res, 'value is required');

  const position = nextPosition('project_links', 'project_id = ? AND kind = ?', [projectId, kind]);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO project_links (project_id, kind, label, value, position) VALUES (?,?,?,?,?)')
    .run(projectId, kind, label, value, position);
  const row = db.prepare('SELECT id, kind, label, value, position FROM project_links WHERE id = ?')
    .get(lastInsertRowid);
  res.status(201).json({ ...row, href: safeUrl(row.value) });
});

api.patch('/links/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM project_links WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'link not found' });
  const label = req.body?.label === undefined ? row.label : clean(req.body.label, 120);
  const value = req.body?.value === undefined ? row.value : clean(req.body.value, 500);
  if (!label) return bad(res, 'label cannot be empty');
  if (!value) return bad(res, 'value cannot be empty');
  db.prepare('UPDATE project_links SET label = ?, value = ? WHERE id = ?').run(label, value, row.id);
  const updated = db.prepare('SELECT id, kind, label, value, position FROM project_links WHERE id = ?')
    .get(row.id);
  res.json({ ...updated, href: safeUrl(updated.value) });
});

api.delete('/links/:id', (req, res) => {
  const info = db.prepare('DELETE FROM project_links WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'link not found' });
  res.json({ deleted: true });
});

/* ---------------- project update log ---------------- */

api.post('/projects/:id/updates', (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    return res.status(404).json({ error: 'project not found' });
  }
  const text = clean(req.body?.text, 2000);
  if (!text) return bad(res, 'text is required');
  const { lastInsertRowid } = db
    .prepare('INSERT INTO project_updates (project_id, text, actor) VALUES (?, ?, ?)')
    .run(projectId, text, actorOf(req)[0]);
  res.status(201).json(
    db.prepare('SELECT id, text, actor, created_at FROM project_updates WHERE id = ?').get(lastInsertRowid)
  );
});

api.delete('/updates/:id', (req, res) => {
  const info = db.prepare('DELETE FROM project_updates WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'update not found' });
  res.json({ deleted: true });
});

/* ---------------- cards ---------------- */

/* ---------------- labels ---------------- */

api.get('/boards/:id/labels', (req, res) => {
  res.json(db.prepare('SELECT color, name FROM labels WHERE board_id = ?').all(Number(req.params.id)));
});

/** Naming a colour is what turns it from decoration into a label. */
api.put('/boards/:id/labels/:color', (req, res) => {
  const boardId = Number(req.params.id);
  const color = clean(req.params.color, 20);
  if (!db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId)) {
    return res.status(404).json({ error: 'board not found' });
  }
  if (!CARD_COLORS.includes(color)) return bad(res, `color must be one of: ${CARD_COLORS.join(', ')}`);

  const name = clean(req.body?.name, 40);
  if (!name) {
    db.prepare('DELETE FROM labels WHERE board_id = ? AND color = ?').run(boardId, color);
    return res.json({ color, name: null });
  }
  db.prepare(
    `INSERT INTO labels (board_id, color, name) VALUES (?, ?, ?)
     ON CONFLICT(board_id, color) DO UPDATE SET name = excluded.name`
  ).run(boardId, color, name);
  res.json({ color, name });
});

/* ---------------- sticky notes ---------------- */

const NOTE_TEXT_MAX = 2000;
const NOTE_TITLE_MAX = 120;
const NOTE_POS_MAX = 20000;
/** A whole number inside the note board; anything else keeps the old value. */
const cleanPos = (v, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), NOTE_POS_MAX) : fallback;
};

api.get('/boards/:id/notes', (req, res) => {
  const boardId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId)) {
    return res.status(404).json({ error: 'board not found' });
  }
  res.json(db.prepare('SELECT * FROM notes WHERE board_id = ? ORDER BY id').all(boardId));
});

api.post('/boards/:id/notes', (req, res) => {
  const boardId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId)) {
    return res.status(404).json({ error: 'board not found' });
  }
  const title = clean(req.body?.title, NOTE_TITLE_MAX);
  const text = clean(req.body?.text, NOTE_TEXT_MAX);
  const color = req.body?.color === undefined ? 'amber' : clean(req.body.color, 20);
  if (!CARD_COLORS.includes(color)) return bad(res, `color must be one of: ${CARD_COLORS.join(', ')}`);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO notes (board_id, title, text, color, x, y) VALUES (?, ?, ?, ?, ?, ?)')
    .run(boardId, title, text, color, cleanPos(req.body?.x, 0), cleanPos(req.body?.y, 0));
  res.status(201).json(db.prepare('SELECT * FROM notes WHERE id = ?').get(lastInsertRowid));
});

api.patch('/notes/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'note not found' });
  const title = req.body?.title === undefined ? row.title : clean(req.body.title, NOTE_TITLE_MAX);
  const text = req.body?.text === undefined ? row.text : clean(req.body.text, NOTE_TEXT_MAX);
  const color = req.body?.color === undefined ? row.color : clean(req.body.color, 20);
  if (!CARD_COLORS.includes(color)) return bad(res, `color must be one of: ${CARD_COLORS.join(', ')}`);
  db.prepare(`UPDATE notes SET title = ?, text = ?, color = ?, x = ?, y = ?, updated_at = ${NOW} WHERE id = ?`)
    .run(title, text, color, cleanPos(req.body?.x, row.x), cleanPos(req.body?.y, row.y), row.id);
  res.json(db.prepare('SELECT * FROM notes WHERE id = ?').get(row.id));
});

// Notes have no archive, so deleting is final — and final is for a person only.
api.delete('/notes/:id', requireOwner, (req, res) => {
  const info = db.prepare('DELETE FROM notes WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'note not found' });
  res.json({ deleted: true });
});

api.get('/cards', (req, res) => {
  const where = [];
  const params = [];
  if (req.query.project_id) {
    where.push('c.project_id = ?');
    params.push(Number(req.query.project_id));
  }
  if (req.query.column) {
    where.push('c.column_key = ?');
    params.push(clean(req.query.column, 20));
  }
  const archived = req.query.archived === 'true';
  where.push(archived ? 'c.archived_at IS NOT NULL' : 'c.archived_at IS NULL');
  const filter = where.length ? `AND ${where.join(' AND ')}` : '';
  res.json(db.prepare(
    `SELECT c.*, ${REF} AS ref, p.name AS project_name FROM cards c
       JOIN projects p ON p.id = c.project_id
      WHERE p.archived = 0 ${filter}
      ORDER BY ${archived ? 'c.archived_at DESC' : 'c.position'}`
  ).all(...params));
});

// Every /cards/:id route takes the card's id ("300", "#300"), its ref ("CRC-3") or its old board ref ("MB-223").
api.get('/cards/:id', (req, res) => {
  const card = findCard(req.params.id);
  if (!card) return res.status(404).json({ error: 'card not found' });
  card.checklist = db
    .prepare('SELECT id, text, done, position FROM checks WHERE card_id = ? ORDER BY position')
    .all(card.id);
  res.json(card);
});

/**
 * What happened to one card, oldest first: made, moved between columns,
 * archived, restored, and by whom. Rows marked `estimated` were filled in for
 * cards older than the history itself, so their times are a best guess.
 */
api.get('/cards/:id/history', (req, res) => {
  const card = findCard(req.params.id);
  if (!card) return res.status(404).json({ error: 'card not found' });
  res.json(db.prepare(
    `SELECT kind, from_column, to_column, actor, actor_kind, at, estimated
       FROM card_events WHERE card_id = ? ORDER BY at, id`
  ).all(card.id));
});

api.post('/cards', (req, res) => {
  const title = clean(req.body?.title, 300);
  if (!title) return bad(res, 'title is required');

  const projectId = Number(req.body?.project_id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    return bad(res, 'project_id must be an existing project');
  }
  const column = clean(req.body?.column_key, 20) || 'todo';
  if (!COLUMNS.includes(column)) return bad(res, `column_key must be one of: ${COLUMNS.join(', ')}`);

  const due = cleanDate(req.body?.due_date ?? null);
  if (due === undefined) return bad(res, 'due_date must look like 2026-09-15, or be empty');

  const position = nextPosition('cards', 'project_id = ? AND column_key = ?', [projectId, column]);
  let cardId;
  try {
    cardId = inTransaction(() => {
      const ref = takeCardRef(projectId);
      const { lastInsertRowid } = db.prepare(
        `INSERT INTO cards (project_id, column_key, title, notes, color, flagged, position, due_date, ref_key, ref_number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        projectId, column, title,
        clean(req.body?.notes, 4000),
        clean(req.body?.color, 20) || 'plain',
        req.body?.flagged ? 1 : 0,
        position, due, ref.key, ref.number
      );
      logEvent(req, lastInsertRowid, 'created', null, column);
      return lastInsertRowid;
    });
  } catch (err) {
    // The database refuses a ref already in use. The counter only goes up, so the rows were edited by hand.
    if (/UNIQUE constraint failed: cards\.ref_key/.test(err.message)) {
      console.error('[error] PND-REF-006', err.message);
      return refused(res, 409, 'PND-REF-006', 'that ref is already used by another card; nothing was saved');
    }
    if (err.message.startsWith('PND-REF-012')) {
      console.error('[error]', err.message);
      return refused(res, 500, 'PND-REF-012', 'the project has no key yet; restart the server so it gets one');
    }
    throw err;
  }
  stamp(req, cardId);
  res.status(201).json(cardById(cardId));
});

api.patch('/cards/:id', (req, res) => {
  const card = findCard(req.params.id);
  if (!card) return res.status(404).json({ error: 'card not found' });
  const b = req.body || {};

  if (b.column_key !== undefined && !COLUMNS.includes(b.column_key)) {
    return bad(res, `column_key must be one of: ${COLUMNS.join(', ')}`);
  }
  if (b.project_id !== undefined &&
      !db.prepare('SELECT id FROM projects WHERE id = ?').get(Number(b.project_id))) {
    return bad(res, 'project_id must be an existing project');
  }

  const title = b.title === undefined ? card.title : clean(b.title, 300);
  if (!title) return bad(res, 'title cannot be empty');

  const due = b.due_date === undefined ? card.due_date : cleanDate(b.due_date);
  if (due === undefined) return bad(res, 'due_date must look like 2026-09-15, or be empty');

  const projectId = b.project_id === undefined ? card.project_id : Number(b.project_id);
  const column = b.column_key === undefined ? card.column_key : b.column_key;

  // Moved to another list with no slot given? Drop it at the end of that list.
  const movedList = projectId !== card.project_id || column !== card.column_key;
  const position =
    b.position !== undefined ? Number(b.position)
    : movedList ? nextPosition('cards', 'project_id = ? AND column_key = ?', [projectId, column])
    : card.position;

  inTransaction(() => {
    db.prepare(
      `UPDATE cards
          SET project_id = ?, column_key = ?, title = ?, notes = ?, color = ?, flagged = ?,
              position = ?, due_date = ?, updated_at = ${NOW}
        WHERE id = ?`
    ).run(
      projectId, column, title,
      b.notes === undefined ? card.notes : clean(b.notes, 4000),
      b.color === undefined ? card.color : clean(b.color, 20),
      b.flagged === undefined ? card.flagged : (b.flagged ? 1 : 0),
      position, due, card.id
    );
    if (column !== card.column_key) logEvent(req, card.id, 'moved', card.column_key, column);
  });
  stamp(req, card.id);
  res.json(cardById(card.id));
});

/** Drop a card into a list at a slot index — easier for an agent than picking positions. */
api.post('/cards/:id/move', (req, res) => {
  const card = findCard(req.params.id);
  if (!card) return res.status(404).json({ error: 'card not found' });

  const column = req.body?.column_key === undefined ? card.column_key : clean(req.body.column_key, 20);
  if (!COLUMNS.includes(column)) return bad(res, `column_key must be one of: ${COLUMNS.join(', ')}`);

  const projectId = req.body?.project_id === undefined ? card.project_id : Number(req.body.project_id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    return bad(res, 'project_id must be an existing project');
  }

  // Only the cards on the board count towards `index`; archived ones are not seen there.
  const siblings = db.prepare(
    `SELECT id, position FROM cards
      WHERE project_id = ? AND column_key = ? AND id <> ? AND archived_at IS NULL ORDER BY position`
  ).all(projectId, column, card.id);

  const raw = req.body?.index;
  const index = raw === undefined
    ? siblings.length
    : Math.max(0, Math.min(siblings.length, Number(raw)));

  const before = siblings[index - 1]?.position;
  const after = siblings[index]?.position;
  const position =
    before === undefined && after === undefined ? 1000
    : before === undefined ? after - 1000
    : after === undefined ? before + 1000
    : (before + after) / 2;

  inTransaction(() => {
    db.prepare(
      `UPDATE cards SET project_id = ?, column_key = ?, position = ?, updated_at = ${NOW}
        WHERE id = ?`
    ).run(projectId, column, position, card.id);
    if (column !== card.column_key) logEvent(req, card.id, 'moved', card.column_key, column);
  });
  stamp(req, card.id);
  res.json(cardById(card.id));
});

/** Puts a card away, unless it already is. Call it inside a transaction. */
function archiveCard(req, card) {
  const { changes } = db
    .prepare(`UPDATE cards SET archived_at = ${NOW}, updated_at = ${NOW}
               WHERE id = ? AND archived_at IS NULL`)
    .run(card.id);
  if (!changes) return false;
  logEvent(req, card.id, 'archived', card.column_key, null);
  stamp(req, card.id);
  return true;
}

/**
 * Archive rather than delete. Anything with a key can call this, and a card put
 * away by mistake — by you or by an agent — can always be brought back.
 */
api.delete('/cards/:id', (req, res) => {
  const card = findCard(req.params.id);
  const archived = card && inTransaction(() => archiveCard(req, card));
  if (!archived) return res.status(404).json({ error: 'no live card with that id' });
  res.json({ archived: true });
});

/** Archive several cards at once: all of them, or none if one id is unknown. */
api.post('/cards/archive', (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 500 || !ids.every(Number.isInteger)) {
    return refused(res, 400, 'PND-CRD-001', 'ids must be a list of 1 to 500 card ids');
  }
  const cards = [...new Set(ids)].map((id) => findCard(id));
  if (!cards.every(Boolean)) return refused(res, 404, 'PND-CRD-002', 'one of those cards no longer exists');
  const archived = inTransaction(() => cards.filter((card) => archiveCard(req, card)).length);
  res.json({ archived });
});

api.post('/cards/:id/restore', (req, res) => {
  const card = findCard(req.params.id);
  const restored = card && inTransaction(() => {
    const { changes } = db
      .prepare(`UPDATE cards SET archived_at = NULL, updated_at = ${NOW}
                 WHERE id = ? AND archived_at IS NOT NULL`)
      .run(card.id);
    if (changes) logEvent(req, card.id, 'restored', null, card.column_key);
    return changes;
  });
  if (!restored) return res.status(404).json({ error: 'no archived card with that id' });
  stamp(req, card.id);
  res.json(cardById(card.id));
});

/** The only way to really lose a card. Owner only — an agent key cannot. */
api.delete('/cards/:id/permanent', requireOwner, (req, res) => {
  const card = findCard(req.params.id);
  if (!card) return res.status(404).json({ error: 'card not found' });
  db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
  res.json({ deleted: true });
});

/* ---------------- checklist ---------------- */

api.post('/cards/:id/checks', (req, res) => {
  const cardId = findCard(req.params.id)?.id;
  if (!cardId) return res.status(404).json({ error: 'card not found' });
  const text = clean(req.body?.text, 300);
  if (!text) return bad(res, 'text is required');
  const position = nextPosition('checks', 'card_id = ?', [cardId]);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO checks (card_id, text, done, position) VALUES (?, ?, ?, ?)')
    .run(cardId, text, req.body?.done ? 1 : 0, position);
  res.status(201).json(db.prepare('SELECT * FROM checks WHERE id = ?').get(lastInsertRowid));
});

api.patch('/checks/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM checks WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'check not found' });
  const text = req.body?.text === undefined ? row.text : clean(req.body.text, 300);
  if (!text) return bad(res, 'text cannot be empty');
  const done = req.body?.done === undefined ? row.done : (req.body.done ? 1 : 0);
  db.prepare('UPDATE checks SET text = ?, done = ? WHERE id = ?').run(text, done, row.id);
  res.json(db.prepare('SELECT * FROM checks WHERE id = ?').get(row.id));
});

api.delete('/checks/:id', (req, res) => {
  const info = db.prepare('DELETE FROM checks WHERE id = ?').run(Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: 'check not found' });
  res.json({ deleted: true });
});
