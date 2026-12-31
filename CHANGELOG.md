# Changelog

Newest first. Versions follow `MAJOR.MINOR.PATCH`.

## 1.6.0 — 2026-12-31

- **Done tidies itself.** Done cards with no change for 14 days wait behind an
  "older" button. Nothing is archived or deleted, a search still finds them, and
  Settings can show them all.
- **Go through Review.** A button on the Review column shows its cards one at a
  time, longest waiting first: Approve (to Done), Back to work (to Next), Skip
  and Undo, by button or by the keys A, B, S and U.
- **Old cards in To do** fade after 30 days without a change, unless they have a
  flag or a due date. A button on the column lists them, to archive several at
  once. API: `POST /cards/archive`.
- **Fixed: a dropped card could land in the wrong place** when the column had
  archived cards, when a search or filter was on, or when it moved down within
  its own column.

## 1.5.0 — 2026-12-31

- **See one category.** Click a category in the sidebar, or pick it in the top
  bar's project list, and the board shows only its projects.
- **Add a project inside a category** with the **+** beside its name. API and
  MCP: `category_id` on `POST /projects` and `create_project`.
- **Category colours.** Pick one when you add a category, or click its name on
  the board. API: `color` on categories.
- **The sidebar does more:** drag projects between categories, and add a
  category, without going to the board.
- **Drop a card anywhere in a column,** not only on the part its cards cover.

## 1.4.0 — 2026-12-31

- **Categories in the sidebar.** The project list is grouped under the same
  headings as the board, and folding one folds it in both places.

## 1.3.0 — 2026-12-31

- **Project categories.** Group projects under headings you can fold, rename and
  reorder. Drag a project into one, or pick it in the project's window. Existing
  projects start with none, and deleting a category keeps its projects. API:
  `POST /boards/:id/categories`, `PATCH` and `DELETE /categories/:id`; MCP:
  `create_category`, and `category_id` on `update_project`.
- **Fixed: dragged projects jumped back.** Only the dragged project was saved,
  so projects that shared a position fell back into the old order. The whole
  order is saved now (`POST /projects/:id/move`), and a project can be dropped
  anywhere on a row, not only on its name.

## 1.2.0 — 2026-12-16

### A calmer board

- **Lighter to look at.** Rows are split by a hairline, not a full grid. Cards
  are white with a soft edge, and titles are larger. A label colour now tints
  the card rather than filling it. The Inter font ships with the app, so
  nothing is fetched from elsewhere; Hebrew keeps the system font.
- **Drawn icons** replace the text symbols (⠿ ▼ ⚠ ×), so they look the same on
  every system.
- **Column heads** have a coloured dot and say how many cards each column holds.
- **Cards** put the ref, the flag and an **Agent** chip on one top line, with
  the title under it. A card in Done gets a tick.
- **Needs attention.** A new filter shows only what is waiting on you: cards in
  Review or Waiting, flagged, overdue or due today, or in progress with no
  change for 7 days. Its button carries the count.
- **Jump to search** with Ctrl K (⌘K on a Mac), or `/` when you are not typing.
  Esc clears the box, and a second Esc leaves it.
- **Card history.** The card editor lists every step the card took, newest
  first, with who moved it and when. The heading now names the project and the
  ref. API: `GET /api/cards/:id/history`, and the board read carries each
  card's `updated_at`.
- **Sidebar, if you want it.** Settings → Navigation puts the views, filters
  and projects in a sidebar on the left, with the search left at the top. The
  top bar stays the default, and a phone always uses it.

### Claude Code plugin

A plugin that shows which card a Claude Code session is working on. It lives in
`plugin/` and needs nothing new from the server.

- **It follows the agent.** A card the agent moves to Doing, or makes there,
  becomes the session's card. Waiting keeps it; Review, Done, archiving or a
  move back ends it. Reading a card never claims it.
