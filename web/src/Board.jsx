import { useRef, useState } from 'react';
import { List } from './List.jsx';
import { Chevron, Grip } from './Icons.jsx';

export const COLUMN_LABELS = {
  todo: 'To do', next: 'Next', doing: 'Doing', waiting: 'Waiting', review: 'Review', done: 'Done',
};
const COLS = ['todo', 'next', 'doing', 'waiting', 'review', 'done'];

/** One column heading: its dot, its name and how many cards it holds. */
function ColHead({ col, count, className = '', style }) {
  return (
    <div className={`cell head-col ${className}`} style={style}>
      <span className={`col-dot ${col}`} />
      <span className="col-name">{COLUMN_LABELS[col]}</span>
      <span className="col-count" title={`${count} card${count === 1 ? '' : 's'} in ${COLUMN_LABELS[col]}`}>{count}</span>
    </div>
  );
}

/** Header: "To do", "Review" and "Done" stand alone; "Next", "Doing" and "Waiting" sit under "In progress". */
function Header({ counts }) {
  const n = (col) => counts.get(col) || 0;
  return (
    <>
      <div className="cell head-blank" style={{ gridColumn: 1, gridRow: '1 / 3' }} />
      <ColHead col="todo" count={n('todo')} style={{ gridColumn: 2, gridRow: '1 / 3' }} />
      <div className="cell head-group" style={{ gridColumn: '3 / 6', gridRow: 1 }}>In progress</div>
      <ColHead col="review" count={n('review')} className="review-head" style={{ gridColumn: 6, gridRow: '1 / 3' }} />
      <ColHead col="done" count={n('done')} className="last-col" style={{ gridColumn: 7, gridRow: '1 / 3' }} />
      <ColHead col="next" count={n('next')} style={{ gridColumn: 3, gridRow: 2 }} />
      <ColHead col="doing" count={n('doing')} style={{ gridColumn: 4, gridRow: 2 }} />
      <ColHead col="waiting" count={n('waiting')} style={{ gridColumn: 5, gridRow: 2 }} />
    </>
  );
}

export function Board({
  projects, cards, compact, rowCap, collapsed,
  onToggleRow, onReorderProjects, onOpenCard, onCardMenu, onOpenProject, onAddCard, onDropCard,
}) {
  const drag = useRef(null);
  const rowDrag = useRef(null);
  const [overRow, setOverRow] = useState(null);
  // A phone has room for one column; the tabs above the board pick which.
  const [phoneCol, setPhoneCol] = useState('doing');

  const byCell = new Map();
  const counts = new Map();
  const perColumn = new Map();
  const shown = new Set(projects.map((p) => p.id));
  for (const card of cards) {
    const key = `${card.project_id}:${card.column_key}`;
    if (!byCell.has(key)) byCell.set(key, []);
    byCell.get(key).push(card);
    counts.set(card.project_id, (counts.get(card.project_id) || 0) + 1);
    if (shown.has(card.project_id)) perColumn.set(card.column_key, (perColumn.get(card.column_key) || 0) + 1);
  }

  return (
    <>
    <div className="seg col-tabs" role="tablist" aria-label="Column">
      {COLS.map((col) => (
        <button
          key={col}
          role="tab"
          aria-selected={col === phoneCol}
          className={col === phoneCol ? 'on' : ''}
          onClick={() => setPhoneCol(col)}
        >
          {COLUMN_LABELS[col]}
        </button>
      ))}
    </div>
    <div className={`board${compact ? ' compact' : ''}`} style={{ '--row-cap': `${rowCap}px` }}>
      <Header counts={perColumn} />

      {projects.map((project, r) => {
        const row = r + 3;
        const total = counts.get(project.id) || 0;
        const isShut = collapsed.has(project.id);

        return (
          <div key={project.id} style={{ display: 'contents' }}>
            <div
              className={`cell row-label${overRow === project.id ? ' row-over' : ''}`}
              style={{ gridColumn: 1, gridRow: row }}
              onDragOver={(e) => {
                // Only react to a row being dragged, never a card.
                if (rowDrag.current === null) return;
                e.preventDefault();
                setOverRow(project.id);
              }}
              onDragLeave={() => setOverRow((id) => (id === project.id ? null : id))}
              onDrop={(e) => {
                if (rowDrag.current === null) return;
                e.preventDefault();
                onReorderProjects(rowDrag.current, project.id);
                rowDrag.current = null;
                setOverRow(null);
              }}
            >
              <div className="row-top">
                <span
                  className="row-grip"
                  title="Drag to reorder"
                  draggable
                  onDragStart={(e) => {
                    rowDrag.current = project.id;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `row:${project.id}`);
                  }}
                  onDragEnd={() => { rowDrag.current = null; setOverRow(null); }}
                >
                  <Grip size={12} />
                </span>
                <button
                  className="row-fold"
                  onClick={() => onToggleRow(project.id)}
                  title={isShut ? 'Show this project' : 'Fold this project away'}
                  aria-expanded={!isShut}
                >
                  <Chevron size={11} open={!isShut} />
                </button>
                <span className="dot" style={{ background: project.color }} />
                <button
                  className="name" dir="auto"
                  onClick={() => onOpenProject(project.id)}
                  title={project.name}
                >
                  {project.name}
                </button>
              </div>
              <span className="row-count">
                {project.key && <><span className="row-key">{project.key}</span> · </>}
                {total === 0 ? 'no cards' : `${total} card${total === 1 ? '' : 's'}`}
              </span>
            </div>

            {isShut ? (
              <div
                className="cell last-col row-collapsed"
                style={{ gridColumn: `2 / ${COLS.length + 2}`, gridRow: row }}
                onDoubleClick={() => onToggleRow(project.id)}
              >
                {COLS.map((c) => (
                  <span key={c}>
                    {COLUMN_LABELS[c]} <b>{(byCell.get(`${project.id}:${c}`) || []).length}</b>
                  </span>
                ))}
              </div>
            ) : (
              COLS.map((col, c) => (
                <div
                  key={col}
                  className={`cell col-${col}${c === COLS.length - 1 ? ' last-col' : ''}${col === phoneCol ? ' phone-col' : ' phone-off'}`}
                  style={{ gridColumn: c + 2, gridRow: row }}
                >
                  <List
                    projectId={project.id}
                    columnKey={col}
                    cards={byCell.get(`${project.id}:${col}`) || []}
                    drag={drag}
                    onOpenCard={onOpenCard}
                    onCardMenu={onCardMenu}
                    onAddCard={onAddCard}
                    onDropCard={onDropCard}
                  />
                </div>
              ))
            )}
          </div>
        );
      })}
    </div>
    </>
  );
}
