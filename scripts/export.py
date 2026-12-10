"""Exportiert die Lesetexte samt Audio aus dem Arabisch-Lernen-Server nach .export/ (Klartext, nie committen).

Exportiert mit der Stimme, die gerade am Server eingestellt ist.
Aufruf: API_URL=http://<nas>:5280 API_TOKEN=… .venv/bin/python scripts/export.py
"""
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / ".export"
HARAKAT = re.compile(r"[ً-ْٰـ]")


def norm(s: str) -> str:
    """Wie die App: Vokalzeichen weg, Satzzeichen am Rand weg."""
    s = HARAKAT.sub("", s)
    return s.strip(" .,،؛:!?؟«»\"'()")


def main() -> None:
    api = os.environ["API_URL"].rstrip("/")
    c = httpx.Client(base_url=api, headers={"Authorization": f"Bearer {os.environ['API_TOKEN']}"}, timeout=120)
    texts = [t for t in c.get("/api/texts").raise_for_status().json() if not t.get("deleted")]
    texts.sort(key=lambda t: t.get("created_at", 0) or t.get("updated_at", 0))
    cards = c.get("/api/cards").raise_for_status().json()
    gloss = {norm(k["arabic"]): k for k in cards if k.get("arabic")}

    voice = c.get("/api/tts/config").raise_for_status().json()["voice_id"]
    adir = OUT / "audio" / voice  # je Stimme ein Ordner; Dateiname = sha1 des Textes
    adir.mkdir(parents=True, exist_ok=True)
    stats = {"new": 0, "cached": 0}

    def audio(text: str) -> str:
        aid = hashlib.sha1(text.encode()).hexdigest()
        p = adir / f"{aid}.mp3"
        if not p.exists():
            r = c.get("/api/tts", params={"text": text})
            if r.status_code != 200:
                sys.exit(f"TTS-Fehler {r.status_code} für {text!r}: {r.text[:200]}")
            p.write_bytes(r.content)
            stats["new"] += 1
        else:
            stats["cached"] += 1
        return aid

    out = []
    for t in texts:
        full = c.get(f"/api/texts/{t['id']}").raise_for_status().json()
        sentences = []
        for s in full["sentences"]:
            words = []
            for w in s.get("words") or []:
                w = dict(w)
                if not (w.get("german") or w.get("translit")):
                    k = gloss.get(norm(w["arabic"]))
                    if k:
                        w["translit"], w["german"] = k.get("translit", ""), k.get("german", "")
                speak = w["arabic"] if norm(w["arabic"]) else ""
                words.append({"arabic": w["arabic"], "translit": w.get("translit", ""),
                              "german": w.get("german", ""), "audio": audio(speak) if speak else None})
            sentences.append({"arabic": s["arabic"], "translit": s.get("translit", ""),
                              "german": s.get("german", ""), "words": words, "audio": audio(s["arabic"])})
        out.append({"title": full["title"], "note": full.get("note", ""), "sentences": sentences})
        print(f"{full['title']}: {len(sentences)} Sätze")

    (OUT / "texts.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(f"Stimme {voice}: {stats['cached']} schon exportiert, {stats['new']} geladen")


if __name__ == "__main__":
    main()
