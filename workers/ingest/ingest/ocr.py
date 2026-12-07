"""
Reading a scanned PDF with text recognition (milestone 3.2).

Each page is rendered at 300 dpi with PyMuPDF and read by Tesseract 5, whose
TSV output gives every word with its box and confidence. Lines are returned in
PDF points from the page's top left, so they line up with the original page as
pdf.js draws it, in the shape the API's PDF reader takes
(packages/importers/src/upload.ts, OcrResult): paragraphs, headings, running
headers and page breaks are then worked out exactly as for a born-digital PDF.

Nothing here touches the database; see worker.py.
"""

from __future__ import annotations

import csv
import io
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import pymupdf

DPI = 300
SCALE = 72 / DPI  # pixels at DPI -> PDF points

# Edition language (BCP 47) -> Tesseract languages, best first.
LANGUAGES = {
    "en": "eng",
    "grc": "grc+eng",
    "el": "grc+eng",
    "la": "lat+eng",
    "lat": "lat+eng",
    "he": "heb",
    "hbo": "heb",
}


class OcrError(Exception):
    """A file that cannot be read; the message is shown to the person who uploaded it."""


def tesseract_version() -> str:
    exe = shutil.which("tesseract")
    if not exe:
        raise OcrError("Text recognition is not installed on the server.")
    out = subprocess.run([exe, "--version"], capture_output=True, text=True, check=False)
    return (out.stdout or out.stderr).splitlines()[0].strip()


def available_languages() -> set[str]:
    out = subprocess.run(["tesseract", "--list-langs"], capture_output=True, text=True, check=False)
    return {line.strip() for line in out.stdout.splitlines()[1:] if line.strip()}


def tesseract_languages(language: str | None) -> str:
    wanted = LANGUAGES.get((language or "en").split("-")[0].lower(), "eng")
    have = available_languages()
    langs = [l for l in wanted.split("+") if l in have]
    return "+".join(langs) or "eng"


@dataclass
class Word:
    text: str
    left: float
    top: float
    width: float
    height: float
    conf: float  # 0-100


def read_tsv(tsv: str) -> list[list[Word]]:
    """Tesseract TSV -> lines of words, in reading order."""
    lines: dict[tuple[int, int, int], list[Word]] = {}
    order: list[tuple[int, int, int]] = []
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row.get("level") != "5":
            continue
        text = (row.get("text") or "").strip()
        conf = float(row.get("conf") or -1)
        if not text or conf < 0:
            continue
        key = (int(row["block_num"]), int(row["par_num"]), int(row["line_num"]))
        if key not in lines:
            lines[key] = []
            order.append(key)
        lines[key].append(
            Word(text, float(row["left"]), float(row["top"]), float(row["width"]), float(row["height"]), conf)
        )
    return [lines[k] for k in order]


def line_record(words: list[Word]) -> dict:
    """One line in points: text, baseline y, left and right, size, confidence, word starts."""
    words = sorted(words, key=lambda w: w.left)
    top = min(w.top for w in words)
    bottom = max(w.top + w.height for w in words)
    left = words[0].left
    right = max(w.left + w.width for w in words)
    height = (bottom - top) * SCALE
    size = height / 1.1
    text = ""
    stops: list[list[float]] = []
    weighted = 0.0
    chars = 0
    for w in words:
        if text:
            text += " "
        stops.append([len(text), round(w.left * SCALE, 1)])
        text += w.text
        weighted += w.conf * len(w.text)
        chars += len(w.text)
    return {
        "text": text,
        "x": round(left * SCALE, 1),
        # The API's reader puts a box from 0.85 of a size above y to 0.25 below.
        "y": round(top * SCALE + size * 0.85, 1),
        "right": round(right * SCALE, 1),
        "size": round(size, 2),
        "conf": round(weighted / chars / 100, 3) if chars else 0.0,
        "stops": stops,
    }


def recognise(png: Path, languages: str) -> str:
    out = subprocess.run(
        ["tesseract", str(png), "stdout", "-l", languages, "--dpi", str(DPI), "--psm", "3", "tsv"],
        capture_output=True,
        text=True,
        check=False,
    )
    if out.returncode != 0:
        raise OcrError("Text recognition failed on a page of this file.")
    return out.stdout


def read_pdf(
    path: Path,
    language: str | None = "en",
    progress: Callable[[int, int], None] | None = None,
) -> dict:
    """Recognise every page of a scanned PDF. Returns the OcrResult the API reads."""
    engine = tesseract_version()
    languages = tesseract_languages(language)
    try:
        doc = pymupdf.open(path)
    except Exception as err:  # noqa: BLE001 - any failure to open is the same to the user
        raise OcrError("This PDF could not be opened. Is the file complete?") from err
    if doc.needs_pass:
        raise OcrError("This PDF needs a password to open, so it cannot be imported.")
    pages = []
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "page.png"
        for i, page in enumerate(doc):
            page.get_pixmap(dpi=DPI, colorspace=pymupdf.csGRAY).save(png)
            lines = [line_record(ws) for ws in read_tsv(recognise(png, languages))]
            chars = sum(len(l["text"]) for l in lines)
            conf = sum(l["conf"] * len(l["text"]) for l in lines) / chars if chars else None
            pages.append(
                {
                    "width": round(page.rect.width, 1),
                    "height": round(page.rect.height, 1),
                    "label": page.get_label() or None,
                    "confidence": round(conf, 3) if conf is not None else None,
                    "lines": lines,
                }
            )
            if progress:
                progress(i + 1, doc.page_count)
    meta = doc.metadata or {}
    outline = [
        {"title": " ".join(str(title).split()), "page": int(number) - 1}
        for level, title, number, *_ in doc.get_toc(simple=True)
        if level == 1 and int(number) >= 1
    ]
    return {
        "engine": engine,
        "language": languages,
        "dpi": DPI,
        "title": (meta.get("title") or "").strip() or None,
        "author": (meta.get("author") or "").strip() or None,
        "outline": outline,
        "pages": pages,
    }
