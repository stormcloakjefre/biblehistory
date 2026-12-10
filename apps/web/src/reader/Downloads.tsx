import { CircleCheck, Download as DownloadIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type Edition,
  fetchPackage,
  fetchStudyPack,
  fetchStudyPackVersion,
  NetworkError,
} from '../api.ts';
import type { Download, EditionPackage } from '../local/offline.ts';
import { PanelHeader } from '../PanelHeader.tsx';
import { useSession, useStoreQuery } from '../session.ts';

/** A size people read at a glance: 12 KB, 3.4 MB, 10.7 GB. */
const mb = (bytes: number) =>
  bytes < 1e6
    ? `${Math.max(1, Math.round(bytes / 1e3))} KB`
    : bytes < 1e9
      ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`
      : `${(bytes / 1e9).toFixed(1)} GB`;

/** Downloads in progress, shared by every component that shows them. */
const active = new Map<string, number>();
const watchers = new Set<() => void>();
const notify = () => {
  for (const w of watchers) w();
};

export function useDownloading(): Map<string, number> {
  const [, tick] = useState(0);
  useEffect(() => {
    const w = () => tick((n) => n + 1);
    watchers.add(w);
    return () => {
      watchers.delete(w);
    };
  }, []);
  return active;
}

/** Download (or update) one edition to this device. */
export function useDownload() {
  const { store } = useSession();
  return async (editionId: string): Promise<string | null> => {
    if (active.has(editionId)) return null;
    active.set(editionId, 0);
    notify();
    try {
      const { pkg, bytes } = await fetchPackage<EditionPackage>(editionId);
      active.set(editionId, 0.3);
      notify();
      await store.offline.store(pkg, bytes, (done) => {
        active.set(editionId, 0.3 + 0.7 * done);
        notify();
      });
      store.emit();
      return null;
    } catch (err) {
      return err instanceof NetworkError
        ? 'No connection: downloads need one.'
        : 'The download failed. Try again.';
    } finally {
      active.delete(editionId);
      notify();
    }
  };
}

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/**
 * What is on this device for reading offline: download, update or remove
 * editions (one at a time or a whole group), and how much space they use.
 */
export function Downloads({
  editions,
  groups,
  editionId,
  offline,
  onClose,
}: {
  editions: Edition[];
  groups: [string, Edition[]][];
  editionId: string | undefined;
  offline: boolean;
  onClose: () => void;
}) {
  const { store } = useSession();
  const downloads = useStoreQuery(() => store.offline.downloads(), []) ?? [];
  const downloading = useDownloading();
  const download = useDownload();
  const [error, setError] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number }>({});
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const byId = new Map<string, Download>(downloads.map((d) => [d.id, d]));
  const total = downloads.reduce((n, d) => n + d.bytes, 0);

  // Re-read the browser's figures whenever the downloads change.
  const totalBytes = total;
  useEffect(() => {
    if (totalBytes < 0) return;
    void navigator.storage?.estimate?.().then(setEstimate);
    void navigator.storage?.persisted?.().then(setPersisted);
  }, [totalBytes]);

  const get = async (ids: string[]) => {
    setError(null);
    for (const id of ids) {
      const failed = await download(id);
      if (failed) {
        setError(failed);
        return;
      }
    }
    // Ask once more for storage the browser will not clear under pressure.
    if (navigator.storage?.persist) setPersisted(await navigator.storage.persist());
  };
  const remove = async (id: string) => {
    await store.offline.remove(id);
    store.emit();
  };

  const status = (e: Edition) => {
    const p = downloading.get(e.id);
    if (p !== undefined) return <span className="muted">Downloading… {Math.round(p * 100)}%</span>;
    const d = byId.get(e.id);
    if (!d)
      return (
        <button
          type="button"
          className="quiet icon-button"
          aria-label={`Download ${e.abbreviation ?? e.title}`}
          title="Download for offline reading"
          disabled={offline}
          onClick={() => void get([e.id])}
        >
          <DownloadIcon size={18} aria-hidden="true" />
        </button>
      );
    return (
      <>
        <span className="muted dl-done">
          <CircleCheck size={15} aria-hidden="true" />
          {mb(d.bytes)}
        </span>
        {d.latest_version && (
          <button type="button" disabled={offline} onClick={() => void get([e.id])}>
            Update
          </button>
        )}
        <button type="button" className="quiet" onClick={() => void remove(e.id)}>
          Remove
        </button>
      </>
    );
  };

  const current = editions.find((e) => e.id === editionId);
  // Downloads of editions this account can no longer see still show, so they can be removed.
  const orphans = downloads.filter((d) => !editions.some((e) => e.id === d.id));

  return (
    <div className="reader-text downloads">
      <PanelHeader title="Offline reading" onClose={onClose} />
      <p className="muted small">
        A downloaded edition opens and searches without a connection. Highlights, bookmarks and your
        writing are always kept on this device.
        {offline && ' You are offline: downloads will be possible again when you reconnect.'}
      </p>
      {isIos() && !isInstalled() && (
        <p className="notice-box">
          On iPad and iPhone, add this app to the Home Screen (Share → Add to Home Screen). Safari
          may clear the downloads of a website after a few weeks unused; it does not clear an app on
          the Home Screen.
        </p>
      )}
      {error && <p className="reader-notice">{error}</p>}

      {current && (
        <section className="dl-current">
          <h4>This edition</h4>
          <div className="dl-row">
            <span>
              <strong>{current.abbreviation}</strong> {current.title}
            </span>
            <span className="dl-actions">{status(current)}</span>
          </div>
        </section>
      )}

      <p className="dl-storage">
        {downloads.length === 0
          ? 'Nothing downloaded on this device yet.'
          : `Downloaded on this device: ${downloads.length} edition${downloads.length === 1 ? '' : 's'}, ${mb(total)}.`}
        {estimate.quota
          ? ` Room for about ${mb(Math.max(0, estimate.quota - (estimate.usage ?? 0)))} more.`
          : ''}
        {persisted === true && ' Kept safe from automatic clearing.'}
      </p>

      <StudyHelps offline={offline} />

      {groups.map(([label, list]) => {
        const missing = list.filter((e) => !byId.has(e.id) || byId.get(e.id)?.latest_version);
        return (
          <section key={label} className="dl-group">
            <div className="dl-group-head">
              <h4>{label}</h4>
              {missing.length > 1 && (
                <button
                  type="button"
                  className="quiet"
                  disabled={offline || downloading.size > 0}
                  onClick={() => void get(missing.map((e) => e.id))}
                >
                  <DownloadIcon size={16} aria-hidden="true" />
                  Download all
                </button>
              )}
            </div>
            <ul className="dl-list">
              {list.map((e) => (
                <li key={e.id} className="dl-row">
                  <span>
                    <strong>{e.abbreviation}</strong> {e.title}
                  </span>
                  <span className="dl-actions">{status(e)}</span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {orphans.length > 0 && (
        <section className="dl-group">
          <h4>No longer in the library</h4>
          <ul className="dl-list">
            {orphans.map((d) => (
              <li key={d.id} className="dl-row">
                <span>{d.edition.title}</span>
                <span className="dl-actions">
                  <span className="muted">{mb(d.bytes)}</span>
                  <button type="button" className="quiet" onClick={() => void remove(d.id)}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * The study helps: cross-references and the Hebrew and Greek lexicons, in
 * one download, so the Passage Guide and word study work offline too.
 */
function StudyHelps({ offline }: { offline: boolean }) {
  const { store } = useSession();
  const pack = useStoreQuery(() => store.offline.studyPack(), []);
  const [latest, setLatest] = useState<string | null>();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (offline) return;
    fetchStudyPackVersion().then(setLatest, () => setLatest(undefined));
  }, [offline]);

  const get = async () => {
    setError(null);
    setProgress(0);
    try {
      const { pkg, bytes } = await fetchStudyPack();
      if (!pkg.version) {
        setError('The library has no study helps to download yet.');
        return;
      }
      setProgress(0.3);
      await store.offline.storeStudyPack(pkg, bytes, (done) => setProgress(0.3 + 0.7 * done));
      store.emit();
    } catch (err) {
      setError(
        err instanceof NetworkError ? 'No connection: downloads need one.' : 'The download failed.',
      );
    } finally {
      setProgress(null);
    }
  };
  const remove = async () => {
    await store.offline.removeStudyPack();
    store.emit();
  };

  if (pack === undefined || (latest === null && !pack)) return null;
  const stale = Boolean(pack && latest && pack.version !== latest);
  return (
    <section className="dl-current">
      <h4>Study helps</h4>
      <div className="dl-row">
        <span>
          Cross-references and Hebrew and Greek lexicons, for the Passage Guide and word study
          offline
        </span>
        <span className="dl-actions">
          {progress !== null ? (
            <span className="muted">Downloading… {Math.round(progress * 100)}%</span>
          ) : !pack ? (
            <button
              type="button"
              className="quiet icon-button"
              aria-label="Download the study helps"
              title="Download for offline study"
              disabled={offline}
              onClick={() => void get()}
            >
              <DownloadIcon size={18} aria-hidden="true" />
            </button>
          ) : (
            <>
              <span className="muted dl-done">
                <CircleCheck size={15} aria-hidden="true" />
                {mb(pack.bytes)}
              </span>
              {stale && (
                <button type="button" disabled={offline} onClick={() => void get()}>
                  Update
                </button>
              )}
              <button type="button" className="quiet" onClick={() => void remove()}>
                Remove
              </button>
            </>
          )}
        </span>
      </div>
      {error && <p className="reader-notice">{error}</p>}
      {pack && (
        <p className="guide-credit muted small">
          {[...new Set(pack.datasets.map((d) => d.attribution_text))].join(' ')}
        </p>
      )}
    </section>
  );
}
