import { z } from 'zod';

export const UserRoleSchema = z.enum([
  'super_admin',
  'clinic_admin',
  'doctor',
  'receptionist',
  'patient',
]);

export type UserRole = z.infer<typeof UserRoleSchema>;

export interface AuthUser {
  id: string;
  clinicId: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  fullName: string;
  credentials: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUserProfile {
  id: string;
  clinicId: string;
  email: string;
  role: UserRole;
  fullName: string;
  credentials: string | null;
  isActive: boolean;
}

export interface SessionClaims {
  sub: string;
  clinicId: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

export const LoginRequestSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(200),
});

export const CreateUserRequestSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(200),
  role: UserRoleSchema,
  fullName: z.string().trim().min(1).max(200),
  credentials: z.string().trim().max(200).optional(),
});

export const UpdateUserRequestSchema = z.object({
  role: UserRoleSchema.optional(),
  isActive: z.boolean().optional(),
  credentials: z.string().trim().max(200).nullable().optional(),
});
