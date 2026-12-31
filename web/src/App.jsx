import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Board, groupRows } from './Board.jsx';
import { CardModal } from './CardModal.jsx';
import { ProjectModal } from './ProjectModal.jsx';
import { Login } from './Login.jsx';
import { Dialog } from './Dialog.jsx';
import { CardMenu } from './ContextMenu.jsx';
import { Logo } from './Logo.jsx';
import { Gear, Bot, Search, Plus, Attention, ArchiveIcon, BoardIcon, NotesIcon, ChartIcon } from './Icons.jsx';
import { SideProjects } from './SideProjects.jsx';
import { ReviewModal } from './ReviewModal.jsx';
import { StaleModal } from './StaleModal.jsx';
import { daysStill, isStale } from './age.js';
import { dueState } from './Card.jsx';
import { SettingsModal } from './SettingsModal.jsx';
import { TokensModal } from './TokensModal.jsx';
import { ArchiveModal } from './ArchiveModal.jsx';
import { NoteBoard } from './NoteBoard.jsx';
import { Dashboard } from './Dashboard.jsx';
import { readSetting, writeSetting } from './settings.js';

const PROJECT_COLORS = ['#c3d117', '#4bb3d4', '#f0b429', '#e2725b', '#9b8ec4', '#57a773'];

/** The same "gone quiet" the dashboard uses: in flight, untouched for a week. */
const QUIET_DAYS = 7;
const IN_FLIGHT = ['doing', 'waiting', 'review'];

/**
 * Why a card needs you now, or null. Review waits for you to check it, Waiting
 * for you to chase it; a flag, a due date that is here, and work that has gone
 * quiet all ask for a look.
 */
export function needsAttention(card, now = Date.now()) {
  if (card.column_key === 'done') return null;
  if (card.column_key === 'review') return 'In Review: waiting for you to check it';
  if (card.column_key === 'waiting') return 'Waiting on someone or something';
  if (card.flagged) return 'Flagged';
  const due = dueState(card.due_date);
  if (due === 'late') return 'Overdue';
  if (due === 'today') return 'Due today';
  if (IN_FLIGHT.includes(card.column_key) && daysStill(card, now) >= QUIET_DAYS) return `No change for ${QUIET_DAYS} days`;
  return null;
}

/** Whether a media query matches now, kept up to date. */
function useMedia(query) {
  const read = () => Boolean(window.matchMedia?.(query).matches);
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return undefined;
    const onChange = () => setMatches(list.matches);
    list.addEventListener?.('change', onChange);
    return () => list.removeEventListener?.('change', onChange);
  }, [query]);
  return matches;
}

/** ⌘K on a Mac, Ctrl K everywhere else. */
const SEARCH_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '')
  ? '⌘K' : 'Ctrl K';