- **Four places.** A status line entry, a row above the prompt with the next
  checklist item, a side panel (move buttons, a checklist you can tick, notes,
  the project's last updates, the cards the session moved), and a small widget
  in the desktop app.
- **The agent is told its card.** One line beside your prompt, only when the
  card changes, so it moves that card rather than opening another. A move you
  make in the browser, with `/pandan` or from the panel reaches it the same way.
- **`/pandan`.** Open the panel, move the card (`done`, `review`, `wait`,
  `doing`), pick one (`/pandan CRC-12`), stop following it, or read it again.
- **No setup.** It reads the board through the agent's own MCP connection, and
  re-reads the card every 30 seconds. The card is kept with the conversation,
  so a resumed session brings it back.
- **Install.** `npm run connect` installs it. By hand:
  `/plugin install pandan --marketplace IdoGigi/pandan`.

### Card refs per project

Cards are numbered in their project, not on their board: `CRC-1`, `CRC-2`…

- **Project keys.** Every project has a key of 2 to 5 capital letters, unique
  across all boards. It is made from the name unless you give one
  (`POST /projects`, MCP `create_project`), and it never changes. A deleted
  project's key is never given out again.
- **A ref is for good.** A card keeps its ref when it moves to another project
  or board, and when its project moves to another board. A number is never
  given out twice, even after the card is archived or deleted. The database
  enforces both: two cards cannot share a ref, and a ref cannot change.
- **Old refs still work.** Each existing card keeps the board ref it had
  (`MB-223`) as `legacy_ref`: the API, the MCP tools and the board's search
  find the card by it, and it shows when you hover over the ref. `#300` (and
  `300`) is the card with id 300.
- **Board keys** are for display only. Changing one changes no ref, and a
  board key cannot be a project key.
- **Upgrading.** The first start keys every project and numbers its cards,
  oldest first. Keys can be chosen ahead in `project-keys.json` beside the
  database. `scripts/undo-project-refs.mjs` takes a database back.
- **Error codes.** New errors carry a code (`PND-REF-001`…), listed in
  `ERRORS.md`.

### Dashboard

A third view, **Board | Notes | Dashboard**, for running the open board. It has
two halves, side by side on a wide screen and stacked on a phone, and it
updates live, like the board.

- **Control: act on your tasks.**
  - **Quick add.** A card from the dashboard: pick the project and the column,
    then type and press Enter.
  - **Four lists.**
    - The lists are Working on, Needs attention (waiting, flagged, overdue or
      gone quiet, each card tagged with why), Up next (with **Start ▶**) and
      Oldest open.
    - A card shows up in only one of them.
  - **Row buttons.** On every row, here and in the card lists the charts open:
    - → moves the card one step on;
    - ✓ marks it done;
    - ⚑ flags or unflags it;
    - ⏸ moves it to Waiting;
    - ⋯ moves it to any column.
- **Insight: see how it is going.**
  - **Big numbers.** Open, Active (in Doing, Waiting or Review), Done (with its share of all work),
    Added in the last 4 weeks, Waiting and Flagged. Overdue and Gone quiet
    appear when above 0.
  - **Charts.** Board now by column; projects stacked by column with done on
    top and the share done; added and finished per week; the age of open work;
    and, once there is data, agent against you per week and median days per
    column.
  - **Layout.** Every chart is upright and fills its panel.
- **Every number opens its cards.** Click a number, a bar or a part of a
  column to list the cards behind it, beside the charts or in a sheet from the
  bottom on a phone. A "Longest in" list keeps its slowest-first order and
  shows the days. ✕ or Esc closes the list.
- **Move history.** Each card now keeps a record of when it was made, moved
  to another column, archived and restored, and by whom. Reordering within a
  column records nothing.
- **Upgrading.**
  - **Filling in the past.** On first start every existing card gets history
    from the dates it already has.
  - **Estimates.** Finish dates of cards in Done are guesses, drawn lighter and
    marked as estimates.
  - **Cards already archived from Done** count in Done but in no week, because
    their last change is the day they were archived.
  - **Medians** use real moves only.
  - **Rolling back** is safe: the change is additive and an older version
    ignores the new table, though moves made while rolled back are not
    recorded.
- **Agent work through MCP is recorded as the agent's.** The MCP tools called
  the API with the board password, so whatever an agent did through MCP was
  recorded as yours. They now pass on the agent's own key, so the card and its
  history name the agent. An agent that connects with your password still
  counts as you.
- **API.** `GET /api/insights?board_id=&tz=` returns every number as a list of
  card ids, plus totals, cards per column, done per project and the age of
  open work. Details in API.md.

### Waiting column

- **Waiting**, between Doing and Review under **In progress**, is for work that
  has started but is held up by someone or something else. Say who or what in
  the card's notes. Agents can move cards there with `move_card`, and the
  project panel counts them in its bar.

### Card numbers per board

Replaced by **Card refs per project** above; these board refs live on as each
card's `legacy_ref`.

Cards were numbered across all boards, so a new board started at #274. Now
every board counts from 1, and a card is known by its board's key and its
number: `SCH-3`.

- **Board keys.** Each board has a short key, made from its name: `My board` →
  `MB`, `School` → `SCH`; a name with no Latin letters gets `B` and the board
  id. Change it under **Settings → This board**. A key is 2 to 6 letters or
  digits, starting with a letter.
- **What you say is what the agent takes.** Every card tool and every
  `/cards/:id` route takes the reference (`SCH-3`, any case) as well as the
  numeric id, so existing scripts keep working. Card responses carry `number`
  and `ref`; boards carry `key`.
- **Search** takes `#3`, `SCH-3` or a bare `3` for a card on the open board.
- **Moving.** A card that moves to another board, alone or with its project,
  takes that board's next number. Numbers are never reused, even after a card
  is deleted for good.
- **Upgrading.** On first start every existing card is numbered on its own
  board in the order it was made, archived ones included, so the numbers you
  knew change once. The upgrade is additive: an older version still runs on the
  new database, and the next start of this one tidies anything it wrote.

### On a phone

Pandan now works on a phone screen (640px wide or less), and with a finger.

- **Top bar fits.** It wraps onto lines instead of running off the screen, so
  the page no longer scrolls sideways. On a phone: board and settings first,
  then the view and project tools, then search.
- **One column at a time.** Tabs above the board (To do, Next, Doing, Review,
  Done) pick the column shown next to the project names. It starts on Doing.
  A computer still shows all five.
- **Long press on a card** opens its menu, which now has **Move to** with the
  five columns. Right-click on a computer shows the same list. The menu opens
  above the finger when it does not fit below, so lifting the finger picks
  nothing. On touch screens cards can no longer be dragged; the menu replaces
  that.
- **Notes drag with a finger.** A finger on a note moves it instead of
  scrolling the board, and a tap with a little wobble still opens the text.
- **Nothing hides behind hover.** On touch screens "+ Add", a note's colour
  dots and its delete button always show, and menu rows are bigger.
- **Project panel** stacks its five card columns on a phone.

## 1.1.0 — 2026-09-16

### The note board

Every board now has a second view: a cork board of sticky notes, next to the
kanban. Switch with **Board | Notes** in the top bar.

- **Loose notes.** A note is not tied to a project or card. It has a title, a
  text, one of the six card colours, and a spot on the board. Drag it anywhere;
  it stays where you drop it.
- **Light formatting.** Text can carry `**bold**`, `__underline__`,
  `~~struck~~` and `- ` bullet lines. A note shows them formatted; click the
  text to edit, and a small toolbar (B, U, S, List) wraps the selection.
  Ctrl+B and Ctrl+U work too. Marks are plain text, never HTML, so a note can
  carry nothing that runs.
- **Live.** A note another tab or an agent writes shows up within a second,
  like cards do.
- **Agents.** Notes are on the REST API (`/boards/:id/notes`, `/notes/:id`).
  An agent key can add and edit notes but not delete one — notes have no
  archive, so deleting is for a person only. There are no MCP tools for notes
  yet.

### Project panel

- **Cards in one row.** The panel is wider, and a project's cards sit in
  all five columns side by side, each scrolling on its own past a few cards.
  A project with sixty cards no longer stretches the panel down the page.
- **Export the update log.** Copy it as Markdown, or download it as
  `<project>-updates.md`.
- **Two columns.** Details on the left, the update log on the right; they
  stack on a narrow window. The cards row sits at the bottom, since the board
  already shows those cards.
- **One bar instead of nine pills.** The counts per column are one stacked
  bar in board order, with a legend and a single line for total, open,
  flagged and checklist. The Done segment is the percent done.

### Board

- **Hebrew reads right to left.** Every card, note, field and log entry
  picks its own direction from its first letter, so Hebrew and English sit
  side by side on the same board.
- **Archive in the top bar.** The archive was only reachable from the bottom
  of Settings. It now has its own button, and it lists archived projects with
  a Restore button — before, an archived project could not come back.
- **Archive a whole project** from its panel, next to Delete. It asks first
  and says nothing is deleted.
- **Column headers scroll with the board** instead of sticking to the top.

### Fixed

- Text sent from Windows through `curl -d '...'` arrived with broken
  characters (an em dash became `�`, Hebrew became `?????`). The agent skill
  now sends bodies on stdin, which keeps UTF-8 intact.

## 1.0.0 — 2026-09-02

First release: boards, projects, cards with checklists, labels, due dates,
flags, an archive, live updates, agent keys, a REST API and an MCP server
with 19 tools.
