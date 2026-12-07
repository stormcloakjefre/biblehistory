import { useEffect, useState } from 'react';
import { EmptyState } from '../EmptyState.tsx';
import { useSession, useStoreQuery } from '../session.ts';
import { CitationReview } from './CitationReview.tsx';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentList } from './DocumentList.tsx';
import { onOpenDocument, setDocumentTitles } from './docLinks.ts';
import { ImportWriting } from './ImportWriting.tsx';
import { ProjectOutline } from './ProjectOutline.tsx';

const OPEN_KEY = 'rlw:openDocument';

export function WritingPane() {
  const [openId, setOpenId] = useState<string | null>(() => localStorage.getItem(OPEN_KEY));
  const [importing, setImporting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  /** The block to show when a document was opened from a link. */
  const [block, setBlock] = useState<{ id: string; block: string } | null>(null);
  const { store } = useSession();
  // Links show the current titles of the documents they point at.
  const docs = useStoreQuery(() => store.listDocuments(), []);
  useEffect(() => {
    if (docs) setDocumentTitles(docs);
  }, [docs]);
  useEffect(() => {
    if (openId) localStorage.setItem(OPEN_KEY, openId);
    else localStorage.removeItem(OPEN_KEY);
  }, [openId]);

  const open = (id: string) => {
    setImporting(false);
    setReviewing(false);
    setProjectId(null);
    setOpenId(id);
  };
  // Links and backlinks open documents from inside the editor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: open only sets state
  useEffect(
    () =>
      onOpenDocument((t) => {
        setBlock(t.blockId ? { id: t.documentId, block: t.blockId } : null);
        open(t.documentId);
      }),
    [],
  );

  return (
    <section className="writing" aria-label="Notes and writing">
      <div
        className="writing-grid"
        data-open={openId || importing || reviewing || projectId ? 'doc' : 'list'}
      >
        <DocumentList
          selected={openId}
          onOpen={open}
          onImport={() => {
            setReviewing(false);
            setProjectId(null);
            setImporting(true);
          }}
          onReview={() => {
            setImporting(false);
            setProjectId(null);
            setReviewing(true);
          }}
          onOpenProject={(id) => {
            setImporting(false);
            setReviewing(false);
            setProjectId(id);
          }}
        />
        {projectId ? (
          <ProjectOutline
            key={projectId}
            projectId={projectId}
            onOpen={open}
            onClose={() => setProjectId(null)}
          />
        ) : reviewing ? (
          <CitationReview onOpen={open} onClose={() => setReviewing(false)} />
        ) : importing ? (
          <ImportWriting
            onCancel={() => setImporting(false)}
            onDone={(id) => {
              setImporting(false);
              if (id) setOpenId(id);
            }}
          />
        ) : openId ? (
          <DocumentEditor
            key={openId}
            id={openId}
            block={block?.id === openId ? block.block : undefined}
            onClose={() => setOpenId(null)}
          />
        ) : (
          <div className="empty">
            <EmptyState title="Nothing open">
              Choose a note or document, start a new one, or import your own files.
            </EmptyState>
          </div>
        )}
      </div>
    </section>
  );
}
