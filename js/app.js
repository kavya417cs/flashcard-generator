import { APP_CONFIG, createId } from "./config.js";
import { checkAiAvailability, generateFromNotes, generateWithAi } from "./generator.js";
import { exportAllJson, exportDeckCsv, exportDeckJson, parseCsvCards, parseJsonImport } from "./io.js";
import { createInitialProgress, getCardStatus, isCardDue } from "./sm2.js";
import { applyCardRating, buildQuizOptions, createStudySession, getCurrentCard, renderRatingSlot, renderStudyView } from "./study.js";
import { getPreferredTheme, loadState, recordReview, saveState, saveTheme } from "./storage.js";
import { closeModal, confirmDialog, escapeHtml, formatRelativeDue, ICONS, openModal, showToast } from "./ui.js";

const SAMPLE_NOTES = `Photosynthesis: The process by which green plants convert sunlight, water, and carbon dioxide into glucose and oxygen.
Mitosis: Cell division that produces two genetically identical daughter cells.
Meiosis: Cell division that produces four genetically distinct haploid gametes.

Q: What is the powerhouse of the cell?
A: The mitochondrion, which generates most of the cell's ATP.

The powerhouse currency of cellular energy is {{ATP}} (adenosine triphosphate).`;

const app = {
  state: loadState(),
  theme: getPreferredTheme(),
  view: "dashboard", // dashboard | deck | generate | study | settings
  activeDeckId: null,
  deckFilter: { search: "", status: "all" },
  study: null,
  gen: {
    notes: "",
    mode: "auto",
    maxCards: 25,
    targetDeckId: "__new__",
    newDeckName: "",
    preview: [],
    error: "",
    loading: false,
    aiStatus: { available: false, aiConfigured: false, model: "" },
    checkedAi: false,
  },
};

const mainEl = document.getElementById("main-content");
const sidebarEl = document.getElementById("sidebar");
const backdropEl = document.getElementById("sidebar-backdrop");

function persist(messageOnError = true) {
  const result = saveState(app.state);
  if (!result.ok && messageOnError) {
    showToast(result.error || "Storage quota exceeded. Consider exporting a backup.", "error", 5000);
  }
}

function getDeck(id) {
  return app.state.decks.find((d) => d.id === id) || null;
}

function getDeckStats(deck) {
  const now = Date.now();
  const total = deck.cards.length;
  let due = 0;
  let mastered = 0;
  let newCount = 0;
  for (const c of deck.cards) {
    const s = getCardStatus(c, now);
    if (s === "mastered") mastered += 1;
    if (s === "new") newCount += 1;
    if (isCardDue(c, now)) due += 1;
  }
  const masteryPct = total > 0 ? Math.round((mastered / total) * 100) : 0;
  return { total, due, mastered, newCount, masteryPct };
}

function applyTheme(theme) {
  app.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  saveTheme(theme);
  const icon = theme === "dark" ? ICONS.sun : ICONS.moon;
  document.getElementById("theme-toggle-btn").innerHTML = icon;
  document.getElementById("mobile-theme-btn").innerHTML = icon;
}

function toggleMobileSidebar(open) {
  sidebarEl.classList.toggle("open", open);
  backdropEl.hidden = !open;
  document.getElementById("mobile-menu-btn").setAttribute("aria-expanded", String(open));
}

function navigate(view, deckId = null) {
  app.view = view;
  if (deckId !== null) app.activeDeckId = deckId;
  if (view === "dashboard") app.activeDeckId = null;
  if (view !== "study") app.study = null;
  toggleMobileSidebar(false);
  render();
  mainEl.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });

  if (view === "generate" && !app.gen.checkedAi) {
    app.gen.checkedAi = true;
    checkAiAvailability().then((status) => {
      app.gen.aiStatus = status;
      if (app.view === "generate") renderAiStatusNote();
    });
  }
}

function renderAiStatusNote() {
  const slot = document.getElementById("ai-status-slot");
  if (!slot) return;
  if (app.gen.aiStatus.aiConfigured) {
    slot.innerHTML = `<div class="callout callout-success">Local AI proxy connected${app.gen.aiStatus.model ? ` (<code>${escapeHtml(app.gen.aiStatus.model)}</code>)` : ""}. Select <strong>AI (Server Proxy)</strong> mode anytime.</div>`;
  } else {
    slot.innerHTML = `<div class="callout callout-info">Offline smart parser is active — works with zero setup. For LLM-powered generation, run <code>python server.py</code> with <code>AI_API_KEY</code> set in <code>.env</code>.</div>`;
  }
}

function renderSidebar() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === app.view);
  });

  const deckList = document.getElementById("sidebar-deck-list");
  if (app.state.decks.length === 0) {
    deckList.innerHTML = `<div class="text-muted" style="font-size:0.82rem;padding:6px 10px">No decks yet</div>`;
  } else {
    deckList.innerHTML = app.state.decks
      .map((d) => {
        const stats = getDeckStats(d);
        const isActive = (app.view === "deck" || app.view === "study") && app.activeDeckId === d.id;
        return `
          <button type="button" class="sidebar-deck-item ${isActive ? "active" : ""}" data-action="open-deck" data-deck-id="${escapeHtml(d.id)}">
            <span class="deck-dot" style="background:${escapeHtml(d.color)}"></span>
            <span class="sidebar-deck-name">${escapeHtml(d.name)}</span>
            ${stats.due > 0 ? `<span class="sidebar-deck-due" title="${stats.due} cards due">${stats.due}</span>` : ""}
          </button>`;
      })
      .join("");
  }

  const streak = app.state.stats.streak || 0;
  document.getElementById("sidebar-streak-text").textContent = `${streak} day streak`;
}

