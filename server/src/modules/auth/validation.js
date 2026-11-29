import { z } from 'zod';

const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password cannot exceed 72 characters');

export const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Invalid email address'),
    password: passwordField,
    role: z.enum(['CUSTOMER', 'HOST', 'PROVIDER'], {
      errorMap: () => ({ message: 'Role must be CUSTOMER, HOST, or PROVIDER' }),
    }),
    full_name: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(100, 'Full name cannot exceed 100 characters')
      .optional(),
    first_name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(80, 'Name cannot exceed 80 characters')
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.full_name && !data.first_name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['full_name'],
        message: 'Full name is required (2–100 characters)',
      });
    }
  });

export const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Invalid email address'),
    password: z
      .string()
      .min(1, 'Password is required')
      .max(72, 'Password cannot exceed 72 characters'),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    current_password: z
      .string()
      .min(1, 'Current password is required')
      .max(72, 'Password cannot exceed 72 characters'),
    new_password: passwordField,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.current_password === data.new_password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['new_password'],
        message: 'New password must be different from current password',
      });
    }
  });
