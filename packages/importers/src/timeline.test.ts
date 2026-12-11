import { firstYear, TIMELINE_ERAS, TIMELINE_EVENTS, TIMELINE_PEOPLE, timelineFor } from '@rlw/core';
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from './catalogue.ts';

describe('the timeline', () => {
  it('places every book in the catalogue but the Bibles', () => {
    const missing = CATALOGUE.filter((e) => e.work.kind !== 'scripture')
      .filter((e) => {
        const { people, events } = timelineFor({ catalogue_key: e.key, author: e.author });
        return people.length + events.length === 0;
      })
      .map((e) => e.key);
    expect(missing).toEqual([]);
  });

  it('only names books the catalogue has', () => {
    const keys = CATALOGUE.map((e) => e.key);
    const patterns = [
      ...TIMELINE_PEOPLE.flatMap((p) => [p.keys, p.about, ...(p.works ?? []).map((w) => w.keys)]),
      ...TIMELINE_EVENTS.map((ev) => ev.keys),
    ].filter((k): k is string => !!k);
    const unmatched = patterns.filter((src) => !keys.some((k) => new RegExp(src).test(k)));
    expect(unmatched).toEqual([]);
  });

  it('has sound dates', () => {
    for (const p of TIMELINE_PEOPLE) {
      expect(p.born, p.id).toBeLessThan(p.died);
      expect(firstYear(p.dates), p.id).not.toBeNull();
    }
    for (const [i, era] of TIMELINE_ERAS.entries()) {
      expect(era.from).toBeLessThan(era.to);
      if (i > 0) expect(era.from).toBe(TIMELINE_ERAS[i - 1]?.to);
    }
    const ids = [...TIMELINE_PEOPLE, ...TIMELINE_EVENTS].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
