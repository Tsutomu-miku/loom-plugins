import { ConnectorError } from "./client.mjs";

const mik = "https://mikanani.me/api/v1/";
const bgm = "https://api.bgm.tv/calendar";
const issue = (code) => {
  throw new ConnectorError(code);
};
const label = (value) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u202a-\u202e]/g, "")
        .trim()
        .slice(0, 180)
    : "";
const norm = (value) =>
  label(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\p{Z}]/gu, "");
const idOK = (x) => Number.isSafeInteger(x) && x > 0;
const names = ["", "繁中", "简中", "繁日双语", "简日双语"];
const hour = 3600000;

// Only fixed public origins. Never pass connector credentials, user URLs or redirects.
export async function publicJson(url, signal) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  const res = await fetch(url, {
    signal: stop,
    redirect: "error",
    headers: {
      "User-Agent": "Tsutomu-miku/Loom/1.0 (https://github.com/Tsutomu-miku/loom-plugins)",
      accept: "application/json",
    },
  });
  if (!res.ok) {
    await res.body?.cancel();
    issue("anime_feed_unavailable");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) issue("anime_feed_too_large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// A group name, Japanese audio, or "dual audio" is not evidence of subtitles.
export function parseRelease(title) {
  if (typeof title !== "string" || title.length > 650) return;
  const s = title
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[【「]/g, "[")
    .replace(/[】」]/g, "]")
    .replace(/簡/g, "简")
    .replace(/體/g, "体")
    .replace(/雙/g, "双")
    .replace(/語/g, "语")
    .replace(/無/g, "无");
  if (
    /合集|全集|合辑|合輯|打包|批量|\b(?:BATCH|OVA|OAD|SP\d*|NCOP|NCED|PV|TRAILER|OST|MOVIE)\b|预告|特別篇|特别篇|剧场版|劇場版|[0-9]\s*(?:[-~+&～至、]|\.\.)\s*(?:EP?)?\d|\d+\.\d+\s*(?:话|話|集|\])|无\s*(?:中(?:文)?|内嵌)?字|无中文|生肉|\b(?:RAW|RAWS|NO[ ._-]?SUBS?|ENG(?:LISH)?[ ._-]?ONLY)\b|字幕组招募/.test(
      s,
    )
  )
    return;
  const episodes = [
    ...s.matchAll(
      /(?:\[\s*(?:EP?\s*)?|第\s*|\bS\d{1,2}E|\bEP\s*|\s[-–—]\s+)(\d{1,3})(?:V\d)?(?=\s*(?:话|話|集|完|END|FIN|\]|\[|$)|\s)/g,
    ),
  ];
  const numbers = new Set(episodes.map((m) => Number(m[1])));
  if (numbers.size !== 1 || !episodes.length || numbers.has(0)) return;
  const tags = s.slice(episodes.at(-1).index + episodes.at(-1)[0].length)
    .replace(/(?:中日|日中|简日|繁日)(?:双语|双)?(?:音轨|音軌|配音|音频|音頻)/g,"");
  if (/无(?:简|繁|中)|不含中|仅日字|僅日字|无翻译|无翻譯/.test(tags)) return;
  const simp =
    /简(?:体|中|日|繁)|中简|\[(?:GB|SC)\]|\bGB2312\b|(?:^|[^A-Z])(?:CHS|ZHS|ZH[-_]?(?:HANS|CN))(?=[^A-Z]|JP|JPN)/.test(
      tags,
    );
  const trad = /繁(?:体|中|日|简)|中繁|(?:^|[^A-Z])(?:CHT|ZHT|BIG5|ZH[-_]?(?:HANT|TW))(?=[^A-Z]|JP|JPN)/.test(
    tags,
  );
  const bilingual =
    /中日|日中|[简繁](?:体|中)?(?:[简繁])?日|日[简繁]|(?:CH[ST]|ZH[ST])[-_+& /]*(?:CH[ST][-_+& /]*)?(?:JPN?|JA)(?![A-Z])/.test(
      tags,
    );
  const rank = bilingual ? (trad && !simp ? 3 : 4) : simp ? 2 : trad ? 1 : 0;
  if (rank) return { episode: Number(episodes[0][1]), rank, language: names[rank] };
}

function published(text) {
  if (typeof text !== "string" || !/^\d{4}-\d\d-\d\dT/.test(text)) return NaN;
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(text) ? text : text + "+08:00");
}