function renderDashboard() {
  const totalCards = app.state.decks.reduce((acc, d) => acc + d.cards.length, 0);
  const dueCards = app.state.decks.reduce((acc, d) => acc + getDeckStats(d).due, 0);
  const masteredCards = app.state.decks.reduce((acc, d) => acc + getDeckStats(d).mastered, 0);
  const reviewsToday = app.state.stats.reviewsToday || 0;

  const deckCardsHtml = app.state.decks
    .map((deck) => {
      const s = getDeckStats(deck);
      return `
        <article class="deck-card" style="--deck-accent:${escapeHtml(deck.color)}">
          <div class="deck-card-top">
            <div style="min-width:0">
              <h3 class="deck-card-title" data-action="open-deck" data-deck-id="${escapeHtml(deck.id)}">${escapeHtml(deck.name)}</h3>
              <p class="deck-card-desc">${escapeHtml(deck.description || "No description added.")}</p>
            </div>
            <div class="row-btns">
              <button type="button" class="icon-btn icon-btn-sm" title="Edit deck" aria-label="Edit ${escapeHtml(deck.name)}" data-action="edit-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.edit}</button>
              <button type="button" class="icon-btn icon-btn-sm" title="Delete deck" aria-label="Delete ${escapeHtml(deck.name)}" data-action="delete-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.trash}</button>
            </div>
          </div>
          <div class="deck-card-meta">
            <span class="badge badge-neutral">${s.total} card${s.total === 1 ? "" : "s"}</span>
            ${s.due > 0 ? `<span class="badge badge-warning">${s.due} due</span>` : `<span class="badge badge-success">Caught up</span>`}
            ${s.mastered > 0 ? `<span class="badge badge-primary">${s.mastered} mastered</span>` : ""}
          </div>
          <div class="deck-card-progress">
            <div class="deck-card-progress-label">
              <span>Mastery</span>
              <span>${s.masteryPct}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${s.masteryPct}%;background:${escapeHtml(deck.color)}"></div>
            </div>
          </div>
          <div class="deck-card-actions">
            <button type="button" class="btn btn-primary btn-sm" ${s.total === 0 ? "disabled" : ""} data-action="study-deck" data-deck-id="${escapeHtml(deck.id)}">
              ${ICONS.play}
              <span>Study</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="open-deck" data-deck-id="${escapeHtml(deck.id)}">Manage</button>
          </div>
        </article>`;
    })
    .join("");

  return `
    <div class="page-header">
      <div class="page-header-text">
        <h1>Welcome back</h1>
        <p>Generate flashcards from notes and retain more with spaced repetition.</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-secondary" data-action="new-deck">${ICONS.plus}<span>New Deck</span></button>
        <button type="button" class="btn btn-primary" data-action="go-generate">${ICONS.sparkles}<span>Generate Cards</span></button>
      </div>
    </div>

    <section class="stats-grid" aria-label="Study statistics">
      <div class="stat-card">
        <span class="stat-label">Due for review</span>
        <span class="stat-value" style="color:${dueCards > 0 ? "var(--warning)" : "var(--success)"}">${dueCards}</span>
        <span class="stat-sub">across ${app.state.decks.length} deck${app.state.decks.length === 1 ? "" : "s"}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Total flashcards</span>
        <span class="stat-value">${totalCards}</span>
        <span class="stat-sub">${masteredCards} mastered</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Reviewed today</span>
        <span class="stat-value">${reviewsToday}</span>
        <span class="stat-sub">${app.state.stats.totalReviews} all-time</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Study streak</span>
        <span class="stat-value">${app.state.stats.streak}d</span>
        <span class="stat-sub">${app.state.stats.streak > 0 ? "Keep it going!" : "Study a card to start"}</span>
      </div>
    </section>

    <div class="section-header">
      <h2>Your Decks</h2>
      <span class="text-muted" style="font-size:0.86rem">${app.state.decks.length} total</span>
    </div>

    ${
      app.state.decks.length > 0
        ? `<div class="deck-grid">${deckCardsHtml}</div>`
        : `<div class="empty-state">
            <div class="empty-state-icon">${ICONS.layers}</div>
            <h2>Create your first flashcard deck</h2>
            <p>Start fresh with a blank deck or paste your study notes to automatically turn them into reviewable flashcards.</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
              <button type="button" class="btn btn-primary" data-action="go-generate">${ICONS.sparkles}<span>Generate from Notes</span></button>
              <button type="button" class="btn btn-secondary" data-action="new-deck">${ICONS.plus}<span>Create Blank Deck</span></button>
            </div>
          </div>`
    }
  `;
}

