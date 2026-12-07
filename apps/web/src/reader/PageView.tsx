/**
 * The original pages of a PDF (milestone 3.1): each page as printed, drawn by
 * pdf.js, with your highlights laid over it from the line boxes recorded when
 * the file was read. Tapping a line goes to that passage in the text.
 *
 * Needs a connection: the PDF itself comes from the server. Pages are drawn
 * only as they scroll into view, so a long section stays quick.
 */
import { type LineBox, linePages, offsetAt, rangeRects } from '@rlw/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchPassages, type Passage } from '../api.ts';
import type { PaintedHighlight } from './PassageText.tsx';

type Pdf = import('pdfjs-dist').PDFDocumentProxy;

/** pdf.js and its worker, loaded the first time pages are shown. */
async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (
    await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ).default;
  return pdfjs;
}

/** Text widths in a book face, to place letters within a line (see rangeRects). */
let ctx: CanvasRenderingContext2D | null | undefined;
function measureFor(text: string) {
  if (ctx === undefined) {
    ctx = document.createElement('canvas').getContext('2d');
    if (ctx) ctx.font = '100px Georgia, "Times New Roman", serif';
  }
  const c = ctx;
  return c ? { text, width: (s: string) => c.measureText(s).width } : undefined;
}

const pdfCache = new Map<string, Promise<Pdf>>();
export function openPdf(editionId: string): Promise<Pdf> {
  let p = pdfCache.get(editionId);
  if (!p) {
    p = loadPdfJs().then(
      (pdfjs) =>
        pdfjs.getDocument({ url: `/api/uploads/${editionId}/original`, withCredentials: true })
          .promise,
    );
    p.catch(() => pdfCache.delete(editionId));
    pdfCache.set(editionId, p);
  }
  return p;
}

export function PageView({
  editionId,
  sectionId,
  highlights,
  onOpenPassage,
}: {
  editionId: string;
  sectionId: string;
  highlights: Map<string, PaintedHighlight[]>;
  /** Tapping a line: go to this passage (and offset) in the text. */
  onOpenPassage: (passageId: string) => void;
}) {
  const [data, setData] = useState<{
    passages: Passage[];
    labels: Record<string, string | null>;
    sizes: Record<string, [number, number]>;
  } | null>(null);
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    fetchPassages(editionId, sectionId).then(
      (r) => alive && setData({ passages: r.passages, labels: r.pages, sizes: r.page_sizes ?? {} }),
      () => alive && setError('The pages need a connection to the server.'),
    );
    openPdf(editionId).then(
      (d) => alive && setPdf(d),
      () => alive && setError('The original file could not be opened.'),
    );
    return () => {
      alive = false;
    };
  }, [editionId, sectionId]);

  // The pages this section's passages are on, and what is drawn on each.
  const pages = useMemo(() => {
    if (!data) return [];
    const byPage = new Map<number, { rects: Rect[]; lines: { pid: string; lines: LineBox[] }[] }>();
    const at = (i: number) => {
      let v = byPage.get(i);
      if (!v) {
        v = { rects: [], lines: [] };
        byPage.set(i, v);
      }
      return v;
    };
    for (const p of data.passages) {
      for (const i of linePages(p.geometry))
        at(i).lines.push({ pid: p.id, lines: p.geometry ?? [] });
      const m = measureFor(p.text);
      for (const h of highlights.get(p.id) ?? [])
        for (const r of rangeRects(p.geometry, h.start, h.end, m))
          at(r.page_index).rects.push({ ...r, color: h.color, id: h.id });
    }
    return [...byPage.entries()].sort((a, b) => a[0] - b[0]);
  }, [data, highlights]);

  if (error) return <p className="muted page-note">{error}</p>;
  if (!data || !pdf) return <p className="muted page-note">Opening the pages…</p>;
  if (pages.length === 0)
    return (
      <p className="muted page-note">
        This file was read before page positions were recorded, so its pages can't be shown with
        your highlights. Upload it again to see them.
      </p>
    );
  return (
    <div className="page-view">
      {pages.map(([index, page]) => (
        <PdfPage
          key={index}
          pdf={pdf}
          index={index}
          label={data.labels[index] ?? null}
          size={data.sizes[index] ?? null}
          rects={page.rects}
          onTap={(x, y) => {
            for (const l of page.lines)
              if (offsetAt(l.lines, index, x, y) !== null) return onOpenPassage(l.pid);
          }}
        />
      ))}
    </div>
  );
}

interface Rect {
  page_index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  id: string;
}

function PdfPage({
  pdf,
  index,
  label,
  size,
  rects,
  onTap,
}: {
  pdf: Pdf;
  index: number;
  label: string | null;
  size: [number, number] | null;
  rects: Rect[];
  onTap: (x: number, y: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [width, setWidth] = useState(0);
  const [w, h] = size ?? [612, 792];

  // Draw only when near the screen.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (e) => e.some((x) => x.isIntersecting) && setVisible(true),
      {
        rootMargin: '600px 0px',
      },
    );
    io.observe(el);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!visible || !width || !canvas.current) return;
    let task: { cancel(): void } | null = null;
    let alive = true;
    void pdf.getPage(index + 1).then((page) => {
      if (!alive || !canvas.current) return;
      const scale = width / page.getViewport({ scale: 1 }).width;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: scale * dpr });
      const c = canvas.current;
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      const t = page.render({ canvas: c, viewport });
      task = t;
      t.promise.catch(() => {});
    });
    return () => {
      alive = false;
      task?.cancel();
    };
  }, [pdf, index, visible, width]);

  const k = width / w;
  return (
    <figure className="pdf-page" aria-label={`Page ${label ?? index + 1}`}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the same passages are reachable in the text view */}
      <div
        ref={box}
        className="pdf-sheet"
        style={{ aspectRatio: `${w} / ${h}` }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onTap((e.clientX - r.left) / k, (e.clientY - r.top) / k);
        }}
      >
        <canvas ref={canvas} />
        {rects.map((r, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: one highlight has several boxes
            key={`${r.id}-${i}`}
            className="pdf-mark"
            style={{
              left: r.x * k,
              top: r.y * k,
              width: r.w * k,
              height: r.h * k,
              background: r.color,
            }}
          />
        ))}
      </div>
      <figcaption>{label ? `p. ${label}` : `Page ${index + 1}`}</figcaption>
    </figure>
  );
}
