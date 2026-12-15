/**
 * Pandan in Claude Code: which card this session is working on.
 *
 * The plugin watches the agent's own calls to the Pandan MCP tools. A card the
 * agent moves to Doing becomes this session's card; moving it to Review or
 * Done ends it. Details are read with the same MCP connection the agent uses,
 * so there is no address or key to set up.
 *
 * It shows the card in four places: a status line entry, a row above the
 * prompt, a side panel, and one line beside the prompt for the agent.
 */
import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { PandanCard, PandanCheck, PandanCurrent, PandanProject } from '../types'
import {
  HELP,
  addTouched,
  columnName,
  dueText,
  facts,
  isCardTool,
  isLate,
  isMoveCall,
  isPandanServer,
  markOf,
  nextCheck,
  parseCommand,
  parseJson,
  pickCard,
  progress,
  promptLine,
  reread,
  sameCard,
  seeCard,
  span,
  splitToolName,
  statusText,
  textOf,
  toCard,
  toProject,
  toldKey,
  truncate,
} from './logic'

type Dollar = EngineInterface

// Change a tag when the shape of its value changes: a value an older version
// stored, which outlives a reload, then reads as absent instead of wrong.
const current = atom({ plugin: 'pandan', key: 'current' } as const, null, { shape: 'current-1' })
const touched = atom({ plugin: 'pandan', key: 'touched' } as const, [], { shape: 'touched-1' })
const note = atom({ plugin: 'pandan', key: 'note' } as const, null)
const told = atom({ plugin: 'pandan', key: 'told' } as const, null)
const isBandHidden = atom({ plugin: 'pandan', key: 'isBandHidden' } as const, false)

const PANE = 'pandan-card'
const PANE_TITLE = 'Pandan'
const COMMAND = 'pandan'

/** How long after a start the first re-read waits, for the MCP servers to connect. */
const STARTUP_READ_MS = 3000

/** The moves the panel offers, in board order. */
const MOVES = [
  { column: 'doing', label: '▶ Doing', hotkey: 'd' },
  { column: 'waiting', label: '⏸ Wait', hotkey: 'w' },
  { column: 'review', label: 'Review', hotkey: 'r' },
  { column: 'done', label: '✓ Done', hotkey: 'f' },
] as const

/** The plugin's settings (its `userConfig`), read again at every load. */
type Settings = {
  server: string
  refreshMs: number
  isPromptContextOn: boolean
  isPanelAutoOpen: boolean
  boardUrl: string
}

let settings: Settings = readSettings({})

/**
 * How many of the agent's Pandan calls are under way. The timer's re-read
 * waits for them: a card the agent is moving right now would otherwise read
 * as moved on the board by the person.
 */
let agentCalls = 0

