import { useEffect, useState } from 'react';
import { fetchAskStatus } from '../api.ts';

/**
 * Whether the server has an AI service, asked once per visit. Unknown (null)
 * while offline or still asking: actions that need it show until a "no".
 */
let known: boolean | null = null;
let asking: Promise<void> | null = null;

export function useAiAvailable(): boolean | null {
  const [available, setAvailable] = useState(known);
  useEffect(() => {
    if (known !== null) return;
    asking ??= fetchAskStatus().then(
      (s) => {
        known = s.available;
      },
      () => {
        asking = null;
      },
    );
    let alive = true;
    void asking.then(() => {
      if (alive) setAvailable(known);
    });
    return () => {
      alive = false;
    };
  }, []);
  return available;
}
