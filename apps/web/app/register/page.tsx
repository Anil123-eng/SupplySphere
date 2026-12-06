import Link from 'next/link';

export default function RegisterPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-steel-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-ink-950">Register</h1>
        <p className="text-sm text-steel-600">
          Account registration is currently unavailable. Please contact your administrator to request an account.
        </p>
        <p className="text-center text-sm text-steel-500">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-ember-700 hover:underline">Sign in</Link>
        </p>
      </div>
    </main>
  );
}
