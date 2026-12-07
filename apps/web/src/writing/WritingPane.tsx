import { useEffect, useState } from 'react';
import { CitationReview } from './CitationReview.tsx';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentList } from './DocumentList.tsx';
import { ImportWriting } from './ImportWriting.tsx';

const OPEN_KEY = 'rlw:openDocument';

export function WritingPane() {
  const [openId, setOpenId] = useState<string | null>(() => localStorage.getItem(OPEN_KEY));
  const [importing, setImporting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    if (openId) localStorage.setItem(OPEN_KEY, openId);
    else localStorage.removeItem(OPEN_KEY);
  }, [openId]);

  const open = (id: string) => {
    setImporting(false);
    setReviewing(false);
    setOpenId(id);
  };

  return (
    <section className="writing" aria-label="Notes and writing">
      <div className="writing-grid" data-open={openId || importing || reviewing ? 'doc' : 'list'}>
        <DocumentList
          selected={openId}
          onOpen={open}
          onImport={() => {
            setReviewing(false);
            setImporting(true);
          }}
          onReview={() => {
            setImporting(false);
            setReviewing(true);
          }}
        />
        {reviewing ? (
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
          <DocumentEditor key={openId} id={openId} onClose={() => setOpenId(null)} />
        ) : (
          <div className="empty muted">
            Choose a note or document, start a new one, or import your own files.
          </div>
        )}
      </div>
    </section>
  );
}
