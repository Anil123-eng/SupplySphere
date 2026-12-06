import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, createFixture, truncateAll } from './helpers/fixture';

describe('authorization regression', () => {
  beforeAll(async () => {
    await truncateAll();
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/api/v1/admin/users');
    expect(res.status).toBe(401);
  });

  it('denies non-admin role', async () => {
    const fixture = await createFixture();
    const token = jwt.sign(
      { sub: fixture.users.operator.id, role: 'WAREHOUSE_OPERATOR', type: 'access' },
      process.env.JWT_ACCESS_SECRET!,
      { algorithm: 'HS256', expiresIn: '1h' },
    );
    const res = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

