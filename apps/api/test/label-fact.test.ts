import { describe, it, expect } from 'vitest';
import { labelReadersFromEnv, readLabelFact } from '../src/photoContent.js';

const answer = (content: string) => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })) as unknown as typeof fetch;

describe('label readout (informational)', () => {
  it('reports brand, flavour and net weight as the reader returned them', async () => {
    const rs = labelReadersFromEnv({ QHANDS_VISION_CHAIN: 'groq:m1', GROQ_API_KEY: 'k' }, answer('{"brand":"Example Brand","flavour":"Example Flavour","netWeight":"1 kg"}'));
    const c = await readLabelFact({ jpeg: Buffer.from('x') }, rs);
    expect(c.ok).toBe(true);
    expect(c.detail).toContain('brand Example Brand, flavour Example Flavour, net weight 1 kg');
  });
  it('says "not legible" for null fields and "not read" without readers, and never fails', async () => {
    const rs = labelReadersFromEnv({ QHANDS_VISION_CHAIN: 'groq:m1', GROQ_API_KEY: 'k' }, answer('{"brand":"Example Brand","flavour":null,"netWeight":"unknown"}'));
    expect((await readLabelFact({ jpeg: Buffer.from('x') }, rs)).detail).toContain('brand Example Brand, flavour not legible, net weight not legible');
    const none = await readLabelFact({ jpeg: Buffer.from('x') }, []);
    expect(none.ok).toBe(true); expect(none.detail).toContain('not read');
  });
});
