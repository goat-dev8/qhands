const ACC = 'hands.worker.account';
export const getWorkerAccount = (): string | null => { try { return localStorage.getItem(ACC); } catch { return null; } };
export const setWorkerAccount = (a: string | null) => { try { a ? localStorage.setItem(ACC, a) : localStorage.removeItem(ACC); window.dispatchEvent(new Event('hands-worker')); } catch { /* storage blocked */ } };

export interface TaskCreds { workerKey: string; nonceWord: string; nonceIssuedAt: string; workerAccount: string }
const TK = (id: string) => `hands.task.${id}`;
export const getCreds = (id: string): TaskCreds | null => { try { const r = localStorage.getItem(TK(id)); return r ? (JSON.parse(r) as TaskCreds) : null; } catch { return null; } };
export const putCreds = (id: string, c: TaskCreds) => localStorage.setItem(TK(id), JSON.stringify(c));
