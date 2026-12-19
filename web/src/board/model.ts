/** What is on the board, independent of how it looks. */

import type { Action, BoxKind, Step } from './script'

interface Base {
  /** Never reused, unlike script ids, which are free again after an erase. */
  uid: number
  id?: string
}
export interface TitleElement extends Base {
  type: 'title'
  text: string
}
export interface BoxElement extends Base {
  type: 'box'
  label: string
  kind: BoxKind
}
export interface ArrowElement extends Base {
  type: 'arrow'
  from: number
  to: number
  label?: string
  dashed: boolean
}
export interface NoteElement extends Base {
  type: 'note'
  text: string
  near: number
}
export interface GroupElement extends Base {
  type: 'group'
  label: string
  members: number[]
}
export interface MarkElement extends Base {
  type: 'highlight' | 'underline'
  target: number
}
/** Elements never change once made. A change puts a new object in its place. */
export type BoardElement = Readonly<
  TitleElement | BoxElement | ArrowElement | NoteElement | GroupElement | MarkElement
>

export type PreparedAction = { cue?: string } & (
  | { type: 'draw'; element: BoardElement }
  | { type: 'erase'; uid: number }
)

export interface PreparedStep {
  say: string
  actions: PreparedAction[]
  skipped: string[]
}

export class BoardModel {
  readonly elements = new Map<number, BoardElement>()
  /**
   * The diagrams, one below the other, each with everything ever drawn in it.
   * Erased elements stay listed: their place is left empty, as on a real board.
   */
  sections: Map<number, BoardElement>[] = [new Map()]
  /** The numbers of the sections that start the answer to a follow-up question. */
  answers = new Set<number>()
  /** Ids as they will be once every prepared action has been carried out. */
  private ids = new Map<string, number>()
  private nextUid = 1

  /** A model to try steps on. They get the same uids there as they will here. */
  copy(): BoardModel {
    const copy = new BoardModel()
    for (const [uid, element] of this.elements) copy.elements.set(uid, element)
    copy.sections = this.sections.map((section) => new Map(section))
    copy.answers = new Set(this.answers)
    copy.ids = new Map(this.ids)
    copy.nextUid = this.nextUid
    return copy
  }

  /** Add a step's elements and resolve its ids. Actions that make no sense are skipped. */
  prepare(step: Step): PreparedStep {
    const actions: PreparedAction[] = []
    const skipped: string[] = []
    if (step.asked) {
      this.startSection()
      if (this.sections.length > 1) this.answers.add(this.sections.length - 1)
    }
    for (const action of step.draw) {
      const result = this.resolve(action)
      if (typeof result === 'string') {
        skipped.push(`${action.op}: ${result}`)
        continue
      }
      actions.push({ ...result, cue: action.cue })
      if (result.type === 'draw') {
        if (result.element.type === 'title') this.startSection()
        this.elements.set(result.element.uid, result.element)
        this.sections.at(-1)!.set(result.element.uid, result.element)
        if (result.element.id) this.ids.set(result.element.id, result.element.uid)
      } else {
        const gone = new Set(this.attachedTo(result.uid))
        for (const [id, uid] of this.ids) if (gone.has(uid)) this.ids.delete(id)
      }
    }
    return { say: step.say, actions, skipped }
  }

  /** An element and everything that cannot stay on the board without it. */
  attachedTo(uid: number): number[] {
    const gone = new Set([uid])
    for (let before = -1; before !== gone.size; ) {
      before = gone.size
      for (const element of this.elements.values()) {
        if (
          (element.type === 'arrow' && (gone.has(element.from) || gone.has(element.to))) ||
          (element.type === 'note' && gone.has(element.near)) ||
          (element.type === 'group' && element.members.every((m) => gone.has(m))) ||
          ((element.type === 'highlight' || element.type === 'underline') && gone.has(element.target))
        ) {
          gone.add(element.uid)
        }
      }
    }
    return [...gone]
  }

  remove(uids: number[]): void {
    for (const uid of uids) this.elements.delete(uid)
    for (const element of this.elements.values()) {
      if (element.type === 'group') {
        const members = element.members.filter((member) => this.elements.has(member))
        if (members.length < element.members.length) {
          this.elements.set(element.uid, { ...element, members })
        }
      }
    }
  }

  clear(): void {
    this.elements.clear()
    this.ids.clear()
    this.sections = [new Map()]
    this.answers.clear()
  }

  /** Begin a diagram. The ids of the last one can be used again. */
  private startSection(): void {
    this.ids.clear()
    if (this.sections.at(-1)!.size > 0) this.sections.push(new Map())
  }

  parentOf(uid: number): GroupElement | undefined {
    for (const element of this.elements.values()) {
      if (element.type === 'group' && element.members.includes(uid)) return element
    }
  }

  private resolve(action: Action): PreparedAction | string {
    const find = (id: string) => this.elements.get(this.ids.get(id) ?? -1)
    const uid = this.nextUid++
    if ('id' in action && action.id && this.ids.has(action.id)) {
      return `"${action.id}" is already on the board`
    }

    switch (action.op) {
      case 'diagram':
        return { type: 'draw', element: { uid, type: 'title', text: action.title } }
      case 'box': {
        const { id, label, kind = 'service' } = action
        return { type: 'draw', element: { uid, type: 'box', id, label, kind } }
      }
      case 'arrow': {
        const from = find(action.from)
        const to = find(action.to)
        if (!from) return `unknown id "${action.from}"`
        if (!to) return `unknown id "${action.to}"`
        if (from === to) return 'both ends are the same element'
        for (const [end, other] of [[from, to], [to, from]]) {
          if (end.type !== 'box' && end.type !== 'group') return 'must join boxes or groups'
          if (this.contains(end, other.uid)) return 'one end is inside the other'
        }
        return {
          type: 'draw',
          element: {
            uid,
            type: 'arrow',
            id: action.id,
            from: from.uid,
            to: to.uid,
            label: action.label,
            dashed: action.style === 'dashed',
          },
        }
      }
      case 'note': {
        const near = find(action.near)
        if (!near) return `unknown id "${action.near}"`
        // A note on an arrow belongs with the box the arrow leads to
        const host = near.type === 'arrow' ? near.to : near.uid
        return { type: 'draw', element: { uid, type: 'note', text: action.text, near: host } }
      }
      case 'group': {
        const members = new Set<number>()
        for (const id of action.members) {
          const member = find(id)
          if (!member) return `unknown id "${id}"`
          if (member.type !== 'box' && member.type !== 'group') return `"${id}" cannot be grouped`
          if (this.parentOf(member.uid)) return `"${id}" is already in a group`
          members.add(member.uid)
        }
        return {
          type: 'draw',
          element: { uid, type: 'group', id: action.id, label: action.label, members: [...members] },
        }
      }
      case 'highlight':
      case 'underline': {
        const target = find(action.target)
        if (!target) return `unknown id "${action.target}"`
        return { type: 'draw', element: { uid, type: action.op, target: target.uid } }
      }
      case 'erase': {
        const target = find(action.target)
        return target ? { type: 'erase', uid: target.uid } : `unknown id "${action.target}"`
      }
    }
  }

  private contains(group: BoardElement, uid: number): boolean {
    return (
      group.type === 'group' &&
      group.members.some((m) => m === uid || this.contains(this.elements.get(m)!, uid))
    )
  }
}
