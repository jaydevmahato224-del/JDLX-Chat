import { useEffect, useRef } from 'react'

const LOOKAHEAD_PX = 600
const MAX_EMPTY_PAGES = 3

/**
 * Smart catalogue pagination: loads the next page automatically when the
 * footer sentinel approaches the scroll viewport. Idle while a page is
 * loading, while search input is debouncing, or after an append error (the
 * existing Try again button still handles retries). Stops after a few
 * consecutive pages without new tracks so filtered responses cannot loop.
 */
export function useVibeAutoLoad({
  enabled,
  sentinelRef,
  rootRef,
  page,
  count,
  pending,
  searching,
  blocked,
  onLoadMore,
}) {
  const loadMoreRef = useRef(onLoadMore)
  loadMoreRef.current = onLoadMore
  const progressRef = useRef({ page: 0, count: 0, empty: 0 })

  useEffect(() => {
    const progress = progressRef.current
    if (!enabled) {
      progressRef.current = { page: 0, count: 0, empty: 0 }
      return
    }
    if (page > progress.page) {
      progress.empty = count > progress.count ? 0 : progress.empty + 1
      progress.page = page
      progress.count = count
    } else if (page < progress.page || count < progress.count) {
      progress.page = page
      progress.count = count
      progress.empty = 0
    } else if (count > progress.count) {
      progress.count = count
    }
  }, [enabled, page, count])

  useEffect(() => {
    if (!enabled || pending || searching || blocked) return undefined
    if (progressRef.current.empty >= MAX_EMPTY_PAGES) return undefined
    const target = sentinelRef.current
    if (!target) return undefined
    const root = rootRef.current
    let fired = false
    const trigger = () => {
      if (fired) return
      fired = true
      loadMoreRef.current?.()
    }

    if (typeof IntersectionObserver === 'function') {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some(entry => entry.isIntersecting)) trigger()
      }, { root: root || null, rootMargin: `${LOOKAHEAD_PX}px 0px`, threshold: 0 })
      observer.observe(target)
      return () => observer.disconnect()
    }

    if (!root?.getBoundingClientRect) return undefined
    const check = () => {
      const rect = target.getBoundingClientRect?.()
      const rootRect = root.getBoundingClientRect?.()
      if (rect && rootRect && rect.top <= rootRect.bottom + LOOKAHEAD_PX) trigger()
    }
    root.addEventListener?.('scroll', check, { passive: true })
    check()
    return () => root.removeEventListener?.('scroll', check)
  }, [enabled, pending, searching, blocked, page, count, sentinelRef, rootRef])
}
