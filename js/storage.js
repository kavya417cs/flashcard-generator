import { APP_CONFIG, createId } from "./config.js";
import { createInitialProgress, normalizeProgress } from "./sm2.js";

function getTodayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getYesterdayKey() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return getTodayKey(d);
}

function buildSampleState() {
  const now = Date.now();
  const webDeckId = createId("deck");
  const csDeckId = createId("deck");

  return {
    version: 1,
    stats: {
      streak: 0,
      lastStudyDate: "",
      totalReviews: 0,
      reviewsToday: 0,
      reviewsDate: getTodayKey(),
    },
    decks: [
      {
        id: webDeckId,
        name: "Web Fundamentals",
        description: "Core HTML, CSS, HTTP, and JavaScript concepts for everyday web development.",
        color: "#4f46e5",
        createdAt: now - 3600_000,
        updatedAt: now - 3600_000,
        cards: [
          {
            id: createId("card"),
            front: "What is the difference between `==` and `===` in JavaScript?",
            back: "`==` performs type coercion before comparing values, whereas `===` (strict equality) compares both value and type without coercion.",
            hint: "Think about `'5' == 5` vs `'5' === 5`.",
            tags: ["javascript", "operators"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "What does the CSS `box-sizing: border-box` property do?",
            back: "It includes padding and border inside an element's declared width and height, making layout sizing predictable.",
            hint: "Contrast it with `content-box`.",
            tags: ["css", "layout"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "What is the HTTP status code `404` vs `500`?",
            back: "`404 Not Found` means the client requested a resource that doesn't exist. `500 Internal Server Error` indicates an unexpected failure on the server.",
            hint: "4xx = client, 5xx = server.",
            tags: ["http"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "What is the purpose of semantic HTML elements like `<nav>`, `<main>`, and `<article>`?",
            back: "They convey meaning about page structure to browsers, screen readers, and search engines, improving accessibility and SEO.",
            hint: "Better than using `<div>` for everything.",
            tags: ["html", "accessibility"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "How does `localStorage` differ from `sessionStorage`?",
            back: "`localStorage` persists data across browser restarts until explicitly cleared, while `sessionStorage` is cleared when the page tab/session closes.",
            hint: "Lifetime of stored data.",
            tags: ["web-api"],
            createdAt: now,
            progress: createInitialProgress(),
          },
        ],
      },
      {
        id: csDeckId,
        name: "Data Structures Quick Review",
        description: "Time complexities and core intuition for stacks, queues, hash maps, and trees.",
        color: "#10b981",
        createdAt: now - 1800_000,
        updatedAt: now - 1800_000,
        cards: [
          {
            id: createId("card"),
            front: "What ordering principle does a Stack follow?",
            back: "LIFO — Last In, First Out. The most recently pushed element is the first one popped.",
            hint: "Like a stack of plates.",
            tags: ["stacks"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "What is the average time complexity for lookup in a Hash Map?",
            back: "O(1) constant time on average (O(n) in the worst case if all keys collide into one bucket).",
            hint: "Uses a hash function to index buckets.",
            tags: ["big-o", "hash-map"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "What is the time complexity of Binary Search on a sorted array?",
            back: "O(log n), because each comparison halves the remaining search interval.",
            hint: "Divide and conquer.",
            tags: ["big-o", "algorithms"],
            createdAt: now,
            progress: createInitialProgress(),
          },
          {
            id: createId("card"),
            front: "In what order does a Queue remove elements?",
            back: "FIFO — First In, First Out. Elements are added at the rear and removed from the front.",
            hint: "Like a checkout line.",
            tags: ["queues"],
            createdAt: now,
            progress: createInitialProgress(),
          },
        ],
      },
    ],
  };
}

export function sanitizeCard(raw) {
  if (!raw || typeof raw !== "object") return null;
  const front = String(raw.front ?? "").trim().slice(0, APP_CONFIG.maxCardTextLength);
  const back = String(raw.back ?? "").trim().slice(0, APP_CONFIG.maxCardTextLength);
  if (!front || !back) return null;

  const hint = String(raw.hint ?? "").trim().slice(0, APP_CONFIG.maxHintLength);
  const tags = Array.isArray(raw.tags)
    ? [...new Set(raw.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(
        0,
        APP_CONFIG.maxTagsPerCard
      )
    : [];

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : createId("card"),
    front,
    back,
    hint,
    tags,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    progress: normalizeProgress(raw.progress),
  };
}

export function sanitizeDeck(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name ?? "").trim().slice(0, APP_CONFIG.maxDeckNameLength);
  if (!name) return null;

  const description = String(raw.description ?? "").trim().slice(0, APP_CONFIG.maxDeckDescLength);
  const validColor = APP_CONFIG.deckColors.includes(raw.color)
    ? raw.color
    : APP_CONFIG.deckColors[0];
  const cards = Array.isArray(raw.cards) ? raw.cards.map(sanitizeCard).filter(Boolean) : [];
  const now = Date.now();

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : createId("deck"),
    name,
    description,
    color: validColor,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
    cards,
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(APP_CONFIG.storageKey);
    if (!raw) {
      const sample = buildSampleState();
      saveState(sample);
      return sample;
    }
    const parsed = JSON.parse(raw);
    const decks = Array.isArray(parsed.decks) ? parsed.decks.map(sanitizeDeck).filter(Boolean) : [];
    const today = getTodayKey();
    const rawStats = parsed.stats && typeof parsed.stats === "object" ? parsed.stats : {};
    const lastStudyDate = typeof rawStats.lastStudyDate === "string" ? rawStats.lastStudyDate : "";
    const activeStreak =
      lastStudyDate === today || lastStudyDate === getYesterdayKey()
        ? Math.max(0, Math.floor(Number(rawStats.streak) || 0))
        : 0;

    return {
      version: 1,
      stats: {
        streak: activeStreak,
        lastStudyDate,
        totalReviews: Math.max(0, Math.floor(Number(rawStats.totalReviews) || 0)),
        reviewsToday: rawStats.reviewsDate === today ? Math.max(0, Math.floor(Number(rawStats.reviewsToday) || 0)) : 0,
        reviewsDate: today,
      },
      decks,
    };
  } catch {
    return buildSampleState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(APP_CONFIG.storageKey, JSON.stringify(state));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Could not save to browser storage." };
  }
}

export function recordReview(state) {
  const today = getTodayKey();
  const yesterday = getYesterdayKey();

  if (state.stats.reviewsDate !== today) {
    state.stats.reviewsDate = today;
    state.stats.reviewsToday = 0;
  }
  state.stats.reviewsToday += 1;
  state.stats.totalReviews += 1;

  if (state.stats.lastStudyDate !== today) {
    state.stats.streak = state.stats.lastStudyDate === yesterday ? state.stats.streak + 1 : 1;
    state.stats.lastStudyDate = today;
  }
}

export function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(APP_CONFIG.themeKey);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage failures
  }
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

export function saveTheme(theme) {
  try {
    localStorage.setItem(APP_CONFIG.themeKey, theme);
  } catch {
    // ignore
  }
}
