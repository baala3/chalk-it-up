/** Places elements with elkjs. The model never gives coordinates. */

import ELK, { type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk.bundled.js'

import { type Point, type Rect, union } from './geometry'
import { type Handwriting, write } from './handwriting'
import type { BoardElement, BoxElement, GroupElement } from './model'

const TITLE_SIZE = 34
/** Room under a title for its line, and for a circle round a box. */
const TITLE_GAP = 52
const LABEL_SIZE = 28
const NOTE_SIZE = 21
const ARROW_LABEL_SIZE = 20
const GROUP_LABEL_SIZE = 23
/** Room for a highlight to pass between a box and its notes. */
const NOTE_TOP = 24
const NOTE_SIDE = 32
const NOTE_GAP = 10
export const CYLINDER_CAP = 13
export const STACK_OFFSET = 7

export interface Placed {
  rect: Rect
  /** Where the element's writing goes, if it has any. */
  text?: Rect
  /** Arrows only: the route from one box edge to the other. */
  route?: Point[]
}
export type Layout = Map<number, Placed>

const writing = new WeakMap<BoardElement, Handwriting>()

/** An element's handwriting. Cached, so a letter looks the same each time it is drawn. */
export function textOf(element: BoardElement): Handwriting | undefined {
  const cached = writing.get(element)
  if (cached) return cached
  const options = { seed: element.uid }
  let text: Handwriting | undefined
  if (element.type === 'title') {
    text = write(element.text, { ...options, size: TITLE_SIZE, maxWidth: 800 })
  } else if (element.type === 'box') {
    text = write(element.label, { ...options, size: LABEL_SIZE, maxWidth: 200, centred: true })
  } else if (element.type === 'note') {
    text = write(element.text, { ...options, size: NOTE_SIZE, maxWidth: 240, bullet: true })
  } else if (element.type === 'group') {
    text = write(element.label, { ...options, size: GROUP_LABEL_SIZE, maxWidth: 400 })
  } else if (element.type === 'arrow' && element.label) {
    text = write(element.label, { ...options, size: ARROW_LABEL_SIZE, maxWidth: 150, centred: true })
  }
  if (text) writing.set(element, text)
  return text
}

function boxSize(box: BoxElement): { width: number; height: number; textTop: number } {
  const text = textOf(box)!
  const width = Math.max(130, text.width + 48)
  const height = Math.max(72, text.height + 40)
  if (box.kind === 'db') {
    const total = height + CYLINDER_CAP * 2
    return { width, height: total, textTop: CYLINDER_CAP * 2 + (height - CYLINDER_CAP - text.height) / 2 }
  }
  if (box.kind === 'queue') {
    const extra = STACK_OFFSET * 2
    return { width: width + extra, height: height + extra, textTop: extra + (height - text.height) / 2 }
  }
  return { width, height, textTop: (height - text.height) / 2 }
}

const port = (id: string, side: 'EAST' | 'WEST') => ({
  id,
  width: 0,
  height: 0,
  layoutOptions: { 'elk.port.side': side },
})

const elk = new ELK()

// Groups do not inherit these, so every group is given them too
const SPACING = {
  'elk.spacing.nodeNode': '56',
  'elk.spacing.edgeNode': '30',
  'elk.spacing.edgeEdge': '24',
  'elk.spacing.edgeLabel': '7',
  'elk.layered.spacing.nodeNodeBetweenLayers': '84',
  'elk.layered.spacing.edgeNodeBetweenLayers': '34',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '24',
}

const ROOT_OPTIONS = {
  ...SPACING,
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.json.edgeCoords': 'ROOT',
  // Keep what is already drawn in the order it was drawn, so reflows stay small
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.componentComponent': '70',
}

/**
 * Left alone, elk attaches arrows anywhere down a node's side, which includes the
 * notes under a box. So the first pass only decides the order of the arrows on
 * each side, and the second has them spread evenly down the box itself.
 */
async function layOutTwice(graph: ElkNode, boxHeight: (uid: number) => number): Promise<ElkNode> {
  const draft = await elk.layout(structuredClone(graph))
  const drafted = new Map<string, ElkNode>()
  const visit = (node: ElkNode) => {
    drafted.set(node.id, node)
    node.children?.forEach(visit)
  }
  visit(draft)

  const pin = (node: ElkNode) => {
    node.children?.forEach(pin)
    if (!node.ports?.length) return
    const height = boxHeight(Number(node.id))
    const order = new Map(drafted.get(node.id)!.ports!.map((p) => [p.id, p.y!]))
    for (const side of ['EAST', 'WEST']) {
      const ports = node.ports
        .filter((p) => p.layoutOptions!['elk.port.side'] === side)
        .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      ports.forEach((p, i) => {
        p.x = side === 'EAST' ? node.width! : 0
        p.y = (height * (i + 1)) / (ports.length + 1)
      })
    }
    node.layoutOptions = { 'elk.portConstraints': 'FIXED_POS' }
  }
  pin(graph)
  return elk.layout(graph)
}

/**
 * Only the points where a route turns. Elk adds others where an arrow enters or
 * leaves a group, and those can be a fraction of a pixel out of line.
 */
function corners(route: Point[]): Point[] {
  return route.filter((point, i) => {
    const [before, after] = [route[i - 1], route[i + 1]]
    if (!before || !after) return true
    const straight = [0, 1].some(
      (axis) =>
        Math.abs(before[axis] - point[axis]) < 1 && Math.abs(after[axis] - point[axis]) < 1,
    )
    return !straight
  })
}

const KINK = 14

/**
 * Slide an arrow's end along its box to remove a step too small to look
 * deliberate, unless that would bring it up against something in `avoid`.
 */
function withoutKink(route: Point[], box: Rect, avoid: Rect[]): Point[] {
  if (route.length < 4) return route
  const [start, , after, ...rest] = route
  const step = Math.abs(after[1] - start[1])
  const onBox = after[1] > box.y + 10 && after[1] < box.y + box.height - 10
  if (step >= KINK || !onBox) return route
  const [left, right] = [Math.min(start[0], after[0]), Math.max(start[0], after[0])]
  const clear = avoid.every(
    (r) => r.x > right || r.x + r.width < left || r.y > after[1] + 5 || r.y + r.height < after[1] - 5,
  )
  return clear ? [[start[0], after[1]], ...rest] : route
}

/** Places one diagram, with its top left corner at the origin. */
export async function layOut(elements: BoardElement[]): Promise<Layout> {
  const byUid = new Map(elements.map((e) => [e.uid, e]))
  const notes = new Map<number, number[]>()
  for (const e of elements) {
    if (e.type === 'note') notes.set(e.near, [...(notes.get(e.near) ?? []), e.uid])
  }
  const arrows = elements.filter((e) => e.type === 'arrow')
  const grouped = new Set(elements.flatMap((e) => (e.type === 'group' ? e.members : [])))

  /**
   * A box's notes are a list of points. It goes beside the box, as on a lecture
   * board, unless arrows leave from that side; then it goes underneath.
   */
  const pointsOf = (box: BoxElement) => {
    const size = boxSize(box)
    const points = (notes.get(box.uid) ?? []).map((uid) => ({ uid, text: textOf(byUid.get(uid)!)! }))
    const width = Math.max(0, ...points.map(({ text }) => text.width))
    const height = points.reduce((sum, { text }, i) => sum + (i ? NOTE_GAP : 0) + text.height, 0)
    if (points.length === 0) return { points, x: 0, y: 0, node: size, boxX: 0 }
    if (!arrows.some((a) => a.from === box.uid)) {
      const x = size.width + NOTE_SIDE
      const y = Math.max(0, (size.height - height) / 2)
      return { points, x, y, node: { width: x + width, height: Math.max(size.height, height) }, boxX: 0 }
    }
    const node = { width: Math.max(size.width, width), height: size.height + NOTE_TOP + height }
    return { points, x: (node.width - width) / 2, y: size.height + NOTE_TOP, node, boxX: (node.width - size.width) / 2 }
  }

  // A box and its notes are one node, so nothing can be placed between them
  const boxNode = (box: BoxElement): ElkNode => {
    const { width, height } = pointsOf(box).node
    return {
      id: `${box.uid}`,
      width,
      height,
      ports: arrows.flatMap((a) => [
        ...(a.from === box.uid ? [port(`${a.uid}:out`, 'EAST')] : []),
        ...(a.to === box.uid ? [port(`${a.uid}:in`, 'WEST')] : []),
      ]),
      layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' },
    }
  }
  const groupNode = (group: GroupElement): ElkNode => {
    const label = textOf(group)!
    return {
      id: `${group.uid}`,
      children: [
        ...group.members.map((uid) => node(byUid.get(uid)!)),
        ...(notes.get(group.uid) ?? []).map((uid) => {
          const { width, height } = textOf(byUid.get(uid)!)!
          return { id: `${uid}`, width, height }
        }),
      ],
      layoutOptions: {
        ...SPACING,
        'elk.padding': `[top=${label.height + 42},left=28,bottom=28,right=28]`,
        'elk.nodeSize.constraints': 'MINIMUM_SIZE',
        'elk.nodeSize.minimum': `(${label.width + 48},0)`,
      },
    }
  }
  const node = (e: BoardElement): ElkNode =>
    e.type === 'group' ? groupNode(e) : boxNode(e as BoxElement)

  const graph = await layOutTwice({
    id: 'root',
    layoutOptions: ROOT_OPTIONS,
    children: elements
      .filter((e) => (e.type === 'box' || e.type === 'group') && !grouped.has(e.uid))
      .map(node),
    edges: arrows.map((a): ElkExtendedEdge => {
      const text = textOf(a)
      const end = (uid: number, side: string) =>
        byUid.get(uid)!.type === 'box' ? `${a.uid}:${side}` : `${uid}`
      return {
        id: `${a.uid}`,
        sources: [end(a.from, 'out')],
        targets: [end(a.to, 'in')],
        labels: text ? [{ text: a.label, width: text.width, height: text.height }] : [],
      }
    }),
  }, (uid) => boxSize(byUid.get(uid) as BoxElement).height)

  const layout: Layout = new Map()
  const place = (parent: ElkNode, dx: number, dy: number) => {
    for (const child of parent.children ?? []) {
      const x = dx + child.x!
      const y = dy + child.y!
      const uid = Number(child.id)
      const element = byUid.get(uid)!
      const text = textOf(element)!
      if (element.type === 'group') {
        layout.set(uid, {
          rect: { x, y, width: child.width!, height: child.height! },
          text: { x: x + 20, y: y + 16, width: text.width, height: text.height },
        })
        place(child, x, y)
      } else if (element.type === 'note') {
        const rect = { x, y, width: text.width, height: text.height }
        layout.set(uid, { rect, text: rect })
      } else {
        const size = boxSize(element as BoxElement)
        const list = pointsOf(element as BoxElement)
        const left = x + list.boxX
        const stack = (element as BoxElement).kind === 'queue' ? STACK_OFFSET * 2 : 0
        layout.set(uid, {
          rect: { x: left, y, width: size.width, height: size.height },
          text: {
            x: left + (size.width - stack - text.width) / 2,
            y: y + size.textTop,
            width: text.width,
            height: text.height,
          },
        })
        let top = y + list.y
        for (const { uid: note, text: { width, height } } of list.points) {
          const rect = { x: x + list.x, y: top, width, height }
          layout.set(note, { rect, text: rect })
          top += NOTE_GAP + height
        }
      }
    }
  }
  place(graph, 0, 0)

  const edges = graph.edges ?? []
  const labels = edges.flatMap((e) =>
    (e.labels ?? []).map((l) => ({ x: l.x!, y: l.y!, width: l.width!, height: l.height! })),
  )
  const ends = edges.flatMap((e) =>
    [e.sections![0].startPoint, e.sections![0].endPoint].map((p) => ({
      edge: e,
      rect: { x: p.x - 1, y: p.y - 1, width: 2, height: 2 },
    })),
  )
  for (const edge of edges) {
    const uid = Number(edge.id)
    const arrow = arrows.find((a) => a.uid === uid)!
    const section = edge.sections![0]
    let route = corners(
      [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => [p.x, p.y]),
    )
    // Notes can make a node wider than its box, so run the arrow on to the box
    const from = layout.get(arrow.from)!.rect
    const to = layout.get(arrow.to)!.rect
    if (byUid.get(arrow.from)!.type === 'box') route[0][0] = from.x + from.width
    if (byUid.get(arrow.to)!.type === 'box') route[route.length - 1][0] = to.x
    const avoid = [...labels, ...ends.filter((e) => e.edge !== edge).map((e) => e.rect)]
    if (byUid.get(arrow.from)!.type === 'box') route = withoutKink(route, from, avoid)
    if (byUid.get(arrow.to)!.type === 'box') {
      route = withoutKink(route.toReversed(), to, avoid).toReversed()
    }
    const label = edge.labels?.[0]
    const text = label && { x: label.x!, y: label.y!, width: label.width!, height: label.height! }
    const xs = route.map((p) => p[0])
    const ys = route.map((p) => p[1])
    const line = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    }
    layout.set(uid, { rect: text ? union([line, text]) : line, text, route })
  }

  for (const e of elements) {
    if (e.type === 'highlight' || e.type === 'underline') {
      const target = layout.get(e.target)!
      // Marks on an arrow go on its label, which is where it can be pointed at
      layout.set(e.uid, byUid.get(e.target)!.type === 'arrow' ? { ...target, rect: target.text ?? target.rect } : { ...target })
    }
  }

  const title = elements.find((e) => e.type === 'title')
  const heading = title && textOf(title)!
  const { x, y } = boundsOf(layout)
  shift(layout, -x, (heading ? heading.height + TITLE_GAP : 0) - y)
  if (heading) {
    const rect = { x: 0, y: 0, width: heading.width, height: heading.height }
    layout.set(title.uid, { rect, text: rect })
  }
  return layout
}

export function boundsOf(layout: Layout): Rect {
  return layout.size > 0 ? union([...layout.values()].map((p) => p.rect)) : { x: 0, y: 0, width: 0, height: 0 }
}

export function shift(layout: Layout, dx: number, dy: number): void {
  const move = (r: Rect): Rect => ({ ...r, x: r.x + dx, y: r.y + dy })
  for (const [uid, { rect, text, route }] of layout) {
    layout.set(uid, {
      rect: move(rect),
      text: text && move(text),
      route: route?.map(([x, y]): Point => [x + dx, y + dy]),
    })
  }
}
