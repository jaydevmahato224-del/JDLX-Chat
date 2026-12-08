import { memo } from 'react'
import {
  Bell,
  Hourglass,
  Megaphone,
  MessageCircle,
  PhoneCall,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react'

const NotificationCategoryIcon = memo(function NotificationCategoryIcon({
  category,
  subType,
  className = 'w-4 h-4',
}) {
  if (category === 'team') return <Megaphone className={className} />
  if (category === 'capsule') return <Hourglass className={className} />
  if (category === 'reconnect') return <Sparkles className={className} />
  if (category === 'call') return <PhoneCall className={className} />
  if (category === 'social') {
    return subType === 'contact_joined'
      ? <Users className={className} />
      : <UserPlus className={className} />
  }
  if (category === 'message') return <MessageCircle className={className} />
  return <Bell className={className} />
})

export default NotificationCategoryIcon