function renderDeckView() {
  const deck = getDeck(app.activeDeckId);
  if (!deck) {
    app.view = "dashboard";
    return renderDashboard();
  }

  const s = getDeckStats(deck);
  const query = app.deckFilter.search.trim().toLowerCase();
  const statusFilter = app.deckFilter.status;

  const filtered = deck.cards.filter((card) => {
    const status = getCardStatus(card);
    if (statusFilter === "due" && !isCardDue(card)) return false;
    if (statusFilter === "new" && status !== "new") return false;
    if (statusFilter === "mastered" && status !== "mastered") return false;
    if (!query) return true;
    return (
      card.front.toLowerCase().includes(query) ||
      card.back.toLowerCase().includes(query) ||
      (card.hint || "").toLowerCase().includes(query) ||
      card.tags.some((t) => t.includes(query))
    );
  });

  const rowsHtml = filtered
    .map((card) => {
      const status = getCardStatus(card);
      const badgeCls =
        status === "mastered" ? "success" : status === "due" ? "warning" : status === "new" ? "primary" : "info";
      return `
        <div class="flashcard-row">
          <div>
            <div class="flashcard-col-label">Front</div>
            <div class="flashcard-text">${escapeHtml(card.front)}</div>
            ${card.hint ? `<div class="flashcard-submeta"><span class="badge badge-neutral">Hint: ${escapeHtml(card.hint.slice(0, 48))}${card.hint.length > 48 ? "…" : ""}</span></div>` : ""}
          </div>
          <div>
            <div class="flashcard-col-label">Back</div>
            <div class="flashcard-text">${escapeHtml(card.back)}</div>
            ${
              card.tags.length
                ? `<div class="flashcard-submeta">${card.tags.map((t) => `<span class="badge badge-neutral">#${escapeHtml(t)}</span>`).join("")}</div>`
                : ""
            }
          </div>
          <div class="flashcard-row-actions">
            <div style="display:flex;align-items:center;gap:6px">
              <span class="badge badge-${badgeCls}">${status}</span>
              <span class="text-muted" style="font-size:0.75rem">${escapeHtml(formatRelativeDue(card.progress))}</span>
            </div>
            <div class="row-btns">
              <button type="button" class="icon-btn icon-btn-sm" title="Edit card" aria-label="Edit card" data-action="edit-card" data-card-id="${escapeHtml(card.id)}">${ICONS.edit}</button>
              <button type="button" class="icon-btn icon-btn-sm" title="Delete card" aria-label="Delete card" data-action="delete-card" data-card-id="${escapeHtml(card.id)}">${ICONS.trash}</button>
            </div>
          </div>
        </div>`;
    })
    .join("");

  return `
    <div class="breadcrumb">
      <button type="button" data-action="go-dashboard">Dashboard</button>
      <span>/</span>
      <span>${escapeHtml(deck.name)}</span>
    </div>

    <div class="page-header">
      <div class="page-header-text">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="deck-dot" style="width:13px;height:13px;background:${escapeHtml(deck.color)}"></span>
          <h1>${escapeHtml(deck.name)}</h1>
        </div>
        <p>${escapeHtml(deck.description || `${s.total} cards · ${s.due} due · ${s.masteryPct}% mastered`)}</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-primary" ${s.total === 0 ? "disabled" : ""} data-action="study-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.play}<span>Study (${s.due > 0 ? `${s.due} due` : s.total})</span></button>
        <button type="button" class="btn btn-secondary" ${s.total === 0 ? "disabled" : ""} data-action="quiz-deck" data-deck-id="${escapeHtml(deck.id)}">Quiz Mode</button>
        <button type="button" class="btn btn-secondary" data-action="new-card">${ICONS.plus}<span>Add Card</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="generate-for-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.sparkles}<span>Generate</span></button>
        <button type="button" class="icon-btn" title="Edit deck details" aria-label="Edit deck" data-action="edit-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.edit}</button>
      </div>
    </div>

    <div class="panel panel-pad" style="margin-bottom:20px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px">
      <div style="display:flex;flex-wrap:wrap;gap:18px;align-items:center">
        <div><span class="text-muted" style="font-size:0.78rem">Total</span><div style="font-weight:800;font-size:1.25rem">${s.total}</div></div>
        <div><span class="text-muted" style="font-size:0.78rem">Due</span><div style="font-weight:800;font-size:1.25rem;color:var(--warning)">${s.due}</div></div>
        <div><span class="text-muted" style="font-size:0.78rem">New</span><div style="font-weight:800;font-size:1.25rem;color:var(--primary)">${s.newCount}</div></div>
        <div><span class="text-muted" style="font-size:0.78rem">Mastered</span><div style="font-weight:800;font-size:1.25rem;color:var(--success)">${s.mastered}</div></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-secondary btn-sm" ${s.total === 0 ? "disabled" : ""} data-action="export-deck-csv" data-deck-id="${escapeHtml(deck.id)}">${ICONS.download}<span>CSV</span></button>
        <button type="button" class="btn btn-secondary btn-sm" ${s.total === 0 ? "disabled" : ""} data-action="export-deck-json" data-deck-id="${escapeHtml(deck.id)}">${ICONS.download}<span>JSON</span></button>
        <button type="button" class="btn btn-secondary btn-sm" ${s.total === 0 ? "disabled" : ""} data-action="reset-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.rotate}<span>Reset progress</span></button>
      </div>
    </div>

    <div class="toolbar">
      <div class="search-wrap">
        ${ICONS.search}
        <input type="search" class="input" id="deck-search-input" placeholder="Search fronts, backs, hints, or tags…" value="${escapeHtml(app.deckFilter.search)}" />
      </div>
      <div class="segmented" role="tablist" aria-label="Filter cards by status">
        ${["all", "due", "new", "mastered"]
          .map(
            (st) =>
              `<button type="button" class="${statusFilter === st ? "active" : ""}" data-action="filter-status" data-status="${st}">${st[0].toUpperCase() + st.slice(1)}</button>`
          )
          .join("")}
      </div>
    </div>

    ${
      filtered.length > 0
        ? `<div class="card-list">${rowsHtml}</div>`
        : deck.cards.length === 0
        ? `<div class="empty-state">
            <div class="empty-state-icon">${ICONS.layers}</div>
            <h3>This deck has no cards yet</h3>
            <p>Add flashcards manually or paste your study notes into the Generator to populate it quickly.</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
              <button type="button" class="btn btn-primary" data-action="new-card">${ICONS.plus}<span>Add First Card</span></button>
              <button type="button" class="btn btn-secondary" data-action="generate-for-deck" data-deck-id="${escapeHtml(deck.id)}">${ICONS.sparkles}<span>Generate from Notes</span></button>
            </div>
          </div>`
        : `<div class="empty-state">
            <h3>No matching cards</h3>
            <p>Try clearing your search or switching the status filter.</p>
            <button type="button" class="btn btn-secondary btn-sm" data-action="clear-filter">Clear filters</button>
          </div>`
    }
  `;
}

