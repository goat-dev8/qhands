import { useEffect, useRef, useState } from 'react';
import { haversineM } from '../lib/format';
import { useGeo } from '../lib/useGeo';
import { Btn, ErrorBox, Tag } from './ui';

export interface Captured { bytes: Uint8Array; capturedAt: string; lat: number; lon: number; dwellSeconds: number; previewUrl: string }
export const MIN_DWELL_S = 20;

/**
 * Live camera capture. There is deliberately no file input: the frame is drawn from getUserMedia with the server nonce word and the
 * time burnt into the pixels, and the position is measured, not typed. Dwell counts seconds spent inside the task radius.
 */
export function Capture({ taskId, nonceWord, place, radiusM, onCaptured }: { taskId: string; nonceWord: string; place: { lat: number; lon: number }; radiusM: number; onCaptured: (c: Captured) => void }) {
  const video = useRef<HTMLVideoElement>(null); const stream = useRef<MediaStream | null>(null);
  const [cam, setCam] = useState<'off' | 'starting' | 'on' | 'error'>('off'); const [camErr, setCamErr] = useState('');
  const { geo, ask } = useGeo(true, true);
  const [dwell, setDwell] = useState(0); const [clock, setClock] = useState(() => new Date());
  const dist = geo.status === 'ok' ? haversineM(place.lat, place.lon, geo.fix.lat, geo.fix.lon) : null;
  const inside = dist !== null && dist <= radiusM;
  useEffect(() => { const t = setInterval(() => { setClock(new Date()); setDwell(d => (inside ? d + 1 : 0)); }, 1000); return () => clearInterval(t); }, [inside]);
  useEffect(() => () => stream.current?.getTracks().forEach(t => t.stop()), []);

  const start = async () => {
    setCam('starting'); setCamErr('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      stream.current = s; if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => undefined); } setCam('on');
    } catch (e) { setCam('error'); setCamErr((e as Error).name === 'NotAllowedError' ? 'Camera permission was denied. The proof must be a live photo, there is no upload option.' : 'No camera could be opened on this device.'); }
  };
  const ready = cam === 'on' && inside && dwell >= MIN_DWELL_S && geo.status === 'ok';
  const why = cam !== 'on' ? 'Start the camera first.' : geo.status !== 'ok' ? 'Waiting for your location.' : !inside ? `You are ${Math.round(dist ?? 0)} m from the place, the radius is ${radiusM} m.` : dwell < MIN_DWELL_S ? `Stay put: ${MIN_DWELL_S - dwell} s more at the place.` : '';

  const take = async () => {
    const v = video.current; if (!v || geo.status !== 'ok') return;
    const w = Math.min(1280, v.videoWidth || 1280), h = Math.round(w * ((v.videoHeight || 720) / (v.videoWidth || 1280)));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!;
    g.drawImage(v, 0, 0, w, h);
    const at = new Date();
    const band = Math.max(46, Math.round(h * 0.09)); g.fillStyle = 'rgba(16,24,40,0.82)'; g.fillRect(0, h - band, w, band);
    g.fillStyle = '#F7F5F0'; g.font = `700 ${Math.round(band * 0.46)}px "JetBrains Mono", monospace`; g.textBaseline = 'middle';
    g.fillText(`${nonceWord}   ${at.toISOString()}   ${taskId}`, 12, h - band / 2);
    const blob: Blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('capture failed'))), 'image/jpeg', 0.85));
    onCaptured({ bytes: new Uint8Array(await blob.arrayBuffer()), capturedAt: at.toISOString(), lat: geo.fix.lat, lon: geo.fix.lon, dwellSeconds: dwell, previewUrl: URL.createObjectURL(blob) });
    stream.current?.getTracks().forEach(t => t.stop()); setCam('off');
  };

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-2xl bg-black aspect-[3/4] sm:aspect-video">
        <video ref={video} playsInline muted autoPlay className="size-full object-cover" aria-label="Live camera" />
        {cam !== 'on' && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-ink">{cam === 'starting' ? 'Opening the camera…' : 'The photo is taken live, in this app. Nothing can be uploaded from your gallery.'}</div>}
        {cam === 'on' && <div className="absolute inset-x-0 bottom-0 bg-black/75 px-3 py-2 text-ink"><div className="hash text-[13px]">{nonceWord} · {clock.toISOString().slice(0, 19)}Z · {taskId}</div></div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Tag kind={inside ? 'pass' : 'neutral'}>{geo.status === 'ok' ? (inside ? `at the place (${Math.round(dist!)} m)` : `${Math.round(dist!)} m away`) : geo.status === 'asking' ? 'locating…' : 'no location'}</Tag>
        <Tag kind={dwell >= MIN_DWELL_S ? 'pass' : 'neutral'}><span className="num">{Math.min(dwell, 999)} / {MIN_DWELL_S} s</span> dwell</Tag>
        <span className="text-muted">Show the word <strong className="hash text-ink">{nonceWord}</strong> in the frame; it is burnt into the photo with the time.</span>
      </div>
      {(geo.status === 'denied' || geo.status === 'unavailable') && <ErrorBox>{geo.message} Location is required: a proof without a measured position is refused. <button className="font-semibold underline" onClick={ask}>Ask again</button></ErrorBox>}
      {camErr && <ErrorBox>{camErr}</ErrorBox>}
      <div className="flex flex-wrap items-center gap-3">
        {cam !== 'on' ? <Btn tone="ink" onClick={start} busy={cam === 'starting'}>Start the camera</Btn> : <Btn tone="primary" onClick={take} disabled={!ready}>Take the proof photo</Btn>}
        {cam === 'on' && !ready && <span className="text-sm text-muted" role="status">{why}</span>}
      </div>
    </div>
  );
}
