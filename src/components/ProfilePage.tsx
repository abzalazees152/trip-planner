import { useState } from 'react';
import {
  Bookmark,
  Check,
  Compass,
  Download,
  ExternalLink,
  IndianRupee,
  Loader2,
  LogOut,
  MailCheck,
  MapPin,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { computeProfileStats, getInitials } from '../utils/authValidation';
import { formatINR } from '../utils/tripMath';
import type { GeneratedTrip } from '../types/trip';
import type { UserProfileRecord } from '../services/userDataService';

interface ProfilePageProps {
  profile: UserProfileRecord;
  emailVerified: boolean;
  savedTrips: GeneratedTrip[];
  onUpdateName: (nextName: string) => Promise<void>;
  onResendVerification: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onLoadTrip: (trip: GeneratedTrip) => void;
  onDownloadTrip: (trip: GeneratedTrip) => void;
  onDeleteTrip: (id: string) => void;
  onPlanNew: () => void;
  onOpenChat: () => void;
}

export function ProfilePage({
  profile,
  emailVerified,
  savedTrips,
  onUpdateName,
  onResendVerification,
  onSignOut,
  onLoadTrip,
  onDownloadTrip,
  onDeleteTrip,
  onPlanNew,
  onOpenChat,
}: ProfilePageProps) {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(profile.displayName);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [sendingVerify, setSendingVerify] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const stats = computeProfileStats({
    plansCount: profile.plansCount,
    savedTrips,
  });

  const memberSince = profile.createdAt
    ? new Date(profile.createdAt).toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Today';

  const handleSaveName = async () => {
    const trimmed = draftName.trim();
    if (trimmed.length < 2) {
      setNameError('Enter at least 2 characters.');
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      await onUpdateName(trimmed);
      setEditingName(false);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : 'Unable to update name.');
    } finally {
      setSavingName(false);
    }
  };

  const handleResend = async () => {
    setSendingVerify(true);
    setVerifyMessage(null);
    try {
      await onResendVerification();
      setVerifyMessage('Verification email sent. Check your inbox.');
    } catch (err) {
      setVerifyMessage(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setSendingVerify(false);
    }
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Account Header Card */}
      <section className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-center gap-4 min-w-0">
          {profile.photoURL ? (
            <img
              src={profile.photoURL}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-full object-cover border-2 border-[#FF0000] shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-full bg-[#FF0000] text-white font-display text-xl font-bold flex items-center justify-center shrink-0">
              {getInitials(profile.displayName, profile.email)}
            </div>
          )}

          <div className="min-w-0">
            {editingName ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    aria-label="Edit display name"
                    className="px-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#333333] bg-neutral-50 dark:bg-[#121212] text-sm text-neutral-950 dark:text-white focus:border-[#FF0000]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveName()}
                    disabled={savingName}
                    aria-label="Save name"
                    className="p-1.5 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white cursor-pointer disabled:opacity-50"
                  >
                    {savingName ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingName(false);
                      setDraftName(profile.displayName);
                      setNameError(null);
                    }}
                    aria-label="Cancel editing name"
                    className="p-1.5 rounded-md border border-neutral-300 dark:border-[#333333] text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {nameError && <p className="text-xs text-red-600 dark:text-red-400">{nameError}</p>}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h1 className="font-display text-2xl font-bold text-neutral-950 dark:text-white truncate">
                  {profile.displayName}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(profile.displayName);
                    setEditingName(true);
                  }}
                  aria-label="Edit name"
                  className="p-1.5 rounded-md text-neutral-500 hover:text-[#FF0000] cursor-pointer"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              </div>
            )}

            <p className="text-sm text-neutral-600 dark:text-neutral-400 truncate mt-0.5">
              {profile.email}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
              <span>{profile.provider === 'google' ? 'Google Account' : 'Email Account'}</span>
              <span aria-hidden="true">·</span>
              <span>Member since {memberSince}</span>
              {emailVerified && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <MailCheck className="w-3.5 h-3.5" />
                    Verified
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onPlanNew}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-sm font-semibold cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            New Plan
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={signingOut}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-neutral-300 dark:border-[#333333] hover:border-[#FF0000] text-sm font-medium text-neutral-800 dark:text-neutral-200 cursor-pointer disabled:opacity-50"
          >
            {signingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
            Sign Out
          </button>
        </div>
      </section>

      {!emailVerified && profile.provider === 'password' && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-amber-900 dark:text-amber-200">
          <span>
            Please verify your email address ({profile.email}) to keep your account protected.
            {verifyMessage ? ` ${verifyMessage}` : ''}
          </span>
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={sendingVerify}
            className="px-3.5 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {sendingVerify ? 'Sending…' : 'Resend Verification'}
          </button>
        </div>
      )}

      {/* Plan Metrics Grid */}
      <section aria-label="Trip planning statistics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="rounded-xl border-2 border-[#FF0000] bg-white dark:bg-[#1C1C1C] p-6">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[#DC0000] dark:text-[#FF4A4A]">
            <span>Plans Made</span>
            <Compass className="w-4 h-4" />
          </div>
          <p
            data-testid="profile-plans-made"
            className="mt-3 font-display text-4xl font-bold text-neutral-950 dark:text-white tabular-nums"
          >
            {stats.totalPlansMade}
          </p>
          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
            Total itineraries generated
          </p>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-400">
            <span>Saved Plans</span>
            <Bookmark className="w-4 h-4 text-[#DC0000] dark:text-[#FF4A4A]" />
          </div>
          <p
            data-testid="profile-saved-count"
            className="mt-3 font-display text-4xl font-bold text-neutral-950 dark:text-white tabular-nums"
          >
            {stats.savedCount}
          </p>
          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
            Stored in your account
          </p>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-400">
            <span>Destinations</span>
            <MapPin className="w-4 h-4 text-[#DC0000] dark:text-[#FF4A4A]" />
          </div>
          <p className="mt-3 font-display text-4xl font-bold text-neutral-950 dark:text-white tabular-nums">
            {stats.uniqueDestinations}
          </p>
          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
            Unique cities planned
          </p>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-400">
            <span>Total Planned</span>
            <IndianRupee className="w-4 h-4 text-[#DC0000] dark:text-[#FF4A4A]" />
          </div>
          <p className="mt-3 font-display text-3xl font-bold text-neutral-950 dark:text-white tabular-nums">
            {formatINR(stats.totalBudgetPlanned)}
          </p>
          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
            Across saved itineraries
          </p>
        </div>
      </section>

      {/* Saved Plans List */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-neutral-950 dark:text-white">
              Your Saved Trip Plans
            </h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1">
              Open, download, or manage any itinerary you saved to your profile.
            </p>
          </div>
        </div>

        {savedTrips.length === 0 ? (
          <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-10 text-center space-y-4">
            <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-md mx-auto">
              You haven&apos;t saved any trip plans yet. Generate a trip or chat with the AI assistant on the Home page, then click Save to keep it here.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onPlanNew}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-sm font-semibold cursor-pointer"
              >
                <Compass className="w-4 h-4" />
                Plan a Trip
              </button>
              <button
                type="button"
                onClick={onOpenChat}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md border border-neutral-300 dark:border-[#333333] hover:border-[#FF0000] text-sm font-medium text-neutral-900 dark:text-white cursor-pointer"
              >
                Open AI Assistant
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {savedTrips.map((trip) => (
              <article
                key={trip.id}
                className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-5 flex flex-col justify-between gap-4 hover:border-[#FF0000]/70 transition-colors"
              >
                <div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {trip.form.origin} → {trip.form.destination} · {trip.days}{' '}
                    {trip.days === 1 ? 'Day' : 'Days'} · {trip.form.travellers}{' '}
                    {trip.form.travellers === 1 ? 'Traveller' : 'Travellers'}
                  </p>
                  <h3 className="mt-1.5 font-display text-lg font-bold text-neutral-950 dark:text-white">
                    {trip.overview.title}
                  </h3>
                  <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2">
                    {trip.overview.summary}
                  </p>
                  <p className="mt-3 text-sm font-semibold text-neutral-950 dark:text-white tabular-nums">
                    Estimated: {formatINR(trip.overview.expenses.total)}
                  </p>
                </div>

                <div className="pt-3 border-t border-neutral-100 dark:border-[#262626] flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onLoadTrip(trip)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-xs font-semibold cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadTrip(trip)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-300 dark:border-[#333333] hover:border-[#FF0000] text-xs font-medium text-neutral-800 dark:text-neutral-200 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteTrip(trip.id)}
                    aria-label={`Delete ${trip.overview.title}`}
                    className="ml-auto inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-xs text-neutral-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
