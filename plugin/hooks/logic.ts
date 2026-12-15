/**
 * The plugin's pure parts: reading what the Pandan MCP tools answer, deciding
 * which card is this session's, and the words the surfaces show. Nothing here
 * touches `$`, so all of it can be tested on its own.
 */
import type {
  PandanCard,
  PandanCheck,
  PandanCurrent,
  PandanProject,
  PandanTouched,
  PandanUpdate,
} from '../types'

export const COLUMN_NAMES: Readonly<Record<string, string>> = {
  todo: 'To do',
  next: 'Next',
  doing: 'Doing',
  waiting: 'Waiting',
  review: 'Review',
  done: 'Done',
}

export const columnName = (key: string): string => COLUMN_NAMES[key] ?? key

/** Doing and Waiting: the columns a session's card stays in by itself. */
export const isActive = (column: string) => column === 'doing' || column === 'waiting'

/** ▶ in Doing, ⏸ in Waiting, ○ for a card picked in any other column. */
export const markOf = (column: string) => (column === 'doing' ? '▶' : column === 'waiting' ? '⏸' : '○')

/** The Pandan tools whose answer is a card. */
const CARD_TOOLS = new Set(['create_card', 'update_card', 'move_card', 'get_card', 'restore_card'])

/** The tools that change which column a card is in. */
const MOVE_TOOLS = new Set(['create_card', 'move_card', 'restore_card'])

/* ---------------- tool and server names ---------------- */

/**
 * `mcp__claude_ai_Pandan__move_card` → `{ server: 'claude_ai_Pandan', name: 'move_card' }`.
 * A tool name never holds two underscores in a row, so the last `__` splits it.
 */
export function splitToolName(tool: string): { server: string; name: string } | null {
  const [, server, name] = /^mcp__(.+)__([a-z]+(?:_[a-z]+)*)$/.exec(tool) ?? []

  return server !== undefined && name !== undefined ? { server, name } : null
}

/** "claude.ai Pandan", "claude_ai_Pandan" and "claude-ai-pandan" are one server. */
const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Whether an MCP server is the Pandan board: the one named in the plugin's
 * settings, or else any whose name says pandan.
 */
export function isPandanServer(server: string, configured: string): boolean {
  return configured.trim() !== ''
    ? squash(server) === squash(configured)
    : /pandan/i.test(server)
}

export const isCardTool = (name: string) => CARD_TOOLS.has(name)

/** Whether a call moved a card between columns (or made one). */
export function isMoveCall(name: string, args: Record<string, unknown>): boolean {
  return MOVE_TOOLS.has(name) || (name === 'update_card' && args.column_key !== undefined)
}

/* ---------------- reading answers ---------------- */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The text blocks of an MCP result, joined. */
export function textOf(result: { content?: readonly unknown[] } | null | undefined): string {
  return (result?.content ?? [])
    .map(block => (isRecord(block) && block.type === 'text' ? text(block.text) : ''))
    .join('')
}

