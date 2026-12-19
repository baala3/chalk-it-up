import { expect, test } from 'vitest'

import { shorten } from '../src/shorten'

test('shortens a long name between words', () => {
  expect(shorten('How does DNS work?', 18)).toBe('How does DNS work?')
  expect(shorten('How does DNS work?', 17)).toBe('How does DNS…')
  expect(shorten('How does DNS work?', 13)).toBe('How does DNS…')
  expect(shorten('IAL: proofing: explain', 16)).toBe('IAL: proofing…')
  // No words to cut between, and never half a character
  expect(shorten('🙂'.repeat(9), 5)).toBe(`${'🙂'.repeat(4)}…`)
})
