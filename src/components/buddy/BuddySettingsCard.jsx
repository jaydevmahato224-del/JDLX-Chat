import { memo, useState } from 'react'
import { RotateCcw, Sparkles } from 'lucide-react'
import JdlxBuddySvg from './JdlxBuddySvg'
import {
  BUDDY_COSTUMES,
  BUDDY_MOTION_INTENSITIES,
} from '../../buddy/buddyManifest'
import { triggerHaptic } from '../../utils/haptics'

const PREVIEW_STATES = ['peek', 'search', 'think_walk', 'think', 'sit_perch', 'climb', 'climb_caught', 'innocent', 'funny', 'peek_behind', 'inspect_type', 'love', 'miss', 'vibe', 'vibe_chill', 'vibe_dj', 'vibe_wave', 'idle', 'greet', 'walk', 'run', 'slide', 'flip', 'laugh', 'ouch', 'dizzy', 'fainted', 'sleep', 'celebrate']

function BuddyToggleRow({ label, description, checked, disabled = false, onChange, isLight }) {
  return (
    <div className={`flex items-center justify-between gap-3 p-3.5 ${disabled ? 'opacity-50' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
          {label}
        </div>
        <p className={`mt-0.5 text-[10.5px] font-medium leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(checked)}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          triggerHaptic('light')
          onChange(!checked)
        }}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-not-allowed ${
          checked ? 'bg-amber-400' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full shadow-sm transition-transform duration-200 ${
            checked ? 'translate-x-5 bg-zinc-950' : 'translate-x-0 bg-white'
          }`}
        />
      </button>
    </div>
  )
}

/**
 * Modular JDLX Buddy Settings card rendered inside ProfileSettingsModal.
 * Saves strictly per-account locally with zero backend/AI/billing calls.
 */
const BuddySettingsCard = memo(function BuddySettingsCard({
  prefs,
  isLight = false,
  onUpdate,
  onResetHints,
}) {
  const [previewIdx, setPreviewIdx] = useState(0)
  const previewState = prefs?.enabled ? PREVIEW_STATES[previewIdx % PREVIEW_STATES.length] : 'sleep'
  const dismissedCount = Object.keys(prefs?.dismissedHints || {}).length
  const osReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 shrink-0 text-amber-500" />
          <h4 className={`text-[11px] font-black uppercase tracking-[0.12em] truncate ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
            JDLX Buddy
          </h4>
        </div>
        <span className={`text-[10px] font-medium shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
          2.5D companion
        </span>
      </div>

      <div
        data-buddy-surface="buddy_settings"
        className={`rounded-2xl border overflow-hidden divide-y ${
          isLight
            ? 'bg-slate-50/85 border-slate-200/90 divide-slate-200/80'
            : 'bg-[#16171c] border-white/[0.07] divide-white/[0.06]'
        }`}
      >
        {/* Interactive miniature preview */}
        <div className="flex items-center justify-between gap-3 p-3.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              setPreviewIdx((i) => (i + 1) % PREVIEW_STATES.length)
            }}
            aria-label={`Preview JDLX Buddy animation (${previewState}). Tap to cycle.`}
            className={`relative flex h-16 w-16 shrink-0 cursor-pointer items-center justify-center rounded-2xl border transition-transform active:scale-95 ${
              isLight
                ? 'border-amber-200 bg-amber-50/80'
                : 'border-amber-400/20 bg-amber-400/[0.06]'
            }`}
          >
            <JdlxBuddySvg
              state={previewState}
              expression={previewState === 'vibe' ? 'happy' : previewState === 'sleep' ? 'sleepy' : previewState === 'celebrate' ? 'excited' : 'default'}
              costumeId={prefs?.costumeId}
              accessories={previewState === 'vibe' ? ['headphones'] : prefs?.accessoryIds}
              motionIntensity={osReducedMotion ? 'off' : prefs?.motionIntensity}
              size={54}
            />
          </button>

          <div className="min-w-0 flex-1">
            <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
              Your Little Buffy
            </div>
            <p className={`mt-0.5 text-[10.5px] font-medium leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Local rule-based helper — no AI, no tracking, on-device phrase reactions only. Tap to preview: <span className="font-bold capitalize text-amber-500">{previewState}</span>
            </p>
          </div>
        </div>

        <BuddyToggleRow
          label="Enable JDLX Buddy"
          description="Shows Buffy perched by your profile icon without blocking chats."
          checked={prefs?.enabled}
          isLight={isLight}
          onChange={(enabled) => onUpdate({ enabled })}
        />

        <BuddyToggleRow
          label="Contextual Tips"
          description="Short, dismissible tips for new features, empty chats, and repeated errors."
          checked={prefs?.hintsEnabled}
          disabled={!prefs?.enabled}
          isLight={isLight}
          onChange={(hintsEnabled) => onUpdate({ hintsEnabled })}
        />

        <BuddyToggleRow
          label="Safe Roaming"
          description="Lets Buddy walk gently across open header space on wider screens."
          checked={prefs?.roamingEnabled}
          disabled={!prefs?.enabled}
          isLight={isLight}
          onChange={(roamingEnabled) => onUpdate({ roamingEnabled })}
        />

        <BuddyToggleRow
          label="JDLX Vibe Companion"
          description="Wears headphones and dances during confirmed music playback."
          checked={prefs?.vibeIntegration}
          disabled={!prefs?.enabled}
          isLight={isLight}
          onChange={(vibeIntegration) => onUpdate({ vibeIntegration })}
        />

        {/* Animation intensity */}
        <div className={`p-3.5 space-y-2 ${!prefs?.enabled ? 'opacity-50' : ''}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
              Animation Intensity
            </span>
            {osReducedMotion && (
              <span className={`text-[10px] font-semibold ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                OS Reduced Motion active
              </span>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {BUDDY_MOTION_INTENSITIES.map((opt) => {
              const active = prefs?.motionIntensity === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!prefs?.enabled}
                  aria-pressed={active}
                  onClick={() => {
                    triggerHaptic('light')
                    onUpdate({ motionIntensity: opt.id })
                  }}
                  className={`min-h-8 cursor-pointer rounded-xl border px-2 py-1 text-[11px] font-bold transition-all disabled:cursor-not-allowed ${
                    active
                      ? 'border-amber-400 bg-amber-400 text-[#171204]'
                      : isLight
                        ? 'border-slate-200 bg-white text-slate-600 hover:border-amber-300'
                        : 'border-white/10 bg-[#0f1114] text-zinc-300 hover:border-amber-400/35'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Modular local costume swatches */}
        <div className={`p-3.5 space-y-2 ${!prefs?.enabled ? 'opacity-50' : ''}`}>
          <span className={`block text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
            Outfit
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {BUDDY_COSTUMES.map((costume) => {
              const active = prefs?.costumeId === costume.id
              return (
                <button
                  key={costume.id}
                  type="button"
                  disabled={!prefs?.enabled}
                  aria-pressed={active}
                  onClick={() => {
                    triggerHaptic('light')
                    onUpdate({ costumeId: costume.id })
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-all disabled:cursor-not-allowed ${
                    active
                      ? isLight
                        ? 'border-amber-500 bg-amber-50 text-amber-900'
                        : 'border-amber-400 bg-amber-400/15 text-[#fde047]'
                      : isLight
                        ? 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        : 'border-white/10 bg-[#0f1114] text-zinc-300 hover:border-white/20'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 rounded-full border border-black/15"
                    style={{ background: costume.swatch }}
                  />
                  <span>{costume.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {dismissedCount > 0 && (
          <div className="p-3.5 flex items-center justify-between gap-2">
            <span className={`text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              {dismissedCount} tip{dismissedCount === 1 ? '' : 's'} muted
            </span>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onResetHints?.()
              }}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-bold transition-colors ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  : 'border-white/10 bg-[#0f1114] text-zinc-200 hover:bg-white/10'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset tips</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
})

export default BuddySettingsCard
