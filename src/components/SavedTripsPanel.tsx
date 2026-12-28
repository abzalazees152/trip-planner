import { ArrowRight, Download, Trash2 } from 'lucide-react';
import type { GeneratedTrip } from '../types/trip';
import { formatINR } from '../utils/tripMath';

interface SavedTripsPanelProps {
  trips: GeneratedTrip[];
  onLoadTrip: (trip: GeneratedTrip) => void;
  onDeleteTrip: (id: string) => void;
  onDownloadTrip: (trip: GeneratedTrip) => void;
  onPlanNew: () => void;
}

export function SavedTripsPanel({
  trips,
  onLoadTrip,
  onDeleteTrip,
  onDownloadTrip,
  onPlanNew,
}: SavedTripsPanelProps) {
  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
            Saved Trips
          </h1>
          <p className="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400">
            Reopen, download, or manage itineraries saved in this browser.
          </p>
        </div>
        <button
          type="button"
          onClick={onPlanNew}
          className="px-5 py-2.5 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          Plan New Trip
        </button>
      </div>

      {trips.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-12 text-center">
          <h2 className="font-display text-lg font-semibold text-neutral-950 dark:text-white">
            No saved trips yet
          </h2>
          <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
            Generate a trip plan and click &ldquo;Save Trip&rdquo; to keep it here for later.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {trips.map((trip) => (
            <article
              key={trip.id}
              className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div>
                <h2 className="font-display text-lg font-semibold text-neutral-950 dark:text-white">
                  {trip.overview.title}
                </h2>
                <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400 tabular-nums">
                  {trip.form.origin} → {trip.form.destination} · {trip.form.startDate} to {trip.form.returnDate} ·{' '}
                  {trip.days} days · Est. {formatINR(trip.overview.expenses.total)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onLoadTrip(trip)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-xs font-semibold cursor-pointer"
                >
                  Open Plan
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadTrip(trip)}
                  aria-label={`Download ${trip.overview.title}`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-300 dark:border-[#323232] text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteTrip(trip.id)}
                  aria-label={`Delete ${trip.overview.title}`}
                  className="inline-flex items-center justify-center p-2 rounded-md border border-neutral-300 dark:border-[#323232] text-neutral-600 dark:text-neutral-400 hover:text-red-600 hover:border-red-500 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
