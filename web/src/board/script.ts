/** The board script, as validated by the server (src/chalk_it_up/board_script.py). */

export type BoxKind = 'service' | 'db' | 'cache' | 'queue' | 'client' | 'external'

export type Action = { cue?: string } & (
  | { op: 'diagram'; title: string }
  | { op: 'box'; id: string; label: string; kind?: BoxKind }
  | { op: 'arrow'; id?: string; from: string; to: string; label?: string; style?: 'solid' | 'dashed' }
  | { op: 'note'; text: string; near: string }
  | { op: 'group'; id: string; label: string; members: string[] }
  | { op: 'highlight' | 'underline' | 'erase'; target: string }
)

export interface Step {
  say: string
  draw: Action[]
  /** On the first step of an answer to a follow-up question: what was asked. */
  asked?: string
}
