"""The router's text features. MUST match src/lib/router/features.ts exactly (selftest checks shared vectors)."""
import unicodedata

def normalize(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    out = []
    for c in s:
        out.append(c if ("a" <= c <= "z" or "0" <= c <= "9") else " ")
    return " ".join("".join(out).split())

def fnv1a(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h

def features(text: str, buckets: int) -> list:
    ws = normalize(text).split()
    feats = []
    for i, w in enumerate(ws):
        feats.append("w:" + w)
        if i + 1 < len(ws):
            feats.append("b:" + w + " " + ws[i + 1])
        g = "<" + w + ">"
        for n in (3, 4):
            for j in range(0, len(g) - n + 1):
                feats.append("c:" + g[j:j + n])
    return [fnv1a(f) % buckets for f in feats]
