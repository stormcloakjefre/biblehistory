"""
The ingestion worker (milestone 3.2): reads scanned uploads with text recognition.

    DATABASE_URL=postgres://rlw_app:…@db/rlw STORAGE_DIR=/data/library python -m ingest.worker

It talks to the rest of the system only through the database and the file
store (architecture §2.1). Each round it claims the oldest queued scan
(library.claim_ocr_job), reads the original from the store, recognises every
page, stores the result as a content-addressed JSON file (source_file role
'ocr_output'), and marks the run 'ocr_done'. The API then builds the passages.

Everything after the claim runs as the upload's owner (app.user_id), under the
same row-level security as the API. A failure is recorded on the run and the
edition, with a message for the person who uploaded the file.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import socket
import time
from pathlib import Path

import psycopg

from .ocr import OcrError, read_pdf

log = logging.getLogger("ingest")
POLL_SECONDS = float(os.environ.get("POLL_SECONDS", "5"))


def store(storage: Path, data: bytes) -> tuple[bytes, str]:
    """Content-addressed, as every stored file: sha256/ab/cd/<hash>."""
    digest = hashlib.sha256(data).digest()
    hexd = digest.hex()
    key = f"sha256/{hexd[:2]}/{hexd[2:4]}/{hexd}"
    path = storage / key
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_bytes(data)
        tmp.chmod(0o444)
        tmp.replace(path)
    return digest, key


def as_owner(conn: psycopg.Connection, owner: str) -> None:
    conn.execute("select set_config('app.user_id', %s, true)", (owner,))


def run_once(conn: psycopg.Connection, storage: Path, name: str) -> bool:
    """Claim and read one scan. False when there was nothing to do."""
    with conn.transaction():
        job = conn.execute("select * from library.claim_ocr_job(%s)", (name,)).fetchone()
    if not job:
        return False
    run_id, edition_id, owner, storage_key, language = job
    log.info("reading %s (%s)", edition_id, language)

    def progress(done: int, total: int) -> None:
        if done == total or done % 5 == 0:
            with conn.transaction():
                as_owner(conn, str(owner))
                conn.execute(
                    "update library.ingestion_run set metrics = metrics || %s::jsonb where id = %s",
                    (json.dumps({"ocr_pages_done": done, "pages": total}), run_id),
                )

    try:
        result = read_pdf(storage / storage_key, language, progress)
        data = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()
        digest, key = store(storage, data)
        confs = [p["confidence"] for p in result["pages"] if p["confidence"] is not None]
        with conn.transaction():
            as_owner(conn, str(owner))
            conn.execute(
                """insert into library.source_file
                     (edition_id, role, sha256, storage_key, media_type, byte_size)
                   values (%s, 'ocr_output', %s, %s, 'application/json', %s)
                   on conflict (edition_id, role, sha256) do nothing""",
                (edition_id, digest, key, len(data)),
            )
            conn.execute(
                """update library.ingestion_run
                      set status = 'ocr_done',
                          metrics = metrics || %s::jsonb
                    where id = %s and status = 'running' and claimed_by = %s""",
                (
                    json.dumps(
                        {
                            "ocr_engine": result["engine"],
                            "ocr_language": result["language"],
                            "ocr_mean_confidence": round(sum(confs) / len(confs), 3) if confs else None,
                            "ocr_min_page_confidence": min(confs) if confs else None,
                        }
                    ),
                    run_id,
                    name,
                ),
            )
        log.info("read %s: %d pages", edition_id, len(result["pages"]))
    except Exception as err:  # noqa: BLE001 - every failure is recorded, then the worker goes on
        message = str(err) if isinstance(err, OcrError) else "Text recognition could not read this file."
        if not isinstance(err, OcrError):
            log.exception("reading %s failed", edition_id)
        with conn.transaction():
            as_owner(conn, str(owner))
            conn.execute(
                """update library.ingestion_run set status = 'failed', finished_at = now(), log = %s
                    where id = %s""",
                (message, run_id),
            )
            # A book read again (3.4) keeps the text it had.
            conn.execute(
                """update library.edition set status = 'failed', updated_at = now()
                    where id = %s
                      and not exists (select 1 from library.passage where edition_id = %s)""",
                (edition_id, edition_id),
            )
    return True


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    url = os.environ["DATABASE_URL"]
    storage = Path(os.environ["STORAGE_DIR"])
    name = f"{socket.gethostname()}:{os.getpid()}"
    log.info("ingestion worker %s watching for scans", name)
    while True:
        try:
            with psycopg.connect(url, autocommit=True) as conn:
                while True:
                    if not run_once(conn, storage, name):
                        time.sleep(POLL_SECONDS)
        except psycopg.OperationalError:
            log.warning("database unavailable; retrying")
            time.sleep(POLL_SECONDS * 2)


if __name__ == "__main__":
    main()
