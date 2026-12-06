'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, Card, Field, Input } from '@/components/ui';

const schema = z
  .object({
    fullName: z.string().trim().min(1, 'Full name is required'),
    email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(1, 'Confirm password is required'),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type FormValues = z.infer<typeof schema>;

export default function RegisterPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { fullName: '', email: '', password: '', confirmPassword: '' },
  });

  const onSubmit = async () => {
    setMessage('Account registration is currently unavailable. Please contact your administrator to request an account.');
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-md space-y-4 p-6">
        <h1 className="text-2xl font-bold text-ink-950">Register</h1>
        <p className="text-sm text-steel-600">
          Account registration is currently unavailable. Please contact your administrator to request an account.
        </p>
        {message ? <p className="text-sm text-red-600">{message}</p> : null}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <Field label="Full name" error={errors.fullName?.message}>
            <Input {...register('fullName')} autoComplete="name" />
          </Field>
          <Field label="Email" error={errors.email?.message}>
            <Input type="email" {...register('email')} autoComplete="email" />
          </Field>
          <Field label="Password" error={errors.password?.message}>
            <Input type={showPassword ? 'text' : 'password'} {...register('password')} autoComplete="new-password" />
          </Field>
          <Field label="Confirm password" error={errors.confirmPassword?.message}>
            <Input type={showPassword ? 'text' : 'password'} {...register('confirmPassword')} autoComplete="new-password" />
          </Field>
          <button type="button" onClick={() => setShowPassword((v) => !v)} className="text-xs text-ember-700 hover:underline">
            {showPassword ? 'Hide password' : 'Show password'}
          </button>
          <Button type="submit" className="w-full" loading={isSubmitting}>Create account</Button>
        </form>
        <p className="text-center text-sm text-steel-500">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-ember-700 hover:underline">Sign in</Link>
        </p>
      </Card>
    </main>
  );
}
