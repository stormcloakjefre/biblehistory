# Ingestion worker (workers/ingest): reads scanned uploads with text
# recognition. Talks to the rest of the stack only through Postgres and the
# shared file store.
FROM python:3.12-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tesseract-ocr tesseract-ocr-eng tesseract-ocr-grc tesseract-ocr-lat tesseract-ocr-heb \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY workers/ingest/pyproject.toml ./
COPY workers/ingest/ingest ./ingest
RUN pip install --no-cache-dir .
# The same user id as the API (node, 1000), so both can use the file store.
RUN useradd --uid 1000 --create-home worker && mkdir -p /data/library && chown worker /data/library
USER worker
CMD ["python", "-m", "ingest.worker"]
