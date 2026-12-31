/** How long a card has been still, and what the board makes of it. */
const DAY = 24 * 60 * 60 * 1000;

/** A card in Done leaves the board's view after this many days without a change. */
export const DONE_DAYS = 14;
/** A card in To do counts as old after this many. */
export const STALE_DAYS = 30;

/** Days since the card last changed. NaN for one made a moment ago, which has no date yet. */
export const daysStill = (card, now = Date.now()) =>
  (card.updated_at ? (now - Date.parse(`${card.updated_at.replace(' ', 'T')}Z`)) / DAY : NaN);

export const isOldDone = (card, now) => card.column_key === 'done' && daysStill(card, now) >= DONE_DAYS;

/** A flag or a due date says the card still matters, however long it has waited. */
export const isStale = (card, now) =>
  card.column_key === 'todo' && !card.flagged && !card.due_date && daysStill(card, now) >= STALE_DAYS;
