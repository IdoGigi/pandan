/**
 * Categories group projects on one board. A project has one category or none,
 * and deleting a category never deletes a project.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { startServer, tempDir, removeDir } from './helpers.js';

let dir;
let server;
let boardId;
let work;
let home;
const ids = {};

const board = async (id = boardId) => (await server.call('GET', `/board?board_id=${id}`)).body;
/** The board as text: "Work:AB Home:C -:D". */
const layout = async () => {
  const { categories, projects } = await board();
  return [...categories, { id: null, name: '-' }]
    .map((c) => `${c.name}:${projects.filter((p) => p.category_id === c.id).map((p) => p.name).join('')}`).join(' ');
};
const move = (name, body) => server.call('POST', `/projects/${ids[name]}/move`, body);

before(async () => {
  dir = tempDir();
  server = await startServer(join(dir, 'pandan.db'));
  boardId = (await server.call('POST', '/boards', { name: 'Grouped' })).body.id;
  for (const name of ['A', 'B', 'C', 'D']) {
    ids[name] = (await server.call('POST', '/projects', { name, board_id: boardId })).body.id;
  }
  work = (await server.call('POST', `/boards/${boardId}/categories`, { name: 'Work' })).body;
  home = (await server.call('POST', `/boards/${boardId}/categories`, { name: 'Home' })).body;
});

after(async () => {
  await server?.stop();
  removeDir(dir);
});

test('projects start with no category, and move into one at the slot asked for', async () => {
  assert.equal(await layout(), 'Work: Home: -:ABCD');
  await move('A', { category_id: work.id });
  await move('B', { category_id: work.id, index: 0 });
  await server.call('PATCH', `/projects/${ids.C}`, { category_id: home.id });
  assert.equal(await layout(), 'Work:BA Home:C -:D');
  // Moving without a category keeps the one it has.
  await move('B', { index: 1 });
  assert.equal(await layout(), 'Work:AB Home:C -:D');
});

test('the board and the dashboard list projects in the order shown', async () => {
  assert.equal((await board()).projects.map((p) => p.name).join(''), 'ABCD');
  assert.equal((await server.call('PATCH', `/categories/${home.id}`, { index: 0 })).status, 200);
  assert.equal(await layout(), 'Home:C Work:AB -:D');
  assert.equal((await board()).projects.map((p) => p.name).join(''), 'CABD');
  const { body } = await server.call('GET', `/insights?board_id=${boardId}`);
  assert.equal(body.projects.map((p) => p.name).join(''), 'CABD');
});

test('a category from another board, or bad input, is refused with a code', async () => {
  const other = (await server.call('POST', '/boards', { name: 'Other' })).body.id;
  const foreign = (await server.call('POST', `/boards/${other}/categories`, { name: 'Far' })).body;
  const refusals = [
    [await move('A', { category_id: foreign.id }), 400, 'PND-CAT-005'],
    [await server.call('PATCH', `/projects/${ids.A}`, { category_id: 'x' }), 400, 'PND-CAT-005'],
    [await server.call('POST', '/boards/9999/categories', { name: 'x' }), 404, 'PND-CAT-001'],
    [await server.call('POST', `/boards/${boardId}/categories`, { name: ' ' }), 400, 'PND-CAT-002'],
    [await server.call('PATCH', '/categories/9999', { name: 'x' }), 404, 'PND-CAT-003'],
    [await server.call('DELETE', '/categories/9999'), 404, 'PND-CAT-003'],
    [await server.call('PATCH', `/categories/${work.id}`, { index: -1 }), 400, 'PND-CAT-004'],
  ];
  for (const [res, status, code] of refusals) {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.code, code);
  }
  assert.equal(await layout(), 'Home:C Work:AB -:D');

  // Changing board leaves the category behind.
  const moved = await server.call('PATCH', `/projects/${ids.C}`, { board_id: other });
  assert.equal(moved.body.category_id, null);
  await server.call('PATCH', `/projects/${ids.C}`, { board_id: boardId });
});

test('an agent can add a category and put a project in it, or take it out', async () => {
  const made = await server.tool('create_category', { board_id: boardId, name: 'Agents' });
  assert.equal(made.isError, false, String(made.data));
  await server.tool('update_project', { project_id: ids.D, category_id: made.data.id });
  const seen = await server.tool('get_board', { board_id: boardId });
  assert.equal(seen.data.categories.at(-1).name, 'Agents');
  assert.equal(seen.data.projects.find((p) => p.name === 'D').category_id, made.data.id);
  const out = await server.tool('update_project', { project_id: ids.D, category_id: null });
  assert.equal(out.data.category_id, null);
});

test('a category has a colour that can be set, kept and cleared', async () => {
  const color = async () => (await board()).categories.find((c) => c.id === home.id).color;
  assert.equal(await color(), '');
  await server.call('PATCH', `/categories/${home.id}`, { color: '#4bb3d4' });
  await server.call('PATCH', `/categories/${home.id}`, { name: 'Home' });
  assert.equal(await color(), '#4bb3d4');
  await server.call('PATCH', `/categories/${home.id}`, { color: '' });
  assert.equal(await color(), '');
});

test('a project can be made inside a category, at its end, but not in another board\'s', async () => {
  const made = await server.call('POST', '/projects', { name: 'E', board_id: boardId, category_id: work.id });
  assert.equal(made.status, 201);
  assert.match(await layout(), /Work:ABE /);
  const other = (await server.call('POST', '/boards', { name: 'Elsewhere' })).body.id;
  const refused = await server.call('POST', '/projects', { name: 'F', board_id: other, category_id: work.id });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, 'PND-CAT-005');
  await server.call('DELETE', `/projects/${made.body.id}`);
});

test('deleting a category keeps its projects', async () => {
  assert.equal((await server.call('DELETE', `/categories/${work.id}`)).status, 200);
  const { projects } = await board();
  assert.equal(projects.length, 4);
  assert.ok(projects.every((p) => p.category_id === null));
});
