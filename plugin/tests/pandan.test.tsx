import { expect, mock, test } from 'claude-code/testing'
import type { CommandRunInput, On, PromptSubmitInput } from 'claude-code'
import type { Engine } from 'claude-code/testing'

/*
 * Each test stands up a small fake of the Pandan board beneath the plugin:
 * the MCP calls the plugin makes itself ($.mcp.call), and the agent's own
 * tool calls ($.tool.call), answered as the real server answers them.
 */

const NOW = Date.parse('2026-12-15T09:00:00Z')

type Board = {
  column: string
  checks: { id: number; text: string; done: number }[]
  /** Every call the plugin made itself, as `tool args`. */
  calls: string[]
  statuses: (string | undefined)[]
  toasts: string[]
  /** The context each prompt reached the engine with. */
  contexts: (readonly string[] | undefined)[]
  /** How many times the plugin opened its panel. */
  opened: number
  /** Set to answer the agent's move this late, after the board has changed. */
  answerLate: ((ms: number) => Promise<void>) | null
  lateMs: number
  /** Set to make every read of the board fail, as when it is down. */
  isDown: boolean
}

const cardJson = (board: Board, withChecklist: boolean) => ({
  id: 52,
  ref: 'CRC-12',
  legacy_ref: null,
  project_id: 3,
  column_key: board.column,
  title: 'Fix login redirect',
  notes: 'The cookie path is wrong.',
  color: 'plain',
  flagged: 0,
  due_date: null,
  updated_at: '2026-12-15 08:00:00',
  archived_at: null,
  ...(withChecklist ? { checklist: board.checks.map((c, i) => ({ ...c, position: i })) } : {}),
})

const PROJECT = {
  id: 3,
  name: 'Website',
  repo_url: 'https://github.com/acme/website',
  updates: [{ id: 9, text: 'Login page moved to the new router.', created_at: '2026-12-14 10:00:00' }],
  stats: { open: 4, by_column: { done: 2 } },
}

const asText = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }], isError: false })

function standUp(on: On, surfaces: readonly ('terminal' | 'desktop')[] = ['terminal']): Board {
  const board: Board = {
    column: 'todo',
    checks: [
      { id: 1, text: 'Read the bug report', done: 1 },
      { id: 2, text: 'Fix the cookie path', done: 0 },
    ],
    calls: [],
    statuses: [],
    toasts: [],
    contexts: [],
    opened: 0,
    answerLate: null,
    lateMs: 0,
    isDown: false,
  }

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'pandan' } }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('ui.open', () => {
    board.opened += 1

    return { value: { isPlaced: true } }
  })
  on('ui.status', (_, e) => {
    board.statuses.push(e.text)

    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    board.toasts.push(e.text)

    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    board.contexts.push(e.context)

    return { text: e.text, context: e.context }
  })

  // What the plugin asks the board itself.
  on('mcp.call', (_, e) => {
    board.calls.push(`${e.tool} ${JSON.stringify(e.args)}`)
    if (board.isDown) {
      return { value: { content: [{ type: 'text' as const, text: 'fetch failed' }], isError: true } }
    }
    if (e.tool === 'get_card') {
      return { value: asText(cardJson(board, true)) }
    }
    if (e.tool === 'get_project') {
      return { value: asText(PROJECT) }
    }
    if (e.tool === 'move_card') {
      board.column = String(e.args.column_key)

      return { value: asText(cardJson(board, false)) }
    }
    if (e.tool === 'update_check') {
      const check = board.checks.find(c => c.id === e.args.check_id)
      if (check !== undefined) {
        check.done = e.args.done === true ? 1 : 0
      }

      return { value: asText(check) }
    }

    return { value: { content: [{ type: 'text' as const, text: 'Error: unknown tool' }], isError: true } }
  })

  // What the agent's own calls answer: move_card's answer has no checklist.
  on('tool.call', async (_, e) => {
    const input = e as unknown as Record<string, unknown>
    if (e.tool === 'mcp__pandan__move_card' || e.tool === 'mcp__claude_ai_Pandan__move_card') {
      board.column = String(input.column_key)
      if (board.answerLate !== null) {
        await board.answerLate(board.lateMs)
      }

      return { result: {}, text: JSON.stringify(cardJson(board, false), null, 2) }
    }
    if (String(e.tool).endsWith('__get_card')) {
      return { result: {}, text: JSON.stringify(cardJson(board, true), null, 2) }
    }

    return { result: {}, text: '{}' }
  })

  return board
}

const ABOVE = {
  plugin: 'pandan',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 4,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 4 },
    view: {},
  },
} as const

