/**
 * What a writer needs to know about one citation before trusting it (2.2):
 * whether it was checked against its source, and whether the quoted words in
 * the writing are still the source's.
 */
import { compareQuotation, type QuotationMatch } from '@rlw/core';
import type { Citation } from '../local/study.ts';

export interface Check {
  tone: 'ok' | 'todo' | 'warn';
  text: string;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The quotation in the writing compared with what was cited (null: not a quotation). */
export function quotationMatch(
  c: Citation,
  inText: string | null | undefined,
): QuotationMatch | null {
  if (c.kind !== 'quotation' || !c.quoted_text) return null;
  return compareQuotation(inText ?? null, c.quoted_text);
}

export function checks(c: Citation, match: QuotationMatch | null): Check[] {
  const out: Check[] = [];
  if (match === 'changed')
    out.push({ tone: 'warn', text: 'The quoted words differ from the source' });
  if (match === 'missing')
    out.push({ tone: 'warn', text: 'The quoted words are not next to this note' });
  if (match === 'adapted')
    out.push({ tone: 'todo', text: 'Shortened or bracketed: check the sense is kept' });
  if (c.anchor_status && c.anchor_status !== 'ok')
    out.push({ tone: 'warn', text: 'The source text has changed since you cited it' });
  if (c.verification === 'needs_verification')
    out.push({ tone: 'warn', text: 'Check again against the source' });
  else if (c.verification === 'verified')
    out.push({ tone: 'ok', text: c.verified_at ? `Checked ${day(c.verified_at)}` : 'Checked' });
  else out.push({ tone: 'todo', text: 'Not checked yet' });
  return out;
}

/** Whether the writer may mark it checked: not while the words disagree with the source. */
export const canCheck = (c: Citation, match: QuotationMatch | null) =>
  c.verification !== 'verified' &&
  match !== 'changed' &&
  match !== 'missing' &&
  (!c.anchor_status || c.anchor_status === 'ok');

/** Worst first: problems, then things to check, then checked. */
export const rank = (list: Check[]) =>
  list.some((x) => x.tone === 'warn') ? 0 : list.some((x) => x.tone === 'todo') ? 1 : 2;
