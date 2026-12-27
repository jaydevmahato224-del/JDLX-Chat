import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isEditableInputElement,
  computeVisualViewportMetrics,
  computeScrollAdjustmentForElement,
} from './mobileKeyboardHelper.js'

test('isEditableInputElement identifies non-composer text controls cleanly', () => {
  assert.equal(isEditableInputElement({ tagName: 'TEXTAREA' }), true)
  assert.equal(isEditableInputElement({ tagName: 'TEXTAREA', dataset: { chatComposer: 'true' } }), false)
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'text' }), true)
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'email' }), true)
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'checkbox' }), false)
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'file' }), false)
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'text', disabled: true }), false)
  assert.equal(isEditableInputElement({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isEditableInputElement({ tagName: 'BUTTON' }), false)
})

test('computeVisualViewportMetrics tracks shrunk keyboard viewport height and inset', () => {
  const closed = computeVisualViewportMetrics({
    innerHeight: 840,
    visualHeight: 840,
    offsetTop: 0,
    maxSeenHeight: 840,
  })
  assert.equal(closed.keyboardOpen, false)
  assert.equal(closed.keyboardInset, 0)
  assert.equal(closed.vh, 840)

  const opened = computeVisualViewportMetrics({
    innerHeight: 840,
    visualHeight: 460,
    offsetTop: 0,
    maxSeenHeight: 840,
  })
  assert.equal(opened.keyboardOpen, true)
  assert.equal(opened.keyboardInset, 380)
  assert.equal(opened.vh, 460)
})

test('a shorter window without text focus resets the baseline for the next keyboard', () => {
  const resized = computeVisualViewportMetrics({
    innerHeight: 568, visualHeight: 568, maxSeenHeight: 740, inputFocused: false,
  })
  assert.equal(resized.baseline, 568)
  assert.equal(resized.keyboardOpen, false)
  assert.equal(resized.keyboardInset, 0)

  const typing = computeVisualViewportMetrics({
    innerHeight: 340, visualHeight: 340, maxSeenHeight: resized.baseline, inputFocused: true,
  })
  assert.equal(typing.keyboardOpen, true)
  assert.equal(typing.keyboardInset, 228)
  const zoomed = computeVisualViewportMetrics({
    innerHeight: 568, visualHeight: 260, maxSeenHeight: 568, inputFocused: false,
  })
  assert.equal(zoomed.keyboardOpen, false)
  assert.equal(zoomed.keyboardInset, 0)
})

test('computeScrollAdjustmentForElement keeps covered bottom textarea above the keyboard without clipping its top', () => {
  const coveredDelta = computeScrollAdjustmentForElement({
    elTop: 430,
    elBottom: 530,
    containerTop: 60,
    containerBottom: 800,
    vvTop: 0,
    vvBottom: 460,
  })
  // 530 - (460 - 18 = 442) => needs +88px downward scroll to clear keyboard
  assert.equal(coveredDelta, 88)

  const alreadyVisible = computeScrollAdjustmentForElement({
    elTop: 180,
    elBottom: 280,
    containerTop: 60,
    containerBottom: 460,
    vvTop: 0,
    vvBottom: 460,
  })
  assert.equal(alreadyVisible, 0)

  const tallTextareaDelta = computeScrollAdjustmentForElement({
    elTop: 80,
    elBottom: 500,
    containerTop: 60,
    containerBottom: 800,
    vvTop: 0,
    vvBottom: 460,
  })
  // Would want 58px, capped by (80 - (60 + 12) = 8px) so top stays visible
  assert.equal(tallTextareaDelta, 8)
})
