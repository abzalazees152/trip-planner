import { useState } from 'react';
import { Menu, Mic, X } from 'lucide-react';

export type AppView = 'welcome' | 'planner' | 'dashboard' | 'saved';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onOpenVoice: () => void;
  hasTrip: boolean;
  savedCount: number;
}

export function Navbar({
  activeView,
  onNavigate,
  onOpenVoice,
  hasTrip,
  savedCount,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const links: Array<{ id: AppView; label: string }> = [
    { id: 'welcome', label: 'Home' },
    { id: 'planner', label: 'Plan Trip' },
    { id: 'dashboard', label: hasTrip ? 'Trip Plan' : 'Explore Map' },
    { id: 'saved', label: savedCount > 0 ? `Saved (${savedCount})` : 'Saved' },
  ];

  const handleNav = (id: AppView) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-neutral-200 dark:border-[#242424] bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleNav('welcome')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group cursor-pointer"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#FF0000] text-white shrink-0 transition-transform duration-150 group-hover:scale-105">
            <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true">
              <path
                d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.95 12 22 12 22C12 22 19.5 14.95 19.5 9.5C19.5 5.36 16.14 2 12 2ZM12 12.25C10.48 12.25 9.25 11.02 9.25 9.5C9.25 7.98 10.48 6.75 12 6.75C13.52 6.75 14.75 7.98 14.75 9.5C14.75 11.02 13.52 12.25 12 12.25Z"
                fill="currentColor"
              />
            </svg>
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-neutral-950 dark:text-white">
            YatraSaathi AI Agent
          </span>
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium">
          {links.map((link) => {
            const active = activeView === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => handleNav(link.id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'text-neutral-950 dark:text-white'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                {link.label}
                {active && (
                  <span className="absolute left-0 right-0 -bottom-[21px] h-0.5 bg-[#FF0000]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action button */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenVoice}
            className="hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
          >
            <Mic className="w-4 h-4" />
            Voice Assistant
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-md border border-neutral-200 dark:border-[#2A2A2A] text-neutral-900 dark:text-white"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile"
          className="md:hidden border-t border-neutral-200 dark:border-[#242424] bg-white dark:bg-[#0F0F0F] px-4 py-3 space-y-1"
        >
          {links.map((link) => {
            const active = activeView === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => handleNav(link.id)}
                className={`w-full text-left px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? 'bg-neutral-100 dark:bg-[#1C1C1C] text-[#DC0000] dark:text-[#FF3B3B]'
                    : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-[#161616]'
                }`}
              >
                {link.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onOpenVoice();
            }}
            className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#FF0000] text-white text-sm font-semibold"
          >
            <Mic className="w-4 h-4" />
            Voice Assistant
          </button>
        </nav>
      )}
    </header>
  );
}
