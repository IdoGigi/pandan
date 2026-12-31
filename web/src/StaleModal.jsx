import { useEffect, useState } from 'react';
import { daysStill, STALE_DAYS } from './age.js';

/**
 * The old cards in To do, by project, to archive several at once. Nothing is
 * ticked to begin with. `onArchive` resolves to whether it was saved.
 */
export function StaleModal({ cards, projects, error, onArchive, onClose }) {
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  // A card that changed meanwhile has left the list, so it is not archived either.
  const chosen = cards.filter((c) => picked.has(c.id)).map((c) => c.id);
  const all = cards.length > 0 && chosen.length === cards.length;

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggle = (id) => setPicked((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  async function archive() {
    setBusy(true);
    const saved = await onArchive(chosen);
    setBusy(false);
    if (saved) onClose();
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal modal-wide archive stale-mode" role="dialog" aria-modal="true" aria-label="Old cards in To do" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Old cards in To do</h2>
        <p className="dialog-msg">
          No change for {STALE_DAYS} days or more. Tick the ones you no longer need. You can bring a card
          back from the archive. Cards with a flag or a due date are not listed.
        </p>

        <div className="stale-list">
          {projects.map((project) => {
            const own = cards.filter((c) => c.project_id === project.id);
            return own.length > 0 && (
              <section key={project.id}>
                <h3 dir="auto">{project.name}</h3>
                {own.map((card) => (
                  <label key={card.id} className="stale-row">
                    <input type="checkbox" checked={picked.has(card.id)} onChange={() => toggle(card.id)} />
                    <span className="stale-title" dir="auto" title={card.notes || card.title}>{card.title}</span>
                    <span className="token-when">{card.ref} · {Math.floor(daysStill(card))} days</span>
                  </label>
                ))}
              </section>
            );
          })}
        </div>

        {error && <div className="error">{error}</div>}

        <div className="modal-actions">
          <button className="btn" onClick={() => setPicked(all ? new Set() : new Set(cards.map((c) => c.id)))}>
            {all ? 'Untick all' : 'Tick all'}
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={chosen.length === 0 || busy} onClick={archive}>
            Archive {chosen.length} card{chosen.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
