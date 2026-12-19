"""
CardCraft — Optional Zero-Dependency Local Server & AI Proxy

Serves the static web app and optionally proxies POST /api/generate to any
OpenAI-compatible Chat Completions endpoint using credentials from `.env`
so API keys are never exposed in client-side JavaScript.

Usage:
    python server.py
"""

from __future__ import annotations

import json
import mimetypes
import os
import sys
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent

# Ensure consistent MIME types for ES modules and SVG on Windows
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("image/svg+xml", ".svg")


def load_dotenv(env_path: Path) -> None:
    """Minimal .env reader (does not override already-exported environment vars)."""
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value
    except OSError as exc:
        print(f"Warning: could not read {env_path}: {exc}", file=sys.stderr)


load_dotenv(ROOT_DIR / ".env")

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))
AI_API_KEY = os.environ.get("AI_API_KEY", "").strip()
AI_BASE_URL = os.environ.get("AI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
AI_MODEL = os.environ.get("AI_MODEL", "gpt-4o-mini").strip()


def is_ai_configured() -> bool:
    return bool(AI_API_KEY and AI_API_KEY != "your_api_key_here")


def call_ai_generate(notes_text: str, max_cards: int) -> list[dict]:
    url = f"{AI_BASE_URL}/chat/completions"
    system_prompt = (
        "You are a concise study assistant. Convert the user's notes into high-quality "
        "flashcards. Respond ONLY with a valid JSON object of the form "
        '{"cards": [{"front": "...", "back": "...", "hint": "..."}]}. '
        f"Create at most {max_cards} flashcards. Keep fronts crisp and backs accurate."
    )
    body = {
        "model": AI_MODEL,
        "temperature": 0.3,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": notes_text[:18000]},
        ],
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {AI_API_KEY}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = json.loads(resp.read().decode("utf-8"))

    content = raw["choices"][0]["message"]["content"]
    parsed = json.loads(content)
    cards = parsed.get("cards", [])
    if not isinstance(cards, list):
        raise ValueError("AI response did not contain a cards list.")
    cleaned = []
    for item in cards[:max_cards]:
        if not isinstance(item, dict):
            continue
        front = str(item.get("front", "")).strip()
        back = str(item.get("back", "")).strip()
        hint = str(item.get("hint", "")).strip()
        if front and back:
            cleaned.append({"front": front, "back": back, "hint": hint})
    return cleaned


class CardCraftHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def _send_json(self, status: int, payload: dict) -> None:
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self) -> None:  # noqa: N802
        # Never expose dotfiles (.env, .gitignore, .git/) over HTTP
        path_parts = [p for p in self.path.split("?", 1)[0].split("/") if p]
        if any(part.startswith(".") for part in path_parts):
            self._send_json(403, {"error": "Forbidden"})
            return

        if self.path.split("?", 1)[0] == "/api/health":
            self._send_json(
                200,
                {
                    "status": "ok",
                    "aiConfigured": is_ai_configured(),
                    "model": AI_MODEL if is_ai_configured() else "",
                },
            )
            return

        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        if self.path.split("?", 1)[0] != "/api/generate":
            self._send_json(404, {"error": "Not found"})
            return

        if not is_ai_configured():
            self._send_json(
                503,
                {
                    "error": (
                        "AI_API_KEY is not configured in .env. "
                        "Copy .env.example to .env and set your API key, or use Auto-detect mode."
                    )
                },
            )
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length header."})
            return

        if length <= 0 or length > 256 * 1024:
            self._send_json(400, {"error": "Request body is empty or too large."})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Invalid JSON body."})
            return

        notes_text = str(payload.get("text", "")).strip()
        try:
            max_cards = max(1, min(40, int(payload.get("maxCards", 15))))
        except (TypeError, ValueError):
            max_cards = 15

        if len(notes_text) < 10:
            self._send_json(400, {"error": "Please provide at least 10 characters of notes."})
            return

        try:
            cards = call_ai_generate(notes_text, max_cards)
            self._send_json(200, {"cards": cards})
        except urllib.error.HTTPError as exc:
            self._send_json(502, {"error": f"Upstream AI provider returned HTTP {exc.code}."})
        except urllib.error.URLError:
            self._send_json(502, {"error": "Could not reach the configured AI endpoint."})
        except (KeyError, IndexError, ValueError, json.JSONDecodeError):
            self._send_json(502, {"error": "Received an unexpected response from the AI provider."})

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), CardCraftHandler)
    print(f"CardCraft running at http://{HOST}:{PORT}")
    print(f"AI proxy: {'configured (' + AI_MODEL + ')' if is_ai_configured() else 'disabled (offline parser active)'}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