/** Parses a tool's text answer; undefined when it is not JSON. */
export function parseJson(raw: string | undefined): unknown {
  if (!raw) {
    return undefined
  }
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** SQLite's `datetime('now')` is UTC without a zone: "2026-12-15 08:25:00". */
export function parseSqlTime(value: unknown): number | null {
  if (typeof value !== 'string' || value === '') {
    return null
  }
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(iso)

  return Number.isFinite(ms) ? ms : null
}

function toCheck(raw: unknown): PandanCheck[] {
  if (!isRecord(raw) || typeof raw.id !== 'number') {
    return []
  }

  return [{ id: raw.id, text: text(raw.text), isDone: raw.done === 1 || raw.done === true }]
}

/** A card from a tool's answer, or null when the answer is not a card. */
export function toCard(raw: unknown): PandanCard | null {
  if (!isRecord(raw)) {
    return null
  }
  const { id, title, column_key: column } = raw
  if (typeof id !== 'number' || typeof title !== 'string' || typeof column !== 'string') {
    return null
  }

  return {
    id,
    ref: typeof raw.ref === 'string' && raw.ref !== '' ? raw.ref : `#${id}`,
    legacyRef: typeof raw.legacy_ref === 'string' && raw.legacy_ref !== '' ? raw.legacy_ref : null,
    title,
    column,
    projectId: typeof raw.project_id === 'number' ? raw.project_id : null,
    notes: text(raw.notes),
    isFlagged: raw.flagged === 1 || raw.flagged === true,
    due: typeof raw.due_date === 'string' && raw.due_date !== '' ? raw.due_date : null,
    checks: Array.isArray(raw.checklist) ? raw.checklist.flatMap(toCheck) : null,
    updatedAt: parseSqlTime(raw.updated_at),
    isArchived: raw.archived_at !== undefined && raw.archived_at !== null,
  }
}

/** A project from get_project's answer, or null. */
export function toProject(raw: unknown): PandanProject | null {
  if (!isRecord(raw) || typeof raw.id !== 'number' || typeof raw.name !== 'string') {
    return null
  }
  const updates: PandanUpdate[] = (Array.isArray(raw.updates) ? raw.updates : [])
    .filter(isRecord)
    .slice(0, 3)
    .map(u => ({ text: text(u.text), at: parseSqlTime(u.created_at) }))
  const stats = isRecord(raw.stats) ? raw.stats : {}
  const byColumn = isRecord(stats.by_column) ? stats.by_column : {}

  return {
    id: raw.id,
    name: raw.name,
    repoUrl: typeof raw.repo_url === 'string' && raw.repo_url !== '' ? raw.repo_url : null,
    updates,
    open: typeof stats.open === 'number' ? stats.open : 0,
    done: typeof byColumn.done === 'number' ? byColumn.done : 0,
  }
}

/* ---------------- which card is this session's ---------------- */

/**
 * Whether a `card_id` as an agent passes it ("CRC-12", "crc-12", "#52", 52,
 * or an old board ref) names this card.
 */
export function sameCard(cardId: unknown, card: PandanCard): boolean {
  if (typeof cardId === 'number') {
    return cardId === card.id
  }
  if (typeof cardId !== 'string') {
    return false
  }
  const id = cardId.trim()
  if (/^#?\d+$/.test(id)) {
    return Number(id.replace('#', '')) === card.id
  }
  const upper = id.toUpperCase()

  return upper === card.ref.toUpperCase() || upper === card.legacyRef?.toUpperCase()
}

/** A fresh read laid over what was known: move_card's answer has no checklist. */
export function mergeCard(known: PandanCard, fresh: PandanCard): PandanCard {
  return fresh.checks === null ? { ...fresh, checks: known.checks } : fresh
}

/** What one card seen in a tool's answer does to this session's card. */
export type Change = {
  current: PandanCurrent | null
  /** False when nothing about this session's card changed. */
  isChanged: boolean
  /** A row for the session's list of cards it moved, or null. */
  touched: PandanTouched | null
  /** One line for the person, or null. */
  toast: string | null
}

const touch = (card: PandanCard, now: number, column = card.column): PandanTouched => ({
  ref: card.ref,
  title: card.title,
  column,
  at: now,
})

/**
 * Decides the session's card after the agent's call returned a card.
 *
 * - Moved to Doing (or made there): it becomes this session's card.
 * - This session's card moved to Waiting: it stays, held up.
 * - This session's card moved anywhere else, or archived: there is none.
 *   (One the person picked in another column stays until it moves.)
 * - Reads only refresh this session's card; they never claim another.
 */
export function seeCard(
  previous: PandanCurrent | null,
  card: PandanCard,
  options: { server: string; isMove: boolean; now: number },
): Change {
  const { server, isMove, now } = options
  const isMine = previous !== null && previous.card.id === card.id
  const touched = isMove ? touch(card, now) : null
  const unchanged: Change = { current: previous, isChanged: false, touched, toast: null }

  if (card.isArchived) {
    return isMine
      ? { current: null, isChanged: true, touched: touch(card, now, 'archived'), toast: `${card.ref} was archived` }
      : unchanged
  }

  if (isMine) {
    const merged = mergeCard(previous.card, card)
    const hasMoved = merged.column !== previous.card.column
    // A card picked in another column stays while it stays there.
    if (isActive(merged.column) || !hasMoved) {
      return {
        current: {
          ...previous,
          server,
          card: merged,
          since: hasMoved ? now : previous.since,
          isSinceGuessed: hasMoved ? false : previous.isSinceGuessed,
          checkedAt: now,
          problem: null,
        },
        isChanged: true,
        touched,
        toast: null,
      }
    }

    return {
      current: null,
      isChanged: true,
      touched,
      toast: `${card.ref} moved to ${columnName(card.column)}`,
    }
  }

  if (isMove && card.column === 'doing') {
    return {
      current: {
        server,
        card,
        since: now,
        isSinceGuessed: false,
        project: previous?.card.projectId === card.projectId ? previous.project : null,
        checkedAt: now,
        problem: null,
      },
      isChanged: true,
      touched,
      toast: null,
    }
  }

  return unchanged
}

/**
 * A card the person picked with `/pandan set`: its time in the column is a
 * guess from its last change, since the plugin did not see it move.
 */
export function pickCard(card: PandanCard, server: string, now: number): PandanCurrent {
  return {
    server,
    card,
    since: card.updatedAt ?? now,
    isSinceGuessed: true,
    project: null,
    checkedAt: now,
    problem: null,
  }
}

/**
 * What a re-read of this session's card from the board means: the person may
 * have moved it in the browser. Moved out of Doing and Waiting, or archived,
 * it leaves the session, and the agent gets a note. A card the person picked
 * in another column stays while it stays there.
 */
export function reread(
  previous: PandanCurrent,
  card: PandanCard,
  now: number,
): { current: PandanCurrent | null; note: string | null; toast: string | null } {
  const merged = mergeCard(previous.card, card)
  const hasMoved = merged.column !== previous.card.column
  if (merged.isArchived || (hasMoved && !isActive(merged.column))) {
    const where = merged.isArchived ? 'archived' : `moved to ${columnName(merged.column)}`

    return {
      current: null,
      note:
        `Pandan: ${merged.ref} "${merged.title}" was ${where} on the board, not by you. ` +
        'This session has no current card now; do not move it back unless asked.',
      toast: `${merged.ref} was ${where} on the board`,
    }
  }

  return {
    current: {
      ...previous,
      card: merged,
      since: hasMoved ? now : previous.since,
      isSinceGuessed: hasMoved ? false : previous.isSinceGuessed,
      checkedAt: now,
      problem: null,
    },
    note: null,
    toast: null,
  }
}

/** Keeps the session's list short, one row per card, newest last. */
export function addTouched(list: readonly PandanTouched[], row: PandanTouched): PandanTouched[] {
  return [...list.filter(one => one.ref !== row.ref), row].slice(-12)
}

/* ---------------- words ---------------- */

export function truncate(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim()

  return flat.length <= max ? flat : `${flat.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}

/** A compact length of time: "<1m", "12m", "3h", "2d". */
export function span(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60000)
  if (minutes < 1) {
    return '<1m'
  }
  if (minutes < 60) {
    return `${minutes}m`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours}h`
  }

  return `${Math.floor(hours / 24)}d`
}

