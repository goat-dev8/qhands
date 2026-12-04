import { Hono } from 'hono';
import { z } from 'zod';
import { HMAC_HEADERS, verifyRequest, safeErr } from '@qhands/chain';
import { FactoryError, type FactoryStore } from './store.js';
import { EscrowBody, type FactoryService } from './service.js';

/**
 * One endpoint: POST /escrow. Every request carries an HMAC (method, path, timestamp, body hash) made with a secret shared only with the API.
 * Timestamps more than 60 s off are refused (HMAC_MAX_SKEW_MS), and every nonce is accepted once, remembered in Postgres.
 */
export function createFactoryApp(svc: FactoryService, store: FactoryStore, hmacSecret: string, now: () => number = Date.now) {
  if (!hmacSecret || hmacSecret.length < 32) throw new Error('FACTORY_HMAC_SECRET must be at least 32 characters');
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof FactoryError) return c.json({ error: e.code, message: e.message }, e.httpStatus as 400);
    if (e instanceof z.ZodError) return c.json({ error: 'bad_request', message: 'Invalid request.' }, 400);
    return c.json({ error: 'internal', message: safeErr(e) }, 500);
  });
  app.get('/health', c => c.json({ ok: true, service: 'qhands-factory' }));
  app.post('/escrow', async c => {
    const raw = await c.req.text();
    const v = verifyRequest(hmacSecret, 'POST', '/escrow', raw, { ts: c.req.header(HMAC_HEADERS.ts), sig: c.req.header(HMAC_HEADERS.sig) }, now());
    if (!v.ok) return c.json({ error: 'unauthorized', message: v.reason }, 401);
    let json: unknown; try { json = JSON.parse(raw); } catch { return c.json({ error: 'bad_request', message: 'Body must be JSON.' }, 400); }
    const body = EscrowBody.parse(json);
    if (!(await store.useNonce(body.nonce, now()))) return c.json({ error: 'unauthorized', message: 'replayed nonce' }, 401);
    if (body.op === 'reserve') return c.json(await svc.reserve(body.taskId, new Date(now())));
    return c.json(await svc.prepareEscrow(body));
  });
  return app;
}
