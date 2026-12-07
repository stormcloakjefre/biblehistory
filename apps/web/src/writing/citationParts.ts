import type { CitationParts } from '@rlw/core';
import type { Edition } from '../api.ts';
import type { Citation, Source } from '../local/study.ts';

/** What the footnote formatter needs, from a stored citation and what it points at. */
export function citationParts(
  c: Citation,
  source: Source | null,
  edition: Edition | null,
): CitationParts {
  return {
    kind: c.kind,
    lead_in: c.lead_in,
    comment: c.comment,
    locator: c.locator,
    target: c.anchor_id
      ? { type: 'library', label: c.label ?? '', edition }
      : { type: 'source', source },
  };
}