export function selectEpisodes(rows, sub, now) {
  const choices = new Map();
  for (const row of rows) {
    const time = published(row.publishedAt);
    if (
      row.bangumiId !== sub.id ||
      !Number.isFinite(time) ||
      time > now ||
      !/^[a-f0-9]{40}$/i.test(row.hash) ||
      !idOK(row.id)
    )
      continue;
    const parsed = parseRelease(row.title);
    if (!parsed || sub.done?.[parsed.episode] || parsed.episode < (sub.fromEpisode ?? 1)) continue;
    const old = choices.get(parsed.episode);
    const better = !old || parsed.rank > old.rank || (parsed.rank === old.rank && row.id > old.release);
    const first = Math.min(old?.first ?? time, time);
    const pick = better
      ? {
          ...parsed,
          release: row.id,
          hash: row.hash.toLowerCase(),
          group: label(row.subtitleGroupName),
          title: label(row.title),
          time,
        }
      : old;
    choices.set(parsed.episode, { ...pick, first });
  }
  // Do not backfill an existing episode when another group releases it later.
  return [...choices.values()]
    .filter((x) => sub.fromEpisode || x.first >= sub.since)
    .map((x) => ({ ...x, ready: x.rank >= 3 || now - x.first >= 6 * hour }))
    .sort((a, b) => a.episode - b.episode);
}

const show = (item) => ({
  id: item.id,
  title: label(item.title),
  original: label(item.titleOriginal),
  date: item.startDate?.slice(0, 10),
});
const bgmId = (item) =>
  Number(/^https?:\/\/(?:bgm\.tv|bangumi\.tv|chii\.in)\/subject\/(\d+)\/?$/.exec(item.bangumiUrl)?.[1]);
const day = (time) => new Date(time + 8 * hour).toISOString().slice(0, 10);

export function feeds(get = publicJson) {
  async function page(path, signal) {
    const value = await get(mik + path, signal);
    if (!Array.isArray(value?.items)) issue("mikan_invalid_response");
    return value;
  }
  async function detail(id, signal) {
    const value = await get(mik + "bangumi/" + id, signal);
    if (value?.id !== id || !label(value.title)) issue("mikan_not_found");
    return { ...show(value), subjectId: bgmId(value) || undefined };
  }
  async function search(keyword, signal) {
    const list = (await page("bangumi", signal)).items;
    const q = norm(keyword);
    const map = new Map(
      list
        .filter(
          (v) => idOK(v.id) && [v.title, v.titleOriginal, v.romanTitle].some((t) => norm(t).includes(q)),
        )
        .map((x) => [x.id, show(x)]),
    );
    if (q && map.size < 10) {
      const more = await page("search?q=" + encodeURIComponent(keyword) + "&pageSize=100", signal);
      for (const row of more.items)
        if (idOK(row.bangumiId) && !map.has(row.bangumiId))
          map.set(row.bangumiId, { id: row.bangumiId, title: label(row.bangumiTitle) });
    }
    return [...map.values()].slice(0, 30);
  }
  async function ranked(rule, now, signal) {
    const [season, calendar] = await Promise.all([page("bangumi", signal), get(bgm, signal)]);
    if (!Array.isArray(calendar) || !calendar.length) issue("bangumi_invalid_response");
    const candidates = [];
    for (const b of calendar.flatMap((x) => x.items)) {
      if (
        !idOK(b?.id) ||
        b.type !== 2 ||
        !(b.rating?.score >= rule.minScore && b.rating.total >= rule.minVotes) ||
        !b.air_date ||
        b.air_date < day(now - 90 * 24 * hour) ||
        b.air_date > day(now)
      )
        continue;
      const matches = season.items.filter(
        (m) =>
          idOK(m.id) &&
          m.type === "TV" &&
          [m.title, m.titleOriginal].some(
            (t) => norm(t) && [norm(b.name_cn), norm(b.name)].includes(norm(t)),
          ),
      );
      if (matches.length === 1)
        candidates.push({
          ...show(matches[0]),
          subjectId: b.id,
          score: b.rating.score,
          votes: b.rating.total,
        });
    }
    const verified = [];
    for (const c of candidates.sort((a, b) => b.score - a.score).slice(0, 15)) {
      const match = await detail(c.id, signal);
      if (match.subjectId === c.subjectId && !verified.some((v) => v.id === c.id)) verified.push(c);
    }
    return verified;
  }
  async function releases(id, signal) {
    const rows = [];
    for (let i = 1; i <= 3; i++) {
      const part = await page("bangumi/" + id + "/episodes?pageSize=100&page=" + i, signal);
      rows.push(...part.items);
      if (!part.hasMore) break;
    }
    return rows;
  }
  return { search, detail, ranked, releases };
}
