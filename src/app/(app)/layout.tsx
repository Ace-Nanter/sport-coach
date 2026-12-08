import Sidebar from "@/components/Sidebar";
import { BottomNav, TopNav } from "@/components/AppNav";
import { getHistory } from "@/lib/history";
import { parisYMD, programLength, programWeek, weekProgress } from "@/lib/program";

// The sidebar shows the live week state, so the whole app shell renders
// per-request (all pages are dynamic anyway).
export const dynamic = "force-dynamic";

/**
 * Three intentional shells, switched purely by CSS breakpoints:
 * - mobile  (< 768 px):    bottom tab bar, full-bleed single column;
 * - tablet  (768–1199 px): top bar, centered 50 rem column;
 * - desktop (≥ 1200 px):   fixed 232 px sidebar + centered 1200 px column.
 */
export default function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const ymd = parisYMD();
  const week = programWeek(ymd);
  const progress = weekProgress(ymd, getHistory().history.sessions);
  const length = programLength();

  return (
    <div data-app-shell className="xl:pl-[14.5rem]">
      <div className="flex h-dvh flex-col">
        <TopNav />
        <div className="min-h-0 flex-1 overflow-hidden">
          <div className="mx-auto h-full w-full max-w-[34rem] md:max-w-[50rem] xl:max-w-[75rem]">
            {children}
          </div>
        </div>
        <BottomNav />
      </div>
      <Sidebar week={week} progress={progress} programLength={length} />
    </div>
  );
}