const PANE = {
  plugin: 'pandan',
  component: 'Pane',
  requestId: 'pandan-card',
  props: {
    title: 'Pandan',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

/** A prompt as the person types it. */
const typed = (text: string): PromptSubmitInput => ({ text, wait: false, origin: { kind: 'composer' } })

/** `/pandan <args>` as the person types it. */
const slash = (args: string): CommandRunInput => ({
  command: 'pandan',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 160 },
})

async function start($: Engine) {
  await $.session.start({ cwd: '/work/website', surface: 'terminal', isInteractive: true })
}

test('a card the agent moves to Doing is this session card, on every surface', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)

  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })
  await clock.advance(5 * 60 * 1000)
  await clock.settle()

  expect(board.opened).toBe(1)
  // The move's answer has no checklist, so the plugin read the card and project.
  expect(board.calls.some(c => c.startsWith('get_card'))).toBe(true)
  expect(board.calls.some(c => c.startsWith('get_project'))).toBe(true)
  expect(board.statuses.at(-1)).toBe('▶ CRC-12 Fix login redirect · 1/2 · 5m')

  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...ABOVE, surface })
    expect(await band.find({ type: 'Text', text: /CRC-12/ })).toBeDefined()
    expect((await band.find({ type: 'Text', text: /next:/ }))?.text).toContain('Fix the cookie path (1/2)')
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await pane.find({ type: 'Text', text: /Website · Doing for 5m/ })).toBeDefined()
    expect(await pane.find({ type: 'Button', key: 'check-2' })).toBeDefined()
    expect(await pane.find({ type: 'Button', key: 'move-done' })).toBeDefined()
    expect(await pane.find({ type: 'Button', key: 'move-doing' })).toBeUndefined()
    expect(await pane.find({ type: 'Text', text: /Login page moved/ })).toBeDefined()
    await pane.unmount()
  }
})

test('moving it to Review ends it, and the session keeps a record', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)

  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'review' })

  expect(board.statuses.at(-1)).toBeUndefined()
  expect(board.toasts).toContain('CRC-12 moved to Review')

  const band = await $.ui.mount({ ...ABOVE, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /CRC-12/ })).toBeUndefined()
  await band.unmount()

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /No card for this session yet/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /CRC-12 Fix login redirect → Review/ })).toBeDefined()
  await pane.unmount()
})

test('a claude.ai connector named Pandan is followed too; other servers are not', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)

  await $.tool.call({ tool: 'mcp__github__move_card', card_id: 'CRC-12', column_key: 'doing' })
  expect(board.statuses.filter(s => s !== undefined)).toEqual([])

  await $.tool.call({ tool: 'mcp__claude_ai_Pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })
  expect(board.statuses.at(-1)).toContain('▶ CRC-12')
  // The plugin reads details from the server the agent used.
  expect(board.calls.some(c => c.startsWith('get_card'))).toBe(true)
})

test('reading a card never makes it this session card', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  board.column = 'doing'
  await start($)

  await $.tool.call({ tool: 'mcp__pandan__get_card', card_id: 'CRC-12' })

  expect(board.statuses.filter(s => s !== undefined)).toEqual([])
})

test('the agent is told its card beside the next prompt, once', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)

  await $.prompt.submit(typed('fix the login bug'))
  expect(board.contexts.at(-1)).toBeUndefined()

  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })
  await $.prompt.submit(typed('keep going'))
  const told = board.contexts.at(-1)?.join('\n') ?? ''
  expect(told).toContain('this session\'s card is CRC-12 "Fix login redirect"')
  expect(told).toContain('project Website, in Doing, checklist 1/2')

  await $.prompt.submit(typed('and the tests'))
  expect(board.contexts.at(-1)).toBeUndefined()
})

test('a card moved to Done on the board is dropped, and the agent hears why', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)

  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })
  await $.prompt.submit(typed('go'))

  board.column = 'done' // the person moved it in the browser
  await clock.advance(31 * 1000)
  await clock.settle()

  expect(board.statuses.at(-1)).toBeUndefined()
  expect(board.toasts).toContain('CRC-12 was moved to Done on the board')

  await $.prompt.submit(typed('what next?'))
  expect(board.contexts.at(-1)?.join('\n')).toContain('was moved to Done on the board, not by you')
})

test('/pandan done moves the card and tells the agent', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  const ran = await $.command.run(slash('done'))

  expect(ran.text).toBe('CRC-12 moved to Done.')
  expect(ran.context?.[0]).toContain('the person moved CRC-12')
  expect(board.calls).toContain('move_card {"card_id":"CRC-12","column_key":"done"}')
  expect(board.statuses.at(-1)).toBeUndefined()
})