function readSettings(options: PluginOptions): Settings {
  return {
    server: typeof options.server === 'string' ? options.server : '',
    refreshMs: Math.max(10, Number(options.refreshSeconds) || 30) * 1000,
    isPromptContextOn: options.promptContext !== false,
    isPanelAutoOpen: options.openPanel !== false,
    boardUrl: typeof options.boardUrl === 'string' ? options.boardUrl.trim() : '',
  }
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

/* ---------------- talking to the board ---------------- */

/** Calls a Pandan tool with the session's own MCP connection; throws its error. */
async function call($: Dollar, server: string, tool: string, args: Record<string, unknown>) {
  const result = await $.mcp.call(server, tool, args)
  const body = textOf(result)
  if (result.isError) {
    throw new Error(body.replace(/^Error:\s*/, '') || `${tool} failed`)
  }

  return parseJson(body)
}

/** Whether the server is still connecting, as it is for a moment after a start. */
async function isConnecting($: Dollar, server: string): Promise<boolean> {
  const { value: servers } = await $.state.get({ plugin: 'engine', key: 'servers' } as const)
  const match = (servers ?? []).find(s => isPandanServer(s.name, server))

  return match?.state === 'pending'
}

/** The connected Pandan server, by the plugin's setting or by its name. */
async function findServer($: Dollar): Promise<string | null> {
  const { value: servers } = await $.state.get({ plugin: 'engine', key: 'servers' } as const)
  const match = (servers ?? []).find(s => s.state === 'connected' && isPandanServer(s.name, settings.server))

  return match?.name ?? (settings.server.trim() || null)
}

async function readCard($: Dollar, server: string, cardId: string | number): Promise<PandanCard> {
  const card = toCard(await call($, server, 'get_card', { card_id: cardId }))
  if (card === null) {
    throw new Error('the board did not answer with a card')
  }

  return card
}

async function readProject($: Dollar, server: string, projectId: number | null): Promise<PandanProject | null> {
  if (projectId === null) {
    return null
  }
  try {
    return toProject(await call($, server, 'get_project', { project_id: projectId }))
  } catch {
    return null
  }
}

/* ---------------- this session's card ---------------- */

/** Writes the card, kept with the conversation so a resume brings it back. */
async function setCurrent($: Dollar, value: PandanCurrent | null) {
  await update($, current, () => value, { lasts: 'transcript' })
}

/** Changes the card only while it is still the one `cardId` names. */
async function patchCurrent($: Dollar, cardId: number, change: (value: PandanCurrent) => PandanCurrent | null) {
  await update($, current, latest => (latest !== null && latest.card.id === cardId ? change(latest) : latest), {
    lasts: 'transcript',
  })
}

async function showStatus($: Dollar) {
  $.ui.status(statusText(await read($, current), await $.clock.now()))
}

/**
 * Opens the panel where something draws it, and says whether it is on screen;
 * a `-p` run has nothing to draw on.
 */
async function openPanel($: Dollar): Promise<boolean> {
  if ((await $.session.surfaces()).length === 0) {
    return false
  }
  const opened = await $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => ({ isPlaced: false }))

  return opened.isPlaced
}

async function stopFollowing($: Dollar) {
  await setCurrent($, null)
  await showStatus($)
}

/** Fills in what a move's answer lacks: the checklist and the project. */
async function fillIn($: Dollar, value: PandanCurrent) {
  const { server, card } = value
  const [full, project] = await Promise.all([
    card.checks === null ? readCard($, server, card.ref).catch(() => null) : Promise.resolve(null),
    value.project === null || value.project.id !== card.projectId
      ? readProject($, server, card.projectId)
      : Promise.resolve(value.project),
  ])
  await patchCurrent($, card.id, latest => ({
    ...latest,
    card: full !== null && latest.card.checks === null ? { ...latest.card, checks: full.checks } : latest.card,
    project,
  }))
}

/**
 * Reads this session's card from the board again. The person may have ticked
 * its checklist or moved it in the browser; a card that left Doing and Waiting
 * there is no longer this session's, and the agent hears so.
 */
async function refresh($: Dollar, withProject = false, isTimer = false) {
  const value = await read($, current)
  if (value === null) {
    return
  }
  const now = await $.clock.now()
  try {
    const card = await readCard($, value.server, value.card.id)
    // The agent moved the card while it was read: its own call says what happened.
    const latest = await read($, current)
    const isStale = latest === null || latest.card.id !== value.card.id || latest.card.column !== value.card.column
    if (isStale || (isTimer && agentCalls > 0)) {
      return
    }
    const seen = reread(value, card, now)
    if (seen.current === null) {
      const column = card.isArchived ? 'archived' : card.column
      await patchCurrent($, value.card.id, () => null)
      await update($, touched, list => addTouched(list, { ref: card.ref, title: card.title, column, at: now }))
      await update($, note, () => seen.note)
      if (seen.toast !== null) {
        $.ui.toast(seen.toast)
      }
    } else {
      const known = seen.current.project
      const project =
        withProject || known === null || known.id !== card.projectId
          ? ((await readProject($, value.server, card.projectId)) ?? known)
          : known
      const fresh = { ...seen.current, project }
      await patchCurrent($, value.card.id, () => fresh)
    }
  } catch (err) {
    // A server still connecting is not a board that is down: the next read tells.
    if (!(await isConnecting($, value.server))) {
      const problem = messageOf(err)
      await patchCurrent($, value.card.id, latest => ({ ...latest, problem }))
    }
  }
  await showStatus($)
}

