import { decryptChatMessage, encryptChatMessage } from './chatCrypto.js'
import { sameId } from './ids.js'

export function searchGroupPeople(people, filter = '', adminsOnly = false) {
  const query = filter.trim().toLowerCase().replace(/^@/, '')
  return people.filter(person =>
    (!adminsOnly || person.role === 'admin' || person.role === 'creator') &&
    (!query || [person.name, person.username, person.member_tag].some(value => value?.toLowerCase().includes(query))))
}

export function groupMention(text, caret, members, myId) {
  const match = text.slice(0, caret).match(/(?:^|\s)@([a-zA-Z0-9_.]{0,40})$/)
  if (!match) return null
  const choices = searchGroupPeople(members, match[1])
    .filter(member => member.username && !sameId(member.id, myId)).slice(0, 6)
  if (!choices.length) return null
  return { start: caret - match[1].length - 1, end: caret, choices }
}

export function insertMention(text, selection, username) {
  const before = text.slice(0, selection.start) + '@' + username
  const after = text.slice(selection.end)
  const space = /^\s/.test(after) ? '' : ' '
  return { text: before + space + after, caret: before.length + 1 }
}

export function pollContent(question, options) {
  if (typeof question !== 'string' || !question.trim() || question.trim().length > 140) {
    throw new Error('Enter a question of up to 140 characters.')
  }
  if (!Array.isArray(options) || options.length < 2 || options.length > 8 ||
      options.some(value => typeof value !== 'string' || !value.trim() || value.trim().length > 60)) {
    throw new Error('Enter 2 to 8 answers, up to 60 characters each.')
  }
  const answers = options.map(value => value.trim())
  if (new Set(answers.map(value => value.toLowerCase())).size !== answers.length) {
    throw new Error('Each answer must be different.')
  }
  return { question: question.trim(), options: answers }
}

export async function createGroupPoll(group, question, options, hours) {
  const body = pollContent(question, options)
  const payload = await encryptChatMessage(JSON.stringify(body), group.e2e_secret, 'group-poll-' + group.id)
  return { action: 'poll', size: body.options.length, payload, hours }
}

export async function openGroupPoll(group) {
  const poll = group?.poll
  if (!poll || !poll.payload?.startsWith('enc:v1:aad:')) return null
  try {
    const raw = await decryptChatMessage(poll.payload, group.e2e_secret, 'group-poll-' + group.id)
    const body = JSON.parse(raw)
    const content = pollContent(body.question, body.options)
    return content.options.length === poll.counts.length ? content : null
  } catch {
    return null
  }
}
