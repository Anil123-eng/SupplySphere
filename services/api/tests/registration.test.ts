import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, unique, truncateAll } from './helpers/fixture';
import { config } from '../../src/config';

describe('POST /api/v1/auth/register', () => {
  beforeEach(async () => {
    await truncateAll();
  });

  it('registers a new user with valid data', async () => {
    const email = `user-${unique('test')}@example.com`;
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password: 'password123',
        confirmPassword: 'password123',
      });

    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.data).toBeDefined();
    expect(body.data.accessToken).toBeTypeOf('string');
    expect(body.data.user).toBeDefined();
    expect(body.data.user.email).toBe(email);
    expect(body.data.user.name).toBe('Test User');
    expect(body.data.user.role).toBe('WAREHOUSE_OPERATOR');
    expect(body.data.user.permissions).toBeInstanceOf(Array);
    expect(body.data.user.passwordHash).toBeUndefined();
  });

  it('rejects password shorter than 8 characters', async () => {
    const email = `user-${unique('test')}@example.com`;
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password: 'short',
        confirmPassword: 'short',
      });

    expect(res.status).toBe(422);
    const body = res.body;
    expect(body.error).toBeDefined();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'password', message: expect.stringContaining('8') }),
      ]),
    );
  });

  it('rejects password confirmation mismatch', async () => {
    const email = `user-${unique('test')}@example.com`;
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password: 'password123',
        confirmPassword: 'different456',
      });

    expect(res.status).toBe(422);
    const body = res.body;
    expect(body.error).toBeDefined();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'confirmPassword', message: 'Passwords do not match' }),
      ]),
    );
  });

  it('rejects invalid email format', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email: 'not-an-email',
        password: 'password123',
        confirmPassword: 'password123',
      });

    expect(res.status).toBe(422);
    const body = res.body;
    expect(body.error).toBeDefined();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'email', message: expect.stringContaining('email') }),
      ]),
    );
  });

  it('rejects missing required fields', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({});

    expect(res.status).toBe(422);
    const body = res.body;
    expect(body.error).toBeDefined();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    const paths = body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toContain('fullName');
    expect(paths).toContain('email');
    expect(paths).toContain('password');
    expect(paths).toContain('confirmPassword');
  });

  it('rejects duplicate email', async () => {
    const email = `user-${unique('test')}@example.com`;
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password: 'password123',
        confirmPassword: 'password123',
      });

    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Another User',
        email,
        password: 'password123',
        confirmPassword: 'password123',
      });

    expect(res.status).toBe(409);
    const body = res.body;
    expect(body.error).toBeDefined();
    expect(body.error.code).toBe('CONFLICT');
    expect(body.error.message).toBe('Email already registered');
  });

  it('stores password as bcrypt hash, never plaintext', async () => {
    const email = `user-${unique('test')}@example.com`;
    const password = 'password123';
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password,
        confirmPassword: password,
      });

    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient();
    const user = await prisma.user.findUnique({ where: { email } });
    await prisma.$disconnect();

    expect(user).not.toBeNull();
    expect(user!.passwordHash).not.toBe(password);
    expect(user!.passwordHash).toMatch(/^\$2[aby]\$\d{1,2}\$/);
    const bcrypt = await import('bcryptjs');
    const valid = await bcrypt.compare(password, user!.passwordHash);
    expect(valid).toBe(true);
  });

  it('assigns WAREHOUSE_OPERATOR role by default, never SUPER_ADMIN', async () => {
    const email = `user-${unique('test')}@example.com`;
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password: 'password123',
        confirmPassword: 'password123',
      });

    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.data.user.role).toBe('WAREHOUSE_OPERATOR');
    expect(body.data.user.role).not.toBe('SUPER_ADMIN');
    expect(body.data.user.role).not.toBe('PROCUREMENT_OFFICER');
    expect(body.data.user.role).not.toBe('SUPPLIER');
    expect(body.data.user.role).not.toBe('PRODUCTION_PLANNER');
    expect(body.data.user.role).not.toBe('QUALITY_INSPECTOR');
    expect(body.data.user.role).not.toBe('FINANCE_OFFICER');
  });

  it('rejects missing confirmPassword field (regression: frontend was not sending it)', async () => {
    const email = `user-${unique('test')}@example.com`;
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        email,
        password: 'password123',
        // confirmPassword intentionally omitted
      });

    expect(res.status).toBe(422);
    const body = res.body;
    expect(body.error).toBeDefined();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'confirmPassword', message: 'Required' }),
      ]),
    );
  });
});