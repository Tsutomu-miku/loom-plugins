# Connector API guide

Call `connectors.list` for enabled connector IDs and endpoint examples. Query with
`connectors.query` and a connector ID, an absolute API path, and optional query
parameters. Loom supplies the stored authentication. Each call is GET-only.

## MoviePilot

- `/api/v1/history/transfer` takes `page` (1-based) and `count`. The v3 envelope
  contains `data.list` and `data.total`. A history row uses boolean `status`
  (false = failed), `errmsg` (failure reason), `src` and `dest` (paths), `mode`,
  `type`, `title`, and `date`. A failed row may have an empty destination.
  Newer v3 builds can also return `failure_stage`, `recovery_action`,
  `retry_count`, `retry_exhausted` and `auto_paused`.
- To answer “查询 MoviePilot 最近整理失败的记录和失败原因”, call
  `connectors.query` with path `/api/v1/history/transfer`, query
  `{"page":1,"count":50}`, filter `{"field":"status","equals":false}`, and
  `limit:3`. Read `data.data.list` from the action data, report the actual
  `errmsg`, and distinguish `scanComplete:false` from exhausting history.
  Filtered queries scan at most five pages. Advance `page` for older results.
- `/api/v1/subscribe/`, `/api/v1/download/`, `/api/v1/site/` and
  `/api/v1/plugin/` list subscriptions, download tasks, sites and plugins.
  Availability depends on the upstream version and account. The statistics
  endpoint `/api/v1/dashboard/statistic` includes `data.movie_count`,
  `data.tv_count` and `data.episode_count`. `/api/v1/media/search` takes `title`
  and may require a user JWT even on a token-enabled server.

## qBittorrent

- `/api/v2/transfer/info` returns `dl_info_speed`, `up_info_speed`,
  `connection_status` and limits.
- `/api/v2/torrents/info` returns an array with `hash`, `name`, `state`,
  `progress` and `tracker`. It accepts `limit`, `offset` and `filter` such as
  `errored`, `downloading`, `seeding` and `paused` (version-dependent).
- `/api/v2/torrents/trackers` takes a torrent `hash`. Inspect each row's `status`
  and `msg` for the tracker error. `/api/v2/torrents/files` also takes `hash`
  and exposes file name, size and progress. `/api/v2/log/main` can use `last_known_id`.
  `/api/v2/torrents/categories` returns the category map.

## Jellyfin

- `/System/Info` gives `Version`, `/Items/Counts` gives fields such as
  `MovieCount` and `SeriesCount`, and `/Sessions` gives `NowPlayingItem`,
  `PlayState` and `TranscodingInfo` where applicable.
- `/Items` returns `Items` and `TotalRecordCount`. Use `StartIndex`, `Limit`,
  `Recursive=true`, `IncludeItemTypes=Movie,Series`, `SortBy=DateCreated`,
  `SortOrder=Descending` and `Fields=MediaStreams,Path` for recent items and
  their tracks. `/Library/VirtualFolders` lists libraries.

## Mihomo

- `/proxies` gives a `proxies` map with group `type`, `now`, `all` and
  delay `history`. `/connections` gives the `connections` array with
  `metadata`, `chains`, `rule`, `rulePayload`, `download` and `upload`.
- `/rules` gives `rules`. `/providers/proxies` gives the `providers` map.
  `/configs` exposes runtime `mode` with credential fields redacted. Version
  is available at `/version`.

## Filtering and output

On array data, use one scalar `equals` (including false) or case-insensitive
`contains`, or both, on a dotted field. The returned upstream envelope keeps
each returned record intact, apart from redaction. `scannedRows`, `pagesScanned`,
`returnedRows`, `totalMatched`, `upstreamTotal`, `scanComplete` and
`truncated` explain the scope. `totalMatched` is for the scanned sample.
Reduce page size or result limit for large responses.

Authentication endpoints, credential-export routes and known mutation paths
are blocked. Write use cases require an explicitly defined write Action and
connector write access. An administrator can add declared GET, POST and PUT
endpoints for any driver.
