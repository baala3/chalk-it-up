/** At most `most` characters, cut between words where it can be. */
export function shorten(text: string, most: number): string {
  const letters = Array.from(text)
  if (letters.length <= most) return text
  const cut = letters.slice(0, most - 1).join('')
  const atWord = letters[most - 1] === ' ' ? cut : cut.replace(/\s+\S*$/, '')
  return `${atWord.replace(/[\s\p{P}]+$/u, '') || cut}…`
}
