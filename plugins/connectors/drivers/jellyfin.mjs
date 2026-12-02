import { assertion, list, metric, number, string } from "./common.mjs";

export const apiCatalog = [
  { id: "system", name: "系统信息", en: "System info", path: "/System/Info" },
  { id: "counts", name: "媒体统计", en: "Media counts", path: "/Items/Counts" },
  { id: "sessions", name: "播放会话", en: "Playback sessions", path: "/Sessions" },
  { id: "items", name: "媒体列表", en: "Media items", path: "/Items", defaultQuery: {
    Recursive: true, IncludeItemTypes: "Movie,Series", SortBy: "DateCreated", SortOrder: "Descending", Fields: "MediaStreams,Path", Limit: 20,
  } },
  { id: "libraries", name: "媒体库", en: "Libraries", path: "/Library/VirtualFolders" },
];
export function jellyfin(record, client) {
  const token = record.secrets.apiKey;
  const request = (path, options = {}) => client.request(path, { ...options, headers: {
    "x-emby-token": token, authorization: 'MediaBrowser Token="' + token + '"',
  } });
  const check = async signal => {
    const reply = await request("/System/Info", { signal });
    assertion(typeof reply.body?.Version === "string", "unexpected_response");
    return { version: string(reply.body.Version), latencyMs: reply.latencyMs };
  };
  async function status(input, signal, recent = true) {
    const [system, counts, sessions, items] = await Promise.all([
      check(signal), request("/Items/Counts", { signal }), request("/Sessions", { signal }),
      recent ? request("/Items", { signal, query: { SortBy: "DateCreated", SortOrder: "Descending",
        Recursive: true, IncludeItemTypes: "Movie,Series", Limit: input.limit ?? 10 } }) : null,
    ]);
    assertion(Array.isArray(sessions.body) && typeof counts.body === "object" && counts.body !== null, "unexpected_response");
    return { ...system, counts: { movies: number(counts.body.MovieCount), series: number(counts.body.SeriesCount),
      songs: number(counts.body.SongCount), albums: number(counts.body.AlbumCount) },
      playing: sessions.body.flatMap(row => row.NowPlayingItem ? [{ user: string(row.UserName),
        name: string(row.NowPlayingItem.Name), paused: row.PlayState?.IsPaused === true,
        playState: row.PlayState, transcoding: row.TranscodingInfo }] : []).slice(0, 50),
      playingCount: sessions.body.filter(row => row.NowPlayingItem).length,
      recent: list(items?.body?.Items).slice(0, input.limit ?? 10).map(row => ({
        id: string(row.Id), name: string(row.Name), type: string(row.Type), year: number(row.ProductionYear),
      })) };
  }
  return {
    check, request,
    async mediaEvents(signal) {
      const { body } = await request("/Items", { signal, query: { SortBy: "DateCreated", SortOrder: "Descending",
        Recursive: true, IncludeItemTypes: "Movie,Series,Episode", Fields: "DateCreated", Limit: 250 } });
      assertion(Array.isArray(body?.Items), "unexpected_response");
      return body.Items.slice(0, 250).map(row => ({ id: string(row.Id, 64),
        title: string(row.Name, 200), at: Date.parse(row.DateCreated) }));
    },
    async summary(signal) {
      const data = await status({}, signal, false);
      return { status: "ok", metrics: [metric("电影", "Movies", data.counts.movies), metric("剧集", "Series", data.counts.series),
        metric("音频", "Songs", data.counts.songs), metric("正在播放", "Playing", data.playingCount)],
      items: data.playing.slice(0, 3).flatMap(row => row.name ? [{ label: row.name, detail: row.user }] : []) };
    },
    actions: { jellyfin_status: status, async jellyfin_scan(_input, signal) {
      await request("/Library/Refresh", { method: "POST", signal }); return { started: true };
    } },
  };
}
