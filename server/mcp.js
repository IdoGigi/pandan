import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

import { COLUMNS } from './db.js';

const COLORS = ['plain', 'lime', 'sky', 'amber', 'rose', 'violet'];

/**
 * The tools call this app's own HTTP API rather than the database, so every
 * validation rule in routes.js applies to an agent exactly as it does to the UI.
 * An agent's key is passed on so its work is recorded as that agent's; the
 * owner keeps using the password.
 */
function apiFor(authorization) {
  const auth = authorization || `Bearer ${process.env.APP_PASSWORD}`;
  return async (method, path, body) => {
    const port = process.env.PORT || 3000;
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        Authorization: auth,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
    return data;
  };
}

const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: `Error: ${err.message}` }] });

/** Wraps a tool body so a thrown error comes back as a readable tool error. */
const tool = (fn) => async (args) => {
  try { return ok(await fn(args)); } catch (err) { return fail(err); }
};

const columnField = z.enum(COLUMNS).describe(
  'Which column. "todo" = not started, "next" and "doing" are in progress, ' +
  '"waiting" = started but held up by someone or something else (say who or what in the notes), ' +
  '"review" = finished but wants a human look, "done" = finished and settled.'
);
const colorField = z.enum(COLORS).describe('Card colour. "plain" is the default grey.');

/** What a person reads off the board and says — "CRC-3" — an old board ref, or the card's id. */
const cardField = (what) => z.union([z.string().min(1), z.number().int()]).describe(
  `${what} Use the card's ref as shown on the board, like "CRC-3" (its project key and number). ` +
  'An old board ref from before, like "MB-223", works too. A bare number, or "#300", is the ' +
  'card\'s internal id from get_board, not the number shown on the card: for "card 3" in the ' +
  'project with key CRC, pass "CRC-3".'
);
const cardPath = (cardId, rest = '') => `/cards/${encodeURIComponent(cardId)}${rest}`;

