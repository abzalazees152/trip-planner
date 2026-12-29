import { useState } from 'react';
import { Menu, Mic, X } from 'lucide-react';

import { getInitials } from '../utils/authValidation';
import { BrandLogo } from './BrandLogo';

export type AppView = 'welcome' | 'planner' | 'dashboard' | 'mst' | 'saved' | 'profile';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onOpenVoice: () => void;
  hasTrip: boolean;
  savedCount: number;
  userName?: string;
  userEmail?: string;
  userPhotoUrl?: string;
  plansCount?: number;
}

export function Navbar({
  activeView,
  onNavigate,
  onOpenVoice,
  hasTrip,
  savedCount,
  userName,
  userEmail,
  userPhotoUrl,
  plansCount = 0,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const links: Array<{ id: AppView; label: string }> = [
    { id: 'welcome', label: 'Home' },
    { id: 'planner', label: 'Plan Trip' },
    { id: 'dashboard', label: hasTrip ? 'Trip Plan' : 'Explore Map' },
    { id: 'mst', label: 'Min Route' },
    { id: 'saved', label: savedCount > 0 ? `Saved (${savedCount})` : 'Saved' },
    { id: 'profile', label: 'Profile' },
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
          aria-label="YatraSaathi AI — Smart Travel Home"
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group cursor-pointer"
        >
          <BrandLogo />
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-2 text-sm font-medium">
          {links.map((link) => {
            const active = activeView === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => handleNav(link.id)}
                className={`relative px-3.5 py-2 rounded-xl whitespace-nowrap shrink-0 transition-all duration-200 cursor-pointer active:translate-y-0 active:scale-95 ${
                  active
                    ? 'bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white font-semibold ring-1 ring-white/25 shadow-[0_6px_16px_-4px_rgba(255,0,0,0.6)] -translate-y-0.5 hover:scale-105 hover:shadow-[0_8px_20px_-4px_rgba(255,0,0,0.75)]'
                    : 'text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-[#1C1C1C] hover:-translate-y-0.5 hover:scale-105 hover:ring-1 hover:ring-[#FF0000]/45 hover:shadow-[0_8px_18px_-6px_rgba(255,0,0,0.45)]'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Voice CTA + User Profile */}
        <div className="flex items-center gap-2 shrink-0">
          {userName && (
            <button
              type="button"
              onClick={() => handleNav('profile')}
              aria-label={`Open profile (${plansCount} plans made)`}
              className={`hidden sm:inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                activeView === 'profile'
                  ? 'border-[#FF0000] bg-neutral-100 dark:bg-[#1C1C1C] text-neutral-950 dark:text-white'
                  : 'border-neutral-200 dark:border-[#2E2E2E] text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000]'
              }`}
            >
              {userPhotoUrl ? (
                <img
                  src={userPhotoUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[#FF0000] text-white text-[10px] font-bold flex items-center justify-center">
                  {getInitials(userName, userEmail)}
                </span>
              )}
              <span className="max-w-[90px] truncate">{userName.split(' ')[0]}</span>
              <span className="text-[11px] font-semibold text-[#DC0000] dark:text-[#FF4A4A] tabular-nums">
                {plansCount}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenVoice}
            className="hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold whitespace-nowrap shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-105 hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] cursor-pointer"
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
