import { SidebarTabs } from "@/components/AppNav";
import type { ProgramWeekInfo, WeekProgress } from "@/lib/program";

/**
 * Fixed left rail — desktop only (≥ 1200 px): wordmark, the three tabs and
 * the current week state. Server component; only the tab list is a client
 * island (it needs usePathname for aria-current).
 */
export default function Sidebar({
  week,
  progress,
  programLength,
}: {
  week: ProgramWeekInfo;
  progress: WeekProgress;
  programLength: number;
}) {
  return (
    <aside
      data-app-nav
      className="fixed inset-y-0 left-0 z-30 hidden w-[14.5rem] flex-col border-r border-surface-2 bg-night xl:flex"
    >
      <div className="px-5 pb-2 pt-6">
        <p className="text-lg font-semibold leading-tight">Sport Coach</p>
        <p className="mt-0.5 text-xs text-muted">Coach sportif</p>
      </div>

      <nav aria-label="Navigation principale" className="mt-4">
        <SidebarTabs />
      </nav>

      <div className="mt-auto border-t border-surface-2 px-5 py-4">
        {week.phase === "active" ? (
          <>
            <p className="tabular text-sm font-semibold">
              Semaine {week.week}/{programLength}
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted" title={week.title}>
              {week.title}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <div className="flex gap-1" aria-hidden="true">
                {Array.from({ length: progress.target }, (_, i) => (
                  <span
                    key={i}
                    className={`h-2 w-2 rounded-full ${
                      i < progress.count ? "bg-piste-green" : "bg-surface-2"
                    }`}
                  />
                ))}
              </div>
              <span className="tabular text-xs text-muted">
                {progress.count}/{progress.target} séances
              </span>
            </div>
          </>
        ) : (
          <p className="text-xs text-muted">
            {week.phase === "before"
              ? "Le programme démarre prochainement."
              : "Programme terminé."}
          </p>
        )}
      </div>
    </aside>
  );
}
