"""Text recognition on a real scanned page (needs Tesseract with English)."""

from pathlib import Path

import pymupdf
import pytest

from ingest.ocr import OcrError, line_record, read_pdf, read_tsv, Word

PARAGRAPH = (
    "Grace is the free and unmerited favour of God toward sinners, shown "
    "supremely in the gift of his Son."
)


def scan(path: Path, pages: list[list[tuple[str, float, int]]]) -> None:
    """A PDF of page images only, like a scanner makes: each page's lines drawn, then flattened."""
    out = pymupdf.open()
    for lines in pages:
        src = pymupdf.open()
        page = src.new_page(width=420, height=595)
        for text, y, size in lines:
            page.insert_text((40, y), text, fontsize=size, fontname="tiro")
        pix = page.get_pixmap(dpi=200, colorspace=pymupdf.csGRAY)
        img = out.new_page(width=420, height=595)
        img.insert_image(img.rect, pixmap=pix)
    out.save(path)


def test_reads_a_scan_with_positions_and_confidence(tmp_path: Path) -> None:
    pdf = tmp_path / "scan.pdf"
    scan(
        pdf,
        [
            [("On Grace", 80, 20), ("Grace is the free and unmerited favour", 120, 12),
             ("of God toward sinners.", 136, 12)],
            [("A second page of plain text.", 80, 12)],
        ],
    )
    assert pymupdf.open(pdf)[0].get_text().strip() == ""  # no text layer
    seen: list[tuple[int, int]] = []
    r = read_pdf(pdf, "en", progress=lambda done, total: seen.append((done, total)))
    assert seen == [(1, 2), (2, 2)]
    assert r["language"] == "eng" and r["engine"].startswith("tesseract")
    first = r["pages"][0]
    assert (first["width"], first["height"]) == (420, 595)
    texts = [l["text"] for l in first["lines"]]
    assert texts[0] == "On Grace"
    assert texts[1] == "Grace is the free and unmerited favour"
    assert first["confidence"] > 0.8
    heading, body = first["lines"][0], first["lines"][1]
    # Points from the top left, near where the text was drawn (baseline 120, x 40).
    assert abs(body["x"] - 40) < 3
    assert abs(body["y"] - 120) < 5
    assert heading["size"] > body["size"] * 1.3
    # Each word's start, in order, for placing highlights.
    assert [s[0] for s in body["stops"][:3]] == [0, 6, 9]
    assert body["stops"][1][1] > body["stops"][0][1]
    assert r["pages"][1]["lines"][0]["text"] == "A second page of plain text."


def test_refuses_a_file_that_is_not_a_pdf(tmp_path: Path) -> None:
    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"not a pdf")
    with pytest.raises(OcrError):
        read_pdf(bad)


def test_lines_from_tsv() -> None:
    tsv = (
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
        "4\t1\t1\t1\t1\t0\t100\t200\t300\t40\t-1\t\n"
        "5\t1\t1\t1\t1\t1\t100\t200\t120\t40\t96.5\tGrace\n"
        "5\t1\t1\t1\t1\t2\t240\t205\t60\t35\t80\tis\n"
        "5\t1\t1\t1\t1\t3\t320\t200\t10\t40\t-1\t \n"
    )
    [line] = read_tsv(tsv)
    assert [w.text for w in line] == ["Grace", "is"]
    rec = line_record(line)
    assert rec["text"] == "Grace is"
    assert rec["stops"] == [[0, 24.0], [6, 57.6]]
    # Weighted by length: (96.5*5 + 80*2) / 7 / 100.
    assert rec["conf"] == round((96.5 * 5 + 80 * 2) / 7 / 100, 3)
    assert isinstance(line[0], Word)
