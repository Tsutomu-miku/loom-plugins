const escape = input => String(input).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

function inline(text) {
  const tokens = /\x60([^\x60]+)\x60|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let output = "", cursor = 0;
  for (const match of text.matchAll(tokens)) {
    output += escape(text.slice(cursor, match.index));
    if (match[1]) output += "<code>" + escape(match[1]) + "</code>";
    else if (match[2]) output += "<strong>" + escape(match[2]) + "</strong>";
    else if (/^https?:\/\//i.test(match[4])) output += '<a href="' + escape(match[4]) + '" target="_blank" rel="noopener noreferrer">' + escape(match[3]) + "</a>";
    else output += escape(match[0]);
    cursor = match.index + match[0].length;
  }
  return output + escape(text.slice(cursor));
}

export function markdown(text, copyLabel = "Copy") {
  const lines = String(text).split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    if (!line.trim()) continue;
    if (/^\x60{3}/.test(line)) {
      const code = [];
      while (i < lines.length && !/^\x60{3}/.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push('<div class="loom-bot-code"><span>' + escape(line.slice(3).trim().slice(0,32) || "code") + '</span><button type="button" class="lm-btn lm-btn-sm" data-copy-code aria-live="polite">' +
        escape(copyLabel) + "</button><pre><code>" + escape(code.join("\n")) + "</code></pre></div>");
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const tag = "h" + Math.min(heading[1].length + 1, 4);
      blocks.push("<" + tag + ">" + inline(heading[2]) + "</" + tag + ">");
      continue;
    }
    const unordered = /^[-+*]\s+(.+)/;
    const ordered = /^\d+[.)]\s+(.+)/;
    const list = unordered.test(line) ? unordered : ordered.test(line) ? ordered : undefined;
    if (list) {
      const tag = list === unordered ? "ul" : "ol";
      const items = [line.match(list)[1]];
      while (i < lines.length && list.test(lines[i])) items.push(lines[i++].match(list)[1]);
      blocks.push("<" + tag + ">" + items.map(item => "<li>" + inline(item) + "</li>").join("") + "</" + tag + ">");
      continue;
    }
    blocks.push("<p>" + inline(line) + "</p>");
  }
  return blocks.join("");
}
