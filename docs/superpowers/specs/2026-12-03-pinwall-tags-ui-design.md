# Pinwall — tags in the web app (v1.6) — design

Date: 2026-12-03 · Status: **planned for 1.6 by the owner on 2026-12-03** · Issue: #13 (from #8) ·
Builds on: `2026-11-10-pinwall-design.md`, `2026-11-13-pinwall-personal-spaces-design.md` and
`2026-12-03-pinwall-folders-design.md` (all still binding wherever this document says nothing).

Markers, as in the earlier specs:
- **(owner):** decided by the owner, or said publicly on #8/#13 and approved by the owner.
- **(builder's call):** decided while writing; the owner can change it without a new round.

---

## 1. Why

Artifacts have had tags since 1.0: an agent sets them when it publishes, `PATCH /artifacts/{id}`
replaces them, `GET /artifacts?tag=` filters by one, and search finds words in them. The web app
neither shows nor edits them. The reporter of #8 organizes with tags (several per artifact,
nothing to move when work moves) and asked for a real UI beside folders (owner: "labels alongside
folders", planned for 1.6):

- show an artifact's tags on cards, list rows and the review page;
- edit them wherever you can change the artifact;
- filter a project, a folder and All artifacts by tag.

## 2. Non-goals for v1.6

- Changing what a tag is. Tags stay as stored today (`normalizeTags`: NFC, trimmed, inner blanks
  collapsed, lower case, at most 20 per artifact, 1–40 characters each). No colors, no
  descriptions, no tag table, no renaming a tag across artifacts.
- Filtering by several tags at once. One tag at a time, as the API does.
- An MCP tool that changes tags. Agents set tags when publishing, as now.
- A rename UI for artifacts (it may come later; this release adds only tags).

## 3. Server

One new route, read-only:

`GET /api/v1/tags` → `{ items: [{ tag, artifact_count }] }`

- Query: `project_id` (optional), `folder_id` (optional, a folder id or `none`, only with
  `project_id`).
- Counts the artifacts `scope` sees, as `GET /artifacts` lists them with the same `project_id` and
  `folder_id`: without `project_id`, artifacts of archived projects are left out; a `project_id`
  that does not exist or that `scope` does not see is 404; an unknown `folder_id` counts nothing.
- Order: most artifacts first, then by tag (code units, as `sortTags`). At most **100** tags
  (builder's call); there is no cursor. OpenAPI description says so.
- One grouped query (`artifact_tags` join `artifacts`, `whereVisible`), no N+1. Same in SQLite and
  Postgres (counts as numbers).

Nothing else on the server changes. `PATCH /artifacts/{id}` with `tags` and its rules (team mode:
anyone; personal mode: `editArtifact`, editors only their own) are already there.

## 4. Web app

### 4.1 Showing tags

- **Cards (grid) and rows (list):** the artifact's tags as small chips under or beside the meta
  line: the first 3, then "+N" for the rest, with the full list in the chip's accessible name or a
  title. Chips here are text, not controls (the card is one link; no nested interactive elements).
- **Review page:** the tags are visible without opening a menu (builder's call on placement: e.g.
  a tag icon with the count in the top bar that opens a popover listing them, or the chips beside
  the title where there is room; it must fit a 360 px phone without horizontal scroll). An artifact
  without tags shows nothing there for people who cannot edit them.

### 4.2 Editing tags

- **Edit tags…** in the review page's menu (beside Move to folder…), for people who may change the
  artifact (`can_manage`, or team mode), and from the review page's tags control when it has one.
- The dialog: the current tags as removable chips and a text field; Enter or comma adds what was
  typed. What is added is shown as it will be stored (trimmed, blanks collapsed, lower case, no
  duplicates). Refused before sending: an empty tag, one over 40 characters, a 21st tag. Suggestions
  from the project's tags (`GET /tags?project_id=`) as the person types (builder's call on the
  widget; it must work with the keyboard and a screen reader). Save sends the whole set with
  `PATCH /artifacts/{id}`; Cancel or Esc changes nothing. A server refusal shows in the dialog.
- After saving: toast, and the artifact, the lists and the tag counts refresh.

### 4.3 Filtering by tag

- **Project page, folder page and All artifacts** get a tag filter: a row of the tags of what the
  page lists (`GET /tags` with the page's `project_id`/`folder_id`), each with its count, most used
  first; choosing one filters, choosing it again (or "All") clears it. When there are no tags, the
  row is not shown. On a phone the row scrolls sideways inside itself or wraps; the page does not
  scroll sideways.
- The chosen tag lives in the URL as `?tag=`, so a filtered view can be linked and survives a
  reload and Back. A tag in the URL that no artifact has shows the empty state with a way to clear
  the filter.
- **On the project page, a chosen tag lists every artifact of the project with that tag,
  whatever folder it is in** (each showing its place, "Project / Folder"), and hides the folder
  tiles while it is chosen (owner: labels are collections across the project). The folder page
  filters within its folder.
- Uploading while a tag is chosen does not add that tag (builder's call: say nothing about it).

### 4.4 Everything else

- Every string is a `web.*` key in `en.json`; `pnpm i18n:check` passes.
- Query keys and invalidation follow `api/keys.ts` and `api/library.ts`: editing tags, publishing,
  deleting an artifact and moving one refresh tag counts too.

## 5. Tests

- Server, on SQLite and Postgres: `GET /tags` counts and order, visibility (personal mode: only
  projects the person sees; everyone-projects; team mode), archived projects left out without
  `project_id`, `folder_id` and `none`, unknown project 404, the cap of 100, and that it matches
  what `GET /artifacts?tag=` lists.
- Web: chips on cards and rows (+N), the review page's tags (viewer: no edit), the edit dialog
  (normalization shown, limits, suggestions, save, refusal, cancel), the filter row on each page
  (`?tag=` in the URL, clearing, empty state, project page across folders with tiles hidden),
  rights.
- E2E (Playwright): publish with tags as an agent does, see them on the card, filter the project
  by one (an artifact inside a folder appears), edit the tags on the review page, the filter
  counts change; no WCAG 2.1 AA violation.

## 6. Docs

CHANGELOG `## Unreleased` (Added: tags in the web app, #13; no migration), and the user-facing doc
that describes the library or projects (find where folders were documented in 1.5 and add tags
beside them).
