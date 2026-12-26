'use client';
import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { LogOut, LayoutDashboard, Users, HelpCircle, Trophy, BookOpen, Sparkles, FileText, Calendar, MessageSquare, Flag, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { FeedbackProvider } from '@/components/FeedbackDialog';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, setLoading] = useState(true);
  const [pendingReportsCount, setPendingReportsCount] = useState<number>(0);

  useEffect(() => {
    async function fetchPendingCount() {
      try {
        const { count, error } = await supabase
          .from('reported_questions')
          .select('*', { count: 'exact', head: true })
          .eq('status', 'pending');
        if (!error && typeof count === 'number') {
          setPendingReportsCount(count);
        }
      } catch (e) {
        // quiet fallback
      }
    }
    fetchPendingCount();
  }, [pathname]);

  useEffect(() => {
    let active = true;
    async function checkAuth() {
      try {
        const res = await fetch('/api/auth/session', { cache: 'no-store' });
        if (!active) return;
        if (!res.ok) {
          router.replace('/');
          return;
        }
        setLoading(false);
      } catch {
        if (active) router.replace('/');
      }
    }
    checkAuth();
    return () => {
      active = false;
    };
  }, [router]);

  const handleSignOut = async () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('streak_admin_auth');
    }
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await supabase.auth.signOut().catch(() => {});
    router.replace('/');
  };

  if (loading) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
      Loading administration portal...
    </div>
  );

  const navItems = [
    { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
    { href: '/dashboard/users', label: 'Learners', icon: Users },
    { href: '/dashboard/questions', label: 'Question bank', icon: HelpCircle },
    { href: '/dashboard/reports', label: 'Reported questions', icon: Flag, count: pendingReportsCount },
    { href: '/dashboard/curriculum', label: 'Curriculum', icon: BookOpen },
    { href: '/dashboard/extractor', label: 'PDF extractor', icon: Sparkles },
    { href: '/dashboard/fast-extractor', label: 'Fast text extractor', icon: FileText },
    { href: '/dashboard/weekly-tests', label: 'Weekly tests', icon: Calendar },
  ];

  return (
    <FeedbackProvider>
      <div className="h-screen w-full flex overflow-hidden bg-slate-50/50">
        {/* Fixed, stationary sidebar */}
        <aside className="w-64 h-full bg-slate-950 border-r border-slate-800 text-slate-300 flex flex-col shrink-0">
          <div className="p-6 border-b border-slate-800/60 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-slate-800 border border-slate-700/60 flex items-center justify-center text-slate-200 font-medium text-xs">
                P
              </div>
              <div>
                <span className="text-sm font-medium text-slate-100 tracking-tight">Prashnix</span>
                <span className="block text-[11px] text-slate-500 font-normal">Administration</span>
              </div>
            </div>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors duration-150 ease-out ${
                    isActive
                      ? 'bg-slate-800 text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Icon size={16} className={isActive ? 'text-slate-200' : 'text-slate-500'} />
                    <span>{item.label}</span>
                  </div>
                  {item.count !== undefined && item.count > 0 && (
                    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      {item.count}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-800 shrink-0 space-y-1">
            <Link
              href="/dashboard/account"
              className={`flex items-center gap-2.5 text-xs transition-colors duration-150 ease-out w-full px-3 py-2 rounded-lg ${
                pathname === '/dashboard/account'
                  ? 'bg-slate-800 text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <ShieldCheck size={15} />
              <span>Account &amp; security</span>
            </Link>
            <button
              onClick={handleSignOut}
              className="flex items-center gap-2.5 text-xs text-slate-400 hover:text-slate-200 transition-colors duration-150 ease-out w-full px-3 py-2 rounded-lg hover:bg-slate-900"
            >
              <LogOut size={15} />
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        {/* Main Content Area - scrolls independently while sidebar stays pinned */}
        <main className="flex-1 h-full overflow-y-auto p-8">
          {children}
        </main>
      </div>
    </FeedbackProvider>
  );
}
