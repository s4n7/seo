'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { LogOut, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';

export function UserMenu({ email }: { email: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  const signOut = async () => {
    setBusy(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <User className="h-4 w-4" />
        <span className="max-w-[180px] truncate">{email || 'Signed in'}</span>
      </div>
      <Button variant="outline" size="sm" onClick={signOut} loading={busy}>
        <LogOut className="h-4 w-4" /> Sign out
      </Button>
    </div>
  );
}
