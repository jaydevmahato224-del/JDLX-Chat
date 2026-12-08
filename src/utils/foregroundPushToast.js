import { createElement } from 'react'
import toast from 'react-hot-toast'
import ForegroundPushBanner from '../components/ForegroundPushBanner'
import { classifyChatNotification } from './notificationCenterHelpers'

export function showForegroundPushToast({
  title,
  body,
  notificationLike = {},
  isLight = false,
  duration = 5500,
  canQuickReply = false,
  onQuickReply,
  onOpen,
  id,
} = {}) {
  const meta = classifyChatNotification({
    title,
    message: body,
    ...notificationLike,
  })

  const renderBanner = (t) =>
    createElement(ForegroundPushBanner, {
      toastInstance: t,
      title,
      body,
      meta,
      isLight,
      canQuickReply,
      onQuickReply,
      onHoldToast: () => {
        // Keep the floating banner open while the user is typing a quick reply.
        toast.custom((held) => renderBanner(held), {
          id: t.id,
          duration: 60000,
        })
      },
      onDismiss: () => toast.dismiss(t.id),
      onOpen,
    })

  return toast.custom(renderBanner, {
    id,
    duration,
  })
}