test('/pandan CRC-12 picks a card the agent never touched', { options: { server: 'pandan' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  board.column = 'waiting'
  await start($)

  const ran = await $.command.run(slash('crc-12'))

  expect(ran.text).toContain('CRC-12 "Fix login redirect" is this session\'s card.')
  expect(board.calls[0]).toBe('get_card {"card_id":"CRC-12"}')
  // Its time in Waiting is a guess from its last change, an hour ago.
  expect(board.statuses.at(-1)).toBe('⏸ CRC-12 Fix login redirect · 1/2 · waiting ~1h')
})

test('the panel moves the card and ticks its checklist', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    if (surface === 'terminal') {
      await pane.press({ key: 'check-2' })
      expect(board.calls).toContain('update_check {"check_id":2,"done":true}')
      expect(board.statuses.at(-1)).toContain('2/2')
    } else {
      await pane.press({ key: 'move-waiting' })
      expect(board.calls).toContain('move_card {"card_id":"CRC-12","column_key":"waiting"}')
      expect(board.toasts).toContain('CRC-12 moved to Waiting.')
      expect(board.statuses.at(-1)).toContain('⏸ CRC-12')
    }
    await pane.unmount()
  }

  // The agent hears of the panel's move with the next prompt.
  await $.prompt.submit(typed('continue'))
  expect(board.contexts.at(-1)?.join('\n')).toContain('moved CRC-12 "Fix login redirect" to Waiting from the Pandan panel')
})

test('a desktop widget shows the card at a glance', async ($, on) => {
  mock.clock(on, { now: NOW })
  standUp(on)
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  const widget = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect((await widget.find({ type: 'Text', text: /CRC-12/ }))?.text).toBe('▶ CRC-12')
  expect(await widget.find({ type: 'Button' })).toBeUndefined()
  await widget.unmount()
})

test('with nothing to draw on, as in claude -p, no panel is opened', async ($, on) => {
  mock.clock(on, { now: NOW })
  const board = standUp(on, [])
  await start($)

  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  expect(board.opened).toBe(0)
  expect(board.statuses.at(-1)).toContain('▶ CRC-12')
})

test('a card picked in To do stays the session card until it moves', { options: { server: 'pandan' } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)

  await $.command.run(slash('CRC-12'))
  await $.tool.call({ tool: 'mcp__pandan__get_card', card_id: 'CRC-12' })
  await clock.advance(31 * 1000)
  await clock.settle()

  expect(board.statuses.at(-1)).toBe('○ CRC-12 Fix login redirect · 1/2 · to do ~1h')
  expect(board.toasts).toEqual([])

  // Moved to Doing, it is followed as any other.
  const ran = await $.command.run(slash('doing'))
  expect(ran.text).toBe('CRC-12 moved to Doing.')
  expect(board.statuses.at(-1)).toBe('▶ CRC-12 Fix login redirect · 1/2 · <1m')
})

test('the timer does not mistake the agent own move for the person', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })
  await $.prompt.submit(typed('go'))

  // The board has the card in Review, but the agent's call has not answered yet
  // when the timer re-reads it.
  board.answerLate = ms => clock.sleep(ms)
  board.lateMs = 40 * 1000
  const moving = $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'review' })
  await clock.advance(31 * 1000)
  expect(board.toasts).toEqual([])

  await clock.advance(10 * 1000)
  await moving
  expect(board.toasts).toEqual(['CRC-12 moved to Review'])

  await $.prompt.submit(typed('next?'))
  expect(board.contexts.at(-1)).toBeUndefined()
})

test('a board that cannot be read shows so, until it can', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  board.isDown = true
  await clock.advance(31 * 1000)
  expect(board.statuses.at(-1)).toContain('board unreachable')

  board.isDown = false
  await clock.advance(30 * 1000)
  expect(board.statuses.at(-1)).not.toContain('board unreachable')
})

test('a server still connecting is not reported as down', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  on('state.get', { plugin: 'engine', key: 'servers' }, () => ({
    value: { value: [{ name: 'pandan', scope: 'user', state: 'pending' }], version: 1 },
  }))
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  board.isDown = true
  await clock.advance(31 * 1000)
  expect(board.statuses.at(-1)).not.toContain('board unreachable')
})

test('a resumed session reads its card again once the servers have connected', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const board = standUp(on)
  await start($)
  await $.tool.call({ tool: 'mcp__pandan__move_card', card_id: 'CRC-12', column_key: 'doing' })

  // The person finishes it in the browser while the session is closed.
  board.column = 'done'
  const reads = board.calls.length
  await start($)
  expect(board.calls.length).toBe(reads)
  expect(board.statuses.at(-1)).toContain('▶ CRC-12')

  await clock.advance(3 * 1000)
  expect(board.statuses.at(-1)).toBeUndefined()
  expect(board.toasts).toContain('CRC-12 was moved to Done on the board')
})
