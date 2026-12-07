import { useEffect, useState } from 'react';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentList } from './DocumentList.tsx';
import { ImportWriting } from './ImportWriting.tsx';

const OPEN_KEY = 'rlw:openDocument';

export function WritingPane() {
  const [openId, setOpenId] = useState<string | null>(() => localStorage.getItem(OPEN_KEY));
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    if (openId) localStorage.setItem(OPEN_KEY, openId);
    else localStorage.removeItem(OPEN_KEY);
  }, [openId]);

  const open = (id: string) => {
    setImporting(false);
    setOpenId(id);
  };

  return (
    <section className="writing" aria-label="Notes and writing">
      <div className="writing-grid" data-open={openId || importing ? 'doc' : 'list'}>
        <DocumentList selected={openId} onOpen={open} onImport={() => setImporting(true)} />
        {importing ? (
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
