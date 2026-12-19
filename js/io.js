import { APP_CONFIG, createId } from "./config.js";
import { createInitialProgress } from "./sm2.js";
import { sanitizeDeck } from "./storage.js";

/**
 * Prevent CSV formula injection when opened in spreadsheet software
 */
function escapeCsvCell(value) {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Minimal RFC-4180 CSV parser supporting quoted fields & multiline values
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  const normalized = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\r") {
      if (next === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((v) => String(v).trim() !== ""));
}

export function deckToCsv(deck) {
  const header = ["Front", "Back", "Hint", "Tags"];
  const lines = [header.join(",")];
  for (const card of deck.cards) {
    lines.push(
      [
        escapeCsvCell(card.front),
        escapeCsvCell(card.back),
        escapeCsvCell(card.hint || ""),
        escapeCsvCell((card.tags || []).join("; ")),
      ].join(",")
    );
  }
  return lines.join("\r\n");
}

export function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFilename(name, ext) {
  const base =
    String(name || "flashcards")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "flashcards";
  return `${base}.${ext}`;
}

export function exportDeckJson(deck) {
  const payload = {
    app: APP_CONFIG.name,
    version: 1,
    exportedAt: new Date().toISOString(),
    decks: [deck],
  };
  triggerDownload(safeFilename(deck.name, "json"), JSON.stringify(payload, null, 2), "application/json");
}

export function exportAllJson(state) {
  const payload = {
    app: APP_CONFIG.name,
    version: 1,
    exportedAt: new Date().toISOString(),
    decks: state.decks,
  };
  triggerDownload(
    safeFilename("cardcraft-backup", "json"),
    JSON.stringify(payload, null, 2),
    "application/json"
  );
}

export function exportDeckCsv(deck) {
  triggerDownload(safeFilename(deck.name, "csv"), deckToCsv(deck), "text/csv;charset=utf-8");
}

/**
 * Parse an imported JSON file (backup or single deck)
 */
export function parseJsonImport(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON file. Please check the file formatting.");
  }

  let rawDecks = [];
  if (Array.isArray(parsed)) {
    rawDecks = parsed;
  } else if (Array.isArray(parsed.decks)) {
    rawDecks = parsed.decks;
  } else if (parsed && Array.isArray(parsed.cards) && parsed.name) {
    rawDecks = [parsed];
  } else {
    throw new Error("JSON does not match the CardCraft deck backup format.");
  }

  const decks = rawDecks
    .map((d) => sanitizeDeck({ ...d, id: createId("deck") }))
    .filter(Boolean);

  if (decks.length === 0) {
    throw new Error("No valid decks were found in this JSON file.");
  }
  return decks;
}

/**
 * Parse a CSV file into flashcard objects
 */
export function parseCsvCards(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) {
    throw new Error("The CSV file is empty.");
  }

  const firstRow = rows[0].map((v) => v.trim().toLowerCase());
  const hasHeader =
    firstRow.includes("front") ||
    firstRow.includes("question") ||
    firstRow.includes("term");

  const startIndex = hasHeader ? 1 : 0;
  const frontIdx = hasHeader
    ? Math.max(0, firstRow.findIndex((h) => ["front", "question", "term"].includes(h)))
    : 0;
  const backIdx = hasHeader
    ? Math.max(1, firstRow.findIndex((h) => ["back", "answer", "definition"].includes(h)))
    : 1;
  const hintIdx = hasHeader ? firstRow.indexOf("hint") : 2;
  const tagsIdx = hasHeader ? firstRow.indexOf("tags") : 3;

  const cards = [];
  for (let i = startIndex; i < rows.length; i += 1) {
    const r = rows[i];
    const front = String(r[frontIdx] ?? "").trim().slice(0, APP_CONFIG.maxCardTextLength);
    const back = String(r[backIdx] ?? "").trim().slice(0, APP_CONFIG.maxCardTextLength);
    if (!front || !back) continue;
    const hint = hintIdx >= 0 ? String(r[hintIdx] ?? "").trim().slice(0, APP_CONFIG.maxHintLength) : "";
    const tags =
      tagsIdx >= 0 && r[tagsIdx]
        ? String(r[tagsIdx])
            .split(/[;,]/)
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean)
            .slice(0, APP_CONFIG.maxTagsPerCard)
        : [];
    cards.push({
      id: createId("card"),
      front,
      back,
      hint,
      tags,
      createdAt: Date.now(),
      progress: createInitialProgress(),
    });
  }

  if (cards.length === 0) {
    throw new Error("No valid Front/Back card rows found in the CSV file.");
  }
  return cards;
}
