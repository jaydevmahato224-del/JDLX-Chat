import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveBreakpointMaxWidth,
  shouldDismissSheet,
  shouldSkipSwipeTarget,
} from '../src/hooks/useSheetSwipeDismiss.js'

test('resolveBreakpointMaxWidth maps sm and md breakpoints accurately', () => {
  assert.equal(resolveBreakpointMaxWidth('sm'), 640)
  assert.equal(resolveBreakpointMaxWidth('md'), 768)
  assert.equal(resolveBreakpointMaxWidth('all'), Infinity)
  assert.equal(resolveBreakpointMaxWidth(), 640)
})

test('shouldDismissSheet requires sufficient distance or downward flick velocity', () => {
  // Too short & slow -> snap back
  assert.equal(shouldDismissSheet({ dragOffset: 20, velocityY: 0.1, sheetHeight: 500 }), false)
  assert.equal(shouldDismissSheet({ dragOffset: 60, velocityY: 0.2, sheetHeight: 500 }), false)

  // Fast downward flick past flick threshold (28px, >= 0.35 px/ms) -> dismiss
  assert.equal(shouldDismissSheet({ dragOffset: 30, velocityY: 0.4, sheetHeight: 500 }), true)

  // Slow drag past 22% of sheet height (capped at 110px, min 64px) -> dismiss
  assert.equal(shouldDismissSheet({ dragOffset: 110, velocityY: 0.05, sheetHeight: 650 }), true)
  assert.equal(shouldDismissSheet({ dragOffset: 65, velocityY: 0.05, sheetHeight: 240 }), true)

  // Upward or zero drag never dismisses
  assert.equal(shouldDismissSheet({ dragOffset: -50, velocityY: 1.2, sheetHeight: 400 }), false)
  assert.equal(shouldDismissSheet({ dragOffset: 0, velocityY: 0, sheetHeight: 400 }), false)
})

test('shouldSkipSwipeTarget protects form inputs, selects, and opt-out controls', () => {
  const mkNode = (selectorMatch) => ({
    closest(sel) {
      assert.ok(sel.includes('input'))
      assert.ok(sel.includes('[data-no-sheet-swipe]'))
      return selectorMatch ? {} : null
    },
  })

  assert.equal(shouldSkipSwipeTarget(null), false)
  assert.equal(shouldSkipSwipeTarget({}), false)
  assert.equal(shouldSkipSwipeTarget(mkNode(true)), true)
  assert.equal(shouldSkipSwipeTarget(mkNode(false)), false)
})