/** The timer's re-read, which waits while an agent call to Pandan is under way. */
async function tick($: Dollar) {
  if (agentCalls === 0) {
    await refresh($, false, true)
  }
}

/** Records what one of the agent's Pandan calls did to this session's card. */
async function afterCall($: Dollar, server: string, tool: string, args: Record<string, unknown>, answer: string) {
  const now = await $.clock.now()
  const previous = await read($, current)

  if (tool === 'archive_card') {
    if (previous !== null && sameCard(args.card_id, previous.card)) {
      const { ref, title } = previous.card
      await patchCurrent($, previous.card.id, () => null)
      await update($, touched, list => addTouched(list, { ref, title, column: 'archived', at: now }))
      $.ui.toast(`${ref} was archived`)
      await showStatus($)
    }

    return
  }

  if (tool === 'add_check' || tool === 'update_check') {
    // A checklist answer is the item, not the card: read the card again.
    if (previous !== null && (tool === 'update_check' || sameCard(args.card_id, previous.card))) {
      await refresh($)
    }

    return
  }

  if (tool === 'add_project_update' || tool === 'update_project') {
    if (previous !== null && previous.card.projectId === args.project_id) {
      const project = await readProject($, previous.server, previous.card.projectId)
      if (project !== null) {
        await patchCurrent($, previous.card.id, latest => ({ ...latest, project }))
      }
    }

    return
  }

  if (!isCardTool(tool)) {
    return
  }
  const card = toCard(parseJson(answer))
  if (card === null) {
    return
  }
  const change = seeCard(previous, card, { server, isMove: isMoveCall(tool, args), now })
  const row = change.touched
  if (row !== null) {
    await update($, touched, list => addTouched(list, row))
  }
  if (change.isChanged) {
    await setCurrent($, change.current)
    if (change.current !== null) {
      const isNew = previous === null || previous.card.id !== change.current.card.id
      if (isNew && settings.isPanelAutoOpen) {
        void openPanel($)
      }
      await fillIn($, change.current)
    }
  }
  if (change.toast !== null) {
    $.ui.toast(change.toast)
  }
  await showStatus($)
}

/**
 * Moves this session's card, for `/pandan done` and the panel's buttons.
 * Returns what to tell the person, and the agent's note.
 */
async function moveCurrent($: Dollar, column: string, how: string): Promise<{ text: string; note: string | null }> {
  const value = await read($, current)
  if (value === null) {
    return { text: 'This session has no card. Pick one with /pandan CRC-12.', note: null }
  }
  if (value.card.column === column) {
    return { text: `${value.card.ref} is already in ${columnName(column)}.`, note: null }
  }
  const now = await $.clock.now()
  let card: PandanCard | null
  try {
    card = toCard(await call($, value.server, 'move_card', { card_id: value.card.ref, column_key: column }))
  } catch (err) {
    return { text: `Could not move ${value.card.ref}: ${messageOf(err)}`, note: null }
  }
  if (card === null) {
    return { text: `Moved ${value.card.ref}, but the board's answer was not a card.`, note: null }
  }
  const change = seeCard(value, card, { server: value.server, isMove: true, now })
  const row = change.touched
  if (row !== null) {
    await update($, touched, list => addTouched(list, row))
  }
  await setCurrent($, change.current)
  await showStatus($)
  const stays = change.current !== null

  return {
    text: `${card.ref} moved to ${columnName(card.column)}.`,
    note:
      `Pandan: the person moved ${card.ref} "${card.title}" to ${columnName(card.column)} ${how}. ` +
      (stays ? "It is still this session's card." : 'This session has no current card now; do not move it again.'),
  }
}

/** The panel's move buttons: the agent hears of it with the next prompt. */
async function moveFromPanel($: Dollar, column: string) {
  const moved = await moveCurrent($, column, 'from the Pandan panel')
  if (moved.note !== null) {
    const line = moved.note
    await update($, note, () => line)
  }
  $.ui.toast(moved.text)
}

