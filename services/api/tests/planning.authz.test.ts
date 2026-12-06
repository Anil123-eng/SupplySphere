import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, createFixture, truncateAll } from './helpers/fixture';

const JWT_SECRET = process.env.JWT_ACCESS_SECRET!;

function signToken(userId: string, role: string): string {
  return jwt.sign(
    { sub: userId, role, type: 'access' },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '1h' },
  );
}

function authHeader(token: string): string {
  return `Bearer ${token}`;
}

describe('planning authorization regression', () => {
  let fixture: Awaited<ReturnType<typeof createFixture>>;

  beforeAll(async () => {
    await truncateAll();
    fixture = await createFixture();
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/api/v1/planning/snapshot?horizonDays=30');
    expect(res.status).toBe(401);
  });

  const permittedRoles: Array<keyof typeof fixture.users> = [
    'admin', // SUPER_ADMIN
    'buyer', // PROCUREMENT_OFFICER
    'planner', // PRODUCTION_PLANNER
  ];

  for (const userKey of permittedRoles) {
    it(`allows ${userKey}`, async () => {
      const user = fixture.users[userKey];
      const token = signToken(user.id, userKey === 'admin' ? 'SUPER_ADMIN' : userKey === 'buyer' ? 'PROCUREMENT_OFFICER' : 'PRODUCTION_PLANNER');
      const res = await request(app)
        .get('/api/v1/planning/snapshot?horizonDays=30')
        .set('Authorization', authHeader(token));

      expect([200, 400, 500, 502, 503, 504]).toContain(res.status);
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });
  }

  const deniedRoles: Array<keyof typeof fixture.users> = [
    'operator', // WAREHOUSE_OPERATOR
    'inspector', // QUALITY_INSPECTOR
  ];

  for (const userKey of deniedRoles) {
    it(`denies ${userKey} with 403 and planning.run message`, async () => {
      const user = fixture.users[userKey];
      const role = userKey === 'operator' ? 'WAREHOUSE_OPERATOR' : 'QUALITY_INSPECTOR';
      const token = signToken(user.id, role);
      const res = await request(app)
        .get('/api/v1/planning/snapshot?horizonDays=30')
        .set('Authorization', authHeader(token));

      expect(res.status).toBe(403);
      expect(res.body.error).toBeDefined();
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.message).toContain('planning.run');
    });
  }
});