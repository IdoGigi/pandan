/**
 * Dragging a project saves the whole order, so it holds after a reload — even
 * on a board where some projects ended up sharing a position.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { startServer, tempDir, removeDir, sql } from './helpers.js';

let dir;
let dbPath;
let server;
let boardId;
const ids = {};

before(async () => {
  dir = tempDir();
  dbPath = join(dir, 'pandan.db');
  server = await startServer(dbPath);
  boardId = (await server.call('POST', '/boards', { name: 'Order' })).body.id;
  for (const name of ['A', 'B', 'C', 'D']) {
    ids[name] = (await server.call('POST', '/projects', { name, board_id: boardId })).body.id;
  }
});

after(async () => {
  await server?.stop();
  removeDir(dir);
});

const order = async () =>
  (await server.call('GET', `/board?board_id=${boardId}`)).body.projects.map((p) => p.name).join('');
const move = (name, body) => server.call('POST', `/projects/${ids[name]}/move`, body);

test('projects that share a position still move where they are dropped', async () => {
  sql(dbPath, 'UPDATE projects SET position = 3000 WHERE board_id = ?', boardId);
  assert.equal(await order(), 'ABCD');

  assert.equal((await move('D', { index: 1 })).status, 200);
  assert.equal(await order(), 'ADBC');
  await move('A', { index: 2 });
  assert.equal(await order(), 'DBAC');
  await move('D', {});
  assert.equal(await order(), 'BACD');
});

test('a bad index or project is refused with a code, and nothing moves', async () => {
  for (const index of [-1, 1.5, 'top', null]) {
    const res = await move('A', { index });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'PND-PRJ-002');
  }
  const gone = await server.call('POST', '/projects/99999/move', { index: 0 });
  assert.equal(gone.status, 404);
  assert.equal(gone.body.code, 'PND-PRJ-001');
  assert.equal(await order(), 'BACD');
});
