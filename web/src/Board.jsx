import { useRef, useState } from 'react';
import { List } from './List.jsx';
import { Arrow, Chevron, Close, Grip, Plus } from './Icons.jsx';

export const COLUMN_LABELS = {
  todo: 'To do', next: 'Next', doing: 'Doing', waiting: 'Waiting', review: 'Review', done: 'Done',
};
const COLS = ['todo', 'next', 'doing', 'waiting', 'review', 'done'];

/** One column heading: its dot, its name, how many cards it holds, and what can be done with them. */
function ColHead({ col, count, action, className = '', style }) {
  return (
    <div className={`cell head-col ${className}`} style={style}>
      <span className={`col-dot ${col}`} />
      <span className="col-name">{COLUMN_LABELS[col]}</span>
      <span className="col-count" title={`${count} card${count === 1 ? '' : 's'} in ${COLUMN_LABELS[col]}`}>{count}</span>
      {action}
    </div>
  );
}

/** Header: "To do", "Review" and "Done" stand alone; "Next", "Doing" and "Waiting" sit under "In progress". */
function Header({ counts, actions }) {
  const n = (col) => counts.get(col) || 0;
  return (
    <>
      <div className="cell head-blank" style={{ gridColumn: 1, gridRow: '1 / 3' }} />
      <ColHead col="todo" count={n('todo')} action={actions.todo} style={{ gridColumn: 2, gridRow: '1 / 3' }} />
      <div className="cell head-group" style={{ gridColumn: '3 / 6', gridRow: 1 }}>In progress</div>
      <ColHead col="review" count={n('review')} action={actions.review} className="review-head" style={{ gridColumn: 6, gridRow: '1 / 3' }} />
      <ColHead col="done" count={n('done')} className="last-col" style={{ gridColumn: 7, gridRow: '1 / 3' }} />
      <ColHead col="next" count={n('next')} style={{ gridColumn: 3, gridRow: 2 }} />
      <ColHead col="doing" count={n('doing')} style={{ gridColumn: 4, gridRow: 2 }} />
      <ColHead col="waiting" count={n('waiting')} style={{ gridColumn: 5, gridRow: 2 }} />
    </>
  );
}

/**
 * The board's rows in groups: one per category, then the projects with none.
 * With no categories it is a single group with no heading. `narrowed` means a
 * search or filter is on, so only groups with something to show are kept.
 */
export function groupRows(categories, projects, narrowed) {
  if (categories.length === 0) return [{ id: null, projects }];
  const inGroup = (id) => projects.filter((p) => (p.category_id ?? null) === id);
  return [
    ...categories.map((c, i) => ({
      id: c.id, name: c.name, color: c.color, index: i, last: i === categories.length - 1, projects: inGroup(c.id),
    })),
    { id: null, name: 'No category', projects: inGroup(null) },
  ].filter((g) => g.projects.length > 0 || (g.id !== null && !narrowed));
}

