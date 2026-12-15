/** One checklist item on a card. */
export type PandanCheck = { id: number; text: string; isDone: boolean }

/** A card as the plugin keeps it, read from the Pandan MCP tools. */
export type PandanCard = {
  id: number
  /** What the board shows and a person says: "CRC-12". */
  ref: string
  /** The board ref it had before per-project refs ("MB-223"), or null. */
  legacyRef: string | null
  title: string
  /** todo, next, doing, waiting, review or done. */
  column: string
  projectId: number | null
  notes: string
  isFlagged: boolean
  /** YYYY-MM-DD, or null. */
  due: string | null
  /** Null when the answer it came from carried no checklist (move_card's does not). */
  checks: PandanCheck[] | null
  /** Milliseconds since the epoch, or null. */
  updatedAt: number | null
  isArchived: boolean
}

/** One line of a project's update log. */
export type PandanUpdate = { text: string; at: number | null }

/** The project a card sits in, read with get_project. */
export type PandanProject = {
  id: number
  name: string
  repoUrl: string | null
  /** Newest first, a few at most. */
  updates: PandanUpdate[]
  /** Open cards in the project, and how many are done. */
  open: number
  done: number
}

/** The card this session is working on. */
export type PandanCurrent = {
  /** The MCP server the card came from, as the tool name spells it. */
  server: string
  card: PandanCard
  /** When the card went into its column, in ms; an estimate when `isSinceGuessed`. */
  since: number
  isSinceGuessed: boolean
  project: PandanProject | null
  /** When the card was last read from the board, in ms. */
  checkedAt: number
  /** Why the last read failed, or null. */
  problem: string | null
}

/** A card this session moved, in the order it touched them. */
export type PandanTouched = { ref: string; title: string; column: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    pandan: {
      current: Shaped<PandanCurrent | null>
      touched: Shaped<PandanTouched[]>
      /** Something the agent should hear with the next prompt, or null. */
      note: string | null
      /** The card line the agent was last told, so it is told only when it changes. */
      told: string | null
      isBandHidden: boolean
    }
  }
}
