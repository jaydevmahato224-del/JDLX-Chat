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
  onOpen,
  id,
} = {}) {
  const meta = classifyChatNotification({
    title,
    message: body,
    ...notificationLike,
  })

  return toast.custom(
    (t) =>
      createElement(ForegroundPushBanner, {
        toastInstance: t,
        title,
        body,
        meta,
        isLight,
        onDismiss: () => toast.dismiss(t.id),
        onOpen,
      }),
    {
      id,
      duration,
    }
  )
}
