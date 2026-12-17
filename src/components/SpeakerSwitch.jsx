import { Bluetooth, Ear, Headphones, Volume2 } from 'lucide-react'
import { CALL_SPEAKER_MODES, normalizeSpeakerMode } from '../utils/callAudio'
import { useChatStore } from '../store/useChatStore'

const BASE_SPEAKER_OPTIONS = [
  {
    id: CALL_SPEAKER_MODES.LOUD,
    label: 'Loud',
    ariaLabel: 'Switch to loud speaker',
    Icon: Volume2
  },
  {
    id: CALL_SPEAKER_MODES.EAR,
    label: 'Ear',
    ariaLabel: 'Switch to ear speaker',
    Icon: Ear
  }
]

/**
 * Audio output switch between Loud (loudspeaker), Ear (earpiece), and an
 * attached Bluetooth/wired headset when connected. Intentionally has no
 * "speaker off" state so call audio cannot be muted by accident.
 */
export default function SpeakerSwitch({
  mode,
  onChange,
  headsetInfo,
  variant = 'card'
}) {
  const activeMode = normalizeSpeakerMode(mode)
  const isOverlay = variant === 'overlay'
  // The overlay variant floats over live video and always stays dark glass;
  // the card variant sits on call sheets and follows the app theme.
  const isLight = useChatStore((s) => s.resolvedChatTheme === 'light')
  const lightCard = isLight && !isOverlay
  const options = headsetInfo?.connected
    ? [
        ...BASE_SPEAKER_OPTIONS,
        {
          id: CALL_SPEAKER_MODES.HEADSET,
          label: headsetInfo.type === 'bluetooth' ? 'Bluetooth' : 'Headset',
          ariaLabel:
            headsetInfo.type === 'bluetooth'
              ? 'Switch to Bluetooth headset'
              : 'Switch to wired headset',
          Icon: headsetInfo.type === 'bluetooth' ? Bluetooth : Headphones
        }
      ]
    : BASE_SPEAKER_OPTIONS

  return (
    <div
      role="radiogroup"
      aria-label="Speaker output"
      className={`inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 border p-1.5 ${
        isOverlay
          ? 'rounded-full border-white/15 bg-black/60 backdrop-blur-md shadow-lg'
          : lightCard
            ? 'rounded-2xl border-slate-200 bg-white shadow-sm'
            : 'rounded-2xl border-white/10 bg-white/5'
      }`}
    >
      {options.map(({ id, label, ariaLabel, Icon }) => {
        const selected = activeMode === id
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={ariaLabel}
            title={ariaLabel}
            onClick={() => onChange(id)}
            className={`inline-flex min-h-[46px] sm:min-h-[48px] items-center justify-center py-2.5 text-[13px] font-semibold transition-all cursor-pointer active:scale-95 ${
              headsetInfo?.type === 'bluetooth' ? 'min-w-[68px] gap-1.5 px-2' : 'min-w-[84px] gap-2 px-4'
            } ${
              isOverlay ? 'rounded-full' : 'rounded-xl'
            } ${
              selected
                ? `border border-amber-400/50 bg-amber-400/20 shadow-sm ring-1 ring-amber-400/25 ${lightCard ? 'text-[#b45309]' : 'text-[#facc15]'}`
                : lightCard
                  ? 'border border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  : 'border border-transparent text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Icon className="h-[18px] w-[18px] shrink-0" />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
}
