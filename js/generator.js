import { APP_CONFIG } from "./config.js";

/**
 * Normalize & deduplicate generated cards
 */
function dedupeCards(cards, maxCards) {
  const seen = new Set();
  const out = [];
  for (const c of cards) {
    const front = String(c.front || "").trim().replace(/\s+/g, " ").slice(0, APP_CONFIG.maxCardTextLength);
    const back = String(c.back || "").trim().slice(0, APP_CONFIG.maxCardTextLength);
    if (!front || !back) continue;
    const key = front.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      front,
      back,
      hint: String(c.hint || "").trim().slice(0, APP_CONFIG.maxHintLength),
      tags: Array.isArray(c.tags) ? c.tags : [],
      source: c.source || "smart",
      selected: true,
    });
    if (out.length >= maxCards) break;
  }
  return out;
}

/**
 * Parse Q:/A: or Question:/Answer: blocks
 */
function parseQA(text) {
  const cards = [];
  const regex =
    /(?:^|\n)\s*(?:Q(?:uestion)?)\s*\d*\s*[:.\-]\s*([\s\S]*?)\n\s*(?:A(?:nswer)?)\s*\d*\s*[:.\-]\s*([\s\S]*?)(?=(?:\n\s*(?:Q(?:uestion)?)\s*\d*\s*[:.\-])|\n\s*\n\s*(?:Q(?:uestion)?)|$)/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const front = match[1].trim();
    const back = match[2].trim();
    if (front && back) {
      cards.push({ front, back, source: "Q&A" });
    }
  }
  return cards;
}

/**
 * Parse cloze deletions like `The capital of France is {{Paris}}.`
 */
function parseCloze(text) {
  const cards = [];
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !/\{\{[^}]+\}\}/.test(line)) continue;
    const answers = [];
    const masked = line.replace(/\{\{([^}]+)\}\}/g, (_, inner) => {
      const cleaned = inner.trim();
      if (cleaned) answers.push(cleaned);
      return "________";
    });
    if (answers.length > 0) {
      cards.push({
        front: `Fill in the blank:\n${masked}`,
        back: answers.join(" / "),
        hint: `${answers.length} blank${answers.length > 1 ? "s" : ""}`,
        source: "Cloze",
      });
    }
  }
  return cards;
}

/**
 * Parse Term: Definition, Term - Definition, Term — Definition, or Tab-separated pairs
 */
function parseTerms(text) {
  const cards = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^[-*•]\s+/, "");
    if (!line) continue;
    // Skip Q:/A: lines and markdown headings
    if (/^(?:q(?:uestion)?|a(?:nswer)?)\s*\d*\s*[:.\-]/i.test(line)) continue;
    if (/^#{1,6}\s+/.test(line)) continue;

    let parts = null;
    if (line.includes("\t")) {
      const idx = line.indexOf("\t");
      parts = [line.slice(0, idx), line.slice(idx + 1)];
    } else if (/^.{2,90}\s+—\s+.{2,}/.test(line)) {
      const idx = line.indexOf("—");
      parts = [line.slice(0, idx), line.slice(idx + 1)];
    } else if (/^.{2,90}\s+–\s+.{2,}/.test(line)) {
      const idx = line.indexOf("–");
      parts = [line.slice(0, idx), line.slice(idx + 1)];
    } else if (/^.{2,90}:\s+.{2,}/.test(line) && !/^https?:\/\//i.test(line)) {
      const idx = line.indexOf(":");
      parts = [line.slice(0, idx), line.slice(idx + 1)];
    } else if (/^.{2,80}\s+-\s+.{3,}/.test(line)) {
      const match = line.match(/^(.{2,80})\s+-\s+(.{3,})$/);
      if (match) parts = [match[1], match[2]];
    }

    if (parts) {
      const term = parts[0].trim().replace(/^\*\*|\*\*$/g, "");
      const def = parts[1].trim();
      if (term.length >= 2 && def.length >= 2 && term.length <= 120) {
        cards.push({
          front: term,
          back: def,
          source: "Term",
        });
      }
    }
  }
  return cards;
}

/**
 * Parse Markdown heading sections (## Topic -> bullets or paragraph)
 */
