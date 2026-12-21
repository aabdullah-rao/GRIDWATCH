import { useEffect, useState } from 'react';
import api from './api.js';

// Read every lookup page. Never offer a truncated list of valid IDs.
async function options(path, id, code, name, signal, params = {}) {
  const rows = [];
  for (let page = 1; ; page++) {
    const { data } = await api.get(path, { params: { ...params, page, limit: 100 }, signal });
    for (const row of data.data) {
      rows.push({ ...row, id: row[id], label: row[code] + ' - ' + row[name] });
    }
    if (page >= data.meta.totalPages) return rows;
  }
}

export function useAssetOptions() {
  const [result, setResult] = useState({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      options('/asset-types/lookup', 'asset_type_id', 'type_code', 'type_name', signal),
      options('/service-areas', 'service_area_id', 'area_code', 'area_name', signal, { is_active: true }),
      options('/zones/lookup', 'zone_id', 'zone_code', 'zone_name', signal),
      options('/feeders/lookup', 'feeder_id', 'feeder_code', 'feeder_name', signal),
    ]).then(([types, areas, zones, feeders]) => {
      if (!signal.aborted) setResult({ types, areas, zones, feeders });
    }).catch(() => {
      if (!signal.aborted) setResult({ error: true });
    });
    return () => controller.abort();
  }, [attempt]);
  return { ...result, retry() { setResult({}); setAttempt(n => n + 1); } };
}

export function useAssetDirectory(query) {
  const [response, setResponse] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const params = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== ''));
        const { data } = await api.get('/assets', { params, signal });
        if (!signal.aborted) setResponse({ query, rows: data.data, total: data.meta.total, pages: data.meta.totalPages });
      } catch {
        if (!signal.aborted) setResponse({ query, error: true });
      }
    }, query.search ? 200 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query]);
  return response?.query === query ? response : null;
}
