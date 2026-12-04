export const EXPLORER_TX = (hash: string) => `https://ccdexplorer.io/testnet/transaction/${hash}`;
export const EXPLORER_ACCOUNT = (addr: string) => `https://ccdexplorer.io/testnet/account/${addr}`;
export const short = (s: string | null | undefined, head = 6, tail = 4) => (!s ? '' : s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`);
/** micro EUDemo (6 decimals) as a decimal string without floats */
export function eudemo(micro: string | bigint): string {
  const m = BigInt(micro); const w = m / 1_000_000n, f = (m % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(1, '0');
  return `${w}.${f}`;
}
export const km = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
export function timeLeft(deadlineIso: string, now = Date.now()): string {
  const ms = Date.parse(deadlineIso) - now; if (!(ms > 0)) return 'expired';
  const min = Math.round(ms / 60000); return min < 60 ? `${min} min left` : `${Math.floor(min / 60)} h ${min % 60} min left`;
}
export const ms = (n?: number) => (n === undefined ? '' : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
export const haversineM = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6_371_000, rad = (d: number) => (d * Math.PI) / 180; const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
};
