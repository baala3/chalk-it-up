import { readdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import type { Action, Step } from '../src/board/script'
import { seededRandom } from '../src/board/ink'

/** LESSONS=folder checks other lessons, such as your own in ~/.chalk-it-up/lessons. */
const folders = process.env.LESSONS
  ? [pathToFileURL(`${process.env.LESSONS}/`)]
  : [new URL('../../src/chalk_it_up/lessons/', import.meta.url), new URL('lessons/', import.meta.url)]

export const LESSONS: [string, Step[]][] = folders.flatMap((folder) =>
  readdirSync(folder)
    .filter((file) => file.endsWith('.json'))
    .map((file): [string, Step[]] => [
      file.replace('.json', ''),
      JSON.parse(readFileSync(new URL(file, folder), 'utf8')).steps,
    ]),
)

const WORDS = 'API Redis cache queue load balancer worker shard replica gateway user session index'.split(' ')

/** A made-up lesson that leans on layout: cycles, parallel arrows, groups, notes, erasing. */
export function randomLesson(seed: number): Step[] {
  const random = seededRandom(seed)
  const pick = <T,>(from: T[]) => from[Math.floor(random() * from.length)]
  const words = (most: number) =>
    Array.from({ length: 1 + Math.floor(random() * most) }, () => pick(WORDS)).join(' ')
  const boxes: string[] = []
  const free: string[] = []
  const steps: Step[] = []
  for (let n = 0; n < 8; n++) {
    const draw: Action[] = []
    for (let i = 0; i < 1 + random() * 1.5 && boxes.length < 12; i++) {
      const id = `b${n}_${i}`
      draw.push({ op: 'box', id, label: words(3), kind: pick(['service', 'db', 'cache', 'queue', 'client', 'external']) })
      if (boxes.length > 0) {
        const label = random() < 0.5 ? words(4) : undefined
        const ends = random() < 0.7 ? [pick(boxes), id] : [id, pick(boxes)]
        draw.push({ op: 'arrow', from: ends[0], to: ends[1], label })
      }
      boxes.push(id)
      free.push(id)
    }
    if (random() < 0.5) draw.push({ op: 'arrow', from: pick(boxes), to: pick(boxes), label: words(2) })
    if (random() < 0.5) draw.push({ op: 'note', text: words(9), near: pick(boxes) })
    if (n > 3 && random() < 0.4 && free.length > 2) {
      draw.push({ op: 'group', id: `g${n}`, label: words(2), members: free.splice(0, 2) })
      if (random() < 0.5) draw.push({ op: 'note', text: words(5), near: `g${n}` })
    }
    if (n > 4 && random() < 0.3) {
      const target = boxes.splice(Math.floor(random() * boxes.length), 1)[0]
      if (free.includes(target)) free.splice(free.indexOf(target), 1)
      draw.push({ op: 'erase', target })
    }
    steps.push({ say: 'Next.', draw })
  }
  return steps
}
