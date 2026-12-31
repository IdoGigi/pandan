/**
 * Archiving several cards at once, and where a card lands next to archived ones.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { startServer, tempDir, removeDir } from './helpers.js';

let dir;
let server;
let projectId;

const add = async (title) => (await server.call('POST', '/cards', { project_id: projectId, title, column_key: 'todo' })).body;
const titles = async () => (await server.call('GET', '/board')).body.cards
  .filter((c) => c.project_id === projectId).map((c) => c.title).join('');

before(async () => {
  dir = tempDir();
  server = await startServer(join(dir, 'pandan.db'));
  projectId = (await server.call('POST', '/projects', { name: 'Tidy' })).body.id;
});

after(async () => {
  await server?.stop();
  removeDir(dir);
});

test('several cards are archived at once, can come back, and keep their history', async () => {
  const [a, b] = [await add('A'), await add('B'), await add('C')];
  const res = await server.call('POST', '/cards/archive', { ids: [a.id, b.id, b.id] });
  assert.deepEqual(res.body, { archived: 2 });
  assert.equal(await titles(), 'C');
  const history = (await server.call('GET', `/cards/${a.id}/history`)).body;
  assert.equal(history.at(-1).kind, 'archived');
  // One already archived is passed over, not an error.
  assert.deepEqual((await server.call('POST', '/cards/archive', { ids: [a.id] })).body, { archived: 0 });
  await server.call('POST', `/cards/${a.id}/restore`);
  assert.equal(await titles(), 'AC');
});

test('a bad list archives nothing', async () => {
  const card = await add('D');
  for (const [ids, status, code] of [
    [undefined, 400, 'PND-CRD-001'], [[], 400, 'PND-CRD-001'], [['TID-1'], 400, 'PND-CRD-001'],
    [[card.id, 999999], 404, 'PND-CRD-002'],
  ]) {
    const res = await server.call('POST', '/cards/archive', { ids });
    assert.equal(res.status, status);
    assert.equal(res.body.code, code);
  }
  assert.equal(await titles(), 'ACD');
});

test('archived cards do not count towards where a moved card lands', async () => {
  // B is still archived, between A and C. Slot 1 of what the board shows is after A.
  const d = (await server.call('GET', '/board')).body.cards.find((c) => c.title === 'D');
  await server.call('POST', `/cards/${d.id}/move`, { index: 2 });
  assert.equal(await titles(), 'ACD');
  await server.call('POST', `/cards/${d.id}/move`, { index: 1 });
  assert.equal(await titles(), 'ADC');
});