function renderGenerateView() {
  const selectedCount = app.gen.preview.filter((c) => c.selected).length;
  const deckOptions = app.state.decks
    .map(
      (d) =>
        `<option value="${escapeHtml(d.id)}" ${app.gen.targetDeckId === d.id ? "selected" : ""}>${escapeHtml(d.name)}</option>`
    )
    .join("");

  const previewHtml =
    app.gen.preview.length > 0
      ? `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap">
          <div>
            <h3>Preview (${selectedCount} of ${app.gen.preview.length} selected)</h3>
            <p class="field-hint">Edit any card directly before saving.</p>
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-action="gen-select-all">Select all</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="gen-clear-preview">Clear</button>
          </div>
        </div>
        <div class="preview-list">
          ${app.gen.preview
            .map(
              (item, idx) => `
            <div class="preview-card ${item.selected ? "" : "excluded"}">
              <input type="checkbox" ${item.selected ? "checked" : ""} aria-label="Include card ${idx + 1}" data-action="gen-toggle-item" data-idx="${idx}" style="margin-top:6px;accent-color:var(--primary);width:16px;height:16px" />
              <div class="preview-fields">
                <input type="text" class="input" value="${escapeHtml(item.front)}" placeholder="Front (question / term)" data-gen-field="front" data-idx="${idx}" />
                <textarea class="textarea" rows="2" placeholder="Back (answer / definition)" data-gen-field="back" data-idx="${idx}">${escapeHtml(item.back)}</textarea>
                <div style="display:flex;align-items:center;gap:6px">
                  <span class="badge badge-primary">${escapeHtml(item.source || "Smart")}</span>
                  ${item.hint ? `<span class="badge badge-neutral">Hint: ${escapeHtml(item.hint)}</span>` : ""}
                </div>
              </div>
              <button type="button" class="icon-btn icon-btn-sm" aria-label="Remove preview card" data-action="gen-remove-item" data-idx="${idx}">${ICONS.trash}</button>
            </div>`
            )
            .join("")}
        </div>
        <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:12px">
          <div class="form-grid-2">
            <label class="field">
              <span class="field-label">Save to deck</span>
              <select class="select" id="gen-target-deck">
                <option value="__new__" ${app.gen.targetDeckId === "__new__" ? "selected" : ""}>+ Create a new deck</option>
                ${deckOptions}
              </select>
            </label>
            <label class="field" id="gen-new-deck-wrap" ${app.gen.targetDeckId === "__new__" ? "" : "hidden"}>
              <span class="field-label">New deck name</span>
              <input type="text" class="input" id="gen-new-deck-name" maxlength="${APP_CONFIG.maxDeckNameLength}" placeholder="e.g., Biology Ch. 4" value="${escapeHtml(app.gen.newDeckName)}" />
            </label>
          </div>
          <button type="button" class="btn btn-primary btn-lg" ${selectedCount === 0 ? "disabled" : ""} data-action="gen-save">
            ${ICONS.plus}
            <span>Save ${selectedCount} Card${selectedCount === 1 ? "" : "s"}</span>
          </button>
        </div>`
      : `<div class="empty-state" style="padding:40px 20px">
          <div class="empty-state-icon">${ICONS.sparkles}</div>
          <h3>Generated cards appear here</h3>
          <p>Paste <code>Term: Definition</code> pairs, <code>Q: / A:</code> blocks, <code>{{cloze}}</code> blanks, Markdown headings, or plain sentences on the left and click Generate.</p>
          <button type="button" class="btn btn-secondary btn-sm" data-action="gen-load-sample">Try sample notes</button>
        </div>`;

  return `
    <div class="page-header">
      <div class="page-header-text">
        <h1>Smart Flashcard Generator</h1>
        <p>Turn raw notes, glossaries, or uploaded text files into editable flashcards in seconds.</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="gen-load-sample">Load sample notes</button>
      </div>
    </div>

    <div id="ai-status-slot" style="margin-bottom:16px"></div>

    <div class="generate-layout">
      <section class="panel panel-pad" style="display:flex;flex-direction:column;gap:14px">
        <div class="field">
          <label class="field-label" for="gen-notes-input">
            <span>Study notes</span>
            <span class="field-hint" id="gen-char-count">${app.gen.notes.length.toLocaleString()} chars</span>
          </label>
          <textarea
            id="gen-notes-input"
            class="textarea textarea-mono"
            rows="12"
            placeholder="Examples:&#10;Algorithm: A step-by-step procedure for solving a problem.&#10;&#10;Q: What is HTTP?&#10;A: Hypertext Transfer Protocol.&#10;&#10;The boiling point of water is {{100°C}}."
          >${escapeHtml(app.gen.notes)}</textarea>
        </div>

        <label class="dropzone" id="notes-dropzone" for="notes-file-input">
          <input type="file" id="notes-file-input" accept=".txt,.md,.csv,text/plain,text/markdown,text/csv" class="sr-only" />
          ${ICONS.upload}
          <strong style="font-size:0.88rem">Upload .txt, .md, or .csv file</strong>
          <span class="field-hint">Click to browse or drag &amp; drop (max 2 MB)</span>
        </label>

        <div class="form-grid-2">
          <label class="field">
            <span class="field-label">Detection mode</span>
            <select class="select" id="gen-mode-select">
              <option value="auto" ${app.gen.mode === "auto" ? "selected" : ""}>Auto-detect (Recommended)</option>
              <option value="terms" ${app.gen.mode === "terms" ? "selected" : ""}>Term : Definition / Tab</option>
              <option value="qa" ${app.gen.mode === "qa" ? "selected" : ""}>Q: / A: Pairs</option>
              <option value="cloze" ${app.gen.mode === "cloze" ? "selected" : ""}>Cloze ({{blank}})</option>
              <option value="sections" ${app.gen.mode === "sections" ? "selected" : ""}>Markdown Headings</option>
              <option value="ai" ${app.gen.mode === "ai" ? "selected" : ""}>AI (Server Proxy)</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Max cards</span>
            <input type="number" class="input" id="gen-max-input" min="1" max="${APP_CONFIG.maxGeneratedCards}" value="${app.gen.maxCards}" />
          </label>
        </div>

        ${app.gen.error ? `<div class="callout callout-danger" role="alert">${escapeHtml(app.gen.error)}</div>` : ""}

        <button type="button" class="btn btn-primary btn-lg" ${app.gen.loading ? "disabled" : ""} data-action="gen-run">
          ${app.gen.loading ? `<span class="spinner" aria-hidden="true"></span><span>Generating…</span>` : `${ICONS.sparkles}<span>Generate Flashcards</span>`}
        </button>
      </section>

      <section class="panel panel-pad">
        ${previewHtml}
      </section>
    </div>
  `;
}

