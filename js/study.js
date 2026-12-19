import { computeNextProgress, formatIntervalLabel, getCardStatus, isCardDue } from "./sm2.js";
import { escapeHtml, ICONS } from "./ui.js";

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createStudySession(deck, options = {}) {
  const mode = options.mode || "flip"; // "flip" | "quiz"
  const dueOnly = Boolean(options.dueOnly);
  const shuffled = options.shuffled !== undefined ? Boolean(options.shuffled) : false;

  let pool = dueOnly ? deck.cards.filter((c) => isCardDue(c)) : [...deck.cards];
  if (shuffled) pool = shuffleArray(pool);

  return {
    deckId: deck.id,
    mode,
    dueOnly,
    shuffled,
    queue: pool.map((c) => c.id),
    missedIds: [],
    index: 0,
    flipped: false,
    showHint: false,
    selectedOption: null,
    quizOptions: [],
    reviewed: 0,
    correct: 0,
    finished: pool.length === 0,
  };
}

export function buildQuizOptions(deck, targetCard) {
  const others = shuffleArray(
    deck.cards.filter((c) => c.id !== targetCard.id && c.back.trim() !== targetCard.back.trim())
  );
  const distractors = [];
  const used = new Set([targetCard.back.trim().toLowerCase()]);

  for (const c of others) {
    const key = c.back.trim().toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    distractors.push(c.back);
    if (distractors.length >= 3) break;
  }

  return shuffleArray([targetCard.back, ...distractors]);
}

export function getCurrentCard(deck, session) {
  if (!deck || !session || session.finished) return null;
  const id = session.queue[session.index];
  return deck.cards.find((c) => c.id === id) || null;
}

