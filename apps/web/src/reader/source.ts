/**
 * Where the reader gets text: a downloaded edition from this device (always,
 * so it is fast and the same online or off), anything else from the server.
 * Without a connection, the edition list falls back to the downloads, and
 * search covers the downloaded editions.
 */
import {
  ApiError,
  type Edition,
  fetchEditions,
  fetchGuide,
  fetchPassages,
  fetchSections,
  fetchWord,
  locate,
  NetworkError,
  type Passage,
  type PassageGuide,
  type SearchHit,
  type Section,
  searchLibrary,
  type WordStudy,
} from '../api.ts';
import type { OfflineLibrary } from '../local/offline.ts';

export class LibrarySource {
  /** True after the edition list came from the device because the server could not be reached. */
  offline = false;

  constructor(readonly downloads: OfflineLibrary) {}

  async editions(): Promise<Edition[]> {
    try {
      const list = await fetchEditions();
      this.offline = false;
      return list;
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      this.offline = true;
      const local = await this.downloads.editions();
      if (local.length === 0) throw err;
      return local;
    }
  }

  async sections(editionId: string): Promise<Section[]> {
    return (await this.downloads.has(editionId))
      ? this.downloads.sections(editionId)
      : fetchSections(editionId);
  }

  async passages(
    editionId: string,
    sectionId: string,
  ): Promise<{ passages: Passage[]; pages: Record<string, string | null> }> {
    return (await this.downloads.has(editionId))
      ? this.downloads.passages(editionId, sectionId)
      : fetchPassages(editionId, sectionId);
  }

  async locate(editionId: string, ref: string, from?: string) {
    if (!(await this.downloads.has(editionId))) return locate(editionId, ref, from);
    const r = await this.downloads.locate(editionId, ref);
    if ('error' in r) throw new ApiError(r.error === 'not_a_reference' ? 400 : 404, r.error);
    return r;
  }

  /** The server's search when it can be reached (stemming, ranking); the device's otherwise. */
  async search(
    q: string,
    editionId?: string,
  ): Promise<{ hits: SearchHit[]; counts: Record<string, number>; offline?: boolean }> {
    try {
      return await searchLibrary(q, editionId);
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      if (editionId && !(await this.downloads.has(editionId))) throw err;
      return { ...(await this.downloads.search(q, editionId)), offline: true };
    }
  }

  /** The server's Passage Guide; without a connection, one built from downloads and the study pack. */
  async guide(ref: string, editionId?: string): Promise<PassageGuide> {
    try {
      return await fetchGuide(ref, editionId);
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      const local = await this.downloads.guide(ref, editionId);
      if (!local || (local.editions.length === 0 && local.cross_references.length === 0)) throw err;
      return local;
    }
  }

  /** The server's word study; without a connection, one from the study pack and downloaded Bibles. */
  async word(strong: string, editionId?: string | null): Promise<WordStudy> {
    try {
      return await fetchWord(strong, editionId);
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      const local = await this.downloads.word(strong, editionId);
      if (!local) throw err;
      return local;
    }
  }
}
