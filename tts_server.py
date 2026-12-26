# Hale Story Teller TTS engine - the proven KPipeline as a resident HTTP server.
# Written by the app's provisioning step into <data_root>/engine/tts/server.py.
# POST /tts {text, voice, speed} -> {"wav_b64", "duration", "words"}
# words = real Kokoro token timestamps mapped to char offsets in the request text.
# Audio is one continuous WAV per request (KPipeline chunking) - smooth, not choppy.
import base64
import io
import json
import os
import re
import sys
import threading
import time as _time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

_HALE_DATA = os.environ.get("HALE_DATA_ROOT")
if _HALE_DATA:
    os.environ.setdefault("HF_HOME", os.path.join(_HALE_DATA, "engine", "hf"))

IDLE_TIMEOUT = float(os.environ.get("HALE_TTS_IDLE_TIMEOUT", "1800"))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8815
RATE = 24000

import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from kokoro import KPipeline  # noqa: E402

lock = threading.Lock()
last_request = _time.time()
pipelines: dict[str, KPipeline] = {}


def get_pipeline(lang: str) -> KPipeline:
    if lang not in pipelines:
        pipelines[lang] = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M")
    return pipelines[lang]


def build_word_index(results, text):
    """Map Result.tokens word timestamps onto char offsets in `text`.

    Chunk-local timestamps get every prior chunk's duration added. Tokens that
    cannot be located are skipped (best-effort, playback never depends on it).
    Returns (words, sentences): words = per-word [start, end, char_start, char_end];
    sentences = per-sentence units built by grouping words on [.!?] boundaries -
    computed here (server side) so the app never has to guess grouping.
    """
    words = []
    cursor = 0
    base = 0.0
    for r in results:
        g = r.graphemes or ""
        cstart = text.find(g, cursor) if g else cursor
        if cstart < 0:
            cstart = cursor
        wcur = cstart
        for t in (r.tokens or []):
            tok = t.text
            if not tok or tok.isspace() or not any(c.isalnum() for c in tok):
                continue
            p = text.find(tok, wcur)
            if p < 0:
                continue
            words.append([round(base + float(t.start_ts), 3), round(base + float(t.end_ts), 3), p, p + len(tok)])
            wcur = p + len(tok)
        cursor = cstart + len(g)
        base += len(r.audio) / RATE

    sentences = []
    group = None
    for w in words:
        if group is None:
            group = [w[0], w[1], w[2], w[3]]
        else:
            group[1] = w[1]
            group[3] = w[3]
        tail = text[w[3]:w[3] + 3]
        if re.search(r"[.!?]", tail) or w[3] >= len(text.rstrip()):
            sentences.append([group[0], group[1], group[2], group[3]])
            group = None
    if group is not None:
        sentences.append([group[0], group[1], group[2], group[3]])
    return words, sentences


def watchdog():
    while True:
        _time.sleep(30)
        if _time.time() - last_request > IDLE_TIMEOUT:
            print(f"idle {IDLE_TIMEOUT}s -> exiting, VRAM freed", flush=True)
            os._exit(0)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"status": "ok", "langs": sorted(pipelines) or None})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/tts":
            return self._json(404, {"error": "not found"})
        global last_request
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            return self._json(400, {"error": "bad json"})
        text = str(body.get("text", "")).strip()
        voice = str(body.get("voice") or "af_heart")
        try:
            speed = float(body.get("speed", 1.0) or 1.0)
        except (TypeError, ValueError):
            speed = 1.0
        if not text:
            return self._json(400, {"error": "empty text"})
        lang = "b" if voice.startswith("b") else "a"
        last_request = _time.time()
        try:
            with lock:
                results = list(get_pipeline(lang)(text, voice=voice, speed=speed))
                words, sentences = build_word_index(results, text)
        except Exception as e:
            return self._json(500, {"error": f"synthesis failed: {e}"})
        audio = torch.cat([r.audio for r in results]).numpy() if results else None
        if audio is None or len(audio) == 0:
            return self._json(500, {"error": "no audio produced"})
        buf = io.BytesIO()
        sf.write(buf, audio, RATE, format="WAV")
        self._json(200, {
            "wav_b64": base64.b64encode(buf.getvalue()).decode(),
            "sample_rate": RATE,
            "duration": round(len(audio) / RATE, 3),
            "words": words,
            "sentences": sentences,
        })


if __name__ == "__main__":
    threading.Thread(target=watchdog, daemon=True).start()
    print(f"Hale TTS server ready: http://127.0.0.1:{PORT}/tts (idle self-exit {IDLE_TIMEOUT:.0f}s)",
          flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
