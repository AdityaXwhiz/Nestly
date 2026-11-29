import { z } from 'zod';

const PHONE_REGEX = /^\+?[0-9][0-9\s\-()]{6,19}$/;

export const getUserParamsSchema = z
  .object({
    id: z.string().uuid('Invalid user id'),
  })
  .strict();

export const updateMeSchema = z
  .object({
    full_name: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(100, 'Full name cannot exceed 100 characters')
      .optional(),
    phone: z
      .union([
        z.null(),
        z
          .string()
          .trim()
          .max(25, 'Phone number is too long')
          .transform((v) => (v === '' ? null : v))
          .refine((v) => v === null || PHONE_REGEX.test(v), {
            message: 'Phone number must be 7–20 digits and may include +, spaces, dashes, or parentheses',
          }),
      ])
      .optional(),
  })
  .strict()
  .refine((data) => data.full_name !== undefined || data.phone !== undefined, {
    message: 'Provide at least one field to update (full_name or phone)',
  });

export const avatarUploadUrlSchema = z
  .object({
    content_type: z.enum(['image/jpeg', 'image/png', 'image/webp'], {
      errorMap: () => ({ message: 'Avatar must be image/jpeg, image/png, or image/webp' }),
    }),
    size_bytes: z
      .number({ invalid_type_error: 'size_bytes must be an integer' })
      .int('size_bytes must be an integer')
      .min(1, 'size_bytes must be positive')
      .max(5 * 1024 * 1024, 'Avatar cannot exceed 5 MB'),
  })
  .strict();

export const avatarConfirmSchema = z
  .object({
    upload_id: z.string().uuid('Invalid upload_id format').optional(),
    key: z.string().trim().min(1).max(300).optional(),
  })
  .strict()
  .refine((data) => Boolean(data.upload_id || data.key), {
    message: 'Either upload_id or key is required',
  });
