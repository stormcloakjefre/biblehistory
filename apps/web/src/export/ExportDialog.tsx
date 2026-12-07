import { proseMirrorToMarkdown } from '@rlw/core';
import { useEffect, useRef, useState } from 'react';
import { type Edition, fetchEditions } from '../api.ts';
import type { Source } from '../local/study.ts';
import { useSession } from '../session.ts';
import {
  buildArchiveFiles,
  footnoteText,
  gatherExport,
  safeName,
  saveFile,
  zipArchive,
} from './archive.ts';

/** Export v1: everything as one .zip, made on this device (works offline). */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { store, user } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const [detail, setDetail] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const run = async () => {
    setState('working');
    try {
      let editions: Edition[];
      try {
        editions = await fetchEditions();
      } catch {
        editions = await store.offline.editions();
      }
      const input = await gatherExport(store, editions, user.display_name);
      const files = buildArchiveFiles(input);
      const date = input.exportedAt.toISOString().slice(0, 10);
      const folder = `Research Library export ${date}`;
      saveFile(zipArchive(files, folder), `${folder}.zip`, 'application/zip');
      const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
      setDetail(
        `${n(input.documents.length, 'document', 'documents')} and ${n(input.marks.length, 'highlight or bookmark', 'highlights and bookmarks')}.`,
      );
      setState('done');
    } catch (e) {
      setDetail(e instanceof Error ? e.message : String(e));
      setState('failed');
    }
  };

  return (
    <dialog ref={dialog} className="device-check export-dialog" onClose={onClose}>
      <h2>Export everything</h2>
      <p>
        One .zip with your notes, sermons and documents as Markdown (series as folders), your
        highlights and bookmarks, a list of sources and licences, and the same as CSL-JSON and
        JSON-LD. It is made on this device, so it works offline. Library texts are not included,
        only the passages you marked.
      </p>
      {state === 'done' && <p role="status">Exported: {detail}</p>}
      {state === 'failed' && <p role="alert">The export failed: {detail}</p>}
      <form method="dialog">
        <button type="button" disabled={state === 'working'} onClick={() => void run()}>
          {state === 'working' ? 'Exporting…' : 'Download .zip'}
        </button>{' '}
        <button type="submit" className="quiet">
          Close
        </button>
      </form>
    </dialog>
  );
}

/** One document as a Markdown file. */
export async function downloadMarkdown(
  store: import('../local/store.ts').Store,
  id: string,
  title: string,
) {
  let editions: Edition[] = [];
  try {
    editions = await fetchEditions();
  } catch {
    editions = JSON.parse(localStorage.getItem('rlw:editions') ?? '[]') as Edition[];
  }
  const footnote = footnoteText(
    await store.study.citations(),
    await store.db.query<Source>('select * from source'),
    editions,
  );
  const md = proseMirrorToMarkdown(await store.bodyJson(id), { footnote });
  const head = title ? `# ${title.replace(/\n/g, ' ')}\n\n` : '';
  saveFile(head + md, `${safeName(title)}.md`, 'text/markdown');
}
