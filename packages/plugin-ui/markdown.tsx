import { Fragment, type ReactNode } from "react";
import { Button } from "./index";
export function Markdown({
  text,
  copyLabel = "Copy",
  copy,
  open,
}: {
  text: string;
  copyLabel?: string;
  copy?: (code: string) => void;
  open?: (path: string) => void;
}) {
  function inline(line: string) {
    const tokens =
      /\x60([^\x60]+)\x60|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\[\[([a-z0-9_-]+\/[a-z0-9_-]+)\]\]/g;
    const parts: ReactNode[] = [];
    let pos = 0;
    for (const m of line.matchAll(tokens)) {
      parts.push(
        line.slice(pos, m.index),
        <Fragment key={m.index}>
          {m[1] ? (
            <code>{m[1]}</code>
          ) : m[2] ? (
            <strong>{m[2]}</strong>
          ) : m[5] && open ? (
            <button className="lm-wiki-link" onClick={() => open("wiki/" + m[5] + ".md")}>
              {m[5]}
            </button>
          ) : /^https?:\/\//i.test(m[4]) ? (
            <a href={m[4]} target="_blank" rel="noopener noreferrer">
              {m[3]}
            </a>
          ) : (
            m[0]
          )}
        </Fragment>,
      );
      pos = m.index + m[0].length;
    }
    return [...parts, line.slice(pos)];
  }
  const source = open
    ? text
        .replace(/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/, "")
        .replace(/^<!-- loom-memory [^\n]+ -->\n?/gm, "")
    : text;
  const lines = source.split(/\r?\n/),
    blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const key = i,
      line = lines[i++];
    if (!line.trim()) continue;
    if (/^\x60{3}/.test(line)) {
      const start = i;
      while (i < lines.length && !/^\x60{3}/.test(lines[i])) i++;
      const code = lines.slice(start, i++).join("\n");
      blocks.push(
        <div key={key} className="loom-bot-code">
          {copy && (
            <>
              <span>{line.slice(3).trim().slice(0, 32) || "code"}</span>
              <Button data-copy-code="" onClick={() => copy(code)}>
                {copyLabel}
              </Button>
            </>
          )}
          <pre>
            <code>{code}</code>
          </pre>
        </div>,
      );
      continue;
    }
    const h = /^(#{1,6})\s+(.+)$/.exec(line);
    if (h) {
      const Heading = (["h2", "h3", "h4", "h5"] as const)[Math.min(h[1].length - 1, 3)];
      blocks.push(<Heading key={key}>{inline(h[2])}</Heading>);
      continue;
    }
    const ordered = /^\d+[.)]\s+/,
      bullet = /^[-+*]\s+/,
      prefix = ordered.test(line) ? ordered : bullet;
    if (prefix.test(line)) {
      const List = prefix === ordered ? "ol" : "ul";
      while (i < lines.length && prefix.test(lines[i])) i++;
      blocks.push(
        <List key={key}>
          {lines.slice(key, i).map((s, j) => (
            <li key={j}>{inline(s.replace(prefix, ""))}</li>
          ))}
        </List>,
      );
      continue;
    }
    blocks.push(
      line.startsWith("> ") ? (
        <blockquote key={key}>{inline(line.slice(2))}</blockquote>
      ) : (
        <p key={key}>{inline(line)}</p>
      ),
    );
  }
  return <>{blocks}</>;
}
