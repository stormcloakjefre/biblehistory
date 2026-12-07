import { useEffect, useState } from 'react';
import { CitationReview } from './CitationReview.tsx';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentList } from './DocumentList.tsx';
import { ImportWriting } from './ImportWriting.tsx';
import { ProjectOutline } from './ProjectOutline.tsx';

const OPEN_KEY = 'rlw:openDocument';

export function WritingPane() {
  const [openId, setOpenId] = useState<string | null>(() => localStorage.getItem(OPEN_KEY));
  const [importing, setImporting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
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
