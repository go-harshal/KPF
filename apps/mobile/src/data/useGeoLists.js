import { useEffect, useState } from 'react';
import { LEVELS, loadLevel } from './geo.js';

export const IDLE = { status: 'idle', items: [] };

/** The lists of the five levels. A level loads when the one above it has a value; changing a level empties the ones below. */
export function useGeoLists(api, address, language) {
  const [lists, setLists] = useState({});
  const [tick, setTick] = useState(0);
  const retry = () => setTick(n => n + 1);

  useEffect(() => {
    let alive = true;
    LEVELS.forEach(level => {
      const parentId = level.parent ? address[level.parent] : null;
      if (level.parent && !parentId) {
        setLists(l => (l[level.key]?.status === 'idle' ? l : { ...l, [level.key]: IDLE }));
        return;
      }
      setLists(l => ({ ...l, [level.key]: { status: 'loading', items: l[level.key]?.items ?? [] } }));
      loadLevel(api, level, parentId, language).then(res => {
        if (!alive) return;
        setLists(l => ({
          ...l,
          [level.key]: res.ok ? { status: 'ready', items: res.items } : { status: 'failed', items: [], code: res.code },
        }));
      });
    });
    return () => {
      alive = false;
    };
    // The five ids decide what to load; the language only changes the names.
  }, [api, language, tick, address.stateId, address.districtId, address.talukaId, address.villageCityId]); // eslint-disable-line react-hooks/exhaustive-deps

  return { lists, retry };
}

