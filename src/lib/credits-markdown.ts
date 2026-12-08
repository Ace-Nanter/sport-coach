/**
 * Minimal markdown renderer for the exercise illustration credits
 * (`public/exercises/CREDITS.md`). Covers exactly the constructs that
 * file uses — headings, pipe tables, bullet lists, paragraphs, bold,
 * inline code, `<br>` and links — and nothing else. Everything is HTML-
 * escaped before the markdown transforms run, and only http(s) links
 * become anchors, so the output is safe to hand to dangerouslySetInnerHTML.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Inline transforms, applied to already-escaped text. */
function inline(escaped: string): string {
  let out = escaped.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_match, text: string, url: string) =>
      /^https?:\/\//.test(url)
        ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`
        : text,
  );
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  // The credits file keeps two illustrations per row with a literal <br>.
  out = out.replace(/&lt;br\s*\/?&gt;/g, "<br />");
  return out;
}

function isTableRow(line: string): boolean {
  return /^\s*\|.+\|\s*$/.test(line);
}

function rowCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  return isTableRow(line) && rowCells(line).every((c) => /^:?-+:?$/.test(c));
}

export function renderCreditsMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let list: string[] = [];
  let table: string[][] = [];

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${inline(escapeHtml(para.join(" ")))}</p>`);
    }
    para = [];
  };
  const flushList = () => {
    if (list.length) {
      out.push(
        `<ul>${list
          .map((item) => `<li>${inline(escapeHtml(item))}</li>`)
          .join("")}</ul>`,
      );
    }
    list = [];
  };
  const flushTable = () => {
    if (table.length >= 2) {
      const [head, ...body] = table;
      out.push(
        `<table><thead><tr>${head
          .map((cell) => `<th>${inline(escapeHtml(cell))}</th>`)
          .join("")}</tr></thead><tbody>${body
          .map(
            (row) =>
              `<tr>${row
                .map((cell) => `<td>${inline(escapeHtml(cell))}</td>`)
                .join("")}</tr>`,
          )
          .join("")}</tbody></table>`,
      );
    }
    table = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushTable();
  };

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();

    if (!text) {
      flushAll();
      continue;
    }

    const heading = /^(#{1,3}) (.+)$/.exec(text);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      out.push(
        `<h${level}>${inline(escapeHtml(heading[2]))}</h${level}>`,
      );
      continue;
    }

    if (/^- /.test(text)) {
      flushPara();
      flushTable();
      list.push(text.slice(2));
      continue;
    }

    if (isTableRow(text)) {
      // Continuation of an open table.
      if (table.length > 0) {
        table.push(rowCells(text));
        continue;
      }
      // A table starts only when the header row is followed by a
      // separator row; lone pipe lines stay paragraph text.
      if (i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
        flushPara();
        flushList();
        table.push(rowCells(text));
        i++; // consume the separator row
        continue;
      }
      flushList();
      para.push(text);
      continue;
    }

    flushList();
    para.push(text);
  }
  flushAll();
  return out.join("");
}