async function toggleCheck($: Dollar, check: PandanCheck) {
  const value = await read($, current)
  if (value === null) {
    return
  }
  try {
    await call($, value.server, 'update_check', { check_id: check.id, done: !check.isDone })
  } catch (err) {
    $.ui.toast(`Could not change the checklist: ${messageOf(err)}`)

    return
  }
  await refresh($)
}

/** `/pandan CRC-12`: make a card this session's, without moving it. */
async function pick($: Dollar, cardId: string) {
  const server = (await read($, current))?.server ?? (await findServer($))
  if (server === null) {
    return { text: 'No Pandan MCP server is connected. Run npm run connect in the Pandan folder.', isTextDisplayOnly: true as const }
  }
  let card: PandanCard
  try {
    card = await readCard($, server, cardId)
  } catch (err) {
    return { text: `Could not read ${cardId}: ${messageOf(err)}`, isTextDisplayOnly: true as const }
  }
  if (card.isArchived) {
    return { text: `${card.ref} is archived. Restore it on the board first.`, isTextDisplayOnly: true as const }
  }
  const picked = pickCard(card, server, await $.clock.now())
  await setCurrent($, picked)
  await fillIn($, picked)
  const value = (await read($, current)) ?? picked
  const key = toldKey(value)
  await update($, told, () => key)
  await showStatus($)
  if (settings.isPanelAutoOpen) {
    void openPanel($)
  }
  const hint =
    card.column === 'doing' || card.column === 'waiting'
      ? ''
      : ` It is in ${columnName(card.column)}; move it to Doing when work starts (/pandan doing).`

  return {
    text: `${card.ref} "${truncate(card.title, 60)}" is this session's card.${hint}`,
    context: [`The person picked this card with /pandan. ${promptLine(value)}`],
    isTextDisplayOnly: true as const,
  }
}

/* ---------------- hooks ---------------- */

