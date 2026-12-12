export const CHAT_WEBSITE_HOST = 'jdlx-chat.vercel.app'
export const CHAT_WEBSITE = `https://${CHAT_WEBSITE_HOST}`

export function getChatInviteUrl(username) {
  return `${CHAT_WEBSITE}/chat/login?ref=@${encodeURIComponent(username || 'member')}`
}
