import assert from 'node:assert/strict'
import test from 'node:test'
import { createNicknameLookup, getNicknameKeys } from '../src/utils/contactNicknames.js'

// Scenario: Ravindra ne apna naam "Ravindra" rakha hai, but user ne uska naam "Mosa" save kar liya

test('user can override contact name with custom nickname (Ravindra → Mosa case)', () => {
  const ravindraContact = {
    id: 101, // room ID
    other_user: { id: 42 }, // Ravindra's user ID
    contact_username: 'ravindra',
    contact_name: 'Ravindra' // Original name
  }
  
  const contacts = [ravindraContact]
  
  // Simulate user saving custom nickname "Mosa"
  const [nicknameKey] = getNicknameKeys(ravindraContact)
  const customData = {
    [nicknameKey]: {
      nickname: 'Mosa',
      updatedAt: '2026-01-01T10:00:00Z'
    }
  }
  
  const getNickname = createNicknameLookup(customData, contacts)
  
  // Should return custom nickname "Mosa", not "Ravindra"
  assert.equal(getNickname(ravindraContact), 'Mosa')
})

test('nickname persists across different contact objects with same user ID', () => {
  const userContact1 = {
    id: 10,
    other_user: { id: 42 },
    contact_username: 'ravindra',
    contact_name: 'Ravindra'
  }
  
  const userContact2 = {
    id: 20, // Different room ID
    friend_id: 42, // Same user
    username: 'ravindra',
    name: 'Ravindra Kumar' // Different display name
  }
  
  const contacts = [userContact1, userContact2]
  
  // Save nickname using first contact
  const [key1] = getNicknameKeys(userContact1)
  const customData = {
    [key1]: { nickname: 'Mosa', updatedAt: '2026-01-01T10:00:00Z' }
  }
  
  const getNickname = createNicknameLookup(customData, contacts)
  
  // Should return same nickname for both contact objects
  assert.equal(getNickname(userContact1), 'Mosa')
  assert.equal(getNickname(userContact2), 'Mosa')
})

test('resetting nickname returns empty string, not original name', () => {
  const contact = {
    id: 101,
    other_user: { id: 42 },
    contact_username: 'ravindra',
    contact_name: 'Ravindra'
  }
  
  const contacts = [contact]
  
  // Save nickname first
  const [nicknameKey] = getNicknameKeys(contact)
  const customDataWithNickname = {
    [nicknameKey]: { nickname: 'Mosa', updatedAt: '2026-01-01T10:00:00Z' }
  }
  
  let getNickname = createNicknameLookup(customDataWithNickname, contacts)
  assert.equal(getNickname(contact), 'Mosa')
  
  // Now reset (empty string or whitespace-only)
  const customDataReset = {
    [nicknameKey]: { nickname: '', updatedAt: '2026-01-01T11:00:00Z' }
  }
  
  getNickname = createNicknameLookup(customDataReset, contacts)
  
  // Should return empty string (not fall back to contact_name)
  assert.equal(getNickname(contact), '')
})

test('trimming works correctly - whitespace-only nicknames are treated as empty', () => {
  const contact = {
    id: 101,
    other_user: { id: 42 },
    contact_username: 'ravindra'
  }
  
  const contacts = [contact]
  const [nicknameKey] = getNicknameKeys(contact)
  
  // Whitespace-only nickname
  const customData = {
    [nicknameKey]: { nickname: '   ', updatedAt: '2026-01-01T10:00:00Z' }
  }
  
  const getNickname = createNicknameLookup(customData, contacts)
  assert.equal(getNickname(contact), '')
})

test('special characters and emojis work in nicknames', () => {
  const contact = {
    id: 101,
    other_user: { id: 42 },
    contact_username: 'john'
  }
  
  const contacts = [contact]
  const [nicknameKey] = getNicknameKeys(contact)
  
  const testCases = [
    'Mosa 😊',
    '❤️ Best Friend',
    'रवि भाई',
    'John @ Work',
    'Mr. Smith Jr.'
  ]
  
  for (const nickname of testCases) {
    const customData = {
      [nicknameKey]: { nickname, updatedAt: '2026-01-01T10:00:00Z' }
    }
    const getNickname = createNicknameLookup(customData, contacts)
    assert.equal(getNickname(contact), nickname)
  }
})

test('multiple users can have different nicknames independently', () => {
  const ravindra = {
    id: 101,
    other_user: { id: 42 },
    contact_username: 'ravindra',
    contact_name: 'Ravindra'
  }
  
  const amit = {
    id: 102,
    other_user: { id: 43 },
    contact_username: 'amit',
    contact_name: 'Amit'
  }
  
  const contacts = [ravindra, amit]
  
  const [raviKey] = getNicknameKeys(ravindra)
  const [amitKey] = getNicknameKeys(amit)
  
  const customData = {
    [raviKey]: { nickname: 'Mosa', updatedAt: '2026-01-01T10:00:00Z' },
    [amitKey]: { nickname: 'Buddy', updatedAt: '2026-01-01T10:00:00Z' }
  }
  
  const getNickname = createNicknameLookup(customData, contacts)
  
  assert.equal(getNickname(ravindra), 'Mosa')
  assert.equal(getNickname(amit), 'Buddy')
})

test('changing username does not lose nickname if user ID stays same', () => {
  const contact1 = {
    id: 101,
    other_user: { id: 42 },
    contact_username: 'ravindra_old',
    contact_name: 'Ravindra'
  }
  
  const contacts1 = [contact1]
  const [key1] = getNicknameKeys(contact1)
  
  const customData = {
    [key1]: { nickname: 'Mosa', updatedAt: '2026-01-01T10:00:00Z' }
  }
  
  // User changes their username
  const contact2 = {
    id: 101,
    other_user: { id: 42 }, // Same user ID
    contact_username: 'ravindra_new', // Changed username
    contact_name: 'Ravindra Kumar'
  }
  
  const contacts2 = [contact2]
  const getNickname = createNicknameLookup(customData, contacts2)
  
  // Nickname should persist because user ID is same
  assert.equal(getNickname(contact2), 'Mosa')
})