function renderSettingsView() {
  const deckOptions = app.state.decks
    .map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)} (${d.cards.length})</option>`)
    .join("");

  return `
    <div class="page-header">
      <div class="page-header-text">
        <h1>Import &amp; Export</h1>
        <p>All data stays private in your browser's local storage. Back up or move decks anytime.</p>
      </div>
    </div>

    <div class="io-grid">
      <section class="panel panel-pad" style="display:flex;flex-direction:column;gap:14px">
        <h2>Export data</h2>
        <p class="text-muted" style="font-size:0.88rem">Download a full JSON backup (including spaced-repetition progress) or export a single deck as CSV for spreadsheets or Anki.</p>
        <div style="display:flex;flex-direction:column;gap:10px">
          <button type="button" class="btn btn-primary" ${app.state.decks.length === 0 ? "disabled" : ""} data-action="export-all-json">
            ${ICONS.download}
            <span>Export Full Backup (.json)</span>
          </button>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <select class="select" id="io-export-deck" style="flex:1;min-width:180px" ${app.state.decks.length === 0 ? "disabled" : ""}>
              ${deckOptions || `<option>No decks available</option>`}
            </select>
            <button type="button" class="btn btn-secondary" ${app.state.decks.length === 0 ? "disabled" : ""} data-action="export-selected-csv">Export CSV</button>
          </div>
        </div>
      </section>

      <section class="panel panel-pad" style="display:flex;flex-direction:column;gap:14px">
        <h2>Import backup or CSV</h2>
        <p class="text-muted" style="font-size:0.88rem">Upload a CardCraft <code>.json</code> backup to restore decks, or a <code>.csv</code> file with <code>Front, Back, Hint, Tags</code> columns.</p>
        <label class="dropzone" for="io-import-input">
          <input type="file" id="io-import-input" accept=".json,.csv,application/json,text/csv" class="sr-only" />
          ${ICONS.upload}
          <strong style="font-size:0.9rem">Choose .json or .csv file</strong>
          <span class="field-hint">Validated before importing (max 2 MB)</span>
        </label>
      </section>
    </div>

    <section class="panel panel-pad" style="margin-top:18px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px;border-color:rgba(220,38,38,0.28)">
      <div>
        <h3 style="color:var(--danger)">Danger zone</h3>
        <p class="text-muted" style="font-size:0.86rem;margin-top:2px">Permanently clear all decks and study history stored in this browser.</p>
      </div>
      <button type="button" class="btn btn-danger-soft" data-action="reset-all-data">Clear all data</button>
    </section>
  `;
}

function render() {
  renderSidebar();
  if (app.view === "study") {
    const deck = getDeck(app.activeDeckId);
    if (!deck || !app.study) {
      app.view = "dashboard";
      mainEl.innerHTML = renderDashboard();
    } else {
      mainEl.innerHTML = renderStudyView(deck, app.study);
    }
  } else if (app.view === "deck") {
    mainEl.innerHTML = renderDeckView();
  } else if (app.view === "generate") {
    mainEl.innerHTML = renderGenerateView();
    renderAiStatusNote();
    bindGenerateEvents();
  } else if (app.view === "settings") {
    mainEl.innerHTML = renderSettingsView();
    bindSettingsEvents();
  } else {
    mainEl.innerHTML = renderDashboard();
  }

  if (app.view === "deck") {
    const searchInput = document.getElementById("deck-search-input");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        app.deckFilter.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const restored = document.getElementById("deck-search-input");
        if (restored) {
          restored.focus();
          restored.setSelectionRange(pos, pos);
        }
      });
    }
  }
}

/* ---------- Modals ---------- */
function openDeckModal(existing = null) {
  let selectedColor = existing?.color || APP_CONFIG.deckColors[app.state.decks.length % APP_CONFIG.deckColors.length];

  openModal({
    title: existing ? "Edit Deck" : "Create New Deck",
    bodyHtml: `
      <div class="field">
        <label class="field-label" for="modal-deck-name">Deck name *</label>
        <input type="text" id="modal-deck-name" class="input" maxlength="${APP_CONFIG.maxDeckNameLength}" placeholder="e.g., Operating Systems" value="${escapeHtml(existing?.name || "")}" />
        <span class="field-error" id="modal-deck-error" hidden></span>
      </div>
      <div class="field">
        <label class="field-label" for="modal-deck-desc">Description</label>
        <textarea id="modal-deck-desc" class="textarea" rows="3" maxlength="${APP_CONFIG.maxDeckDescLength}" placeholder="What topics does this deck cover?">${escapeHtml(existing?.description || "")}</textarea>
      </div>
      <div class="field">
        <span class="field-label">Color accent</span>
        <div class="color-picker" id="modal-color-picker">
          ${APP_CONFIG.deckColors
            .map(
              (hex) =>
                `<button type="button" class="color-swatch ${hex === selectedColor ? "selected" : ""}" style="background:${hex}" data-color="${hex}" aria-label="Choose color ${hex}"></button>`
            )
            .join("")}
        </div>
      </div>
    `,
    onOpen: (body) => {
      body.querySelectorAll(".color-swatch").forEach((sw) => {
        sw.addEventListener("click", () => {
          selectedColor = sw.dataset.color;
          body.querySelectorAll(".color-swatch").forEach((el) => el.classList.toggle("selected", el === sw));
        });
      });
    },
    footerButtons: [
      { label: "Cancel", className: "btn btn-secondary", onClick: closeModal },
      {
        label: existing ? "Save Changes" : "Create Deck",
        className: "btn btn-primary",
        onClick: () => {
          const nameInput = document.getElementById("modal-deck-name");
          const descInput = document.getElementById("modal-deck-desc");
          const errEl = document.getElementById("modal-deck-error");
          const name = nameInput.value.trim();

          if (!name) {
            errEl.textContent = "Deck name is required.";
            errEl.hidden = false;
            nameInput.classList.add("input-invalid");
            nameInput.focus();
            return;
          }

          if (existing) {
            existing.name = name;
            existing.description = descInput.value.trim();
            existing.color = selectedColor;
            existing.updatedAt = Date.now();
            showToast("Deck updated", "success");
          } else {
            const newDeck = {
              id: createId("deck"),
              name,
              description: descInput.value.trim(),
              color: selectedColor,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              cards: [],
            };
            app.state.decks.unshift(newDeck);
            app.activeDeckId = newDeck.id;
            app.view = "deck";
            showToast(`Created deck "${name}"`, "success");
          }
          persist();
          closeModal();
          render();
        },
      },
    ],
  });
}

function openCardModal(deck, existing = null) {
  openModal({
    title: existing ? "Edit Flashcard" : "Add Flashcard",
    bodyHtml: `
      <div class="field">
        <label class="field-label" for="modal-card-front">
          <span>Front (Question / Term) *</span>
        </label>
        <textarea id="modal-card-front" class="textarea" rows="3" maxlength="${APP_CONFIG.maxCardTextLength}" placeholder="Enter the question, prompt, or term…">${escapeHtml(existing?.front || "")}</textarea>
        <span class="field-error" id="modal-front-error" hidden></span>
      </div>
      <div class="field">
        <label class="field-label" for="modal-card-back">
          <span>Back (Answer / Definition) *</span>
        </label>
        <textarea id="modal-card-back" class="textarea" rows="3" maxlength="${APP_CONFIG.maxCardTextLength}" placeholder="Enter the answer or explanation…">${escapeHtml(existing?.back || "")}</textarea>
        <span class="field-error" id="modal-back-error" hidden></span>
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label class="field-label" for="modal-card-hint">Hint (optional)</label>
          <input type="text" id="modal-card-hint" class="input" maxlength="${APP_CONFIG.maxHintLength}" placeholder="Short memory cue" value="${escapeHtml(existing?.hint || "")}" />
        </div>
        <div class="field">
          <label class="field-label" for="modal-card-tags">Tags (comma-separated)</label>
          <input type="text" id="modal-card-tags" class="input" placeholder="e.g., chapter-1, exam" value="${escapeHtml((existing?.tags || []).join(", "))}" />
        </div>
      </div>
    `,
    footerButtons: [
      { label: "Cancel", className: "btn btn-secondary", onClick: closeModal },
      {
        label: existing ? "Save Card" : "Add Card",
        className: "btn btn-primary",
        onClick: () => {
          const frontEl = document.getElementById("modal-card-front");
          const backEl = document.getElementById("modal-card-back");
          const frontErr = document.getElementById("modal-front-error");
          const backErr = document.getElementById("modal-back-error");
          const hint = document.getElementById("modal-card-hint").value.trim();
          const tags = [
            ...new Set(
              document
                .getElementById("modal-card-tags")
                .value.split(",")
                .map((t) => t.trim().toLowerCase())
                .filter(Boolean)
            ),
          ].slice(0, APP_CONFIG.maxTagsPerCard);

          const front = frontEl.value.trim();
          const back = backEl.value.trim();
          frontErr.hidden = true;
          backErr.hidden = true;
          frontEl.classList.remove("input-invalid");
          backEl.classList.remove("input-invalid");

          let invalid = false;
          if (!front) {
            frontErr.textContent = "Front text is required.";
            frontErr.hidden = false;
            frontEl.classList.add("input-invalid");
            invalid = true;
          }
          if (!back) {
            backErr.textContent = "Back text is required.";
            backErr.hidden = false;
            backEl.classList.add("input-invalid");
            invalid = true;
          }
          if (invalid) return;

          if (existing) {
            existing.front = front;
            existing.back = back;
            existing.hint = hint;
            existing.tags = tags;
            deck.updatedAt = Date.now();
            showToast("Card updated", "success");
          } else {
            deck.cards.unshift({
              id: createId("card"),
              front,
              back,
              hint,
              tags,
              createdAt: Date.now(),
              progress: createInitialProgress(),
            });
            deck.updatedAt = Date.now();
            showToast("Card added", "success");
          }
          persist();
          closeModal();
          render();
        },
      },
    ],
  });
}

/* ---------- Generate helpers ---------- */
function readFileText(file) {
  return new Promise((resolve, reject) => {
    if (file.size > APP_CONFIG.maxUploadBytes) {
      reject(new Error("File is too large. Please keep files under 2 MB."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsText(file);
  });
}

function bindGenerateEvents() {
  const notesInput = document.getElementById("gen-notes-input");
  const charCount = document.getElementById("gen-char-count");
  notesInput?.addEventListener("input", (e) => {
    app.gen.notes = e.target.value;
    if (charCount) charCount.textContent = `${app.gen.notes.length.toLocaleString()} chars`;
  });

  document.getElementById("gen-mode-select")?.addEventListener("change", (e) => {
    app.gen.mode = e.target.value;
  });

  document.getElementById("gen-max-input")?.addEventListener("change", (e) => {
    app.gen.maxCards = Math.min(APP_CONFIG.maxGeneratedCards, Math.max(1, Number(e.target.value) || 25));
  });

  document.getElementById("gen-target-deck")?.addEventListener("change", (e) => {
    app.gen.targetDeckId = e.target.value;
    const wrap = document.getElementById("gen-new-deck-wrap");
    if (wrap) wrap.hidden = app.gen.targetDeckId !== "__new__";
  });

  document.getElementById("gen-new-deck-name")?.addEventListener("input", (e) => {
    app.gen.newDeckName = e.target.value;
  });

  mainEl.querySelectorAll("[data-gen-field]").forEach((el) => {
    el.addEventListener("input", () => {
      const idx = Number(el.dataset.idx);
      const field = el.dataset.genField;
      if (app.gen.preview[idx]) {
        app.gen.preview[idx][field] = el.value;
      }
    });
  });

  const fileInput = document.getElementById("notes-file-input");
  const dropzone = document.getElementById("notes-dropzone");
  const handleFile = async (file) => {
    if (!file) return;
    try {
      const text = await readFileText(file);
      app.gen.notes = text;
      app.gen.error = "";
      if (!app.gen.newDeckName) {
        app.gen.newDeckName = file.name.replace(/\.[^.]+$/, "").slice(0, APP_CONFIG.maxDeckNameLength);
      }
      render();
      showToast(`Loaded "${file.name}"`, "success");
    } catch (err) {
      app.gen.error = err.message;
      render();
    }
  };
  fileInput?.addEventListener("change", (e) => handleFile(e.target.files?.[0]));
  if (dropzone) {
    ["dragenter", "dragover"].forEach((evt) =>
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add("dragover");
      })
    );
    ["dragleave", "drop"].forEach((evt) =>
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
      })
    );
    dropzone.addEventListener("drop", (e) => handleFile(e.dataTransfer?.files?.[0]));
  }
}

async function runGeneration() {
  app.gen.error = "";
  app.gen.loading = true;
  render();
  try {
    const cards =
      app.gen.mode === "ai"
        ? await generateWithAi(app.gen.notes, app.gen.maxCards)
        : generateFromNotes(app.gen.notes, { mode: app.gen.mode, maxCards: app.gen.maxCards });
    app.gen.preview = cards;
    showToast(`Generated ${cards.length} flashcard${cards.length === 1 ? "" : "s"}!`, "success");
  } catch (err) {
    app.gen.error = err.message || "Could not generate flashcards.";
    showToast(app.gen.error, "error", 4500);
  } finally {
    app.gen.loading = false;
    render();
  }
}

function saveGeneratedCards() {
  const chosen = app.gen.preview
    .filter((c) => c.selected && c.front.trim() && c.back.trim())
    .map((c) => ({
      id: createId("card"),
      front: c.front.trim().slice(0, APP_CONFIG.maxCardTextLength),
      back: c.back.trim().slice(0, APP_CONFIG.maxCardTextLength),
      hint: String(c.hint || "").trim().slice(0, APP_CONFIG.maxHintLength),
      tags: Array.isArray(c.tags) ? c.tags : [],
      createdAt: Date.now(),
      progress: createInitialProgress(),
    }));

  if (chosen.length === 0) {
    showToast("Select at least one valid card to save.", "warning");
    return;
  }

  let targetDeck = null;
  if (app.gen.targetDeckId === "__new__") {
    const name = app.gen.newDeckName.trim() || `Generated Deck ${app.state.decks.length + 1}`;
    targetDeck = {
      id: createId("deck"),
      name: name.slice(0, APP_CONFIG.maxDeckNameLength),
      description: "Generated from pasted study notes.",
      color: APP_CONFIG.deckColors[app.state.decks.length % APP_CONFIG.deckColors.length],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      cards: chosen,
    };
    app.state.decks.unshift(targetDeck);
  } else {
    targetDeck = getDeck(app.gen.targetDeckId);
    if (!targetDeck) {
      showToast("Target deck not found.", "error");
      return;
    }
    targetDeck.cards.unshift(...chosen);
    targetDeck.updatedAt = Date.now();
  }

  persist();
  app.gen.preview = [];
  app.gen.notes = "";
  app.gen.newDeckName = "";
  showToast(`Saved ${chosen.length} card${chosen.length === 1 ? "" : "s"} to "${targetDeck.name}"`, "success");
  navigate("deck", targetDeck.id);
}

/* ---------- Settings IO ---------- */
function bindSettingsEvents() {
  const input = document.getElementById("io-import-input");
  input?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await readFileText(file);
      if (file.name.toLowerCase().endsWith(".csv")) {
        const cards = parseCsvCards(text);
        const deckName = file.name.replace(/\.csv$/i, "").slice(0, APP_CONFIG.maxDeckNameLength) || "Imported Deck";
        const newDeck = {
          id: createId("deck"),
          name: deckName,
          description: `Imported from ${file.name}`,
          color: APP_CONFIG.deckColors[app.state.decks.length % APP_CONFIG.deckColors.length],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          cards,
        };
        app.state.decks.unshift(newDeck);
        persist();
        showToast(`Imported ${cards.length} cards into "${deckName}"`, "success");
        navigate("deck", newDeck.id);
      } else {
        const importedDecks = parseJsonImport(text);
        app.state.decks.unshift(...importedDecks);
        persist();
        showToast(`Imported ${importedDecks.length} deck${importedDecks.length === 1 ? "" : "s"}`, "success");
        navigate("dashboard");
      }
    } catch (err) {
      showToast(err.message || "Failed to import file.", "error", 5000);
    } finally {
      input.value = "";
    }
  });
}

/* ---------- Study helpers ---------- */
function startStudy(deckId, mode = "flip", dueOnly = false) {
  const deck = getDeck(deckId);
  if (!deck) return;
  app.activeDeckId = deck.id;
  app.view = "study";
  const effectiveDueOnly = dueOnly && deck.cards.some((c) => isCardDue(c));
  app.study = createStudySession(deck, { mode, dueOnly: effectiveDueOnly, shuffled: false });
  prepareQuizOptions(deck);
  toggleMobileSidebar(false);
  render();
}

function prepareQuizOptions(deck) {
  if (!app.study || app.study.mode !== "quiz" || app.study.finished) return;
  const card = getCurrentCard(deck, app.study);
  if (card) {
    app.study.quizOptions = buildQuizOptions(deck, card);
    app.study.selectedOption = null;
  }
}

function toggleStudyFlip() {
  if (!app.study || app.study.mode !== "flip" || app.study.finished) return;
  const deck = getDeck(app.activeDeckId);
  const card = getCurrentCard(deck, app.study);
  if (!deck || !card) return;
  app.study.flipped = !app.study.flipped;
  const flipEl = document.getElementById("study-flip-card");
  if (flipEl) {
    flipEl.classList.toggle("flipped", app.study.flipped);
    flipEl.setAttribute(
      "aria-label",
      app.study.flipped ? "Answer side. Click to flip back." : "Question side. Click to reveal answer."
    );
  }
  const slot = document.getElementById("study-rating-slot");
  if (slot) {
    slot.innerHTML = renderRatingSlot(card, app.study.flipped);
  }
}

function handleStudyRating(rating) {
  const deck = getDeck(app.activeDeckId);
  const card = getCurrentCard(deck, app.study);
  if (!deck || !card || !app.study) return;

  applyCardRating(app.state, deck, card, rating);
  recordReview(app.state);
  persist(false);

  app.study.reviewed += 1;
  if (rating === 1) {
    app.study.missedIds.push(card.id);
  } else {
    app.study.correct += 1;
  }

  app.study.index += 1;
  app.study.flipped = false;
  app.study.showHint = false;
  if (app.study.index >= app.study.queue.length) {
    app.study.finished = true;
  }
  render();
}

function handleQuizAnswer(idx) {
  const deck = getDeck(app.activeDeckId);
  const card = getCurrentCard(deck, app.study);
  if (!deck || !card || !app.study || app.study.selectedOption !== null) return;

  const chosen = app.study.quizOptions[idx];
  if (chosen === undefined) return;
  app.study.selectedOption = chosen;
  const isCorrect = chosen === card.back;

  applyCardRating(app.state, deck, card, isCorrect ? 3 : 1);
  recordReview(app.state);
  persist(false);

  app.study.reviewed += 1;
  if (isCorrect) app.study.correct += 1;
  else app.study.missedIds.push(card.id);
  render();
}

function advanceQuiz() {
  const deck = getDeck(app.activeDeckId);
  if (!deck || !app.study || app.study.selectedOption === null) return;
  app.study.index += 1;
  app.study.showHint = false;
  if (app.study.index >= app.study.queue.length) {
    app.study.finished = true;
  } else {
    prepareQuizOptions(deck);
  }
  render();
}

/* ---------- Event Delegation ---------- */
document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-action], .nav-item");
  if (!target) return;

  if (target.classList.contains("nav-item") && target.dataset.view) {
    navigate(target.dataset.view);
    return;
  }

  const action = target.dataset.action;
  if (!action) return;

  switch (action) {
    case "go-dashboard":
      navigate("dashboard");
      break;
    case "go-generate":
      app.gen.error = "";
      navigate("generate");
      break;
    case "generate-for-deck":
      app.gen.targetDeckId = target.dataset.deckId;
      app.gen.error = "";
      navigate("generate");
      break;
    case "new-deck":
      openDeckModal();
      break;
    case "open-deck":
      app.deckFilter = { search: "", status: "all" };
      navigate("deck", target.dataset.deckId);
      break;
    case "edit-deck": {
      const deck = getDeck(target.dataset.deckId);
      if (deck) openDeckModal(deck);
      break;
    }
    case "delete-deck": {
      const deck = getDeck(target.dataset.deckId);
      if (!deck) break;
      confirmDialog({
        title: "Delete deck?",
        message: `Delete "${deck.name}" and all ${deck.cards.length} flashcards inside it? This cannot be undone.`,
        confirmLabel: "Delete Deck",
        danger: true,
        onConfirm: () => {
          app.state.decks = app.state.decks.filter((d) => d.id !== deck.id);
          if (app.activeDeckId === deck.id) {
            app.activeDeckId = null;
            app.view = "dashboard";
          }
          persist();
          showToast(`Deleted "${deck.name}"`, "info");
          render();
        },
      });
      break;
    }
    case "new-card": {
      const deck = getDeck(app.activeDeckId);
      if (deck) openCardModal(deck);
      break;
    }
    case "edit-card": {
      const deck = getDeck(app.activeDeckId);
      const card = deck?.cards.find((c) => c.id === target.dataset.cardId);
      if (deck && card) openCardModal(deck, card);
      break;
    }
    case "delete-card": {
      const deck = getDeck(app.activeDeckId);
      const card = deck?.cards.find((c) => c.id === target.dataset.cardId);
      if (!deck || !card) break;
      confirmDialog({
        title: "Delete flashcard?",
        message: `Remove "${card.front.slice(0, 70)}${card.front.length > 70 ? "…" : ""}" from "${deck.name}"?`,
        confirmLabel: "Delete",
        danger: true,
        onConfirm: () => {
          deck.cards = deck.cards.filter((c) => c.id !== card.id);
          deck.updatedAt = Date.now();
          persist();
          showToast("Card deleted", "info");
          render();
        },
      });
      break;
    }
    case "reset-deck": {
      const deck = getDeck(target.dataset.deckId);
      if (!deck) break;
      confirmDialog({
        title: "Reset deck progress?",
        message: `All ${deck.cards.length} cards in "${deck.name}" will be reset to New.`,
        confirmLabel: "Reset Progress",
        onConfirm: () => {
          for (const c of deck.cards) c.progress = createInitialProgress();
          deck.updatedAt = Date.now();
          persist();
          showToast("Progress reset", "success");
          render();
        },
      });
      break;
    }
    case "filter-status":
      app.deckFilter.status = target.dataset.status;
      render();
      break;
    case "clear-filter":
      app.deckFilter = { search: "", status: "all" };
      render();
      break;
    case "study-deck":
      startStudy(target.dataset.deckId, "flip", true);
      break;
    case "quiz-deck":
      startStudy(target.dataset.deckId, "quiz", false);
      break;
    case "exit-study":
      navigate("deck", app.activeDeckId);
      break;
    case "study-flip": {
      if (e.target.closest("[data-action='study-hint']")) break;
      toggleStudyFlip();
      break;
    }
    case "study-hint":
      e.stopPropagation();
      if (app.study) {
        app.study.showHint = true;
        render();
      }
      break;
    case "study-rate":
      handleStudyRating(Number(target.dataset.rating));
      break;
    case "study-mode": {
      const deck = getDeck(app.activeDeckId);
      if (!deck || !app.study) break;
      const mode = target.dataset.mode;
      app.study = createStudySession(deck, {
        mode,
        dueOnly: app.study.dueOnly,
        shuffled: app.study.shuffled,
      });
      prepareQuizOptions(deck);
      render();
      break;
    }
    case "study-toggle-due": {
      const deck = getDeck(app.activeDeckId);
      if (!deck || !app.study) break;
      app.study = createStudySession(deck, {
        mode: app.study.mode,
        dueOnly: !app.study.dueOnly,
        shuffled: app.study.shuffled,
      });
      prepareQuizOptions(deck);
      render();
      break;
    }
    case "study-all-now": {
      const deck = getDeck(app.activeDeckId);
      if (!deck || !app.study) break;
      app.study = createStudySession(deck, {
        mode: app.study.mode,
        dueOnly: false,
        shuffled: app.study.shuffled,
      });
      prepareQuizOptions(deck);
      render();
      break;
    }
    case "study-shuffle": {
      const deck = getDeck(app.activeDeckId);
      if (!deck || !app.study) break;
      app.study = createStudySession(deck, {
        mode: app.study.mode,
        dueOnly: app.study.dueOnly,
        shuffled: !app.study.shuffled,
      });
      prepareQuizOptions(deck);
      showToast(app.study.shuffled ? "Deck shuffled" : "Original order restored", "info", 1800);
      render();
      break;
    }
    case "study-restart": {
      const deck = getDeck(app.activeDeckId);
      if (!deck || !app.study) break;
      app.study = createStudySession(deck, {
        mode: app.study.mode,
        dueOnly: false,
        shuffled: app.study.shuffled,
      });
      prepareQuizOptions(deck);
      render();
      break;
    }
    case "study-retry-missed": {
      const deck = getDeck(app.activeDeckId);
      if (!deck || !app.study) break;
      const missed = [...new Set(app.study.missedIds)];
      app.study = {
        ...createStudySession(deck, { mode: app.study.mode, dueOnly: false, shuffled: false }),
        queue: missed,
        finished: missed.length === 0,
      };
      prepareQuizOptions(deck);
      render();
      break;
    }
    case "quiz-answer":
      handleQuizAnswer(Number(target.dataset.idx));
      break;
    case "quiz-next":
      advanceQuiz();
      break;
    case "gen-load-sample":
      app.gen.notes = SAMPLE_NOTES;
      app.gen.error = "";
      render();
      break;
    case "gen-run":
      runGeneration();
      break;
    case "gen-toggle-item": {
      const idx = Number(target.dataset.idx);
      if (app.gen.preview[idx]) {
        app.gen.preview[idx].selected = target.checked;
        render();
      }
      break;
    }
    case "gen-remove-item": {
      const idx = Number(target.dataset.idx);
      app.gen.preview.splice(idx, 1);
      render();
      break;
    }
    case "gen-select-all":
      app.gen.preview.forEach((c) => (c.selected = true));
      render();
      break;
    case "gen-clear-preview":
      app.gen.preview = [];
      render();
      break;
    case "gen-save":
      saveGeneratedCards();
      break;
    case "export-deck-csv": {
      const deck = getDeck(target.dataset.deckId);
      if (deck) {
        exportDeckCsv(deck);
        showToast(`Exported "${deck.name}" as CSV`, "success");
      }
      break;
    }
    case "export-deck-json": {
      const deck = getDeck(target.dataset.deckId);
      if (deck) {
        exportDeckJson(deck);
        showToast(`Exported "${deck.name}" as JSON`, "success");
      }
      break;
    }
    case "export-all-json":
      exportAllJson(app.state);
      showToast("Full backup exported", "success");
      break;
    case "export-selected-csv": {
      const id = document.getElementById("io-export-deck")?.value;
      const deck = getDeck(id);
      if (deck) {
        exportDeckCsv(deck);
        showToast(`Exported "${deck.name}" as CSV`, "success");
      }
      break;
    }
    case "reset-all-data":
      confirmDialog({
        title: "Clear all CardCraft data?",
        message: "This permanently deletes all decks, flashcards, and study streaks from this browser.",
        confirmLabel: "Clear Everything",
        danger: true,
        onConfirm: () => {
          localStorage.removeItem(APP_CONFIG.storageKey);
          app.state = loadState();
          app.activeDeckId = null;
          app.view = "dashboard";
          showToast("Reset to default starter decks", "info");
          render();
        },
      });
      break;
    default:
      break;
  }
});

// Keyboard shortcuts in study mode
document.addEventListener("keydown", (e) => {
  if (app.view !== "study" || !app.study) return;
  if (!document.getElementById("modal-overlay").hidden) return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;

  if (e.key === "Escape") {
    navigate("deck", app.activeDeckId);
    return;
  }
  if (app.study.finished) return;

  if (e.key.toLowerCase() === "h") {
    app.study.showHint = true;
    render();
    return;
  }
  if (e.key.toLowerCase() === "s") {
    const deck = getDeck(app.activeDeckId);
    if (deck) {
      app.study = createStudySession(deck, {
        mode: app.study.mode,
        dueOnly: app.study.dueOnly,
        shuffled: !app.study.shuffled,
      });
      prepareQuizOptions(deck);
      render();
    }
    return;
  }

  if (app.study.mode === "flip") {
    if (e.code === "Space" || (e.key === "Enter" && document.activeElement?.id === "study-flip-card")) {
      e.preventDefault();
      toggleStudyFlip();
    } else if (app.study.flipped && ["1", "2", "3", "4"].includes(e.key)) {
      handleStudyRating(Number(e.key));
    }
  } else if (app.study.mode === "quiz") {
    if (["1", "2", "3", "4"].includes(e.key) && app.study.selectedOption === null) {
      handleQuizAnswer(Number(e.key) - 1);
    } else if (e.key === "Enter" && app.study.selectedOption !== null) {
      advanceQuiz();
    }
  }
});

// Wire shell buttons
document.getElementById("sidebar-new-deck-btn").addEventListener("click", () => openDeckModal());
document.getElementById("theme-toggle-btn").addEventListener("click", () =>
  applyTheme(app.theme === "dark" ? "light" : "dark")
);
document.getElementById("mobile-theme-btn").addEventListener("click", () =>
  applyTheme(app.theme === "dark" ? "light" : "dark")
);
document.getElementById("mobile-menu-btn").addEventListener("click", () =>
  toggleMobileSidebar(!sidebarEl.classList.contains("open"))
);
backdropEl.addEventListener("click", () => toggleMobileSidebar(false));
document.getElementById("modal-close-btn").addEventListener("click", closeModal);
document.getElementById("modal-overlay").addEventListener("click", (e) => {
  if (e.target.id === "modal-overlay") closeModal();
});

// Initialize
applyTheme(app.theme);
render();
