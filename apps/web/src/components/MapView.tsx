import { useEffect, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

export interface Pin { id: string; lat: number; lon: number; label: string; selected?: boolean; radiusM?: number }

/** A task's radius as a polygon (48 points), for the map's radius rings. */
function ring(lat: number, lon: number, m: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; out.push([lon + (m / (111320 * Math.cos(lat * Math.PI / 180))) * Math.cos(a), lat + (m / 110540) * Math.sin(a)]); }
  return out;
}

/** MapLibre GL with OpenStreetMap raster tiles. If WebGL is missing the list below the map still works. */
export default function MapView({ center, pins, onPick, me }: { center: { lat: number; lon: number }; pins: Pin[]; onPick: (id: string) => void; me?: { lat: number; lon: number } | null }) {
  const el = useRef<HTMLDivElement>(null); const map = useRef<MlMap | null>(null); const markers = useRef<{ remove(): void }[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [tiles, setTiles] = useState<'loading' | 'ok' | 'failed'>('loading');
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const ml = await import('maplibre-gl');
        if (dead || !el.current) return;
        (ml as unknown as { setWorkerUrl?: (u: string) => void }).setWorkerUrl?.(workerUrl);
        const m = new ml.Map({
          container: el.current, center: [center.lon, center.lat], zoom: 13, attributionControl: { compact: true },
          style: { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#14120E' } }, { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.5, 'raster-brightness-max': 0.8 } }] },
        });
        m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
        map.current = m;
        // say so when the base map tiles cannot load (blocked network, no WebGL tiles): the pins and the list below still work
        m.on('sourcedata', e => { if (!dead && e.sourceId === 'osm' && (e as { tile?: unknown }).tile) setTiles('ok'); });
        const t = setTimeout(() => { if (!dead) setTiles(v => v === 'loading' ? 'failed' : v); }, 9000); m.once('remove', () => clearTimeout(t));
        if (m.isStyleLoaded()) setReady(true); else m.once('load', () => { if (!dead) setReady(true); });
        const ro = new ResizeObserver(() => m.resize()); ro.observe(el.current); m.once('remove', () => ro.disconnect());
      } catch (e) { setFailed(e instanceof Error ? e.message : 'map failed'); }
    })();
    return () => { dead = true; map.current?.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    const fc = { type: 'FeatureCollection' as const, features: pins.filter(p => p.radiusM).map(p => ({ type: 'Feature' as const, properties: { sel: p.selected ? 1 : 0 }, geometry: { type: 'Polygon' as const, coordinates: [ring(p.lat, p.lon, p.radiusM!)] } })) };
    const src = m.getSource('radius') as { setData?: (d: unknown) => void } | undefined;
    if (src?.setData) src.setData(fc);
    else {
      m.addSource('radius', { type: 'geojson', data: fc });
      m.addLayer({ id: 'radius-fill', type: 'fill', source: 'radius', paint: { 'fill-color': '#D7F25A', 'fill-opacity': ['case', ['==', ['get', 'sel'], 1], 0.16, 0.07] } });
      m.addLayer({ id: 'radius-line', type: 'line', source: 'radius', paint: { 'line-color': '#D7F25A', 'line-width': 1.5, 'line-dasharray': [2, 2] } });
    }
    (async () => {
      const ml = await import('maplibre-gl');
      markers.current.forEach(x => x.remove()); markers.current = [];
      if (me) { const d = document.createElement('div'); d.className = 'size-4 rounded-full border-[3px] border-paper bg-ink shadow-[0_0_0_6px_rgba(215,242,90,.25)]'; d.setAttribute('aria-label', 'You are here'); markers.current.push(new ml.Marker({ element: d }).setLngLat([me.lon, me.lat]).addTo(m)); }
      for (const p of pins) {
        const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', `Task ${p.label}`); b.textContent = p.label;
        b.className = `rounded-full border-2 border-paper px-2.5 py-1 text-xs font-bold shadow-[0_4px_14px_rgba(0,0,0,.5)] ${p.selected ? 'bg-ink text-paper' : 'bg-signal text-paper'}`;
        b.onclick = e => { e.stopPropagation(); onPick(p.id); };
        markers.current.push(new ml.Marker({ element: b }).setLngLat([p.lon, p.lat]).addTo(m));
      }
    })();
  }, [pins, me, onPick, ready]);
  useEffect(() => { map.current?.easeTo({ center: [center.lon, center.lat], duration: 400 }); }, [center.lat, center.lon]);
  // fit the view to the task pins (and you) so every open task is on screen
  const fitKey = pins.map(p => p.id).join(',');
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    const pts = [...pins.map(p => [p.lon, p.lat] as [number, number]), ...(me ? [[me.lon, me.lat] as [number, number]] : [])];
    if (pts.length === 0) return;
    if (pts.length === 1) { m.easeTo({ center: pts[0], zoom: 14, duration: 400 }); return; }
    const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
    m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 60, maxZoom: 15, duration: 400 });
  }, [fitKey, ready, me?.lat, me?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <div role="status" className="flex h-64 items-center justify-center rounded-2xl border border-line bg-card p-4 text-center text-sm text-muted">Map unavailable here ({failed}). The task list below works the same.</div>;
  return (
    <div className="relative">
      <div ref={el} role="region" aria-label="Map of nearby tasks" className="h-64 overflow-hidden rounded-2xl border border-line bg-card sm:h-[420px]" />
      {tiles !== 'ok' && <p role="status" className="pointer-events-none absolute left-3 top-3 max-w-[80%] rounded-full border border-line bg-paper/90 px-3 py-1 text-[12.5px] text-muted">{tiles === 'loading' ? 'Loading the base map…' : 'Base map tiles did not load here; the task pins and the list below are the same live data.'}</p>}
      {pins.length === 0 && <p role="status" className="pointer-events-none absolute bottom-3 left-3 rounded-full border border-line bg-paper/90 px-3 py-1 text-[12.5px] text-muted">No open task in this area right now.</p>}
    </div>
  );
}
