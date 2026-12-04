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
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const ml = await import('maplibre-gl');
        if (dead || !el.current) return;
        (ml as unknown as { setWorkerUrl?: (u: string) => void }).setWorkerUrl?.(workerUrl);
        const m = new ml.Map({
          container: el.current, center: [center.lon, center.lat], zoom: 13, attributionControl: { compact: true },
          style: { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#14120E' } }, { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.9, 'raster-brightness-max': 0.34, 'raster-brightness-min': 0.04, 'raster-contrast': 0.15, 'raster-hue-rotate': 20 } }] },
        });
        m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
        map.current = m;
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
  if (failed) return <div role="status" className="flex h-64 items-center justify-center rounded-2xl border border-line bg-card p-4 text-center text-sm text-muted">Map unavailable here ({failed}). The task list below works the same.</div>;
  return <div ref={el} role="region" aria-label="Map of nearby tasks" className="h-64 overflow-hidden rounded-2xl border border-line bg-card sm:h-[420px]" />;
}
