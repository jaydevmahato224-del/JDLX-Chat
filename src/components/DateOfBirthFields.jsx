import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { MONTH_OPTIONS, formatDobIso, parseDobParts } from '../utils/birthdayWish'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'

/**
 * Clean, cross-platform Day / Month / Year date-of-birth selector.
 * Replaces the native OS <select> popup with a smooth, theme-matched 3×4
 * animated month grid tray that works identically on Android WebView, iOS,
 * and desktop without covering the header or clipping inside modals.
 */
export default function DateOfBirthFields({
  idPrefix = 'dob',
  value = '',
  onChange,
  onPartsStateChange = null,
  initialParts = null,
  isLight = false,
  compact = false,
}) {
  const [parts, setParts] = useState(() => initialParts || parseDobParts(value))
  const [monthOpen, setMonthOpen] = useState(false)
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const gridRef = useRef(null)
  const yearRef = useRef(null)

  useEffect(() => {
    const incoming = parseDobParts(value)
    if (!value) return
    setParts((prev) => {
      // Don't replace a typed "1" with "01" before the user can type "15".
      if (formatDobIso(prev.year, prev.month, prev.day) === value) return prev
      return incoming
    })
  }, [value])

  // Close tray on outside tap/click or Escape key.
  useEffect(() => {
    if (!monthOpen) return undefined
    const onPointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setMonthOpen(false)
      }
    }
    const closeTray = () => {
      setMonthOpen(false)
      triggerRef.current?.focus()
      return true
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeTray()
      }
    }
    const unregisterBack = registerNativeBackHandler(closeTray)
    document.addEventListener('pointerdown', onPointerDown)
    // Handle Escape before the containing profile dialog's capture listener.
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      unregisterBack()
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [monthOpen])

  // Move focus to the selected month (or January) when the tray opens.
  useEffect(() => {
    if (!monthOpen) return undefined
    const timer = setTimeout(() => {
      const target =
        gridRef.current?.querySelector('[aria-selected="true"]') ||
        gridRef.current?.querySelector('[role="option"]')
      target?.focus?.()
    }, 30)
    return () => clearTimeout(timer)
  }, [monthOpen])

  const emit = (nextParts) => {
    setParts(nextParts)
    const complete = Boolean(nextParts.day && nextParts.month && nextParts.year.length === 4)
    const iso = formatDobIso(nextParts.year, nextParts.month, nextParts.day)
    onChange?.(iso, nextParts)
    onPartsStateChange?.({ complete, invalidCalendar: complete && !iso })
  }

  const handleSelectMonth = (monthValue) => {
    emit({ ...parts, month: monthValue })
    setMonthOpen(false)
    // Gentle flow: if day is already filled and year isn't, focus Year next.
    if (parts.day && parts.year.length < 4) {
      setTimeout(() => yearRef.current?.focus?.(), 60)
    } else {
      triggerRef.current?.focus?.()
    }
  }

  const handleGridKeyDown = (e) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
    if (!keys.includes(e.key)) return
    const items = Array.from(gridRef.current?.querySelectorAll('[role="option"]') || [])
    const idx = items.indexOf(e.target)
    if (idx < 0) return
    e.preventDefault()
    const cols = 3
    let nextIdx = idx
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % items.length
    if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length
    if (e.key === 'ArrowDown') nextIdx = (idx + cols) % items.length
    if (e.key === 'ArrowUp') nextIdx = (idx - cols + items.length) % items.length
    if (e.key === 'Home') nextIdx = 0
    if (e.key === 'End') nextIdx = items.length - 1
    items[nextIdx]?.focus?.()
  }

  const selectedMonth = MONTH_OPTIONS.find((m) => m.value === parts.month) || null
  const fieldCls = `ui-input ${compact ? 'min-h-[42px] px-2.5 text-xs sm:text-sm' : 'min-h-[50px] px-3 text-[15px]'} text-center font-semibold tabular-nums`
  const labelCls = `block text-[10.5px] font-semibold mb-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`

  const complete = Boolean(parts.day && parts.month && parts.year.length === 4)
  const invalidCalendar = complete && !formatDobIso(parts.year, parts.month, parts.day)

  return (
    <div ref={containerRef} className="space-y-2">
      <div className="@container grid grid-cols-[minmax(0,0.75fr)_minmax(0,1.45fr)_minmax(0,1fr)] gap-2">
        <div>
          <label htmlFor={`${idPrefix}-day`} className={labelCls}>
            Day
          </label>
          <input
            id={`${idPrefix}-day`}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            autoComplete="bday-day"
            placeholder="DD"
            aria-label="Birth day"
            value={parts.day}
            onFocus={() => setMonthOpen(false)}
            onChange={(e) => {
              const raw = e.target.value.replace(/\D/g, '').slice(0, 2)
              emit({ ...parts, day: raw })
            }}
            className={fieldCls}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-month`} className={labelCls}>
            Month
          </label>
          <button
            ref={triggerRef}
            id={`${idPrefix}-month`}
            type="button"
            aria-haspopup="listbox"
            aria-expanded={monthOpen}
            aria-controls={`${idPrefix}-month-listbox`}
            aria-label="Birth month"
            onClick={() => setMonthOpen((prev) => !prev)}
            className={`ui-input flex w-full cursor-pointer items-center justify-between gap-2 text-left font-semibold transition-all active:scale-[0.99] ${
              compact ? 'min-h-[42px] px-2 text-xs sm:text-sm' : 'min-h-[50px] px-2 text-[15px]'
            } ${
              monthOpen
                ? isLight
                  ? '!border-amber-500 ring-[3px] ring-amber-500/15'
                  : '!border-[#facc15] ring-[3px] ring-amber-400/15'
                : ''
            }`}
          >
            <span className={`truncate ${
              selectedMonth
                ? isLight ? 'text-slate-900' : 'text-white'
                : isLight ? 'font-normal text-slate-400' : 'font-normal text-zinc-500'
            }`}>
              {selectedMonth ? (
                compact ? selectedMonth.short : (
                  <>
                    <span className="@[330px]:hidden">{selectedMonth.short}</span>
                    <span className="hidden @[330px]:inline">{selectedMonth.label}</span>
                  </>
                )
              ) : 'Month'}
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                monthOpen
                  ? isLight ? 'rotate-180 text-amber-600' : 'rotate-180 text-[#facc15]'
                  : isLight ? 'text-slate-400' : 'text-zinc-400'
              }`}
            />
          </button>
        </div>

        <div>
          <label htmlFor={`${idPrefix}-year`} className={labelCls}>
            Year
          </label>
          <input
            ref={yearRef}
            id={`${idPrefix}-year`}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            autoComplete="bday-year"
            placeholder="YYYY"
            aria-label="Birth year"
            value={parts.year}
            onFocus={() => setMonthOpen(false)}
            onChange={(e) => {
              const raw = e.target.value.replace(/\D/g, '').slice(0, 4)
              emit({ ...parts, year: raw })
            }}
            className={fieldCls}
          />
        </div>
      </div>

      {/* Smoothly expanding 3×4 theme-matched month grid tray */}
      <div className="jdlx-month-tray" data-open={monthOpen ? 'true' : 'false'}>
        <div className="jdlx-month-tray-inner">
          {monthOpen && (
            <div
              ref={gridRef}
              id={`${idPrefix}-month-listbox`}
              role="listbox"
              aria-label="Choose birth month"
              onKeyDown={handleGridKeyDown}
              className={`jdlx-month-card-anim rounded-2xl border backdrop-blur-xl ${
                compact ? 'p-2' : 'p-2.5'
              } ${
                isLight
                  ? 'border-amber-200/90 bg-white/95 shadow-[0_14px_32px_-16px_rgba(245,158,11,0.3)]'
                  : 'border-amber-400/25 bg-[#14171b]/95 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.8)]'
              }`}
            >
              <div className="grid grid-cols-3 gap-1.5">
                {MONTH_OPTIONS.map((m, idx) => {
                  const selected = parts.month === m.value
                  return (
                    <button
                      key={m.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      style={{ '--pill-delay': `${Math.min(idx, 11) * 18}ms` }}
                      onClick={() => handleSelectMonth(m.value)}
                      className={`jdlx-month-pill flex cursor-pointer items-center justify-between gap-1 rounded-xl border transition-all duration-150 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
                        compact ? 'min-h-[36px] px-2.5 py-1.5 text-xs' : 'min-h-[42px] px-3 py-2 text-[13px]'
                      } font-semibold ${
                        selected
                          ? isLight
                            ? 'border-amber-500 bg-amber-50 text-amber-950 shadow-xs'
                            : 'border-[#facc15] bg-[#facc15]/16 text-[#fde047] shadow-[0_0_0_1px_rgba(250,204,21,0.2)]'
                          : isLight
                            ? 'border-slate-200/80 bg-slate-50/70 text-slate-700 hover:border-amber-300 hover:bg-amber-50/60 hover:text-amber-950'
                            : 'border-white/[0.07] bg-white/[0.04] text-zinc-200 hover:border-amber-400/40 hover:bg-white/[0.09] hover:text-white'
                      }`}
                    >
                      <span className="truncate">{m.short}</span>
                      {selected ? (
                        <Check className={`h-3.5 w-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      ) : (
                        <span className={`text-[10px] font-medium tabular-nums ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                          {m.value}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {invalidCalendar && (
        <p className="text-[11.5px] font-medium text-rose-500" role="alert">
          Please enter a valid calendar date.
        </p>
      )}
    </div>
  )
}
