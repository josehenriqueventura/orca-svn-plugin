# Pod — Subversion for Orca

![Pod: the changes panel beside a diff tab](media/cover.png)

**Pod** brings Subversion to [Orca](https://orca.dev): commit, update and resolve conflicts from the
right sidebar; log, blame and full-size diffs in a tab. It works in any SVN working copy opened as an
Orca folder workspace. Inspired by [Hay Git](https://orca.dev/plugins/omerfarukgzr/orca-git-plugin);
no code is shared with it.

## Features

- **Changes**: modified, added, deleted, missing, conflicted and out-of-date items; diff preview;
  commit the selection (or every committable change when nothing is selected); revert with
  confirmation; `svn add` unversioned files; `svn delete` missing ones; resolve conflicts with
  working / mine / theirs / base. Double-click a row to open the file in Orca.
- **Diff tabs**: *Open in tab* shows a change in Orca's center area, styled like Orca's own diff
  cards: inline or side by side, syntax colours (Java and other C-style languages, XML,
  properties, SQL) and word highlights, in your editor's font.
- **Update** (conflicts are postponed and listed), **Cleanup**, and **check the repository** for
  out-of-date items (`svn status -u`).
- **Log**: revisions with paging, message, changed paths and each file's diff in a revision.
- **Blame**: per line revision and author, with lines changed locally marked `local`.
- **Console**: the last 200 svn commands, exit codes, timings and errors.
- **Status bar**: branch (trunk, branch or tag name), revision, change and conflict counts.
  Commands: `Pod: Refresh SVN status`, `Pod: SVN Update`.

| Changes | Diff tab | Log |
| --- | --- | --- |
| ![Changes](media/changes.png) | ![Diff tab](media/diff-tab.png) | ![Log](media/log.png) |

## Requirements

- Orca 1.4.248 or newer, desktop app.
- `svn` 1.9+ on the `PATH` Orca's worker sees (`brew install subversion`).
- Credentials already cached by svn: the plugin runs `svn --non-interactive` and shows
  authentication errors instead of prompting. Run any `svn` command in a terminal once to cache them.
- For diff tabs, open the working-copy root (the folder holding `.svn`) as the workspace.

## Install

In Orca: **Settings → Plugins**, search **Pod**, Install. Or:

```sh
orca plugin install josehenriqueventura/orca-svn-plugin
```

Orca prints a fingerprint for the access the plugin asks for; re-run with `--approve <fingerprint>`.

## How diff tabs work

*Open in tab* writes the diff to `.svn/orca-svn/Diff.svndiff` and opens it; Pod's read-only editor
draws `.svndiff` files. svn ignores files inside its own `.svn` folder, so nothing shows up as
unversioned.

## Limits

- Local workspaces only: SSH and WSL workspaces show "not supported".
- No branch/tag creation, switch, merge, changelists, shelving or patches yet.
- At most 2000 status items are shown; diffs are cut at 400 KB.
- Syntax colours come from a small built-in highlighter, not Orca's editor grammar.

## Security

- svn runs from an argument array, never a shell; every path from the panel is checked to stay
  inside the working copy and passed after `--` (with the trailing `@` svn needs for names with `@`).
- Commit messages go through a private temp file, not the command line.
- `user:password@` in URLs is redacted from errors and the console. The plugin stores no
  credentials.
- The diff tab renders text only (no HTML from the diff) and makes no network requests.

## Develop

```sh
orca plugin validate .
orca plugin test .          # parsers, highlighter, a real svn file:// repository, worker and panel
orca plugin check .         # renders the panel scenarios in src/panel.check.ts
npm install && npx tsc -p . # type-check (needs @types/node)
orca plugin dev watch .     # load into Orca, stream logs, reload on save
```

`src/worker.ts` runs svn (`src/svn/`) and answers the panel (`src/panel.tsx`); `src/protocol.ts`
types both sides; `editor/` is the diff tab. Listing images: `media/src/*.html` rendered with
headless Chrome; the screenshots use made-up demo data (`showcase*` scenarios and
`media/demo/Demo.svndiff`).
