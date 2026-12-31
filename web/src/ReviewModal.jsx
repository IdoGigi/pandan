import { useEffect, useState } from 'react';
import { daysStill } from './age.js';

const plus = (set, id) => new Set(set).add(id);
const minus = (set, id) => new Set([...set].filter((x) => x !== id));

/**
 * The cards in Review, one at a time, longest waiting first. Approve sends a
 * card to Done and Back to work sends it to Next. `onMove` resolves to whether
 * the move was saved. `paused` is true while a card is open on top.
 */
export function ReviewModal({ cards, projects, paused, error, onMove, onOpenCard, onClose }) {
  // Kept here too, so a card just decided cannot flash back while the board reloads.
  const [decided, setDecided] = useState(() => new Set());
  const [skipped, setSkipped] = useState(() => new Set());
  const [last, setLast] = useState(null);
  // The card an undo brought back; it is shown first.
  const [returned, setReturned] = useState(null);

  const left = cards
    .filter((c) => !decided.has(c.id) && !skipped.has(c.id))
    .sort((a, b) => String(a.updated_at ?? '').localeCompare(String(b.updated_at ?? '')));
  const card = left.find((c) => c.id === returned) ?? left[0];
  const project = card && projects.find((p) => p.id === card.project_id);
  const days = card ? Math.floor(daysStill(card)) : NaN;

  async function decide(column) {
    if (!card) return;
    setDecided((s) => plus(s, card.id));
    setReturned(null);
    setLast({ card, column });
    if (await onMove(card, column)) return;
    // Not saved, so it is still waiting for an answer.
    setDecided((s) => minus(s, card.id));
    setLast(null);
  }

  function skip() {
    if (!card) return;
    setSkipped((s) => plus(s, card.id));
    setReturned(null);
  }

  function undo() {
    if (!last) return;
    setDecided((s) => minus(s, last.card.id));
    setReturned(last.card.id);
    setLast(null);
    onMove(last.card, 'review');
  }

  useEffect(() => {
    if (paused) return undefined;
    // By key position, so the keys work with a Hebrew layout too.
    const keys = {
      KeyA: () => decide('done'), KeyB: () => decide('next'), KeyS: skip, KeyU: undo, Escape: onClose,
    };
    const onKey = (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !keys[e.code || e.key]) return;
      e.preventDefault();
      keys[e.code || e.key]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal modal-wide review-mode" role="dialog" aria-modal="true" aria-label="Go through Review" onMouseDown={(e) => e.stopPropagation()}>
        <div className="review-top">
          <h2>Review</h2>
          <span className="review-left">{left.length} left</span>
        </div>

        {card ? (
          <div className="review-card" key={card.id}>
            <div className="review-meta">
              <span className="dot" style={{ background: project?.color }} />
              <span dir="auto">{project?.name}</span>
              {card.ref && <span className="card-no">{card.ref}</span>}
              {days >= 1 && <span>waiting {days} day{days === 1 ? '' : 's'}</span>}
              {card.last_actor_kind === 'agent' && <span>by {card.last_actor}</span>}
              {card.checks_total > 0 && <span>checklist {card.checks_done}/{card.checks_total}</span>}
            </div>
            <h3 dir="auto">{card.title}</h3>
            <p className="review-notes" dir="auto">{card.notes || 'No notes.'}</p>
            <button className="btn" onClick={() => onOpenCard(card.id)}>Open card</button>
          </div>
        ) : (
          <div className="center-note">
            {skipped.size > 0 ? `That is all, apart from ${skipped.size} you skipped.` : 'Nothing left to review.'}
          </div>
        )}

        {error && <div className="error">{error}</div>}

        <div className="modal-actions review-actions">
          {last && (
            <button className="btn btn-ghost" onClick={undo} title={`Put "${last.card.title}" back in Review`}>Undo <kbd>U</kbd></button>
          )}
          <span className="spacer" />
          {card ? (
            <>
              <button className="btn" onClick={skip} title="Leave it in Review and show the next one">Skip <kbd>S</kbd></button>
              <button className="btn" onClick={() => decide('next')} title="Move it to Next">Back to work <kbd>B</kbd></button>
              <button className="btn btn-primary" onClick={() => decide('done')} title="Move it to Done">Approve <kbd>A</kbd></button>
            </>
          ) : (
            <>
              {skipped.size > 0 && <button className="btn" onClick={() => setSkipped(new Set())}>Show the skipped ones</button>}
              <button className="btn btn-primary" onClick={onClose}>Close</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
