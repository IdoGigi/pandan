# Pandan for Claude Code

A Claude Code plugin that shows which Pandan card a session is working on,
and tells the agent which card that is.

The board shows everything in progress. It cannot tell you which card *this*
session holds: with two sessions running, Doing has several cards and nothing
links a session to one. The plugin runs inside the session, so it can.

## How it knows

It watches the agent's own calls to the Pandan MCP tools.

- A card the agent moves to **Doing**, or makes there, becomes the session's card.
- Moved to **Waiting**, it stays the session's card, held up.
- Moved to **Review** or **Done**, archived, or moved back to To do or Next,
  the session has no card.
- Reading a card never claims it.

Details come from the same MCP connection the agent uses, so there is no
address or key to set up. Nothing on the Pandan server changes.

Every 30 seconds it reads the card from the board again. A card you move to
Done in the browser leaves the session, and the agent hears so with your
next prompt.

The card is kept with the conversation, so a resumed session brings it back.

## What you see

| Where | What |
| --- | --- |
| Status line | `▶ CRC-12 Fix login redirect · 2/5 · 3h` (`⏸` while waiting, then the flag and due date) |
| Row above the prompt | The card, the next unticked checklist item, a late or flagged mark, and **Card** and **Hide** buttons |
| Side panel | The card in full: move buttons, the checklist (click an item to tick it), notes, the project's last updates, and the cards this session moved |
| Desktop widget | The minimized panel: ref, title, checklist, time |
| Beside your prompt | One line for the agent naming its card, sent only when the card changes |

The panel opens by itself when a session gets a card, where the window has
room for a sidebar. Otherwise open it with `/pandan`.

## The command

```
/pandan            open the card panel
/pandan done       move the session's card to Done (also: review, wait, doing)
/pandan CRC-12     make CRC-12 the session's card
/pandan clear      stop following the card (the board is not touched)
/pandan refresh    read the card from the board again
/pandan band       show or hide the row above the prompt
```

A move you make with `/pandan` or the panel is passed on to the agent, so it
does not move the card again.

## Install

`npm run connect` in the Pandan folder installs it, with the MCP server and
the skill. By hand, at the prompt of a terminal session:

```
/plugin install pandan --marketplace IdoGigi/pandan
```

From a shell:

```bash
claude plugin install pandan --marketplace IdoGigi/pandan
```

From a checkout, give the folder instead, so edits show at the next session:

```bash
claude plugin install pandan --marketplace /path/to/pandan
```

It needs a Claude Code version that loads plugin hooks modules (built on
2.1.347), and the Pandan MCP server connected (see the main README). Plugins
load when a session starts, so open a new one after installing.

Where the board runs does not matter. The plugin never calls it directly; it
uses Claude Code's own MCP connection, whether that is `pandan` from
`npm run connect`, a server you added by hand pointing at a hosted board, or a
claude.ai connector named Pandan (it shows in `/mcp` as `claude.ai Pandan`).
Leave the `server` setting empty for the connector: it follows any server with
"pandan" in its name.

To update or remove it:

```bash
claude plugin update pandan@pandan
```

```bash
claude plugin uninstall pandan@pandan
```

## Settings

Change them with `/plugin configure pandan@pandan`.

| Setting | Default | What it does |
| --- | --- | --- |
| `server` | empty | The Pandan MCP server's name as `/mcp` lists it. Empty: any server whose name says pandan. `npm run connect` sets `pandan` |
| `refreshSeconds` | 30 | How often the card is read from the board |
| `promptContext` | on | Tell the agent its card beside your prompt |
| `openPanel` | on | Open the panel when the session gets a card |
| `boardUrl` | empty | The board's address, shown in the panel |

## Working on it

```
hooks/register.tsx   the hooks: following calls, the status line, the row, the panel, /pandan
hooks/logic.ts       the pure parts: reading answers, deciding the card, the words
types/index.d.ts     the values the plugin keeps for a session
tests/               the plugin's tests, against a fake board
```

```bash
npm run plugin:check   # claude plugin validate
npm run plugin:test    # claude plugin test
```

It is TypeScript, unlike the server: Claude Code loads it as it is, with no
build step, and type-checks it against its own plugin API.