function parseSections(text) {
  const cards = [];
  const sections = text.split(/(?=^#{1,4}\s+)/m);
  for (const section of sections) {
    const match = section.match(/^#{1,4}\s+(.+)\n+([\s\S]+)$/);
    if (!match) continue;
    const heading = match[1].trim();
    const body = match[2].trim();
    if (heading.length >= 2 && body.length >= 8 && body.length <= 900) {
      cards.push({
        front: `Explain: ${heading}`,
        back: body,
        source: "Section",
      });
    }
  }
  return cards;
}

/**
 * Heuristic definition sentence extraction for plain prose
 */
function parseProseSentences(text) {
  const cards = [];
  const cleaned = text.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  const sentences = cleaned.split(/(?<=[.!?])\s+/);

  const defPattern =
    /^([A-Z][^,.;:()]{2,65}?)\s+(is defined as|refers to|means|is a|is an|is the|are the|are)\s+(.{12,260}?)[.!?]?$/;

  for (const sentence of sentences) {
    const match = sentence.trim().match(defPattern);
    if (!match) continue;
    const subject = match[1].trim().replace(/^(The|A|An)\s+/i, "");
    const verb = match[2].trim().toLowerCase();
    const predicate = match[3].trim().replace(/[.!?]+$/, "");

    if (subject.length < 2 || subject.split(/\s+/).length > 7) continue;
    const questionVerb = verb.startsWith("are") ? "are" : "is";
    cards.push({
      front:
        verb === "refers to" || verb === "means"
          ? `What does "${subject}" mean?`
          : `What ${questionVerb} ${subject}?`,
      back: `${subject} ${verb} ${predicate}.`,
      source: "Sentence",
    });
  }
  return cards;
}

/**
 * Generate flashcards locally from pasted notes/text
 */
export function generateFromNotes(text, options = {}) {
  const mode = options.mode || "auto";
  const maxCards = Math.min(
    APP_CONFIG.maxGeneratedCards,
    Math.max(1, Number(options.maxCards) || 25)
  );
  const input = String(text || "").trim();

  if (!input) {
    throw new Error("Please paste some notes or upload a text file first.");
  }
  if (input.length < 10) {
    throw new Error("Please enter at least a short sentence or a term/definition pair.");
  }

  let results = [];
  if (mode === "qa") {
    results = parseQA(input);
  } else if (mode === "terms") {
    results = parseTerms(input);
  } else if (mode === "cloze") {
    results = parseCloze(input);
  } else if (mode === "sections") {
    results = parseSections(input);
  } else {
    // Auto-detect: combine structured formats, then fall back to prose sentences
    results = [
      ...parseCloze(input),
      ...parseQA(input),
      ...parseTerms(input),
      ...parseSections(input),
    ];
    if (results.length === 0) {
      results = parseProseSentences(input);
    }
  }

  const deduped = dedupeCards(results, maxCards);
  if (deduped.length === 0) {
    throw new Error(
      "Could not detect flashcard pairs in that format. Try `Term: Definition`, `Q: / A:`, `{{blank}}` cloze syntax, or clear `X is Y.` sentences."
    );
  }
  return deduped;
}

/**
 * Check whether the optional local Python AI proxy is running and configured
 */
export async function checkAiAvailability() {
  try {
    const res = await fetch(APP_CONFIG.healthEndpoint, { method: "GET" });
    if (!res.ok) return { available: false, aiConfigured: false };
    const data = await res.json();
    return {
      available: true,
      aiConfigured: Boolean(data.aiConfigured),
      model: data.model || "",
    };
  } catch {
    return { available: false, aiConfigured: false };
  }
}

/**
 * Generate flashcards using the optional server-side AI proxy (keeps API key off the client)
 */
export async function generateWithAi(text, maxCards = 15) {
  const input = String(text || "").trim();
  if (!input) {
    throw new Error("Please paste some notes before generating.");
  }

  let res;
  try {
    res = await fetch(APP_CONFIG.aiEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: input,
        maxCards: Math.min(40, Math.max(1, Number(maxCards) || 15)),
      }),
    });
  } catch {
    throw new Error(
      "Local AI server is not running. Start `python server.py` with `AI_API_KEY` set in `.env`, or switch mode to Auto-detect."
    );
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || "AI generation failed. Try Auto-detect mode instead.");
  }

  if (!Array.isArray(payload.cards) || payload.cards.length === 0) {
    throw new Error("AI did not return any flashcards. Try providing more detailed notes.");
  }

  return dedupeCards(
    payload.cards.map((c) => ({ ...c, source: "AI" })),
    maxCards
  );
}
