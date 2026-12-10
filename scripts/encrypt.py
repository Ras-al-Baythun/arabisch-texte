"""Verschlüsselt .export/ nach data/ (AES-256-GCM, Schlüssel per PBKDF2-SHA256 aus dem Passwort).

Aufruf: SITE_PASSWORD=… .venv/bin/python scripts/encrypt.py
Format jeder .enc-Datei: 12 Byte Nonce + Chiffretext (inkl. GCM-Tag).
"""
import base64
import json
import os
import secrets
import shutil
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT = Path(__file__).resolve().parent.parent
SRC, DST = ROOT / ".export", ROOT / "data"
ITER = 600_000


def main() -> None:
    pw = os.environ["SITE_PASSWORD"].encode()
    salt = secrets.token_bytes(16)
    key = AESGCM(PBKDF2HMAC(hashes.SHA256(), 32, salt, ITER).derive(pw))

    def seal(data: bytes) -> bytes:
        nonce = secrets.token_bytes(12)
        return nonce + key.encrypt(nonce, data, None)

    shutil.rmtree(DST, ignore_errors=True)
    (DST / "a").mkdir(parents=True)
    texts = json.loads((SRC / "texts.json").read_text())
    # Stimmen in fester Reihenfolge: zuerst die der App, danach die übrigen (Ordner .export/audio/<voice_id>/).
    first = "pO3ZuaXj0mFWxTrn1tPt"
    voices = sorted((d.name for d in (SRC / "audio").iterdir() if d.is_dir()), key=lambda v: (v != first, v))
    ids: dict[tuple[str, str], str] = {}

    def remap(aid):
        if not aid:
            return None
        out = []
        for v in voices:
            if (v, aid) not in ids:
                ids[v, aid] = secrets.token_hex(8)
                (DST / "a" / f"{ids[v, aid]}.enc").write_bytes(seal((SRC / "audio" / v / f"{aid}.mp3").read_bytes()))
            out.append(ids[v, aid])
        return out  # je Stimme eine Audio-ID

    for t in texts:
        for s in t["sentences"]:
            s["audio"] = remap(s["audio"])
            for w in s["words"]:
                w["audio"] = remap(w["audio"])

    bundle = {"voices": [f"Stimme {i + 1}" for i in range(len(voices))], "texts": texts}
    (DST / "texts.enc").write_bytes(seal(json.dumps(bundle, ensure_ascii=False).encode()))
    (DST / "meta.json").write_text(json.dumps({"salt": base64.b64encode(salt).decode(), "iter": ITER}))
    print(f"{len(texts)} Texte, {len(voices)} Stimmen, {len(ids)} Audios verschlüsselt")


if __name__ == "__main__":
    main()
