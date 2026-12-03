// @vitest-environment node
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestHarness, DEFAULT_CLINIC_ID, OTHER_CLINIC_ID } from './testHelpers';

describe('Authentication, RBAC & Clinic Tenant Isolation', () => {
  it('enforces login, /me, token revocation on logout, and rejects unauthenticated requests', async () => {
    const { app } = createTestHarness();

    const unauth = await request(app).get(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`);
    expect(unauth.status).toBe(401);

    const badLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'WrongPassword1!' });
    expect(badLogin.status).toBe(401);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
    expect(login.body.user.role).toBe('doctor');
    expect(login.body.user.passwordHash).toBeUndefined();

    const token = login.body.token as string;
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('doctor@medscribe.test');

    const logout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(logout.status).toBe(200);
    expect(logout.body.revoked).toBe(true);

    const afterLogout = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(afterLogout.status).toBe(401);
  });

  it('enforces least-privilege RBAC and blocks cross-clinic access', async () => {
    const { app } = createTestHarness();

    const recLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'reception@medscribe.test', password: 'Password123!' });
    const recToken = recLogin.body.token as string;

    // Receptionist can register a patient
    const createPatient = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ fullName: 'Synthetic Patient', dobOrAge: '42', sex: 'Female' });
    expect(createPatient.status).toBe(201);

    // Receptionist CANNOT view clinic audit logs (admin-only)
    const auditAttempt = await request(app)
      .get(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/audit-logs`)
      .set('Authorization', `Bearer ${recToken}`);
    expect(auditAttempt.status).toBe(403);

    // Receptionist CANNOT access another clinic's patients
    const crossTenant = await request(app)
      .get(`/api/v1/clinics/${OTHER_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${recToken}`);
    expect(crossTenant.status).toBe(403);
  });
});
