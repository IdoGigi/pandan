import { Fragment, useRef, useState } from 'react';
import { Chevron, Plus } from './Icons.jsx';

/**
 * The sidebar's project list, in the board's groups. A click on a category or
 * a project shows only that on the board; a second click shows everything.
 * A project can be dragged to another place or category, as on the board.
 */
export function SideProjects({
  groups, focus, onFocus, openIn, folded, onToggleCategory, onAddProject, onAddCategory, onReorderProjects,
}) {
  const drag = useRef(null);
  // What a dragged project is over: a project's id, or "cat:<id>" for a heading.
  const [over, setOver] = useState(null);

  const pick = (value) => onFocus(focus === value ? 'all' : value);
  const openCount = (list) => list.reduce((n, p) => n + (openIn.get(p.id) || 0), 0);

  /** Lets a dragged project land here: on `overId`, or at the top of the category when that is null. */
  const drop = (key, categoryId, overId) => ({
    onDragOver: (e) => {
      if (drag.current === null) return;
      e.preventDefault();
      setOver(key);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOver((now) => (now === key ? null : now));
    },
    onDrop: (e) => {
      if (drag.current === null) return;
      e.preventDefault();
      onReorderProjects(drag.current, categoryId, overId);
      drag.current = null;
      setOver(null);
    },
  });

  /** Dragged down inside its own category a project lands below the one it is dropped on; else above it. */
  const overClass = (group, project) => {
    if (over !== project.id) return '';
    const from = group.projects.findIndex((p) => p.id === drag.current);
    return from >= 0 && from < group.projects.indexOf(project) ? ' side-over-below' : ' side-over';
  };

  return (
    <div className="side-group side-projects">
      <button className={`side-item${focus === 'all' ? ' on' : ''}`} onClick={() => onFocus('all')}>
        <span className="side-dot all" /> All projects
        <span className="side-end">{[...openIn.values()].reduce((n, v) => n + v, 0)}</span>
      </button>

      {groups.map((group) => {
        const named = group.name !== undefined;
        const shut = named && folded.has(group.id);
        const key = `cat:${group.id}`;
        return (
          <Fragment key={key}>
            {named && (
              <div
                className={`side-item side-cat${focus === key ? ' on' : ''}${over === key ? ' side-over-below' : ''}`}
                {...drop(key, group.id, null)}
              >
                <button
                  className="row-fold"
                  onClick={() => onToggleCategory(group.id)}
                  title={shut ? 'Show this category' : 'Fold this category away'}
                  aria-label={`${shut ? 'Show' : 'Fold'} ${group.name}`}
                  aria-expanded={!shut}
                >
                  <Chevron size={12} open={!shut} />
                </button>
                {group.color && <span className="side-dot" style={{ background: group.color }} />}
                <button
                  className="side-cat-name"
                  dir="auto"
                  onClick={() => pick(key)}
                  aria-pressed={focus === key}
                  title={focus === key ? 'Show every project again' : `Show only ${group.name}`}
                >
                  {group.name}
                </button>
                <button
                  className="side-add"
                  onClick={() => onAddProject(group.id)}
                  title={`Add a project to ${group.name}`}
                  aria-label={`Add a project to ${group.name}`}
                >
                  <Plus size={12} />
                </button>
                <span className="side-end">{openCount(group.projects) || ''}</span>
              </div>
            )}

            {!shut && group.projects.map((p) => {
              const on = focus === String(p.id);
              return (
                <button
                  key={p.id}
                  className={`side-item${named ? ' in-cat' : ''}${on ? ' on' : ''}${overClass(group, p)}`}
                  onClick={() => pick(String(p.id))}
                  title={on ? 'Show every project again' : `Show only ${p.name}`}
                  draggable
                  onDragStart={(e) => {
                    drag.current = p.id;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `row:${p.id}`);
                  }}
                  onDragEnd={() => { drag.current = null; setOver(null); }}
                  {...drop(p.id, group.id, p.id)}
                >
                  <span className="side-dot" style={{ background: p.color }} />
                  <span className="side-name" dir="auto">{p.name}</span>
                  <span className="side-end">{openIn.get(p.id) || ''}</span>
                </button>
              );
            })}
          </Fragment>
        );
      })}

      <button className="side-item side-new-cat" onClick={onAddCategory} title="Add a category to group projects under">
        <Plus size={12} /> Category
      </button>
    </div>
  );
}
