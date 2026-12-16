import { useEffect, useState } from 'react';
import { api } from './api.js';
import { CARD_COLORS } from './Card.jsx';
import { COLUMN_LABELS } from './Board.jsx';
import { Dialog } from './Dialog.jsx';
import { LabelEditor, SWATCH } from './LabelEditor.jsx';
import { Bot, Close } from './Icons.jsx';

/** "15 Dec, 10:06" in your own time; the server keeps UTC. */
const when = (at) => new Date(`${at.replace(' ', 'T')}Z`).toLocaleString(undefined, {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

/** One line of a card's history, in words. */
function step(e) {
  const col = (key) => COLUMN_LABELS[key] || key;
  if (e.kind === 'created') return e.to_column ? `Made in ${col(e.to_column)}` : 'Made';
  if (e.kind === 'moved') return e.from_column ? `${col(e.from_column)} → ${col(e.to_column)}` : `Moved to ${col(e.to_column)}`;
  if (e.kind === 'archived') return 'Archived';
  if (e.kind === 'restored') return e.to_column ? `Restored to ${col(e.to_column)}` : 'Restored';
  return e.kind;
}

/** Newest first, each step with who took it and when. */
function History({ events }) {
  if (!events?.length) return null;
  return (
    <div className="field">
      <label>History</label>
      <ol className="history">
        {[...events].reverse().map((e, i) => (
          <li key={i} className={e.to_column ? `to-${e.to_column}` : ''}>
            <span className="history-step">{step(e)}</span>
            <span className="history-meta">
              {e.actor && (
                <span className={e.actor_kind === 'agent' ? 'history-agent' : undefined}>
                  {e.actor_kind === 'agent' && <Bot size={11} />}
                  {e.actor === 'you' ? 'You' : e.actor}
                </span>
              )}
              <span title={e.estimated ? 'Filled in from older records, so the time is a guess' : undefined}>
                {e.estimated ? 'about ' : ''}{when(e.at)}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function CardModal({ cardId, projects, labels = {}, boardId, onClose, onSaved, onDeleted }) {
  const [card, setCard] = useState(null);
  const [checks, setChecks] = useState([]);
  const [newCheck, setNewCheck] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState('');
  const [events, setEvents] = useState(null);

  // The history is a nice-to-have: if it cannot be read, the editor works without it.
  useEffect(() => {
    let alive = true;
    api.cardHistory(cardId).then((list) => alive && setEvents(list)).catch(() => {});
    return () => { alive = false; };
  }, [cardId]);

  useEffect(() => {
    let alive = true;
    api.getCard(cardId)
      .then((data) => {
        if (!alive) return;
        setChecks(data.checklist || []);
        setCard(data);
      })
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [cardId]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (confirmArchive) setConfirmArchive(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, confirmArchive]);

  if (!card) {
    return (
      <div className="overlay" onMouseDown={onClose}>
        <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
          {error ? <div className="error">{error}</div> : <div className="center-note">Loading…</div>}
        </div>
      </div>
    );
  }

  const set = (patch) => setCard((c) => ({ ...c, ...patch }));
  const home = projects.find((p) => p.id === card.project_id);

  async function save() {
    try {
      await api.updateCard(card.id, {
        title: card.title,
        notes: card.notes,
        color: card.color,
        flagged: !!card.flagged,
        due_date: card.due_date || '',
        project_id: card.project_id,
        column_key: card.column_key,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e.message);
    }
  }

  async function addCheck() {
    const text = newCheck.trim();
    if (!text) return;
    setNewCheck('');
    const row = await api.addCheck(card.id, text);
    setChecks((list) => [...list, row]);
    onSaved();
  }

  async function toggleCheck(row) {
    const done = row.done ? 0 : 1;
    setChecks((list) => list.map((c) => (c.id === row.id ? { ...c, done } : c)));
    await api.updateCheck(row.id, { done });
    onSaved();
  }

  async function removeCheck(row) {
    setChecks((list) => list.filter((c) => c.id !== row.id));
    await api.deleteCheck(row.id);
    onSaved();
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2 className="card-head">
          <span className="dot" style={{ background: home?.color }} />
          <span className="crumb-project" dir="auto">{home?.name ?? 'Card'}</span>
          {card.ref && (
            <>
              <span className="crumb-sep">/</span>
              <span className="card-no big" title={card.legacy_ref ? `Old board ref: ${card.legacy_ref}` : undefined}>{card.ref}</span>
            </>
          )}
        </h2>

        <div className="field">
          <label className="sr-only" htmlFor="card-title">Title</label>
          <textarea dir="auto"
            id="card-title"
            className="textarea title-input"
            rows={1}
            value={card.title}
            autoFocus
            onChange={(e) => set({ title: e.target.value })}
          />
        </div>

        <div className="field">
          <label>Notes</label>
          <textarea dir="auto" className="textarea" value={card.notes} onChange={(e) => set({ notes: e.target.value })} />
        </div>

        <div style={{ display: 'flex', gap: 12 }}>
          <div className="field" style={{ flex: 1 }}>
            <label>Project</label>
            <select
              className="select"
              value={card.project_id}
              onChange={(e) => set({ project_id: Number(e.target.value) })}
            >
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Column</label>
            <select
              className="select"
              value={card.column_key}
              onChange={(e) => set({ column_key: e.target.value })}
            >
              {Object.entries(COLUMN_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label>
            Label
            <button
              className="btn btn-ghost label-edit"
              onClick={() => setNaming((v) => !v)}
            >
              {naming ? 'Done' : 'Rename labels'}
            </button>
          </label>

          {naming ? (
            <LabelEditor boardId={boardId} labels={labels} onSaved={onSaved} />
          ) : (
            <div className="swatches">
              {CARD_COLORS.map((c) => (
                <button
                  key={c}
                  className={`swatch${card.color === c ? ' on' : ''}`}
                  style={{ background: SWATCH[c] }}
                  title={labels[c] || c}
                  onClick={() => set({ color: c })}
                />
              ))}
              {labels[card.color] && <span className="label-name" dir="auto">{labels[card.color]}</span>}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: 1 }}>
            <label>Due date</label>
            <div className="repo-row">
              <input
                className="input"
                type="date"
                value={card.due_date || ''}
                onChange={(e) => set({ due_date: e.target.value })}
              />
              {card.due_date && (
                <button className="btn" onClick={() => set({ due_date: '' })}>Clear</button>
              )}
            </div>
          </div>
        </div>

        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={!!card.flagged}
              onChange={(e) => set({ flagged: e.target.checked ? 1 : 0 })}
              style={{ marginRight: 6 }}
            />
            Flag this card
          </label>
        </div>

        <div className="field">
          <label>Checklist {checks.length > 0 && `(${checks.filter((c) => c.done).length}/${checks.length})`}</label>
          <div className="checklist">
            {checks.map((row) => (
              <div key={row.id} className={`check-row${row.done ? ' done' : ''}`}>
                <input type="checkbox" checked={!!row.done} onChange={() => toggleCheck(row)} />
                <span className="txt" dir="auto">{row.text}</span>
                <button className="btn btn-ghost check-remove" onClick={() => removeCheck(row)} aria-label={`Remove "${row.text}"`} title="Remove"><Close size={12} /></button>
              </div>
            ))}
            <input dir="auto"
              className="input"
              value={newCheck}
              placeholder="Add an item, then Enter"
              onChange={(e) => setNewCheck(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCheck())}
            />
          </div>
        </div>

        <History events={events} />

        {card.last_actor && (
          <p className="dialog-msg provenance">
            Last changed by <b>{card.last_actor}</b>
            {card.last_actor_kind === 'agent' ? ' (an agent)' : ''}.
          </p>
        )}

        {error && <div className="error">{error}</div>}

        <div className="modal-actions">
          <button className="btn btn-danger" onClick={() => setConfirmArchive(true)}>
            Archive
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save}>Save</button>
        </div>
      </div>

      {confirmArchive && (
        <Dialog
          kind="confirm"
          title="Archive this card?"
          message={`"${card.title}" leaves the board. You can bring it back from the archive.`}
          confirmLabel="Archive"
          danger
          onCancel={() => setConfirmArchive(false)}
          onConfirm={async () => {
            setConfirmArchive(false);
            try {
              await api.archiveCard(card.id);
              onDeleted();
              onClose();
            } catch (e) {
              setError(e.message);
            }
          }}
        />
      )}
    </div>
  );
}