/** `authorization` is an agent's own header, or nothing for the owner; every tool calls the API with it. */
export function buildMcpServer(authorization) {
  const callApi = apiFor(authorization);
  const server = new McpServer(
    { name: 'pandan', version: '1.5.0' },
    {
      instructions:
        'Pandan, a personal kanban board. There may be several boards, for example work and ' +
        'personal. On a board, rows are projects and columns are todo, next, doing, waiting, review and done. ' +
        'Call get_boards then get_board to see the projects and cards with their ids, then use the other ' +
        'tools with those ids. Every card has a ref like "CRC-3": its project\'s key and its number in ' +
        'that project, kept for good even if the card moves. It is shown on the card and it is what a ' +
        'person will say, so pass it straight to any card tool as card_id. Older cards also have the ' +
        'board ref they had before ("MB-223", legacy_ref), which works as well, and "#300" is the card ' +
        'with id 300. Cards carry an optional checklist and a flag for anything urgent. ' +
        'When you finish a card, move it to "review" if a person should check your work, or to ' +
        '"done" if it is plainly finished. You are allowed to use either.',
    }
  );

  server.registerTool('get_boards', {
    title: 'List the boards',
    description:
      'List every board with its id, name, key and how many projects it holds. A board key is a short ' +
      'name for the board; card refs start with their project\'s key instead. Someone may keep work ' +
      'and personal on separate boards, so check here first if you are not sure which one a ' +
      'project belongs to.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, tool(() => callApi('GET', '/boards')));

  server.registerTool('create_board', {
    title: 'Add a board',
    description:
      'Add a whole new board, for a separate area of life such as work or personal. Most of the ' +
      'time a new project on an existing board is what is wanted instead — ask before making one.',
    inputSchema: {
      name: z.string().min(1).describe('What the board is for, e.g. "Work".'),
      key: z.string().optional().describe(
        'Short key that starts every card reference on the board, e.g. "WRK" for WRK-1. ' +
        '2 to 6 letters or digits, starting with a letter. Leave it out to make one from the name.'),
    },
  }, tool((args) => callApi('POST', '/boards', args)));

  server.registerTool('get_board', {
    title: 'Get one board',
    description:
      'Read every project and card on a board in one call. Returns the board key, the categories that group ' +
      'its projects, project ids, names, keys and category_id, and each card with its ref (like "CRC-3"), legacy_ref (its old board ref, or null), id, ' +
      'project_id, column_key, title, notes, ' +
      'colour, flag and checklist progress. ' +
      'Leave board_id out for the first board. Start here so you have the ids the other tools need.',
    inputSchema: {
      board_id: z.number().int().optional().describe('Which board. Defaults to the first one.'),
    },
    annotations: { readOnlyHint: true },
  }, tool(({ board_id }) => callApi('GET', board_id ? `/board?board_id=${board_id}` : '/board')));

  server.registerTool('get_project', {
    title: 'Read one project',
    description:
      'Everything about a single project: its name and colour, all of its cards, and counts — ' +
      'how many cards sit in each column, how many are flagged, checklist progress, and the ' +
      'percent done. Also returns the project description, repo link, saved links and contacts, ' +
      'and the update log. Use this when you need the detail of one project rather than the whole board.',
    inputSchema: { project_id: z.number().int().describe('Which project to read.') },
    annotations: { readOnlyHint: true },
  }, tool(({ project_id }) => callApi('GET', `/projects/${project_id}`)));

  server.registerTool('create_project', {
    title: 'Add a project',
    description:
      'Add a new project, which appears as a new row on the board. It gets a key for good, which starts ' +
      'the ref of every card made in it (CRC-1, CRC-2, ...).',
    inputSchema: {
      name: z.string().min(1).describe('The project name shown on the row.'),
      key: z.string().optional().describe(
        'Optional key, 2 to 5 letters like "CRC", unique across all boards and never a board key. ' +
        'Leave it out and one is made from the name. It can never be changed.'),
      board_id: z.number().int().optional().describe('Which board. Defaults to the first one.'),
      category_id: z.number().int().optional().describe(
        'Optional category on that board to put it under (ids from get_board).'),
      color: z.string().optional().describe('Optional hex colour for the row dot, like "#4bb3d4".'),
    },
  }, tool((args) => callApi('POST', '/projects', args)));

  server.registerTool('update_project', {
    title: 'Rename, recolour or categorise a project',
    description: 'Change a project name, colour or category, or archive it so it leaves the board.',
    inputSchema: {
      project_id: z.number().int().describe('Which project to change.'),
      name: z.string().min(1).optional().describe('New name.'),
      color: z.string().optional().describe('New hex colour.'),
      description: z.string().optional().describe('Free notes about the project. Replaces what is there.'),
      repo_url: z.string().optional().describe('Link to the code repo, for example a GitHub URL.'),
      board_id: z.number().int().optional().describe('Move the project to a different board.'),
      category_id: z.number().int().nullable().optional().describe(
        'Put the project under one of its board\'s categories (ids from get_board). Null takes it out.'),
      archived: z.boolean().optional().describe('True hides the project from the board.'),
    },
  }, tool(({ project_id, ...rest }) => callApi('PATCH', `/projects/${project_id}`, rest)));

  server.registerTool('create_category', {
    title: 'Add a project category',
    description:
      'Add a heading that groups projects on one board, for example "Clients". Check the categories in ' +
      'get_board first, so you do not add one twice. Then use update_project with category_id to put projects in it.',
    inputSchema: {
      board_id: z.number().int().describe('Which board gets the category.'),
      name: z.string().min(1).describe('The heading shown on the board.'),
      color: z.string().optional().describe('Optional hex colour for its dot, like "#4bb3d4".'),
    },
  }, tool(({ board_id, ...rest }) => callApi('POST', `/boards/${board_id}/categories`, rest)));

  server.registerTool('add_project_link', {
    title: 'Add a link or contact to a project',
    description:
      'Attach a named link or a contact to a project. Use kind "link" for a URL such as a repo, ' +
      'dashboard or doc, and kind "contact" for a person, an email or a phone number.',
    inputSchema: {
      project_id: z.number().int().describe('Which project to attach it to.'),
      kind: z.enum(['link', 'contact']).describe('"link" for a URL, "contact" for a person.'),
      label: z.string().min(1).describe('Short name, for example "Staging" or "Dana".'),
      value: z.string().min(1).describe('The URL, email or phone number.'),
    },
  }, tool(({ project_id, ...rest }) => callApi('POST', `/projects/${project_id}/links`, rest)));

  server.registerTool('delete_project_link', {
    title: 'Remove a link or contact',
    description: 'Remove one link or contact from a project. Get its id from get_project.',
    inputSchema: { link_id: z.number().int().describe('Which link or contact to remove.') },
    annotations: { destructiveHint: true },
  }, tool(({ link_id }) => callApi('DELETE', `/links/${link_id}`)));

  server.registerTool('add_project_update', {
    title: 'Write a project update',
    description:
      'Add a dated entry to the project update log — a short note about what happened or changed. ' +
      'The log is the project history, newest first. Good for recording progress after doing work.',
    inputSchema: {
      project_id: z.number().int().describe('Which project the update belongs to.'),
      text: z.string().min(1).describe('What happened, in a sentence or two.'),
    },
  }, tool(({ project_id, text }) => callApi('POST', `/projects/${project_id}/updates`, { text })));

  server.registerTool('create_card', {
    title: 'Add a card',
    description:
      'Add a card to a project. Goes to the "todo" column unless you say otherwise, and lands at ' +
      'the bottom of that column.',
    inputSchema: {
      project_id: z.number().int().describe('Which project the card belongs to. Get this from get_board.'),
      title: z.string().min(1).describe('The card text shown on the board.'),
      column_key: columnField.optional(),
      notes: z.string().optional().describe('Longer notes, only visible when the card is opened.'),
      color: colorField.optional(),
      flagged: z.boolean().optional().describe('True puts a small red dot on the card.'),
      due_date: z.string().optional().describe('When it is due, as 2026-09-15. Empty clears it.'),
    },
  }, tool((args) => callApi('POST', '/cards', args)));

  server.registerTool('get_card', {
    title: 'Read one card',
    description: 'Read a single card in full, including its checklist items and their ids.',
    inputSchema: { card_id: cardField('Which card to read.') },
    annotations: { readOnlyHint: true },
  }, tool(({ card_id }) => callApi('GET', cardPath(card_id))));

  server.registerTool('update_card', {
    title: 'Edit a card',
    description:
      'Change any part of a card: its text, notes, colour, flag, or which project and column it ' +
      'sits in. To only reorder or move a card, prefer move_card.',
    inputSchema: {
      card_id: cardField('Which card to change.'),
      title: z.string().min(1).optional().describe('New card text.'),
      notes: z.string().optional().describe('New notes.'),
      column_key: columnField.optional(),
      project_id: z.number().int().optional().describe('Move the card to a different project.'),
      color: colorField.optional(),
      flagged: z.boolean().optional().describe('True puts a small red dot on the card.'),
      due_date: z.string().optional().describe('When it is due, as 2026-09-15. Empty clears it.'),
    },
  }, tool(({ card_id, ...rest }) => callApi('PATCH', cardPath(card_id), rest)));

  server.registerTool('move_card', {
    title: 'Move a card',
    description:
      'Move a card to another column or project, and choose where in the list it lands. ' +
      'Use index 0 for the top; leave index out to drop it at the bottom. ' +
      'This is the tool to use when work changes state. When you finish something, move it to ' +
      '"review" if a person should check it first, or "done" if it needs no checking.',
    inputSchema: {
      card_id: cardField('Which card to move.'),
      column_key: columnField.optional(),
      project_id: z.number().int().optional().describe(
        'Move it to a different project too. A project on another board gives the card a new reference.'),
      index: z.number().int().min(0).optional().describe('Slot in the target list. 0 is the top.'),
    },
  }, tool(({ card_id, ...rest }) => callApi('POST', cardPath(card_id, '/move'), rest)));

  server.registerTool('archive_card', {
    title: 'Archive a card',
    description:
      'Put a card away. It leaves the board but is not destroyed, and it can be restored. ' +
      'Use this instead of deleting — you cannot delete a card for good, only a person can.',
    inputSchema: { card_id: cardField('Which card to archive.') },
  }, tool(({ card_id }) => callApi('DELETE', cardPath(card_id))));

  server.registerTool('restore_card', {
    title: 'Bring an archived card back',
    description: 'Put an archived card back on the board, in the column it came from.',
    inputSchema: { card_id: cardField('Which card to restore.') },
  }, tool(({ card_id }) => callApi('POST', cardPath(card_id, '/restore'))));

  server.registerTool('list_archived_cards', {
    title: 'List archived cards',
    description: 'Cards that were put away, newest first, with the project each came from.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, tool(() => callApi('GET', '/cards?archived=true')));

  server.registerTool('set_label', {
    title: 'Name a card colour',
    description:
      'Give a colour a meaning on this board, for example rose = "Blocked". Naming a colour is ' +
      'what turns it into a label. Send an empty name to remove one.',
    inputSchema: {
      board_id: z.number().int().describe('Which board the label belongs to.'),
      color: z.enum(COLORS).describe('The colour to name.'),
      name: z.string().describe('What it means, e.g. "Blocked". Empty removes the name.'),
    },
  }, tool(({ board_id, color, name }) => callApi('PUT', `/boards/${board_id}/labels/${color}`, { name })));

  server.registerTool('add_check', {
    title: 'Add a checklist item',
    description: 'Add one checklist item to a card. The board shows progress as done/total.',
    inputSchema: {
      card_id: cardField('Which card to add the item to.'),
      text: z.string().min(1).describe('The checklist item text.'),
    },
  }, tool(({ card_id, text }) => callApi('POST', cardPath(card_id, '/checks'), { text })));

  server.registerTool('update_check', {
    title: 'Tick or edit a checklist item',
    description: 'Tick, untick, or reword a checklist item. Get item ids from get_card.',
    inputSchema: {
      check_id: z.number().int().describe('Which checklist item. Comes from get_card.'),
      done: z.boolean().optional().describe('True ticks the item.'),
      text: z.string().min(1).optional().describe('New text for the item.'),
    },
  }, tool(({ check_id, ...rest }) => callApi('PATCH', `/checks/${check_id}`, rest)));

  return server;
}

/**
 * Stateless handler: a fresh server and transport per request, so there are no
 * sessions to keep alive and a plain JSON reply comes back.
 */
export async function handleMcpRequest(req, res) {
  const server = buildMcpServer(req.actor?.kind === 'agent' ? req.headers.authorization : undefined);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    transport.close();
    server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