export function App() {
  const [authed, setAuthed] = useState(null); // null = still checking
  const [boards, setBoards] = useState([]);
  const [boardId, setBoardId] = useState(() => readSetting('boardId', null));
  const [projects, setProjects] = useState([]);
  const [categories, setCategories] = useState([]);
  const [cards, setCards] = useState([]);
  // What the board is narrowed to: 'all', a project's id, or "cat:<id>" for a category.
  const [picked, setFocus] = useState('all');
  const [openCardId, setOpenCardId] = useState(null);
  const [openProjectId, setOpenProjectId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [menu, setMenu] = useState(null);
  const [settings, setSettings] = useState(false);
  const [tokens, setTokens] = useState(false);
  const [archive, setArchive] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [tidying, setTidying] = useState(false);
  const [labels, setLabels] = useState({});
  const [search, setSearch] = useState('');
  const [agentOnly, setAgentOnly] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const searchRef = useRef(null);
  // First visit follows the system setting; after that your choice sticks.
  const [theme, setTheme] = useState(() => readSetting(
    'theme',
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  ));
  const [compact, setCompact] = useState(() => readSetting('compact', true));
  // 'top' keeps everything in the bar across the top; 'side' moves it to a sidebar. A phone always gets the bar.
  const [nav, setNav] = useState(() => (readSetting('nav', 'top') === 'side' ? 'side' : 'top'));
  const phone = useMedia('(max-width: 640px)');
  const sidebar = nav === 'side' && !phone;
  const [rowCap, setRowCap] = useState(() => readSetting('rowCap', 240));
  const [hideOldDone, setHideOldDone] = useState(() => readSetting('hideOldDone', true) !== false);
  const [collapsed, setCollapsed] = useState(() => new Set(readSetting('collapsed', [])));
  // Category ids, and null for the "No category" group.
  const [foldedCategories, setFoldedCategories] = useState(() => new Set(readSetting('foldedCategories', [])));
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  // 'board' is the kanban, 'notes' the sticky notes, 'dashboard' the numbers. Remembered per browser.
  const [view, setView] = useState(() => {
    const saved = readSetting('view', 'board');
    return ['board', 'notes', 'dashboard'].includes(saved) ? saved : 'board';
  });
  // Counts up on every reload, so the notes and dashboard views know to re-read too.
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await api.boards();
      setBoards(list);
      // The remembered board may have been deleted, so fall back to the first.
      const wanted = list.some((b) => b.id === boardId) ? boardId : list[0]?.id ?? null;
      const data = await api.board(wanted);
      setBoardId(data.board.id);
      setProjects(data.projects);
      setCategories(data.categories || []);
      setCards(data.cards);
      setLabels(data.labels || {});
      setAuthed(true);
      setTick((t) => t + 1);
    } catch (err) {
      if (err.unauthorized) setAuthed(false);
      else setError(err.message);
    }
  }, [boardId]);

  useEffect(() => { load(); }, [load]);

  /**
   * Keep the board in step with the server. The stream sends a ping whenever
   * anything changes — from another tab, another device, or an agent — and we
   * re-read the board. EventSource reconnects on its own if the link drops.
   */
  useEffect(() => {
    if (authed !== true) return undefined;
    // Very old browsers have no EventSource. The board still works, it just
    // will not update on its own.
    if (typeof EventSource === 'undefined') return undefined;

    const stream = new EventSource('/api/events');
    stream.addEventListener('hello', () => setLive(true));
    stream.addEventListener('change', () => { load(); });
    stream.onerror = () => setLive(false);
    stream.onopen = () => setLive(true);

    // A tab that slept can miss pings, so re-read when it comes back.
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stream.close();
      document.removeEventListener('visibilitychange', onVisible);
      setLive(false);
    };
  }, [authed, load]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeSetting('theme', theme);
  }, [theme]);

  useEffect(() => { if (boardId) writeSetting('boardId', boardId); }, [boardId]);

  /** ⌘K or Ctrl K anywhere, or "/" when not typing, jumps to the search box. */
  useEffect(() => {
    if (authed !== true) return undefined;
    const onKey = (e) => {
      const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
      const combo = (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k';
      if (!combo && !(e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) return;
      if (document.querySelector('.overlay')) return; // a dialog is open: leave it be
      e.preventDefault();
      setView('board');
      // The box only exists on the board, so wait a frame if we just switched to it.
      requestAnimationFrame(() => { searchRef.current?.focus(); searchRef.current?.select(); });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authed]);
  useEffect(() => { writeSetting('view', view); }, [view]);

  useEffect(() => { writeSetting('compact', compact); }, [compact]);
  useEffect(() => { writeSetting('nav', nav); }, [nav]);
  useEffect(() => { writeSetting('rowCap', rowCap); }, [rowCap]);
  useEffect(() => { writeSetting('hideOldDone', hideOldDone); }, [hideOldDone]);
  useEffect(() => { writeSetting('collapsed', [...collapsed]); }, [collapsed]);
  useEffect(() => { writeSetting('foldedCategories', [...foldedCategories]); }, [foldedCategories]);

  function toggleRow(id) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  /**
   * Run a write, but keep the UI honest: reload from the server, and roll back
   * if it failed. Resolves to whether it was saved.
   */
  const commit = useCallback(async (fn, rollback) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
      return true;
    } catch (err) {
      if (err.unauthorized) setAuthed(false);
      else {
        setError(err.message);
        rollback?.();
      }
      return false;
    } finally {
      setBusy(false);
    }
  }, [load]);

  function addCard(projectId, columnKey, title) {
    const temp = {
      id: `tmp-${Date.now()}`, project_id: projectId, column_key: columnKey,
      title, notes: '', color: 'plain', flagged: 0,
      position: Number.MAX_SAFE_INTEGER, checks_total: 0, checks_done: 0,
    };
    const before = cards;
    setCards((list) => [...list, temp]);
    commit(() => api.createCard({ project_id: projectId, column_key: columnKey, title }),
      () => setCards(before));
  }

  /**
   * Put a card before the card `beforeId`, or at the end when that is null.
   * Reorder locally first so the drop feels instant, then confirm with the server.
   */
  function dropCard(card, projectId, columnKey, beforeId) {
    const before = cards;
    const others = cards.filter((c) => c.id !== card.id);
    const target = others
      .filter((c) => c.project_id === projectId && c.column_key === columnKey)
      .sort((a, b) => a.position - b.position);

    const at = target.findIndex((c) => c.id === beforeId);
    const index = at < 0 ? target.length : at;
    const prev = target[index - 1]?.position;
    const next = target[index]?.position;
    const position =
      prev === undefined && next === undefined ? 1000
      : prev === undefined ? next - 1000
      : next === undefined ? prev + 1000
      : (prev + next) / 2;

    // The time in the server's own form, so a card dropped in Done does not count as old.
    const updated_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
    setCards([...others, { ...card, project_id: projectId, column_key: columnKey, position, updated_at }]);
    return commit(() => api.moveCard(card.id, { project_id: projectId, column_key: columnKey, index }),
      () => setCards(before));
  }

  function archiveCards(ids) {
    const before = cards;
    setCards((list) => list.filter((c) => !ids.includes(c.id)));
    return commit(() => api.archiveCards(ids), () => setCards(before));
  }

  /** Right-click edits show at once, then go to the server. */
  function quickEdit(card, patch) {
    const before = cards;
    setCards((list) => list.map((c) => (c.id === card.id ? { ...c, ...patch } : c)));
    commit(() => api.updateCard(card.id, patch), () => setCards(before));
  }

  function addBoard() {
    setDialog({
      kind: 'prompt',
      title: 'New board',
      placeholder: 'What is it for, e.g. Personal',
      confirmLabel: 'Add board',
      onConfirm: async (name) => {
        setDialog(null);
        try {
          const made = await api.createBoard(name);
          setBoardId(made.id);   // switch to it straight away
          await load();
        } catch (e) {
          setError(e.message);
        }
      },
    });
  }

  function renameBoard() {
    const current = boards.find((b) => b.id === boardId);
    if (!current) return;
    setDialog({
      kind: 'prompt',
      title: 'Rename board',
      initialValue: current.name,
      confirmLabel: 'Save',
      onConfirm: (name) => {
        setDialog(null);
        if (name === current.name) return;
        commit(() => api.updateBoard(current.id, { name }));
      },
    });
  }

  function changeBoardKey() {
    const current = boards.find((b) => b.id === boardId);
    if (!current) return;
    setDialog({
      kind: 'prompt',
      title: 'Board key',
      message: 'A short name for this board. Cards are numbered in their project (CRC-3), so a new key ' +
        'changes no card\'s ref. 2 to 6 letters or digits, starting with a letter.',
      initialValue: current.key,
      confirmLabel: 'Save',
      onConfirm: (key) => {
        setDialog(null);
        if (key.toUpperCase() === current.key) return;
        commit(() => api.updateBoard(current.id, { key }));
      },
    });
  }

  function deleteBoard() {
    const current = boards.find((b) => b.id === boardId);
    if (!current) return;
    if (boards.length <= 1) {
      setError('This is your only board, so it cannot be deleted.');
      return;
    }
    setDialog({
      kind: 'confirm',
      title: `Delete the board "${current.name}"?`,
      message: current.projects === 0
        ? 'It has no projects.'
        : `This also deletes its ${current.projects} project${current.projects === 1 ? '' : 's'} and every card on them. You cannot undo this.`,
      confirmLabel: 'Delete board',
      danger: true,
      onConfirm: async () => {
        setDialog(null);
        try {
          await api.deleteBoard(current.id);
          setBoardId(boards.find((b) => b.id !== current.id)?.id ?? null);
          await load();
        } catch (e) {
          setError(e.message);
        }
      },
    });
  }

  /**
   * Drop a project on another project, or on a category's heading (`overId`
   * null) for the top of that category. `categoryId` null means no category.
   */
  function reorderProjects(dragId, categoryId, overId) {
    const moved = projects.find((p) => p.id === dragId);
    if (!moved || dragId === overId) return;
    // The server sends projects in board order, so each category's are in order too.
    const group = projects.filter((p) => (p.category_id ?? null) === categoryId);
    const index = overId === null ? 0 : group.findIndex((p) => p.id === overId);
    if (index < 0) return;

    const placed = group.filter((p) => p.id !== dragId);
    placed.splice(index, 0, { ...moved, category_id: categoryId });

    const before = projects;
    const others = projects.filter((p) => p.id !== dragId && (p.category_id ?? null) !== categoryId);
    setProjects([...others, ...placed]);
    commit(() => api.moveProject(dragId, { category_id: categoryId, index }), () => setProjects(before));
  }

  function toggleCategory(id) {
    setFoldedCategories((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function addCategory() {
    setDialog({
      kind: 'prompt',
      title: 'New category',
      placeholder: 'What the projects share, e.g. Clients',
      colors: PROJECT_COLORS,
      confirmLabel: 'Add category',
      onConfirm: (name, color) => {
        setDialog(null);
        commit(() => api.createCategory(boardId, { name, color }));
      },
    });
  }

  function editCategory(id) {
    const current = categories.find((c) => c.id === id);
    setDialog({
      kind: 'prompt',
      title: 'Edit category',
      initialValue: current.name,
      colors: PROJECT_COLORS,
      initialColor: current.color,
      confirmLabel: 'Save',
      onConfirm: (name, color) => {
        setDialog(null);
        if (name !== current.name || color !== current.color) commit(() => api.updateCategory(id, { name, color }));
      },
    });
  }

  function deleteCategory(id) {
    const current = categories.find((c) => c.id === id);
    setDialog({
      kind: 'confirm',
      title: `Delete the category "${current.name}"?`,
      message: 'Its projects stay on the board, with no category.',
      confirmLabel: 'Delete category',
      danger: true,
      onConfirm: () => {
        setDialog(null);
        commit(() => api.deleteCategory(id));
      },
    });
  }

  /** `categoryId` null makes a project with no category. */
  function addProject(categoryId) {
    const category = categories.find((c) => c.id === categoryId);
    setDialog({
      kind: 'prompt',
      title: category ? `New project in "${category.name}"` : 'New project',
      placeholder: 'Project name',
      confirmLabel: 'Add project',
      onConfirm: (name) => {
        setDialog(null);
        const color = PROJECT_COLORS[projects.length % PROJECT_COLORS.length];
        commit(() => api.createProject({ name, color, board_id: boardId, category_id: categoryId }));
      },
    });
  }

  if (authed === null) return <div className="center-note">Loading…</div>;
  if (authed === false) return <Login onSuccess={load} />;

  const raw = search.trim();
  const needle = raw.toLowerCase();

  /**
   * "#300" finds the card with id 300, as Jira items say "Source: kanban #300".
   * "CRC-5" finds a card by its ref and "MB-223" by the board ref it had
   * before, and nothing else; the number matches on the start, so the card shows
   * up before you finish typing. A bare number does that for any key, old refs
   * included, and words too, so 24 finds CRC-24, MB-24 and "24 hour support". "covid-19" stays a word
   * search, since no card here has the key COVID.
   */
  const id = /^#(\d+)$/.exec(raw)?.[1];
  const ref = /^#?([a-z][a-z0-9]*)-(\d+)$/i.exec(raw);
  const startsWith = (cardRef, key, digits) => Boolean(cardRef) && cardRef.startsWith(`${key}-`)
    && cardRef.slice(key.length + 1).startsWith(digits);
  const refKey = ref && ref[1].toUpperCase();
  const knownKey = Boolean(refKey) && cards.some((c) => c.ref?.startsWith(`${refKey}-`) || c.legacy_ref?.startsWith(`${refKey}-`));
  const bare = /^\d+$/.test(raw) ? raw : null;
  const numberOnly = raw.startsWith('#') || knownKey;
  const byNumber = (card) => (id !== undefined && String(card.id) === id)
    || (knownKey && (startsWith(card.ref, refKey, ref[2]) || startsWith(card.legacy_ref, refKey, ref[2])))
    || (bare !== null && [card.ref, card.legacy_ref].some((r) => String(r ?? '').split('-')[1]?.startsWith(bare)));

  let visibleCards = cards;
  if (numberOnly) {
    visibleCards = cards.filter(byNumber);
  } else if (needle) {
    visibleCards = cards.filter((c) =>
      `${c.title} ${c.notes || ''}`.toLowerCase().includes(needle) || byNumber(c));
  }
  if (agentOnly) visibleCards = visibleCards.filter((c) => c.last_actor_kind === 'agent');
  const now = Date.now();
  if (attentionOnly) visibleCards = visibleCards.filter((c) => needsAttention(c, now));

  const groups = groupRows(categories, projects, false);
  // A category that is gone (deleted here or elsewhere) shows everything again.
  const focus = picked.startsWith('cat:') && !groups.some((g) => g.name !== undefined && `cat:${g.id}` === picked)
    ? 'all' : picked;
  /** The category being shown on its own, or null: a new project goes there, so it does not vanish from view. */
  const focusCategory = groups.find((g) => `cat:${g.id}` === focus)?.id ?? null;
  const inFocus = (p) => focus === 'all' || focus === String(p.id) || focus === `cat:${p.category_id ?? null}`;
  const focused = new Set(projects.filter(inFocus).map((p) => p.id));
  const attentionCount = cards.filter((c) => (focus === 'all' || focused.has(c.project_id))
    && needsAttention(c, now)).length;

  const filtering = raw || agentOnly || attentionOnly;
  const needleCount = filtering
    ? `${visibleCards.length} card${visibleCards.length === 1 ? '' : 's'}`
    : null;

  // What the two column tools work on: the cards you see, whatever is folded.
  const seen = visibleCards.filter((c) => focused.has(c.project_id));
  const staleCards = seen.filter((c) => isStale(c, now));

  let shown = projects.filter(inFocus);
  if (filtering) {
    const withHits = new Set(visibleCards.map((c) => c.project_id));
    shown = shown.filter((p) => withHits.has(p.id));
  }

  /* The pieces of navigation, put together as a top bar or as a sidebar. */
  const brand = (
    <button className="brand" onClick={() => setSettings(true)} title="Settings and about">
      <Logo /> Pandan
    </button>
  );

  const boardSwitch = (
    <select
      className="filter-select board-select"
      value={boardId ?? ''}
      onChange={(e) => {
        const value = e.target.value;
        if (value === '__new') return addBoard();
        setBoardId(Number(value));
        setFocus('all');
      }}
      title="Switch board"
    >
      {boards.map((b) => (
        <option key={b.id} value={b.id}>{b.name}</option>
      ))}
      <option value="__new">+ New board…</option>
    </select>
  );

  const VIEWS = [['board', 'Board', BoardIcon], ['notes', 'Notes', NotesIcon], ['dashboard', 'Dashboard', ChartIcon]];

  const searchBox = (
    <span className="search-box">
      <Search />
      <input dir="auto"
        ref={searchRef}
        className="search"
        value={search}
        placeholder="Search cards or a ref…"
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          if (search) setSearch('');
          else e.currentTarget.blur();
        }}
      />
      {!search && <kbd title={`${SEARCH_KEY} or / jumps here`}>{SEARCH_KEY}</kbd>}
    </span>
  );

  const attentionTitle = 'Cards that need you: in Review, Waiting, flagged, overdue or due today, '
    + `or in progress with no change for ${QUIET_DAYS} days`;
  const agentTitle = agentOnly
    ? 'Showing only cards an agent changed — click to show all'
    : 'Show only the cards an agent changed';

  /* The attention button counts for itself; this line is for search and the agent filter. */
  const searchCount = needleCount !== null && (raw || agentOnly) && (
    <span className="search-count">
      {agentOnly ? `${needleCount} changed by an agent` : needleCount}
    </span>
  );

  const status = (
    <>
      <span className={`saving${busy ? ' on' : ''}`}>Saving…</span>
      {error && <span className="error" style={{ margin: 0 }}>{error}</span>}
    </>
  );

  const liveBadge = (
    <span className={`live${live ? ' on' : ''}`} title={live ? 'Updating live' : 'Reconnecting…'}>
      <i /> {live ? 'live' : 'offline'}
    </span>
  );

  const archiveBtn = (
    <button
      className="btn btn-ghost icon-btn"
      onClick={() => setArchive(true)}
      title="Archived cards and projects"
    >
      <ArchiveIcon /><span className="sr-only">Archive</span>
    </button>
  );

  const settingsBtn = (
    <button
      className="btn btn-ghost settings-btn"
      onClick={() => setSettings(true)}
      title="Settings"
      aria-label="Settings"
    >
      <Gear />
    </button>
  );

  const topBar = (
    <div className="topbar">
      {brand}
      {boardSwitch}

      <div className="seg view-switch" role="tablist" aria-label="View">
        {VIEWS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={view === key}
            className={view === key ? 'on' : ''}
            onClick={() => setView(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {view === 'board' && (
        <>
          <select
            className="filter-select project-filter"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
          >
            <option value="all">All projects</option>
            {groups.map((g) => {
              const options = g.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>);
              return g.name === undefined ? options : (
                <optgroup key={`cat:${g.id}`} label={g.name}>
                  <option value={`cat:${g.id}`}>All of {g.name}</option>
                  {options}
                </optgroup>
              );
            })}
          </select>

          <button className="btn" onClick={() => addProject(focusCategory)} title="Add a project"><Plus /> <span className="btn-label">Project</span></button>

          {searchBox}
          <button
            className={`btn attention-filter${attentionOnly ? ' on' : ''}`}
            onClick={() => setAttentionOnly((v) => !v)}
            aria-pressed={attentionOnly}
            title={attentionTitle}
          >
            <Attention /> <span className="btn-label">Needs attention</span>
            <span className={`filter-count${attentionCount > 0 ? ' hot' : ''}`}>{attentionCount}</span>
          </button>
          <button
            className={`btn agent-filter${agentOnly ? ' on' : ''}`}
            onClick={() => setAgentOnly((v) => !v)}
            aria-pressed={agentOnly}
            title={agentTitle}
          >
            <Bot size={14} /> <span className="btn-label">Agent changes</span>
          </button>
          {searchCount}
        </>
      )}

      {status}

      <span className="spacer" />
      {liveBadge}
      {archiveBtn}
      {settingsBtn}
    </div>
  );

  /** Open cards per project, for the sidebar's list. */
  const openIn = new Map();
  for (const c of cards) {
    if (c.column_key !== 'done') openIn.set(c.project_id, (openIn.get(c.project_id) || 0) + 1);
  }

  const sideBar = (
    <aside className="sidebar" aria-label="Navigation">
      <div className="side-head">{brand}</div>
      {boardSwitch}

      <nav className="side-group" role="tablist" aria-label="View">
        {VIEWS.map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={view === key}
            className={`side-item${view === key ? ' on' : ''}`}
            onClick={() => setView(key)}
          >
            <Icon /> {label}
          </button>
        ))}
      </nav>

      {view === 'board' && (
        <>
          <div className="side-title">Filters</div>
          <div className="side-group">
            <button
              className={`side-item attention-filter${attentionOnly ? ' on' : ''}`}
              onClick={() => setAttentionOnly((v) => !v)}
              aria-pressed={attentionOnly}
              title={attentionTitle}
            >
              <Attention size={15} /> Needs attention
              <span className={`side-end filter-count${attentionCount > 0 ? ' hot' : ''}`}>{attentionCount}</span>
            </button>
            <button
              className={`side-item agent-filter${agentOnly ? ' on' : ''}`}
              onClick={() => setAgentOnly((v) => !v)}
              aria-pressed={agentOnly}
              title={agentTitle}
            >
              <Bot size={15} /> Agent changes
            </button>
          </div>

          <div className="side-title">
            Projects
            <button className="side-add" onClick={() => addProject(focusCategory)} title="Add a project" aria-label="Add a project"><Plus size={13} /></button>
          </div>
          <SideProjects
            groups={groups}
            focus={focus}
            onFocus={setFocus}
            openIn={openIn}
            folded={foldedCategories}
            onToggleCategory={toggleCategory}
            onAddProject={addProject}
            onAddCategory={addCategory}
            onReorderProjects={reorderProjects}
          />
        </>
      )}

      <div className="side-foot">
        {liveBadge}
        <span className="spacer" />
        {archiveBtn}
        {settingsBtn}
      </div>
    </aside>
  );

  const slimBar = (
    <div className="topbar slim">
      {view === 'board' ? searchBox : <h1 className="view-title">{VIEWS.find(([k]) => k === view)?.[1]}</h1>}
      {view === 'board' && searchCount}
      {status}
    </div>
  );

  const content = (
    <>
      {view === 'notes' ? (
        <NoteBoard boardId={boardId} tick={tick} onError={setError} />
      ) : view === 'dashboard' ? (
        <Dashboard boardId={boardId} tick={tick} onOpenCard={setOpenCardId} onError={setError} />
      ) : (
      <div className="board-scroll">
        {shown.length === 0 ? (
          <div className="center-note">
            {focusCategory !== null && !filtering
              ? 'No projects in this category yet. Drag one in, or add one with +.'
              : 'No projects yet. Use “+ Project” to add one.'}
          </div>
        ) : (
          <Board
            projects={shown}
            categories={categories}
            narrowed={Boolean(filtering) || focus !== 'all'}
            cards={visibleCards}
            compact={compact}
            rowCap={rowCap}
            collapsed={collapsed}
            foldedCategories={foldedCategories}
            onToggleRow={toggleRow}
            onToggleCategory={toggleCategory}
            onReorderProjects={reorderProjects}
            onAddCategory={addCategory}
            onAddProject={addProject}
            onEditCategory={editCategory}
            onMoveCategory={(id, index) => commit(() => api.updateCategory(id, { index }))}
            onDeleteCategory={deleteCategory}
            onOpenCard={(card) => typeof card.id === 'number' && setOpenCardId(card.id)}
            onCardMenu={(card, x, y) => {
              if (typeof card.id === 'number') setMenu({ card, x, y });
            }}
            onOpenProject={setOpenProjectId}
            onAddCard={addCard}
            onDropCard={dropCard}
            hideOldDone={hideOldDone && !filtering}
            staleCount={staleCards.length}
            onStale={() => { setError(''); setTidying(true); }}
            onReview={() => { setError(''); setReviewing(true); }}
          />
        )}
      </div>
      )}
    </>
  );

  return (
    <div className={`app${sidebar ? ' with-sidebar' : ''}`}>
      {sidebar ? (
        <>
          {sideBar}
          <div className="main">
            {slimBar}
            {content}
          </div>
        </>
      ) : (
        <>
          {topBar}
          {content}
        </>
      )}


      {menu && (
        <CardMenu
          x={menu.x}
          y={menu.y}
          card={cards.find((c) => c.id === menu.card.id) || menu.card}
          onClose={() => setMenu(null)}
          onPickColor={(color) => { quickEdit(menu.card, { color }); setMenu(null); }}
          onToggleFlag={() => {
            quickEdit(menu.card, { flagged: menu.card.flagged ? 0 : 1 });
            setMenu(null);
          }}
          onMove={(columnKey) => {
            // Same as dropping it at the bottom of that column.
            const card = cards.find((c) => c.id === menu.card.id) || menu.card;
            dropCard(card, card.project_id, columnKey, null);
            setMenu(null);
          }}
        />
      )}



      {settings && (
        <SettingsModal
          theme={theme}
          setTheme={setTheme}
          nav={nav}
          setNav={setNav}
          compact={compact}
          setCompact={setCompact}
          rowCap={rowCap}
          setRowCap={setRowCap}
          hideOldDone={hideOldDone}
          setHideOldDone={setHideOldDone}
          allFolded={projects.length > 0 && collapsed.size === projects.length}
          onFoldAll={() => setCollapsed((prev) =>
            prev.size === projects.length ? new Set() : new Set(projects.map((p) => p.id)))}
          board={boards.find((b) => b.id === boardId)}
          boardId={boardId}
          labels={labels}
          onLabelsSaved={load}
          boardCount={boards.length}
          onRenameBoard={() => { setSettings(false); renameBoard(); }}
          onChangeBoardKey={() => { setSettings(false); changeBoardKey(); }}
          onDeleteBoard={() => { setSettings(false); deleteBoard(); }}
          onOpenArchive={() => { setSettings(false); setArchive(true); }}
          onOpenKeys={() => { setSettings(false); setTokens(true); }}
          onLogout={async () => { await api.logout(); setAuthed(false); }}
          onClose={() => setSettings(false)}
        />
      )}

      {reviewing && (
        <ReviewModal
          cards={seen.filter((c) => c.column_key === 'review')}
          projects={projects}
          paused={openCardId !== null}
          error={error}
          onMove={(card, column) => dropCard(card, card.project_id, column, null)}
          onOpenCard={setOpenCardId}
          onClose={() => setReviewing(false)}
        />
      )}

      {tidying && (
        <StaleModal
          cards={staleCards}
          projects={projects}
          error={error}
          onArchive={archiveCards}
          onClose={() => setTidying(false)}
        />
      )}

      {tokens && <TokensModal onClose={() => setTokens(false)} />}

      {archive && <ArchiveModal onClose={() => setArchive(false)} onChanged={load} />}

      {dialog && <Dialog {...dialog} onCancel={() => setDialog(null)} />}

      {openProjectId && (
        <ProjectModal
          projectId={openProjectId}
          categories={categories}
          onClose={() => setOpenProjectId(null)}
          onSaved={load}
          onDeleted={load}
          onOpenCard={(id) => { setOpenProjectId(null); setOpenCardId(id); }}
        />
      )}

      {openCardId && (
        <CardModal
          cardId={openCardId}
          projects={projects}
          labels={labels}
          boardId={boardId}
          onClose={() => setOpenCardId(null)}
          onSaved={load}
          onDeleted={load}
        />
      )}
    </div>
  );
}
