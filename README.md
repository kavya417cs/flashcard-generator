# CardCraft — Smart Flashcard Generator

A clean, modern, responsive **Flashcard Generator & Spaced Repetition** web application. Paste study notes, glossaries, Markdown outlines, or upload `.txt`/`.md`/`.csv` files to turn them into editable decks and study with SM-2 spaced repetition or multiple-choice quizzes.

Built with zero mandatory dependencies (vanilla HTML5, CSS3, and ES6 Modules), plus an optional Python standard-library local server (`server.py`) that adds an `.env`-backed AI generation proxy without ever exposing API keys to the browser.

## Features

- **Smart Flashcard Generator**
  - Auto-detects `Term: Definition`, `Term — Definition`, tab-separated pairs, `Q: / A:` blocks, `{{cloze}}` fill-in-the-blanks, Markdown headings, and definition sentences (`X is Y.`).
  - Optional **AI (Server Proxy)** mode powered by any OpenAI-compatible endpoint configured in `.env`.
  - Drag-and-drop upload for `.txt`, `.md`, and `.csv` files (with type & size validation).
  - Live preview editor — tweak, uncheck, or remove cards before saving to a new or existing deck.
- **Deck & Card Management**
  - Create, edit, color-tag, and delete decks and flashcards with inline input validation.
  - Search cards across fronts, backs, hints, and tags; filter by `All`, `Due`, `New`, or `Mastered`.
  - Pre-loaded with starter decks on first visit so you can explore right away.
- **Interactive Study Modes**
  - **Flashcards (SM-2 Spaced Repetition)**: Smooth 3D flip animation, optional hints, and `Again` / `Hard` / `Good` / `Easy` ratings showing real next-review intervals.
  - **Multiple-Choice Quiz**: Auto-generated distractors from your deck, instant feedback, accuracy tracking, and retry-missed workflow.
  - Shuffle, due-only toggle, and keyboard shortcuts (`Space`, `1`–`4`, `H`, `S`, `Enter`, `Esc`).
- **Import / Export & Themes**
  - Full JSON backup/restore (preserving SM-2 progress) and CSV import/export (RFC-4180 compliant with formula-injection protection).
  - Persistent Light / Dark theme toggle respecting system preference.
  - Daily study streak, due counts, and mastery progress bars.

## Project Structure

```text
flashcard-generator/
├── index.html              # App shell & accessible modals/toasts
├── server.py               # Optional zero-dependency server + AI proxy
├── .env.example            # Environment variable placeholders
├── .gitignore              # Excludes secrets, build outputs, logs, OS files
├── assets/
│   └── favicon.svg         # Brand icon
├── css/
│   ├── variables.css       # Design tokens & light/dark themes
│   ├── base.css            # Reset, typography & accessibility helpers
│   ├── components.css      # Buttons, inputs, modals, toasts, dropzone
│   └── layout.css          # Sidebar shell, cards, generator & 3D flip stage
└── js/
    ├── app.js              # Main app controller & views
    ├── config.js           # App constants & validation limits
    ├── generator.js        # Smart note parser & optional AI proxy client
    ├── io.js               # CSV / JSON import & export
    ├── sm2.js              # SM-2 spaced repetition scheduler
    ├── storage.js          # localStorage persistence, validation & streaks
    ├── study.js            # Study & quiz session renderer
    └── ui.js               # Escaping, icons, modals & toast helpers
```

## Getting Started

### Option 1: Run with the included local server (Recommended)

Requires Python 3.9+ (no `pip install` needed).

```bash
python server.py
```

Open `http://127.0.0.1:8000` in your browser.

### Option 2: Any static server

Because browsers restrict ES module imports over `file://`, serve the folder with any static HTTP server, for example:

```bash
# Node.js
npx serve .

# or Python built-in
python -m http.server 8000
```

## Environment Variables (Optional AI Proxy)

Copy `.env.example` to `.env` to enable server-side AI flashcard generation. **Never commit `.env` or real API keys to Git.**

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Host interface bound by `server.py` |
| `PORT` | `8000` | Port for the local server |
| `AI_API_KEY` | *(empty)* | API key for any OpenAI-compatible Chat Completions endpoint |
| `AI_BASE_URL` | `https://api.openai.com/v1` | Base URL for the AI provider API |
| `AI_MODEL` | `gpt-4o-mini` | Model name to request from the provider |

```bash
cp .env.example .env
# Edit .env with your API key, then run:
python server.py
```

`server.py` blocks HTTP access to dotfiles (including `.env` and `.git/`) and keeps `AI_API_KEY` strictly on the server. When `AI_API_KEY` is not set, CardCraft uses its built-in offline smart parser seamlessly.

## Keyboard Shortcuts (Study Mode)

| Key | Action |
| --- | --- |
| `Space` | Flip flashcard |
| `1` – `4` | Rate card (`Again` / `Hard` / `Good` / `Easy`) or pick quiz answer |
| `Enter` | Advance to next quiz question |
| `H` | Reveal hint (if present) |
| `S` | Shuffle card order |
| `Esc` | Exit study session |

## Deployment

Deploy directly as a static site to **GitHub Pages**, **Netlify**, or **Vercel** — no build step required. (The offline smart parser works everywhere on static hosts; the optional `/api/generate` AI proxy requires running `server.py` or an equivalent serverless endpoint.)

## License

MIT — see [LICENSE](LICENSE).
