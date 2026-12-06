# External context service

The optional `memory` service accepts `ingest(sourceId, items, { retentionDays })`.
Use a stable source ID matching `[a-z0-9][a-z0-9._:-]{1,63}` and send at most 100 items
per call. Each item has a source-scoped `dedupKey`, an optional ISO `occurredAt`,
`title`, `content`, `tags`, and scalar `meta` such as `sender`, `url`, or `kind`.
The return value counts inserted, duplicate, and expired items.

The original Markdown is stored under `sources/<sourceId>/YYYY-MM-DD.md` by UTC
occurrence date. The retention policy is per source, defaults to 365 calendar days,
and accepts 7–365 days. SQLite indexes the Markdown. `listSources()` returns
source IDs, entry counts, and last write timestamps. `purgeSource(sourceId)`
removes that source's dated archives and their index rows.

Use `search(query, { source, tags, limit })` for cross-document discovery.
The archive accepts plain text and bounded metadata. Source plugins should
remove their own credentials and any private fields before calling the service.

## Personal Wiki

Markdown remains the source of truth. Core notes use `USER.md` and `MEMORY.md`.
Existing `daily/YYYY-MM-DD.md` and external archives keep their format. Topic pages
live at `wiki/<category>/<slug>.md`. Category and slug use lowercase ASCII letters,
digits, dashes, or underscores. Wiki YAML metadata supports `title`, `category`,
`tags`, `summary`, `updatedAt`, and `sources`. Refer to another topic with
`[[category/slug]]`. The directory contains metadata and a content hash. Read
individual pages for Markdown and backlinks.

- `memory.list_pages` lists the core and topic directory. `memory.read_page`
  reads a specific path. `memory.search` also accepts `layer`, `category`,
  `source`, `tags`, and `includeArchived`.
- `memory.write_page` creates or replaces a page. For a small change, read it
  and pass an unambiguous `oldText` and `newText` to `memory.edit_page`.
- `memory.reorganize` takes `from` and `to` for moves, `paths` and `to`
  for merges, or `from` for archive and restore. Archived paths start with
  `archive/wiki/`. Moving or merging updates incoming Wiki references.
- `memory.list_revisions` gives recent changes and their diffs. `memory.rollback`
  reverts a whole change if its affected files still match that revision.
  Clearing or expiring an external source also removes its recoverable
  revision contents.

Memory's Wiki organizer consumes incremental daily, external, and optionally Bot
conversation material. It runs with a bridge scoped to Memory. Use
`memory.organize` with `dryRun: true` for a read-only preview or `force: true`
to review when no new material is queued. Daily scheduling is initially disabled.
The Loom Bot setting for sharing recent conversations controls whether the
organizer can read them.
