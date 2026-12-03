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
