'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight, Boxes, CheckCircle2, LockKeyhole, ShieldCheck, Warehouse } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Logo } from '@/components/logo';
import { Button, Field, Input, Notice } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const schema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type FormValues = z.infer<typeof schema>;

function LoginForm() {
  const { user, isLoading, login } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  useEffect(() => {
    if (!isLoading && user) {
      router.replace(user.role === 'SUPPLIER' ? '/procurement' : '/dashboard');
    }
    if (searchParams.get('registered') === 'true') {
      setSuccess(true);
    }
  }, [isLoading, router, user, searchParams]);

  const onSubmit = async (values: FormValues) => {
    setError(null);
    setSuccess(false);
    try {
      const signedIn = await login(values.email, values.password);
      router.replace(signedIn.role === 'SUPPLIER' ? '/procurement' : '/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in. Check the API connection.');
    }
  };

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-40 -top-40 h-[34rem] w-[34rem] rounded-full border border-white/10" />
        <div className="absolute -bottom-56 -left-32 h-[38rem] w-[38rem] rounded-full bg-ember-500/10 blur-3xl" />
        <div className="relative">
          <Logo light />
        </div>
        <div className="relative max-w-xl">
          <p className="mb-4 text-xs font-bold uppercase tracking-[0.24em] text-ember-400">
            Manufacturing operations platform
          </p>
          <h1 className="text-4xl font-extrabold leading-[1.08] tracking-tight xl:text-5xl">
            Every material. Every batch. Every movement.
          </h1>
          <p className="mt-5 max-w-lg text-sm leading-6 text-white/60">
            One operational truth across procurement, receiving, inventory, production,
            quality and dispatch â€” enforced by transactional APIs and a traceable stock ledger.
          </p>
          <div className="mt-10 grid grid-cols-2 gap-4">
            {[
              ['Atomic reservations', 'No over-allocation under concurrent production orders'],
              ['Batch traceability', 'Supplier lot to finished dispatch in one chain'],
              ['Quality gates', 'Hold and release driven by inspection outcomes'],
              ['Explainable planning', 'MRP with visible assumptions and shortages'],
            ].map(([title, body]) => (
              <div key={title} className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
                <CheckCircle2 className="mb-2 h-4 w-4 text-ember-400" />
                <p className="text-sm font-semibold">{title}</p>
                <p className="mt-1 text-xs leading-5 text-white/45">{body}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="relative flex items-center gap-6 text-xs text-white/35">
          <span className="flex items-center gap-1.5"><ShieldCheck className="h-4 w-4" /> JWT + refresh rotation</span>
          <span className="flex items-center gap-1.5"><Warehouse className="h-4 w-4" /> Plant-scoped RBAC</span>
        </div>
      </section>

      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <div className="mb-8">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-steel-200 bg-white px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-steel-500 shadow-sm">
              <LockKeyhole className="h-3.5 w-3.5 text-ember-500" /> Secure access
            </div>
            <h2 className="text-3xl font-extrabold tracking-tight text-ink-950">Sign in</h2>
            <p className="mt-2 text-sm text-steel-500">
              Use your plant account. Supplier partners use the supplier portal account.
            </p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
            {error ? <Notice>{error}</Notice> : null}
            {success ? (
              <Notice tone="success">Account created successfully. Please sign in.</Notice>
            ) : null}
            <Field label="Work email" htmlFor="email" error={errors.email?.message}>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                {...register('email')}
                aria-invalid={Boolean(errors.email)}
              />
            </Field>
            <Field label="Password" htmlFor="password" error={errors.password?.message}>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                placeholder="Your password"
                {...register('password')}
                aria-invalid={Boolean(errors.password)}
              />
            </Field>
            <Button type="submit" className="w-full" loading={isSubmitting}>
              Enter operations <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          <p className="mt-4 text-center text-sm text-steel-500">
            Don't have an account?{" "}
            <Link href="/register" className="font-semibold text-ember-700 hover:underline">Register</Link>
          </p>

          <p className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-steel-400">
            <Boxes className="h-3.5 w-3.5" /> SupplySphere v1.0 Â· Orion manufacturing assessment
          </p>
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center">Loading login...</div>}>
      <LoginForm />
    </Suspense>
  );
}

