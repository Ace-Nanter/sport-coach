"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

function CalendarIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M3.5 9.5h17" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M8 14.5h3.2M8 17.5h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function TimerIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="13" r="8" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 9.5V13l2.4 1.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M9.5 2.8h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H12l-4.4 3.2a.6.6 0 0 1-.95-.5V16h-.15A2.5 2.5 0 0 1 4 13.5v-7Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CapturesIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M3.5 15.5l4.2-4.2a1.4 1.4 0 0 1 2 0l3.1 3.1m0 0l2.2-2.2a1.4 1.4 0 0 1 2 0l3.5 3.5" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="15.5" cy="9.5" r="1.4" fill="currentColor" />
    </svg>
  );
}

const TABS = [
  { href: "/", label: "Aujourd'hui", Icon: CalendarIcon },
  { href: "/seance", label: "Séance", Icon: TimerIcon },
  { href: "/chat", label: "Coach", Icon: ChatIcon },
  { href: "/captures", label: "Captures", Icon: CapturesIcon },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Bottom tab bar — mobile only (< 768 px). */
export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      data-app-nav
      aria-label="Navigation principale"
      className="border-t border-surface-2 bg-night pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="grid grid-cols-4">
        {TABS.map(({ href, label, Icon }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[3.5rem] flex-col items-center justify-center gap-1 transition-colors ${
                  active ? "text-piste-blue" : "text-muted hover:text-ink"
                }`}
              >
                <Icon />
                <span className="max-w-full truncate px-1 text-[0.8rem] font-medium">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Horizontal top bar — tablet only (768–1199 px); desktop uses the sidebar. */
export function TopNav() {
  const pathname = usePathname();

  return (
    <nav
      data-app-nav
      aria-label="Navigation principale"
      className="hidden items-center justify-between gap-4 border-b border-surface-2 bg-night px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] md:flex xl:hidden"
    >
      <p className="text-base font-semibold">Sport Coach</p>
      <ul className="flex items-center gap-1">
        {TABS.map(({ href, label, Icon }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors ${
                  active
                    ? "bg-surface-2 text-piste-blue"
                    : "text-muted hover:bg-surface-2/60 hover:text-ink"
                }`}
              >
                <Icon />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Vertical sidebar entries — desktop only (≥ 1200 px), inside <Sidebar>. */
export function SidebarTabs() {
  const pathname = usePathname();

  return (
    <ul className="space-y-1 px-3">
      {TABS.map(({ href, label, Icon }) => {
        const active = isActive(pathname, href);
        return (
          <li key={href}>
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-base font-medium transition-colors ${
                active
                  ? "bg-surface-2 text-piste-blue"
                  : "text-muted hover:bg-surface-2/50 hover:text-ink"
              }`}
            >
              <Icon />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
