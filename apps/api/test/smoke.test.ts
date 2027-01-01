import { describe, expect, it } from 'vitest';

import { app } from '../src/index.js';

describe('api smoke', () => {
  it('health stub responds', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, service: 'cadence-api' });
  });
});