export function renderStudyView(deck, session) {
  const card = getCurrentCard(deck, session);
  const dueCount = deck.cards.filter((c) => isCardDue(c)).length;

  const topbar = `
    <div class="study-topbar">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <button type="button" class="btn btn-ghost btn-sm" data-action="exit-study">
          ${ICONS.arrowLeft}
          <span>Back to deck</span>
        </button>
        <span class="badge badge-neutral" style="border-left:3px solid ${escapeHtml(deck.color)};border-radius:6px">
          ${escapeHtml(deck.name)}
        </span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <div class="segmented" role="tablist" aria-label="Study mode">
          <button type="button" role="tab" aria-selected="${session.mode === "flip"}" class="${session.mode === "flip" ? "active" : ""}" data-action="study-mode" data-mode="flip">Flashcards</button>
          <button type="button" role="tab" aria-selected="${session.mode === "quiz"}" class="${session.mode === "quiz" ? "active" : ""}" data-action="study-mode" data-mode="quiz">Quiz</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="study-toggle-due" title="Toggle studying only due cards">
          ${session.dueOnly ? `Due only (${dueCount})` : `All cards (${deck.cards.length})`}
        </button>
        <button type="button" class="icon-btn ${session.shuffled ? "active" : ""}" data-action="study-shuffle" title="Shuffle order (S)" aria-label="Shuffle cards">
          ${ICONS.shuffle}
        </button>
      </div>
    </div>
  `;

  // Nothing due / empty
  if (session.queue.length === 0) {
    return `
      <div class="study-shell">
        ${topbar}
        <div class="empty-state">
          <div class="empty-state-icon">${ICONS.check}</div>
          <h2>${session.dueOnly ? "You're all caught up!" : "No cards in this deck yet"}</h2>
          <p>${
            session.dueOnly
              ? "Every card in this deck is scheduled for a future review. You can still practice all cards anytime."
              : "Add flashcards manually or paste notes into the Generator to start studying."
          }</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
            ${
              session.dueOnly && deck.cards.length > 0
                ? `<button type="button" class="btn btn-primary" data-action="study-all-now">Practice all ${deck.cards.length} cards</button>`
                : `<button type="button" class="btn btn-primary" data-action="exit-study">Return to deck</button>`
            }
          </div>
        </div>
      </div>
    `;
  }

  // Summary screen
  if (session.finished || !card) {
    const accuracy = session.reviewed > 0 ? Math.round((session.correct / session.reviewed) * 100) : 0;
    return `
      <div class="study-shell">
        ${topbar}
        <div class="panel panel-pad" style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:18px;padding:42px 24px">
          <div class="empty-state-icon" style="background:var(--success-soft);color:var(--success)">
            ${ICONS.check}
          </div>
          <div>
            <h2>Session complete!</h2>
            <p class="text-muted" style="margin-top:4px">Nice work reviewing <strong>${escapeHtml(deck.name)}</strong>.</p>
          </div>
          <div class="stats-grid" style="width:100%;max-width:540px;margin:0;grid-template-columns:repeat(3,minmax(0,1fr))">
            <div class="stat-card">
              <div class="stat-label">Reviewed</div>
              <div class="stat-value">${session.reviewed}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Recall</div>
              <div class="stat-value" style="color:var(--success)">${accuracy}%</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Missed</div>
              <div class="stat-value" style="color:${session.missedIds.length ? "var(--danger)" : "var(--text)"}">${session.missedIds.length}</div>
            </div>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
            ${
              session.missedIds.length > 0
                ? `<button type="button" class="btn btn-primary" data-action="study-retry-missed">${ICONS.rotate}<span>Retry ${session.missedIds.length} missed</span></button>`
                : ""
            }
            <button type="button" class="btn ${session.missedIds.length ? "btn-secondary" : "btn-primary"}" data-action="study-restart">Study again</button>
            <button type="button" class="btn btn-secondary" data-action="exit-study">Back to deck</button>
          </div>
        </div>
      </div>
    `;
  }

  const total = session.queue.length;
  const pct = Math.round((session.index / total) * 100);
  const status = getCardStatus(card);

  const progressBar = `
    <div class="study-progress-wrap">
      <div class="study-progress-info">
        <span>Card ${session.index + 1} of ${total}</span>
        <span>${pct}% complete</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%;background:${escapeHtml(deck.color)}"></div>
      </div>
    </div>
  `;

  if (session.mode === "quiz") {
    const answered = session.selectedOption !== null;
    const optionsHtml = session.quizOptions
      .map((opt, idx) => {
        let cls = "quiz-option";
        if (answered) {
          if (opt === card.back) cls += " correct";
          else if (opt === session.selectedOption) cls += " wrong";
        }
        return `
          <button type="button" class="${cls}" ${answered ? "disabled" : ""} data-action="quiz-answer" data-idx="${idx}">
            <span class="quiz-option-key">${idx + 1}</span>
            <span style="white-space:pre-wrap;word-break:break-word">${escapeHtml(opt)}</span>
          </button>
        `;
      })
      .join("");

    return `
      <div class="study-shell">
        ${topbar}
        ${progressBar}
        ${
          deck.cards.length < 2
            ? `<div class="callout callout-info">Add at least 2 cards to this deck for multiple-choice distractors.</div>`
            : ""
        }
        <div class="quiz-card">
          <div class="flip-face-header">
            <span class="flip-label">Choose the best answer</span>
            <span class="badge badge-${status === "mastered" ? "success" : status === "due" ? "warning" : "primary"}">${status}</span>
          </div>
          <div class="flip-text" style="text-align:left">${escapeHtml(card.front)}</div>
          ${
            card.hint && !answered
              ? session.showHint
                ? `<div class="hint-box">Hint: ${escapeHtml(card.hint)}</div>`
                : `<div><button type="button" class="btn btn-ghost btn-sm" data-action="study-hint">${ICONS.hint}<span>Show hint (H)</span></button></div>`
              : ""
          }
          <div class="quiz-options">${optionsHtml}</div>
          ${
            answered
              ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:6px">
                  <span class="badge ${session.selectedOption === card.back ? "badge-success" : "badge-danger"}" style="font-size:0.86rem;padding:6px 12px">
                    ${session.selectedOption === card.back ? "Correct! Great recall." : "Not quite — review the highlighted answer."}
                  </span>
                  <button type="button" class="btn btn-primary" data-action="quiz-next">Next card →</button>
                </div>`
              : ""
          }
        </div>
        <div class="shortcut-bar">
          <span><kbd>1</kbd>–<kbd>4</kbd> select</span>
          <span><kbd>Enter</kbd> next</span>
          <span><kbd>H</kbd> hint</span>
          <span><kbd>Esc</kbd> exit</span>
        </div>
      </div>
    `;
  }

  return `
    <div class="study-shell">
      ${topbar}
      ${progressBar}
      <div class="flip-stage">
        <div class="flip-card ${session.flipped ? "flipped" : ""}" id="study-flip-card" role="button" tabindex="0" aria-label="${session.flipped ? "Answer side. Click to flip back." : "Question side. Click to reveal answer."}" data-action="study-flip">
          <div class="flip-face flip-front">
            <div class="flip-face-header">
              <span class="flip-label">Question</span>
              <span class="badge badge-${status === "mastered" ? "success" : status === "due" ? "warning" : "primary"}">${status}</span>
            </div>
            <div class="flip-content">
              <div class="flip-text">${escapeHtml(card.front)}</div>
              ${
                card.hint && session.showHint
                  ? `<div class="hint-box">Hint: ${escapeHtml(card.hint)}</div>`
                  : ""
              }
            </div>
            <div class="flip-face-footer">
              <span>${card.tags.length ? card.tags.map((t) => `#${escapeHtml(t)}`).join(" ") : "Click card or press Space"}</span>
              ${
                card.hint && !session.showHint
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-action="study-hint">${ICONS.hint}<span>Hint (H)</span></button>`
                  : `<span>Flip to answer</span>`
              }
            </div>
          </div>
          <div class="flip-face flip-back">
            <div class="flip-face-header">
              <span class="flip-label">Answer</span>
              <span class="badge badge-neutral">Ease ${card.progress.ease.toFixed(2)}</span>
            </div>
            <div class="flip-content">
              <div class="flip-text">${escapeHtml(card.back)}</div>
            </div>
            <div class="flip-face-footer">
              <span>How well did you remember this?</span>
              <span>Click to flip back</span>
            </div>
          </div>
        </div>
      </div>

      <div id="study-rating-slot">
        ${renderRatingSlot(card, session.flipped)}
      </div>

      <div class="shortcut-bar">
        <span><kbd>Space</kbd> flip</span>
        <span><kbd>1</kbd>–<kbd>4</kbd> rate</span>
        <span><kbd>H</kbd> hint</span>
        <span><kbd>S</kbd> shuffle</span>
        <span><kbd>Esc</kbd> exit</span>
      </div>
    </div>
  `;
}

export function renderRatingSlot(card, flipped) {
  if (!flipped) {
    return `<div class="study-controls">
      <button type="button" class="btn btn-primary btn-lg" data-action="study-flip">Show Answer</button>
    </div>`;
  }
  const ratings = [
    { value: 1, label: "Again", cls: "rate-again" },
    { value: 2, label: "Hard", cls: "rate-hard" },
    { value: 3, label: "Good", cls: "rate-good" },
    { value: 4, label: "Easy", cls: "rate-easy" },
  ];
  return `<div class="rating-bar">
    ${ratings
      .map(
        (r) => `
      <button type="button" class="rate-btn ${r.cls}" data-action="study-rate" data-rating="${r.value}">
        <strong>${r.label}</strong>
        <span>${escapeHtml(formatIntervalLabel(card.progress, r.value))} · <kbd>${r.value}</kbd></span>
      </button>`
      )
      .join("")}
  </div>`;
}

export function applyCardRating(state, deck, card, rating) {
  card.progress = computeNextProgress(card.progress, rating, Date.now());
  deck.updatedAt = Date.now();
}