/** A category's heading. A project dropped on it goes to the top of the category. */
function CategoryHead({ group, row, shut, over, dropProps, onToggle, onEdit, onAddProject, onMove, onDelete }) {
  const count = group.projects.length;
  return (
    <div style={{ display: 'contents' }} {...dropProps}>
      <div className={`cell cat-head${over ? ' cat-over' : ''}`} style={{ gridColumn: '1 / -1', gridRow: row }}>
        <div className="cat-inner">
          <button
            className="row-fold"
            onClick={onToggle}
            title={shut ? 'Show this category' : 'Fold this category away'}
            aria-label={`${shut ? 'Show' : 'Fold'} ${group.name}`}
            aria-expanded={!shut}
          >
            <Chevron size={12} open={!shut} />
          </button>
          {group.color && <span className="cat-dot" style={{ background: group.color }} />}
          {group.id === null
            ? <span className="cat-name">{group.name}</span>
            : <button className="cat-name" dir="auto" onClick={onEdit} title="Change the name or colour">{group.name}</button>}
          <span className="cat-count">{count} project{count === 1 ? '' : 's'}</span>
          <button className="side-add cat-add" onClick={onAddProject} title={`Add a project to ${group.name}`} aria-label={`Add a project to ${group.name}`}><Plus size={12} /></button>
          {group.id !== null && (
            <span className="cat-actions">
              <button disabled={group.index === 0} onClick={() => onMove(group.index - 1)} title="Move up" aria-label={`Move ${group.name} up`}><Arrow up /></button>
              <button disabled={group.last} onClick={() => onMove(group.index + 1)} title="Move down" aria-label={`Move ${group.name} down`}><Arrow /></button>
              <button onClick={onDelete} title="Delete this category" aria-label={`Delete ${group.name}`}><Close size={12} /></button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function Board({
  projects, categories, narrowed, cards, compact, rowCap, collapsed, foldedCategories,
  onToggleRow, onToggleCategory, onReorderProjects, onAddProject, onAddCategory, onEditCategory,
  onMoveCategory, onDeleteCategory,
  onOpenCard, onCardMenu, onOpenProject, onAddCard, onDropCard, hideOldDone, staleCount, onStale, onReview,
}) {
  const drag = useRef(null);
  const rowDrag = useRef(null);
  // What a dragged project is over: a project's id, or "cat:<id>" for a heading.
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

  /** Lets a dragged project (never a card) be dropped here, before `overId` or at the top of the category. */
  const dropRow = (key, categoryId, overId) => ({
    onDragOver: (e) => {
      if (rowDrag.current === null) return;
      e.preventDefault();
      setOverRow(key);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOverRow((now) => (now === key ? null : now));
    },
    onDrop: (e) => {
      if (rowDrag.current === null) return;
      e.preventDefault();
      onReorderProjects(rowDrag.current, categoryId, overId);
      rowDrag.current = null;
      setOverRow(null);
    },
  });

  // Every row has its place on the grid, so a heading takes a number too.
  let nextRow = 3;
  const rows = [];
  for (const group of groupRows(categories, projects, narrowed)) {
    const key = `cat:${group.id}`;
    const shut = group.name !== undefined && !narrowed && foldedCategories.has(group.id);
    if (group.name !== undefined) rows.push({ key, group, shut, row: nextRow++ });
    if (!shut) for (const project of group.projects) rows.push({ key: project.id, group, project, row: nextRow++ });
  }

  /** Dragged down inside its own category a project lands below the row it is dropped on; else above it. */
  const overClass = (group, project) => {
    if (overRow !== project.id) return undefined;
    const from = group.projects.findIndex((p) => p.id === rowDrag.current);
    return from >= 0 && from < group.projects.indexOf(project) ? 'row-over-below' : 'row-over';
  };

  const actions = {
    todo: staleCount > 0 && (
      <button className="col-action" onClick={onStale} title="See the old cards here, and archive the ones you no longer need">
        {staleCount} old
      </button>
    ),
    review: perColumn.get('review') > 0 && (
      <button className="col-action" onClick={onReview} title="Go through these cards one by one">Start</button>
    ),
  };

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
    {/* A phone has no column headings, so what they offer sits under the tabs. */}
    {actions[phoneCol] && <div className="phone-action">{actions[phoneCol]}</div>}
    <div className={`board${compact ? ' compact' : ''}`} style={{ '--row-cap': `${rowCap}px` }}>
      <Header counts={perColumn} actions={actions} />

      {rows.map(({ key, group, shut, project, row }) => {
        if (!project) {
          return (
            <CategoryHead
              key={key}
              group={group}
              row={row}
              shut={shut}
              over={overRow === key}
              dropProps={dropRow(key, group.id, null)}
              onToggle={() => onToggleCategory(group.id)}
              onEdit={() => onEditCategory(group.id)}
              onAddProject={() => onAddProject(group.id)}
              onMove={(index) => onMoveCategory(group.id, index)}
              onDelete={() => onDeleteCategory(group.id)}
            />
          );
        }
        const total = counts.get(project.id) || 0;
        const isShut = collapsed.has(project.id);

        return (
          <div
            key={project.id}
            className={overClass(group, project)}
            style={{ display: 'contents' }}
            {...dropRow(project.id, group.id, project.id)}
          >
            <div className="cell row-label" style={{ gridColumn: 1, gridRow: row }}>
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
                    hideOld={hideOldDone && col === 'done'}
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
    {!narrowed && (
      <button className="add-category" onClick={onAddCategory} title="Add a category to group projects under">
        <Plus size={12} /> Category
      </button>
    )}
    </>
  );
}