export const register: Register = (on, options) => {
  settings = readSettings(options)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Show or move the Pandan card this session is working on',
      argumentHint: '[done|review|wait|doing|CRC-12|clear|refresh|band|help]',
    })
    const started = await next(e)

    // A resumed conversation brings its card back: show it, and read it again
    // once the MCP servers have had a moment to connect.
    if ((await read($, current)) !== null) {
      if (settings.isPanelAutoOpen) {
        void openPanel($)
      }
      $.clock.after(STARTUP_READ_MS, () => {
        void refresh($, true, true)
      })
    }
    await showStatus($)
    $.clock.every(settings.refreshMs, () => {
      void tick($)
    })

    return started
  })

  // Every MCP call passes here; only the Pandan server's are looked at, after
  // the tool has run, and nothing the agent sees is changed.
  on('tool.call', { tool: /^mcp__/ }, async ($, e, next) => {
    const parts = splitToolName(String(e.tool))
    if (parts === null || !isPandanServer(parts.server, settings.server)) {
      return next(e)
    }
    agentCalls += 1
    try {
      const ran = await next(e)
      if (ran.deny !== undefined || ran.isError === true) {
        return ran
      }
      try {
        const answer = ran.text ?? textOf(ran.result as { content?: readonly unknown[] })
        await afterCall($, parts.server, parts.name, e as unknown as Record<string, unknown>, answer)
      } catch (err) {
        $.ui.log(`pandan: could not follow ${parts.name}: ${messageOf(err)}`)
      }

      return ran
    } finally {
      agentCalls -= 1
    }
  }).catch(($, e, next) => next(e))

  // One line beside the prompt, only when the card changed since the agent
  // was last told, and whatever the person did on the board meanwhile.
  on('prompt.submit', async ($, e, next) => {
    if (!settings.isPromptContextOn || e.command !== undefined || e.isMeta === true) {
      return next(e)
    }
    const value = await read($, current)
    const pending = await read($, note)
    const key = toldKey(value)
    const lines: string[] = []
    if (pending !== null) {
      lines.push(pending)
    }
    if (value !== null && key !== (await read($, told))) {
      lines.push(promptLine(value))
    }
    if (lines.length === 0) {
      return next(e)
    }
    const ran = await next({ ...e, context: [...(e.context ?? []), lines.join('\n')] })
    if (ran.drop === undefined) {
      await update($, note, () => null)
      await update($, told, () => key)
    }

    return ran
  }).catch(($, e, next) => next(e))

  // A compaction may drop the line the agent was told: tell it again.
  on('session.compact', async ($, e, next) => {
    const ran = await next(e)
    await update($, told, () => null)

    return ran
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'pandan' }, async ($, e) => {
    const command = parseCommand(e.args)

    switch (command.kind) {
      case 'show': {
        const isOnScreen = await openPanel($)
        const summary = statusText(await read($, current), await $.clock.now()) ?? 'This session has no card yet.'

        return { text: isOnScreen ? `Pandan panel open. ${summary}` : summary, isTextDisplayOnly: true }
      }
      case 'move': {
        const moved = await moveCurrent($, command.column, 'with /pandan')

        return moved.note === null
          ? { text: moved.text, isTextDisplayOnly: true }
          : { text: moved.text, context: [moved.note], isTextDisplayOnly: true }
      }
      case 'set':
        return pick($, command.cardId)
      case 'clear': {
        const value = await read($, current)
        if (value === null) {
          return { text: 'This session has no card.', isTextDisplayOnly: true }
        }
        await stopFollowing($)

        return {
          text: `Stopped following ${value.card.ref}. The board is unchanged.`,
          context: [`Pandan: the person asked to stop following ${value.card.ref}; it is no longer this session's card.`],
          isTextDisplayOnly: true,
        }
      }
      case 'refresh': {
        await refresh($, true)
        const value = await read($, current)
        const summary = statusText(value, await $.clock.now()) ?? 'This session has no card.'

        return { text: value?.problem ? `${summary}\n${value.problem}` : summary, isTextDisplayOnly: true }
      }
      case 'band': {
        const isHidden = await update($, isBandHidden, hidden => !hidden)

        return {
          text: isHidden ? 'The row above the prompt is hidden.' : 'The row above the prompt is back.',
          isTextDisplayOnly: true,
        }
      }
      case 'help':
        return { text: HELP, isTextDisplayOnly: true }
      default:
        return { text: `Unknown: "${command.words}".\n${HELP}`, isTextDisplayOnly: true }
    }
  })

  /* ---------------- the row above the prompt ---------------- */

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }
    const value = await read($, current)
    if (value === null || (await read($, isBandHidden))) {
      return next(e)
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    const { card } = value
    const isWaiting = card.column === 'waiting'
    const isDoing = card.column === 'doing'
    const check = nextCheck(card)
    const counted = progress(card)
    const room = Math.max(20, e.props.bodyColumns - 24)
    const title = truncate(card.title, Math.min(48, Math.floor(room * 0.6)))

    return (
      <Box flexDirection="row">
        <Text color={isDoing ? 'suggestion' : isWaiting ? 'warning' : 'subtle'} bold>
          {markOf(card.column)} {card.ref}
        </Text>
        <Text> {title}</Text>
        {check !== null && (
          <Text dimColor>
            {' '}· next: {truncate(check.text, Math.max(12, room - title.length - 12))}
            {counted !== null ? ` (${counted.done}/${counted.total})` : ''}
          </Text>
        )}
        {isLate(card.due, now) && <Text color="error"> · overdue</Text>}
        {card.isFlagged && <Text color="error"> ⚑</Text>}
        <Text> </Text>
        <Button key="open" label="Card" onPress={() => void openPanel($)} />
        <Button key="hide" label="Hide" onPress={() => update($, isBandHidden, () => true)} />
      </Box>
    )
  })

  /* ---------------- the panel ---------------- */

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const value = await read($, current)
    const list = await read($, touched)
    const now = await $.clock.now()
    const width = Math.max(24, e.props.bodyColumns)

    if (e.props.placement === 'widget') {
      return value === null ? (
        <Text dimColor>No card</Text>
      ) : (
        <Box flexDirection="column">
          <Text bold>
            {markOf(value.card.column)} {value.card.ref}
          </Text>
          <Text maxLines={2}>{value.card.title}</Text>
          <Text dimColor>{facts(value, now).join(' · ')}</Text>
        </Box>
      )
    }

    const recent = [...list].reverse().slice(0, 6)
    const session = recent.length > 0 && (
      <Box flexDirection="column" marginTop={1}>
        <Text bold>This session</Text>
        {recent.map(row => (
          <Text dimColor={row.ref !== value?.card.ref}>
            {row.ref} {truncate(row.title, width - row.ref.length - 22)} → {columnName(row.column)}{' '}
            <Text dimColor>{span(now - row.at)} ago</Text>
          </Text>
        ))}
      </Box>
    )

    if (value === null) {
      return (
        <Box flexDirection="column">
          <Text bold>No card for this session yet</Text>
          <Text dimColor>When the agent moves a card to Doing it shows here.</Text>
          <Text dimColor>Or pick one: /pandan CRC-12</Text>
          {session}
        </Box>
      )
    }

    const { card, project } = value
    const counted = progress(card)
    const due = dueText(card.due, now)
    const where = [
      project?.name,
      `${columnName(card.column)} for ${value.isSinceGuessed ? '~' : ''}${span(now - value.since)}`,
    ].filter(Boolean)

    return (
      <Box flexDirection="column">
        <Text>
          <Text color={card.column === 'doing' ? 'suggestion' : card.column === 'waiting' ? 'warning' : 'subtle'} bold>
            {card.ref}
          </Text>{' '}
          <Text bold>{card.title}</Text>
        </Text>
        <Text dimColor>{where.join(' · ')}</Text>
        {(card.isFlagged || due !== null) && (
          <Text color={card.isFlagged || isLate(card.due, now) ? 'error' : 'warning'}>
            {[card.isFlagged ? '⚑ flagged' : null, due].filter(Boolean).join(' · ')}
          </Text>
        )}
        {value.problem !== null && <Text color="error">Board unreachable: {truncate(value.problem, width)}</Text>}

        <Box flexDirection="row" marginTop={1}>
          {MOVES.filter(move => move.column !== card.column).map(move => (
            <Button
              key={`move-${move.column}`}
              label={move.label}
              hotkey={move.hotkey}
              onPress={() => moveFromPanel($, move.column)}
            />
          ))}
        </Box>

        {card.checks !== null && card.checks.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Checklist {counted !== null ? `${counted.done}/${counted.total}` : ''}</Text>
            {card.checks.map(check => (
              <Button key={`check-${check.id}`} plain onPress={() => toggleCheck($, check)}>
                {check.isDone ? '[x]' : '[ ]'} <Text dimColor={check.isDone}>{truncate(check.text, width - 6)}</Text>
              </Button>
            ))}
          </Box>
        )}

        {card.notes.trim() !== '' && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Notes</Text>
            <Text maxLines={8}>{card.notes}</Text>
          </Box>
        )}

        {project !== null && project.updates.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>
              {project.name} log{' '}
              <Text dimColor>
                · {project.open} open, {project.done} done
              </Text>
            </Text>
            {project.updates.map(entry => (
              <Text dimColor>
                {entry.at !== null ? `${span(now - entry.at)} ago  ` : ''}
                {truncate(entry.text, width - 10)}
              </Text>
            ))}
          </Box>
        )}

        {session}

        <Box flexDirection="row" marginTop={1}>
          <Button key="refresh" label="Refresh" onPress={() => refresh($, true)} />
          <Button key="clear" label="Stop following" onPress={() => stopFollowing($)} />
          {settings.boardUrl !== '' && <Text dimColor> {settings.boardUrl}</Text>}
        </Box>
        <Text dimColor>Read {span(now - value.checkedAt)} ago</Text>
      </Box>
    )
  })
}
