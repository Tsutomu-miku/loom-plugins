export const mik = "https://mikanani.me/api/v1/";
export const bgm = "https://api.bgm.tv/v0/";
export const ensure = (condition, message = "数据源返回异常，请稍后重试") => {
  if (!condition) throw new UserError(message);
};
export class UserError extends Error {}
export const label = (value) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u202a-\u202e]/g, "")
        .trim()
        .slice(0, 180)
    : "";
export const idOK = (x) => Number.isSafeInteger(x) && x > 0;
const names = ["", "繁中", "简中", "繁日双语", "简日双语"];
const hour = 3600000;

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
    .replace(/無/g, "无")
    .replace(/\[\s*(?:19|20)\d{2}(?:[./-]\d\d?[./-]\d\d?)?\s*\]/g, " ")
    // Separate season/title numbering from an episode delimiter before rejecting ranges.
    .replace(
      /(\bS\d{1,2}|\bPART\s*\d{1,2}|(?<!\bEP)(?<!\bE)(?<!第)(?<=[\p{L}])\d{1,2}|(?<=[\p{L}]\s)[2-9])\s+-\s+(?=(?:EP)?\d)/gu,
      "$1 : - ",
    );
  if (
    /合集|全集|合辑|合輯|打包|批量|\b(?:BATCH|OVA|OAD|SP\d*|NCOP|NCED|PV|TRAILER|OST|MOVIE)\b|预告|特別篇|特别篇|剧场版|劇場版|[0-9]\s*(?:[-~+&～至、]|\.\.)\s*(?:EP?)?\d|\d+\.\d+\s*(?:话|話|集|\])|无\s*(?:中(?:文)?|内嵌)?字|无中文|生肉|\b(?:RAW|RAWS|NO[ ._-]?SUBS?|ENG(?:LISH)?[ ._-]?ONLY)\b|字幕组招募/.test(
      s,
    )
  )
    return;
  const episodes = [
    ...s.matchAll(
      /(?:\[\s*(?:EP?\s*)?|第\s*|\bS\d{1,2}E|\bEP\s*|\s[-–—]\s+)(\d{1,4})(?:V\d)?(?=\s*(?:话|話|集|完|END|FIN|\]|\[|$)|\s)/g,
    ),
  ];
  const numbers = new Set(episodes.map((m) => Number(m[1])));
  if (
    [720, 1080, 2160, 4320].some((n) => numbers.has(n)) ||
    numbers.size !== 1 ||
    !episodes.length ||
    numbers.has(0)
  )
    return;
  const prefix = s.slice(0, episodes[0].index);
  const before = [...prefix.matchAll(/\[[^\]]{1,60}\]/g)]
    .map((x) => x[0])
    .filter((x) => /^\[\s*(?:[简繁]|中日|日中|CH[ST]|ZH|GB|BIG5|[ST]C|无|不含)/.test(x))
    .filter((x) => !/字幕[组組]|汉化|漢化|制作|製作/.test(x))
    .join(" ");
  const tags = (before + " " + s.slice(episodes.at(-1).index + episodes.at(-1)[0].length))
    .replace(/简\s*\/\s*繁/g, "简繁")
    .replace(/\[(GB|BIG5|SC|TC)[ _-]JP(?:N)?\]/g, (_, v) =>
      ["GB", "SC"].includes(v) ? "[CHS_JP]" : "[CHT_JP]",
    )
    .replace(/(?:中日|日中|简日|繁日)(?:双语|双)?(?:音轨|音軌|配音|音频|音頻)/g, "");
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

export function published(text) {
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
    const preferred = sub.preferredGroups ?? [];
    const preference = preferred.indexOf(row.subtitleGroupId);
    const weight = preference < 0 ? 0 : preferred.length - preference;
    const quality = sub.resolution === "2160p" ? /2160P|4K/i : /1080P/i;
    const resolution = Number(quality.test(row.title));
    const better =
      !old ||
      parsed.rank > old.rank ||
      (parsed.rank === old.rank &&
        (weight > old.weight ||
          (weight === old.weight &&
            (resolution > old.resolution ||
              (resolution === old.resolution &&
                (time < old.time || (time === old.time && row.id > old.release)))))));
    const first = Math.min(old?.first ?? time, time);
    const pick = better
      ? {
          ...parsed,
          weight,
          resolution,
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
    .map((x) => ({ ...x, ready: x.rank >= 3 || now - x.first >= (sub.wait ?? 6) * hour }))
    .sort((a, b) => a.episode - b.episode);
}
