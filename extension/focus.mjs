import { selectPages } from "./pdf-pages.mjs";
import { sourceSections } from "./source-processing.mjs";

function seconds(value) {
  const fields = value.trim().split(":");
  if (
    !/^\d+:\d{2}(?::\d{2})?$/.test(value.trim()) ||
    fields.slice(1).some(field => Number(field) > 59)
  ) throw Error("Use timestamps like 08:30 or 1:08:30.");
  const time = fields.reduce((total, field) => total * 60 + Number(field), 0);
  if (!Number.isSafeInteger(time)) throw Error("This timestamp is too large.");
  return time;
}

export function videoExcerpt(text, start, end) {
  const from = seconds(start);
  const to = seconds(end);
  if (from >= to) throw Error("The end time must be after the start time.");
  const pattern = /^\[(\d+:\d{2}(?::\d{2})?)\]/gm;
  const rows = [...text.matchAll(pattern)];
  if (!rows.length) throw Error("Read a transcript with timestamps first.");
  const selected = rows.flatMap((row, i) => {
    const time = seconds(row[1]);
    return time >= from && time < to
      ? [text.slice(row.index, rows[i + 1]?.index).trim()]
      : [];
  });
  return selected.join("\n");
}

export function pdfExcerpt(text, range) {
  if (!range.trim() || range.trim().toLowerCase() === "all")
    throw Error("Enter specific PDF pages, such as 12-18 or 4, 7.");
  const rows = [...text.matchAll(/^\[Page (\d+)\]\s*$/gm)];
  const byPage = new Map(rows.map((row, i) => [
    Number(row[1]), text.slice(row.index, rows[i + 1]?.index).trim(),
  ]));
  if (!byPage.size) return null;
  const lastPage = Number(rows.at(-1)[1]);
  const requestedEnd = Math.max(...(range.match(/\d+/g) || []).map(Number));
  if (requestedEnd > lastPage) return null;
  const selection = selectPages(range, lastPage);
  if (selection.pages.some(page => !byPage.has(page))) return null;
  return { text: selection.pages.map(page => byPage.get(page)).join("\n\n"), label: selection.label };
}

export function sectionExcerpt(text, range) {
  const parts = sourceSections(text);
  const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(range.trim());
  if (!match) throw Error(`Enter a section or range from 1 to ${parts.length}, such as 1-3.`);
  const begin = Number(match[1]);
  const end = Number(match[2] || match[1]);
  if (begin < 1 || end < begin || end > parts.length)
    throw Error(`Choose a section or range from 1 to ${parts.length}.`);
  return { text: parts.slice(begin - 1, end).join("\n\n"), label: begin === end ? `Section ${begin}` : `Sections ${begin}–${end}` };
}
