# Pinwall — folders inside a project (v1.5) — design

Date: 2026-12-03 · Status: **one level of folders approved by the owner on 2026-12-03** ·
Issue: #8 · Builds on: `2026-11-10-pinwall-design.md`, `2026-11-13-pinwall-personal-spaces-design.md`
and `2026-11-18-pinwall-agent-tools-design.md` (all still binding wherever this document says
nothing).

Markers, as in the earlier specs:
- **(owner):** decided by the owner, or said publicly on #8 and approved by the owner.
- **(builder's call):** decided while writing; the owner can change it without a new round.

---

## 1. Why

A project holds a flat list of artifacts. Reporters on #8 want to group them: all the docs of one
feature together, or a project's design docs apart from its prototype pages. Tags exist in the API
but the web app neither shows nor edits them, so they are no substitute.

The reply on #8 promised (owner):

- one level of folders; an artifact sits in one folder or at the top of the project;
- folders follow the project's access;
- deleting a folder moves its artifacts back to the top instead of deleting them;
- agents get a `folder` argument when publishing.

## 2. Non-goals for v1.5

- Folders inside folders. The name may not contain `/`, which keeps paths open for later.
- An artifact in several folders (that is what tags are for).
- Showing or editing tags in the web app.
- An MCP tool to move, rename or delete artifacts or folders. Agents place a new artifact with
  `folder`; people move artifacts in the web app or through the REST API.
- Folder-level access, sharing or share links. A folder is only a grouping.
- Sorting folders by hand. Folders are listed by name.

## 3. Data model

Migration `0005_folders`, portable as 0003/0004 are (STRICT tables on SQLite, `bigintCol`).

```
folders
  id          text primary key            -- 'fld_' + the same id scheme as prj_/art_
  project_id  text not null references projects(id) on delete cascade
  name        text not null               -- as typed, trimmed
  name_key    text not null               -- folderKey(name): NFC, lower-cased; unique per project
  created_by  text references users(id) on delete set null
  created_at  bigint not null
  updated_at  bigint not null
  unique (project_id, name_key)

artifacts.folder_id  text null references folders(id) on delete set null
index artifacts_folder_id_idx on artifacts(folder_id)
```

- **Invariant:** an artifact's folder belongs to the artifact's project. Every write that sets
  `folder_id` or `project_id` keeps it (§5); a test checks it after each.
- `name_key` is computed in TypeScript (`folderKey`, in `packages/shared` so the web app and the
  server agree): `name.trim().normalize('NFC').toLowerCase()`. Names compare without case, so an
  agent's `folder: "design docs"` finds "Design docs". SQL `lower()` is not used: SQLite's only
  folds ASCII.
- A folder name is a `Label` (trimmed, 1–100 characters) that contains no `/` and no control
  characters (builder's call).
- At most **200 folders per project** (builder's call): enough for any real grouping, small enough
  to list them all without paging.
- `ON DELETE SET NULL` is a safety net. Deleting a folder clears `folder_id` explicitly in the same
  transaction (§5.3), so the rule does not depend on SQLite's `foreign_keys` pragma.
- Backup and restore copy every table; `folders` joins the table list there, before `artifacts`
  in restore order since artifacts reference it. A backup from 1.4 restores into 1.5 (no folders);
  one from 1.5 is refused by 1.4 as any newer backup is.
- Moving a project to another person (`transfer.ts`) carries its folders with it: they are rows of
  the project. Deleting a user's empty projects (`purge.ts`) removes their folders by the cascade.

## 4. Who may do what

Team mode (`seesAll`): everyone signed in, as for projects and artifacts today.

Personal mode, a new `SpaceAction` **`manageFolders`**: owner yes, editor yes, viewer no
(builder's call: folders only group, and deleting one deletes nothing).

| Action | Needs |
| --- | --- |
| List a project's folders | sees the project (viewers too, and everyone-projects) |
| Create, rename or delete a folder | `manageFolders`; project not archived (409) |
| Put an artifact in a folder, or take it out | `editArtifact` on the artifact (editor: own only), as renaming |
| Publish a new artifact into a folder | `publish`; a folder that does not exist yet is created, which `publish` allows (owner and editor have both) |

## 5. Server

### 5.1 Domain (`domain/folders.ts`)

`listFolders(db, scope, projectId)`, `createFolder`, `renameFolder`, `deleteFolder`, and
`resolveFolder(trx, projectId, name, { create })` for publishing. Each write follows the patterns
of `projects.ts` and `artifact-edit.ts`: the project is one `scope` sees (404 otherwise), it is
held with `holdRoleIn` in personal mode, `assertCan(..., 'manageFolders')`, 409 when archived.
A duplicate name in the project is 409 `conflict` with `details.field` `name`, whether it is caught
by a read first or by the unique index (both dialects' unique-violation errors map to it). Folder
counts (artifacts per folder) are read in one grouped query, like `withArtifactCounts`.

### 5.2 Artifacts

- `updateArtifact` takes `folderId?: string | null`. `null` takes the artifact out of its folder.
  A folder id must name a folder of the artifact's project (after a move, of the target project);
  another project's folder, or one that does not exist, is 404 `not_found` with
  `details.field` `folder_id`. Changing `project_id` without `folder_id` clears the folder.
  It counts as an update (`updated_at` moves) like a rename; no reindex.
- `listArtifacts` takes `folderId?: string | 'none'`. `'none'` keeps artifacts in no folder.
  It combines with `project_id`, `tag` and `q`.
- `toArtifactSummary` adds `folder: { id, name } | null`, loaded for all rows in one query.

### 5.3 Deleting a folder

One transaction: `update artifacts set folder_id = null where folder_id = ?` (without touching
`updated_at`: the artifacts did not change), then delete the folder. Returns 204.

### 5.4 Publishing

The publish target for a **new artifact** (`project_id`, `name`, `tags` in `PublishTarget` and in
the MCP tools) gets `folder?: string` — a folder **name**. In the publish transaction it resolves
against the target project with `folderKey`; a folder that does not exist is created then (counted
against the 200 cap; over it, 409 before anything is stored). With `artifact_id` (a new version)
`folder` is refused like the other new-artifact fields: a new version stays where it is.

### 5.5 REST API (`/api/v1`)

| Route | Body | Answer |
| --- | --- | --- |
| `GET /projects/{id}/folders` | — | `{ items: Folder[] }`, by name, all of them (no cursor) |
| `POST /projects/{id}/folders` | `{ name }` | 201 `Folder` |
| `PATCH /folders/{id}` | `{ name }` | 200 `Folder` |
| `DELETE /folders/{id}` | — | 204; its artifacts move to the top |
| `GET /artifacts?folder_id=fld_…` / `folder_id=none` | — | filtered list |
| `PATCH /artifacts/{id}` | `{ folder_id: string \| null }` | the artifact |

`Folder` = `{ id, project_id, name, artifact_count, created_by, created_at, updated_at }`. Schemas
live in `packages/shared` with the others; the OpenAPI descriptions say the rules of §4.
`folder_id` with an unknown or invisible folder lists nothing rather than 404 (a filter, like
`tag`) (builder's call).

### 5.6 MCP

- `create_publish_session` and `publish_inline`: optional `folder` (a name) beside `project_id`,
  `name`, `tags`. Description, one line: "Folder of the project to put the new artifact in, by
  name; made if missing."
- `get_project`: lists the project's folders (name, artifact count) after its instructions, only
  when it has any.
- `list_artifacts`: optional `folder` (a name; `""` for artifacts in no folder) when `project_id`
  is given; each line shows the artifact's folder when it has one.
- `skills/pinwall/SKILL.md` stays as it is (it is at its size cap); the tool descriptions carry
  the argument.

## 6. Web app

- **Project page** (`/projects/:projectId`): the folders come first, as tiles in grid view and rows
  in list view (folder icon, name, artifact count), then the artifacts at the top of the project.
  Search inside the page (if any) and the view toggle keep working.
- **Folder page** (`/projects/:projectId/folders/:folderId`): header with a breadcrumb
  (project name → folder name), the folder's artifacts, upload into the folder (button and drop),
  and a menu with **Rename** and **Delete folder** for those who may `manageFolders`. The delete
  dialog says how many artifacts move to the top of the project. After delete, go back to the
  project page.
- **New folder:** a button on the project page for those who may `manageFolders`; a dialog with
  the name (errors: required, has `/`, already exists).
- **Move to folder:** in the review page's menu and on each artifact card/row's menu (where there
  is one), for those who may change the artifact (`can_manage`, or team mode): a dialog with the
  project's folders and "Top of the project"; it can create a new folder inline only if that
  is simple (builder's call). Toast on success.
- **Where it sits:** the review page's top bar and the artifact meta in All artifacts and search
  show the folder name with the project name ("Project / Folder") when there is one.
- **Uploads** from a folder page publish into that folder (`folder` with the folder's name).
- Every string is a `web.*` key in `en.json`; `pnpm i18n:check` passes.
- Empty states: an empty folder says so and offers upload; a project with only folders shows no
  "no artifacts" state at the top.

## 7. Tests

- Migration: up on SQLite and Postgres; artifacts keep `folder_id` null.
- Domain/API, on both dialects: create/rename/delete, duplicate names in any case (409), names with
  `/` (400), the 200 cap, archived project (409), personal-mode roles (viewer 403, editor allowed,
  editor moving another's artifact 403), everyone-project viewers can list but not create, team
  mode, delete moves artifacts to the top without changing their `updated_at`, the invariant after
  a project move with and without `folder_id`, folder of another project (404), list filters
  (`folder_id`, `none`, with `q`), `folder` in artifact summaries.
- Publish: new artifact into an existing folder, into a new one (created), case-insensitive match,
  over the cap (nothing stored), `folder` with `artifact_id` refused; MCP tools likewise, and
  `get_project` / `list_artifacts` output.
- Backup/restore round trip with folders.
- Web: project page with folders, folder page, new/rename/delete dialogs, move dialog, upload into
  a folder, rights (viewer sees no folder controls).
- E2E (Playwright): create a folder, upload into it, move an artifact out to the top, delete the
  folder; artifacts survive.

## 8. Docs

CHANGELOG `## Unreleased` (Added: folders, #8; Upgrading: migration `0005_folders` runs on start,
no action needed), `docs/spaces.md` (the role table gets folders), `docs/connect-an-agent.md` or
`docs/authoring.md` where publishing arguments are described (`folder`).