/** The local date of a moment, as YYYY-MM-DD. */
export function dayOf(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "overdue", "due today", "due 18 Dec", or null without a due date. */
export function dueText(due: string | null, now: number): string | null {
  if (due === null || !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    return null
  }
  const today = dayOf(now)
  if (due < today) {
    return 'overdue'
  }
  if (due === today) {
    return 'due today'
  }
  const [, month = 1, day = 1] = due.split('-').map(Number)

  return `due ${day} ${MONTHS[month - 1] ?? ''}`.trim()
}

export function isLate(due: string | null, now: number): boolean {
  return due !== null && due < dayOf(now)
}

/** Checklist progress, or null when the card has none (or it is unknown). */
export function progress(card: PandanCard): { done: number; total: number } | null {
  if (card.checks === null || card.checks.length === 0) {
    return null
  }

  return { done: card.checks.filter(c => c.isDone).length, total: card.checks.length }
}

/** The first unticked checklist item, or null. */
export function nextCheck(card: PandanCard): PandanCheck | null {
  return card.checks?.find(c => !c.isDone) ?? null
}

/** The short facts after a card's title: checklist, time, flag, due date. */
export function facts(current: PandanCurrent, now: number): string[] {
  const { card } = current
  const parts: string[] = []
  const counted = progress(card)
  if (counted !== null) {
    parts.push(`${counted.done}/${counted.total}`)
  }
  const time = `${current.isSinceGuessed ? '~' : ''}${span(now - current.since)}`
  parts.push(card.column === 'doing' ? time : `${columnName(card.column).toLowerCase()} ${time}`)
  if (card.isFlagged) {
    parts.push('⚑')
  }
  const due = dueText(card.due, now)
  if (due !== null) {
    parts.push(due)
  }
  if (current.problem !== null) {
    parts.push('board unreachable')
  }

  return parts
}

/** The status line entry: "▶ CRC-12 Fix login redirect · 2/5 · 3h". */
export function statusText(current: PandanCurrent | null, now: number): string | undefined {
  if (current === null) {
    return undefined
  }
  return [`${markOf(current.card.column)} ${current.card.ref} ${truncate(current.card.title, 48)}`, ...facts(current, now)].join(' · ')
}

/** The one line the agent reads beside a prompt while the session has a card. */
export function promptLine(current: PandanCurrent): string {
  const { card } = current
  const where = [
    current.project ? `project ${current.project.name}` : null,
    `in ${columnName(card.column)}`,
    progress(card) ? `checklist ${progress(card)?.done}/${progress(card)?.total}` : null,
  ].filter(Boolean)

  return (
    `Pandan: this session's card is ${card.ref} "${card.title}" (${where.join(', ')}). ` +
    'Work on this task belongs to that card: move it as the work changes state, and do not open a second card for it.'
  )
}

/** What makes the agent's line differ, so it is told again only on a change. */
export function toldKey(current: PandanCurrent | null): string | null {
  if (current === null) {
    return null
  }
  const counted = progress(current.card)

  return `${current.card.id}:${current.card.column}:${counted?.done ?? ''}/${counted?.total ?? ''}`
}

/* ---------------- the slash command ---------------- */

export type Command =
  | { kind: 'show' }
  | { kind: 'move'; column: string }
  | { kind: 'set'; cardId: string }
  | { kind: 'clear' }
  | { kind: 'refresh' }
  | { kind: 'band' }
  | { kind: 'help' }
  | { kind: 'unknown'; words: string }

const MOVE_WORDS: Readonly<Record<string, string>> = {
  doing: 'doing',
  start: 'doing',
  resume: 'doing',
  wait: 'waiting',
  waiting: 'waiting',
  hold: 'waiting',
  review: 'review',
  done: 'done',
  finish: 'done',
  next: 'next',
  todo: 'todo',
}

const CARD_ID = /^(#?\d+|[A-Za-z][A-Za-z0-9]{1,5}-\d+)$/

/** `/pandan` arguments: "", "done", "wait", "set CRC-12", "CRC-12", "clear"… */
export function parseCommand(args: string): Command {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const [first = '', second] = words
  const verb = first.toLowerCase()

  if (verb === '' || verb === 'show' || verb === 'open') {
    return { kind: 'show' }
  }
  if (verb === 'help' || verb === '?') {
    return { kind: 'help' }
  }
  if (words.length === 1 && MOVE_WORDS[verb] !== undefined) {
    return { kind: 'move', column: MOVE_WORDS[verb] }
  }
  if ((verb === 'set' || verb === 'use') && second !== undefined && CARD_ID.test(second)) {
    return { kind: 'set', cardId: second.toUpperCase() }
  }
  if (words.length === 1 && CARD_ID.test(first)) {
    return { kind: 'set', cardId: first.toUpperCase() }
  }
  if (verb === 'clear' || verb === 'forget') {
    return { kind: 'clear' }
  }
  if (verb === 'refresh' || verb === 'sync') {
    return { kind: 'refresh' }
  }
  if (verb === 'band') {
    return { kind: 'band' }
  }

  return { kind: 'unknown', words: args.trim() }
}

export const HELP = [
  '/pandan            open the card panel',
  '/pandan done       move this session\'s card to Done (also: review, wait, doing)',
  '/pandan CRC-12     make CRC-12 this session\'s card',
  '/pandan clear      forget this session\'s card (the board is not touched)',
  '/pandan refresh    read the card from the board again',
  '/pandan band       show or hide the row above the prompt',
].join('\n')
