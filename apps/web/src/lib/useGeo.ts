import { useEffect, useState } from 'react';

export interface Fix { lat: number; lon: number; accuracy: number; at: number }
export type GeoState = { status: 'idle' | 'asking' | 'denied' | 'unavailable'; message?: string } | { status: 'ok'; fix: Fix };

/** Browser geolocation, watched. No manual coordinates: a position that is not measured is not a proof. */
export function useGeo(auto = true, watch = false): { geo: GeoState; ask: () => void } {
  const [geo, setGeo] = useState<GeoState>({ status: 'idle' });
  const [go, setGo] = useState(auto);
  useEffect(() => {
    if (!go) return;
    if (!('geolocation' in navigator)) { setGeo({ status: 'unavailable', message: 'This browser has no geolocation.' }); return; }
    setGeo({ status: 'asking' });
    const ok = (p: GeolocationPosition) => setGeo({ status: 'ok', fix: { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp } });
    const err = (e: GeolocationPositionError) => setGeo({ status: e.code === 1 ? 'denied' : 'unavailable', message: e.code === 1 ? 'Location permission was denied.' : 'Your position could not be read.' });
    if (watch) { const id = navigator.geolocation.watchPosition(ok, err, { enableHighAccuracy: true, maximumAge: 5000 }); return () => navigator.geolocation.clearWatch(id); }
    navigator.geolocation.getCurrentPosition(ok, err, { enableHighAccuracy: true, timeout: 10_000 });
  }, [go, watch]);
  return { geo, ask: () => setGo(true) };
}
