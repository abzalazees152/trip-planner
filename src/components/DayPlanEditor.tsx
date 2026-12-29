import { useState } from 'react';
import { Check, Loader2, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { DayPlan, ItineraryActivity, PlaceItem } from '../types/trip';
import { applyPlaceSwapToActivity, createBlankActivity } from '../utils/dayPlanEditor';

interface DayPlanEditorProps {
  day: DayPlan;
  destination: string;
  budget: number;
  candidatePlaces: PlaceItem[];
  onSave: (updatedDay: DayPlan) => void;
  onCancel: () => void;
}

const TIME_OPTIONS: ItineraryActivity['timeOfDay'][] = ['Morning', 'Afternoon', 'Evening'];

export function DayPlanEditor({
  day,
  destination,
  budget,
  candidatePlaces,
  onSave,
  onCancel,
}: DayPlanEditorProps) {
  const [theme, setTheme] = useState(day.theme);
  const [activities, setActivities] = useState<ItineraryActivity[]>(() =>
    day.activities.map((a) => ({ ...a }))
  );
  const [aiPrompt, setAiPrompt] = useState('');
  const [isReplanning, setIsReplanning] = useState(false);
  const [replanError, setReplanError] = useState<string | null>(null);

  const updateActivity = (index: number, patch: Partial<ItineraryActivity>) => {
    setActivities((prev) => prev.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  };

  const removeActivity = (index: number) => {
    setActivities((prev) => prev.filter((_, i) => i !== index));
  };

  const addActivity = () => {
    setActivities((prev) => [...prev, createBlankActivity('Afternoon')]);
  };

  const handleSwapWithPlace = (index: number, placeId: string) => {
    if (!placeId) return;
    const place = candidatePlaces.find((p) => p.id === placeId);
    if (!place) return;
    setActivities((prev) =>
      prev.map((a, i) => (i === index ? applyPlaceSwapToActivity(a, place) : a))
    );
  };

  const handleAiReplanDay = async () => {
    const cleanPrompt = aiPrompt.trim() || 'Give me a fresh mix of top places and local food.';
    setIsReplanning(true);
    setReplanError(null);
    try {
      const res = await fetch('/api/trips/replan-day', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destination,
          budget,
          instruction: cleanPrompt,
          day: { ...day, theme, activities },
          candidatePlaces: candidatePlaces.slice(0, 20),
        }),
      });
      const data = (await res.json()) as { updatedDay?: DayPlan; error?: string };
      if (!res.ok || !data.updatedDay) {
        setReplanError(data.error || 'Could not refresh this day right now. Try editing below.');
        return;
      }
      setTheme(data.updatedDay.theme || theme);
      setActivities(data.updatedDay.activities || activities);
      setAiPrompt('');
    } catch {
      setReplanError('Network error while refreshing this day.');
    } finally {
      setIsReplanning(false);
    }
  };

  const handleSave = () => {
    const cleaned = activities
      .filter((a) => a.title.trim().length > 0 || a.placeName.trim().length > 0)
      .map((a) => ({
        ...a,
        title: a.title.trim() || a.placeName.trim(),
        placeName: a.placeName.trim() || destination,
        estimatedCostINR: Math.max(0, Math.round(Number(a.estimatedCostINR) || 0)),
      }));
    if (cleaned.length === 0) return;
    onSave({
      ...day,
      theme: theme.trim() || day.theme,
      activities: cleaned,
    });
  };

  return (
    <div className="p-5 sm:px-6 bg-neutral-50 dark:bg-[#141414] border-b border-neutral-200 dark:border-[#262626] space-y-5">
      {/* Quick AI Change Request */}
      <div className="p-4 rounded-xl border border-neutral-200 dark:border-[#2A2A2A] bg-white dark:bg-[#1A1A1A] space-y-2.5">
        <label
          htmlFor={`day-${day.day}-ai-prompt`}
          className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#FF0000]" />
          Quick Change for Day {day.day}
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id={`day-${day.day}-ai-prompt`}
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="e.g., More relaxed with local food and shopping, or indoor places"
            className="flex-1 px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white focus:border-[#FF0000]"
          />
          <button
            type="button"
            disabled={isReplanning}
            onClick={() => void handleAiReplanDay()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF0000] hover:bg-[#D90000] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            {isReplanning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Updating…
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                Suggest New Plan
              </>
            )}
          </button>
        </div>
        {replanError && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {replanError}
          </p>
        )}
      </div>

      {/* Day Theme */}
      <div>
        <label
          htmlFor={`day-${day.day}-theme`}
          className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1"
        >
          Day {day.day} Theme
        </label>
        <input
          id={`day-${day.day}-theme`}
          type="text"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
          className="w-full sm:max-w-md px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#121212] text-sm text-neutral-950 dark:text-white focus:border-[#FF0000]"
        />
      </div>

      {/* Activities Editor */}
      <div className="space-y-3">
        {activities.map((act, idx) => (
          <div
            key={`${day.day}-edit-${idx}`}
            className="p-4 rounded-xl border border-neutral-200 dark:border-[#2A2A2A] bg-white dark:bg-[#1C1C1C] space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Time of day for stop ${idx + 1}`}
                  value={act.timeOfDay}
                  onChange={(e) =>
                    updateActivity(idx, {
                      timeOfDay: e.target.value as ItineraryActivity['timeOfDay'],
                    })
                  }
                  className="px-2.5 py-1.5 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs font-semibold text-[#DC0000] dark:text-[#FF4A4A]"
                >
                  {TIME_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>

                {candidatePlaces.length > 0 && (
                  <select
                    aria-label={`Swap stop ${idx + 1} with a real nearby place`}
                    defaultValue=""
                    onChange={(e) => {
                      handleSwapWithPlace(idx, e.target.value);
                      e.target.value = '';
                    }}
                    className="px-2.5 py-1.5 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-800 dark:text-neutral-200 max-w-[230px]"
                  >
                    <option value="">Swap with verified place…</option>
                    {candidatePlaces.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {typeof p.rating === 'number' ? ` (${p.rating.toFixed(1)}★)` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <button
                type="button"
                onClick={() => removeActivity(idx)}
                aria-label={`Remove stop ${idx + 1}`}
                className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-red-500 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="text"
                aria-label={`Title for stop ${idx + 1}`}
                value={act.title}
                onChange={(e) => updateActivity(idx, { title: e.target.value })}
                placeholder="Activity title"
                className="lg:col-span-2 px-3 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white focus:border-[#FF0000]"
              />
              <input
                type="text"
                aria-label={`Place name for stop ${idx + 1}`}
                value={act.placeName}
                onChange={(e) => updateActivity(idx, { placeName: e.target.value })}
                placeholder="Place name"
                className="px-3 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white focus:border-[#FF0000]"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  aria-label={`Duration for stop ${idx + 1}`}
                  value={act.estimatedDuration}
                  onChange={(e) => updateActivity(idx, { estimatedDuration: e.target.value })}
                  placeholder="2 hours"
                  className="px-2.5 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white focus:border-[#FF0000]"
                />
                <input
                  type="number"
                  min={0}
                  aria-label={`Estimated cost INR for stop ${idx + 1}`}
                  value={act.estimatedCostINR}
                  onChange={(e) =>
                    updateActivity(idx, { estimatedCostINR: Number(e.target.value) || 0 })
                  }
                  placeholder="₹0"
                  className="px-2.5 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs font-mono text-neutral-950 dark:text-white focus:border-[#FF0000]"
                />
              </div>
            </div>

            <textarea
              rows={2}
              aria-label={`Description for stop ${idx + 1}`}
              value={act.description}
              onChange={(e) => updateActivity(idx, { description: e.target.value })}
              placeholder="Short notes or plan details"
              className="w-full px-3 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-800 dark:text-neutral-200 focus:border-[#FF0000]"
            />
          </div>
        ))}
      </div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={addActivity}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#1C1C1C] hover:border-[#FF0000] text-xs font-medium text-neutral-900 dark:text-white cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Stop
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#1C1C1C] text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Cancel
          </button>
          <button
            type="button"
            disabled={activities.length === 0}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            Save Day Plan
          </button>
        </div>
      </div>
    </div>
  );
}
