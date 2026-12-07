import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * The top of every reader panel: its name, its own controls, and the way back
 * to the text, always in the same place.
 */
export function PanelHeader({
  title,
  children,
  onClose,
  closeLabel = 'Back to reading',
}: {
  title: string;
  children?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
}) {
  return (
    <div className="panel-head">
      <h2 className="panel-title">{title}</h2>
      {children && <div className="panel-tools">{children}</div>}
      <button
        type="button"
        className="quiet icon-button panel-close"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={onClose}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
