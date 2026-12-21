import { Sidebar, MobileNav } from '@/components/layout/sidebar';
import { UserMenu } from '@/components/layout/user-menu';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email ?? '';

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav />
        <header className="hidden h-14 items-center justify-between border-b px-6 md:flex">
          <div className="text-sm text-muted-foreground">White-Hat SEO Intelligence &amp; Monetization</div>
          <UserMenu email={email} />
        </header>
        <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
