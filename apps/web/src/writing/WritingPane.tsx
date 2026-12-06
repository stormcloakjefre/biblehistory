import { useEffect, useState } from 'react';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentList } from './DocumentList.tsx';

const OPEN_KEY = 'rlw:openDocument';

export function WritingPane() {
  const [openId, setOpenId] = useState<string | null>(() => localStorage.getItem(OPEN_KEY));
  useEffect(() => {
    if (openId) localStorage.setItem(OPEN_KEY, openId);
    else localStorage.removeItem(OPEN_KEY);
  }, [openId]);

  return (
    <section className="writing" aria-label="Notes and writing">
      <div className="writing-grid" data-open={openId ? 'doc' : 'list'}>
        <DocumentList selected={openId} onOpen={setOpenId} />
        {openId ? (
          <DocumentEditor key={openId} id={openId} onClose={() => setOpenId(null)} />
        ) : (
          <div className="empty muted">Choose a note or document, or start a new one.</div>
        )}
      </div>
    </section>
  );
}
