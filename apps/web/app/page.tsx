'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Boxes } from 'lucide-react';
import { useAuth } from '@/lib/auth';

export default function HomePage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    router.replace(user.role === 'SUPPLIER' ? '/procurement' : '/dashboard');
  }, [isLoading, router, user]);

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="flex items-center gap-3 text-steel-500">
        <Boxes className="h-6 w-6 animate-pulse text-ember-500" />
        <span className="text-sm font-medium">Opening your command centre…</span>
      </div>
    </div>
  );
}
