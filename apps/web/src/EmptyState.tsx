import type { ReactNode } from 'react';
import { QuillMark } from './Brand.tsx';

/** A quiet, centred "nothing here yet": the quill, a line in the book face, and what to do. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <QuillMark size={32} />
      <p className="empty-title">{title}</p>
      {children && <p className="empty-hint">{children}</p>}
    </div>
  );
}
