/** Runs the pen: owns what is visible and moves it forward each frame. */

import { BUBBLE, onOutline, PEN_SIZE, shareRound } from './bubble'
import { ease, inflate, lerp, lerpRect, type Point, type Rect, resample, union } from './geometry'
import { boundsOf, layOut, type Layout, type Placed, shift } from './layout'
import { BoardModel, type BoardElement, type PreparedAction, type PreparedStep } from './model'
import { Motion } from './pace'
import { APPROACH } from './schedule'
import type { Step } from './script'
import { Seal } from './seal'
import { colourOf, type Part, partsOf } from './shapes'

const REFLOW = 0.9
const FADE = 0.6
const CAMERA_LAG = 0.4
/** The board counts as still once the view is this close to where it is going. */
const CAMERA_CLOSE = 20
/** Too little to see, so the view can stop there. */
const CAMERA_THERE = 0.2
/** A scroll of the student's is over after this long without movement. */
const SCROLL_OVER = 0.3
/** Scrolling back to within this distance of the pen's work follows it again. */
const CLOSE_TO_WORK = 40
/** After a stop, the stroke under way must be finished within this long. */
const STOP_WITHIN = 0.2
/** With nothing to draw for this long, the pen goes to rest beside the diagram. */
const REST_AFTER = 1.2
const GO_TO_REST = 0.8
/** Where the pen rests, measured from the bottom right corner of the view. */
const REST = { x: 78, y: 24 }
const SMALLEST_VIEW = { width: 1000, height: 620 }
const MARGIN = 50
/** Between one diagram and the next. */
const SECTION_GAP = 100
/** The same, where a line divides them. */
const DIVIDED_GAP = 170
/** Room on the right of the diagram for the pen at rest. */
const PEN_ROOM = 60
/** A wait shorter than this needs no notice. */
const SHORT_WAIT = 0.4
/** Seconds for the pen to get to the bubble. */
const FLY = 0.65
/** Seconds for the bubble, or the mark under a lesson, to come or go. */
const APPEAR = 0.25
/** The colour of the bubble's outline. */
const WAITING_COLOUR = '#1d64c8'
/** Seconds for the pen to get to where it marks the lesson as over. */
const SIGN_APPROACH = 0.6
const PEN_COLOUR = '#1e2a4a'

export interface Drawing {
  uid: number
  colour: string
  parts: Part[]
  /** Ink on the board so far, in units of stroke length. */
  inked: number
  total: number
  motion: Motion
  opacity: number
}

/** Something on the board that the student can ask about. */
export interface Target {
  uid: number
  name: string
  /** The title of its diagram. */
  diagram: string
  rect: Rect
}

interface Job {
  action: PreparedAction
  duration: number
  elapsed: number
  /** Seconds the pen is given to get there, and how many have gone. */
  approach: number
  approached: number
  done: (finished: boolean) => void
}

const START: Rect = { x: -MARGIN, y: -MARGIN, ...SMALLEST_VIEW }

/** On the way to 1 or back to 0. */
const towards = (value: number, up: boolean, by: number) => Math.min(1, Math.max(0, value + (up ? by : -by)))

const restIn = ({ x, y, width, height }: Rect): Point => [x + width - REST.x, y + height - REST.y]

function between(a: Placed, b: Placed, t: number): Placed {
  if (t >= 1) return b
  const both = <T,>(x: T | undefined, y: T | undefined, mix: (x: T, y: T) => T) => (x && y ? mix(x, y) : y)
  return {
    rect: lerpRect(a.rect, b.rect, t),
    text: both(a.text, b.text, (x, y) => lerpRect(x, y, t)),
    route: both(a.route, b.route, (x, y) => {
      const [p, q] = [resample(x, 24), resample(y, 24)]
      return p.map(([px, py], i): Point => [lerp(px, q[i][0], t), lerp(py, q[i][1], t)])
    }),
  }
}

export class Engine {
  model = new BoardModel()
  readonly drawings = new Map<number, Drawing>()
  /** The part of the board in view. */
  camera: Rect = START
  /** Whether the view keeps up with the pen. It stops when the student scrolls away. */
  following = true
  /** Tip of the pen. */
  pen: Point = restIn(this.camera)
  /** Ink in the pen: the colour of what it is drawing, or drew last. */
  penColour = PEN_COLOUR
  /** How far the pen is turned over, from 0 to 1, to rub out with its other end. */
  penTurn = 0
  /** The mark under a lesson that is over. Not part of any diagram. */
  seal: Seal | null = null
  /** Whether the student is waiting for something, so that the pen goes round the bubble. */
  waiting = false
  /** Whether the student would rather not see things move, so that the pen stays where it is. */
  calm = false
  /** How much the bubble shows, from 0 to 1. */
  bubble = 0
  /** How many times the pen has been round the bubble. */
  round = 0
  /** How much the pen has left the board for the bubble, from 0 to 1. */
  aloft = 0
  /** Width of the window's board, in pixels. */
  pixels = SMALLEST_VIEW.width

  private from: Layout = new Map()
  private to: Layout = new Map()
  private moved = 1
  /** Seconds since the student last scrolled. */
  private sinceScroll = Infinity
  /** Where the camera is going. */
  private view: Rect = START
  /** Height of the view for each unit of width. */
  private aspect = SMALLEST_VIEW.height / SMALLEST_VIEW.width
  /** The space each diagram takes up. */
  private bounds: Rect[] = []
  /** What the current step draws. */
  private focus: Rect | null = null
  private queue: Job[] = []
  private paused = false
  /** Ink level to reach before a pause takes hold: the end of the current stroke. */
  private stopAt: number | null = null
  /** Where the pen last set off from without drawing. */
  private leftFrom: Point = this.pen
  /** How fast it was going then, and is now, in units a second. */
  private leftWith: Point = [0, 0]
  private speed: Point = [0, 0]
  /** Seconds the student has been waiting. */
  private waited = 0
  private sealLeaves = false
  /** Seconds since the pen last had something to do. */
  private idle = Infinity
  private epoch = 0

  /**
   * Resolve and lay out a step, making room for it. Nothing new is visible yet.
   * Room is also left for the steps known to come `later`, so that what is
   * drawn now can stay where it is.
   */
  async prepare(step: Step, later: Step[] = []): Promise<PreparedStep> {
    let first = this.model.sections.length - 1
    const { size } = this.model.sections[first]
    const prepared = this.model.prepare(step)
    // A diagram that is finished stays exactly as it is
    if (this.model.sections.length - 1 > first && this.model.sections[first].size === size) first++
    const drawn = prepared.actions.flatMap((a) => (a.type === 'draw' ? [a.element.uid] : []))
    if (drawn.length === 0) return prepared

    const ahead = this.model.copy()
    for (const next of later) ahead.prepare(next)
    const { epoch } = this
    const sections = ahead.sections.slice(first, this.model.sections.length)
    const layouts = await Promise.all(sections.map((section) => layOut([...section.values()])))
    if (epoch === this.epoch) this.arrange(first, layouts, drawn)
    return prepared
  }

  /** Show the board as it is after the steps `done`, without drawing them one by one. */
  async jump(done: Step[], later: Step[]): Promise<void> {
    const epoch = ++this.epoch
    const model = new BoardModel()
    let drawn: number[] = []
    for (const step of done) {
      const { actions } = model.prepare(step)
      for (const action of actions) if (action.type === 'erase') model.remove(model.attachedTo(action.uid))
      const uids = actions.flatMap((a) => (a.type === 'draw' ? [a.element.uid] : []))
      if (uids.length > 0) drawn = uids
    }
    const ahead = model.copy()
    for (const next of later) ahead.prepare(next)
    const sections = ahead.sections.slice(0, model.sections.length)
    const layouts = await Promise.all(sections.map((section) => layOut([...section.values()])))
    // The old board stays up until the new one is ready, so it does not flash
    if (epoch !== this.epoch) return
    this.clear()
    this.model = model
    if (drawn.length === 0) return
    this.arrange(0, layouts, drawn)
    for (const element of model.elements.values()) {
      const drawing = this.drawingOf(element)
      drawing.inked = drawing.total
    }
  }

  /** Seconds an action takes at an easy pace. */
  naturalDuration(action: PreparedAction): number {
    if (action.type === 'erase') return FADE
    const placed = this.to.get(action.element.uid)
    if (!placed) return 0
    return new Motion(partsOf(action.element, placed)).duration
  }

  /**
   * Queue an action, with time for the pen to get there first.
   * Resolves true once it is on the board, false if the board was cleared.
   */
  perform(action: PreparedAction, duration = this.naturalDuration(action), approach = 0): Promise<boolean> {
    return new Promise((done) => this.queue.push({ action, duration, elapsed: 0, approach, approached: 0, done }))
  }

  /** Seconds until the board is still: drawings have made room, and the view has arrived. */
  get settling(): number {
    const away = Math.max(
      this.following ? Math.abs(this.view.y - this.camera.y) : 0,
      Math.abs(this.view.width - this.camera.width),
    )
    return Math.max((1 - this.moved) * REFLOW, CAMERA_LAG * Math.log(Math.max(1, away / CAMERA_CLOSE)))
  }

  /** The whole board, for scrolling. As wide as the view, and at least as tall. */
  get sheet(): Rect {
    const { x, width } = this.camera
    const last = this.bounds.at(-1)
    const bottom = Math.max(
      last ? last.y + last.height + MARGIN : 0,
      this.seal ? this.seal.rect.y + this.seal.rect.height + MARGIN : 0,
      this.view.y + this.view.height,
      this.following ? this.camera.y + this.camera.height : 0,
    )
    return { x, y: START.y, width, height: bottom - START.y }
  }

  /** Each diagram as it looks now, with the space it takes up. */
  get diagrams(): { drawings: Drawing[]; bounds: Rect }[] {
    return this.model.sections.flatMap((section) => {
      const drawings = [...section.keys()].flatMap((uid) => this.drawings.get(uid) ?? [])
      if (drawings.length === 0) return []
      return [{ drawings, bounds: union(drawings.map(({ uid }) => this.to.get(uid)!.rect)) }]
    })
  }

  /** Heights of the lines between a lesson and the answers to follow-up questions. */
  get dividers(): number[] {
    return [...this.model.answers].flatMap((section) => {
      const above = this.bounds[section - 1]
      return above && this.bounds[section] ? [above.y + above.height + DIVIDED_GAP / 2] : []
    })
  }

  /** Everything the student can point at. */
  get targets(): Target[] {
    return this.model.sections.flatMap((section) => {
      const title = [...section.values()].find((e) => e.type === 'title')
      return [...section.keys()].flatMap((uid) => {
        const element = this.model.elements.get(uid)
        const placed = this.to.get(uid)
        if (!element || !placed || !this.drawings.get(uid)?.inked) return []
        const about = { uid, diagram: title?.text ?? '' }
        if (element.type === 'title' || element.type === 'note') return [{ ...about, name: element.text, rect: placed.rect }]
        if (element.type === 'box') return [{ ...about, name: element.label, rect: placed.rect }]
        // A group's middle is full of boxes, so only its name can be picked
        if (element.type === 'group') return [{ ...about, name: element.label, rect: placed.text! }]
        return []
      })
    })
  }

  /** Mark the lesson as over, below the last diagram. */
  sign(): void {
    const diagram = this.bounds.at(-1)
    if (!diagram) return
    this.seal = new Seal(diagram, this.pen, SIGN_APPROACH)
    this.sealLeaves = false
    this.focus = this.seal.rect
    this.aim()
  }

  /** Put the rest of a step on the board at once, and give up the room kept for later ones. */
  finish(rest: PreparedAction[]): void {
    this.resume()
    this.sealLeaves = true
    for (const job of this.queue) [job.approached, job.elapsed] = [job.approach, job.duration]
    for (const action of rest) void this.perform(action, 0)
    this.work(0)
    const section = [...this.model.sections.at(-1)!.keys()].filter((uid) => this.drawings.has(uid))
    if (section.length > 0) {
      this.bounds[this.model.sections.length - 1] = union(section.map((uid) => this.to.get(uid)!.rect))
    }
    this.follow()
  }

  /** Fit the view to the window. */
  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return
    this.aspect = height / width
    this.pixels = width
    this.aim()
    if (this.drawings.size === 0) this.cutTo(this.view)
    // At rest, it stays in its corner
    if (this.idle >= REST_AFTER + GO_TO_REST) this.pen = restIn(this.camera)
  }

  /** The student scrolled the top of the view to `y`. */
  scrollTo(y: number): void {
    const [was, is] = [this.camera.y, y].map((top) => Math.abs(top - this.view.y))
    this.following = !this.following && is < was && is < CLOSE_TO_WORK
    this.camera = { ...this.camera, y }
    this.sinceScroll = 0
  }

  /** Go back to where the pen is working. */
  follow(): void {
    this.following = true
  }

  /** Pixels for each unit of the board. */
  get scale(): number {
    return this.pixels / this.camera.width
  }

  get busy(): boolean {
    return this.queue.length > 0
  }

  /** Stop the pen at the end of the stroke it is on. */
  pause(): void {
    if (this.paused) return
    this.paused = true
    const action = this.queue[0]?.action
    const drawing = action?.type === 'draw' ? this.drawings.get(action.element.uid) : undefined
    if (!drawing || drawing.inked === 0) return
    this.stopAt = drawing.motion.strokeEnd(drawing.inked)
  }

  resume(): void {
    if (this.paused && this.queue.length > 0) {
      // The pen may have gone to rest, so it has to come back
      this.queue[0].approach = APPROACH
      this.queue[0].approached = 0
    }
    this.paused = false
    this.stopAt = null
  }

  clear(): void {
    this.epoch++
    for (const job of this.queue) job.done(false)
    this.queue = []
    this.model.clear()
    this.drawings.clear()
    this.from = this.to = new Map()
    this.moved = 1
    this.penColour = PEN_COLOUR
    this.bounds = []
    this.focus = null
    this.seal = null
    this.following = true
    this.view = START
    this.aim()
    this.cutTo(this.view)
    this.idle = REST_AFTER
    this.setOff()
    this.resume()
  }

  /** Move everything on by `dt` seconds. */
  tick(dt: number): void {
    if (this.moved < 1) {
      this.moved = Math.min(1, this.moved + dt / REFLOW)
      for (const uid of this.drawings.keys()) this.place(uid)
    }
    this.moveCamera(dt)

    this.fadeSeal(dt)

    const { pen } = this
    const working = this.paused ? this.finishStroke(dt) : this.work(dt) || this.signing(dt)
    const visiting = this.visit(dt, !working)
    if (working || visiting) this.idle = 0
    else this.rest(dt)
    if (dt > 0) this.speed = [(this.pen[0] - pen[0]) / dt, (this.pen[1] - pen[1]) / dt]
  }

  private moveCamera(dt: number): void {
    this.sinceScroll += dt
    // A change of size in the middle of a scroll would cut it short
    if (!this.following && this.sinceScroll < SCROLL_OVER) return
    const goal = this.following ? this.view : { ...this.view, y: this.camera.y }
    const away = Math.max(Math.abs(goal.y - this.camera.y), Math.abs(goal.width - this.camera.width))
    const { x, y, width } =
      away < CAMERA_THERE ? goal : lerpRect(this.camera, goal, 1 - Math.exp(-dt / CAMERA_LAG))
    this.camera = { x, y, width, height: width * this.aspect }
  }

  /** Fly the pen up to the bubble and round it, for as long as the student waits. True while it is there. */
  private visit(dt: number, free: boolean): boolean {
    const before = this.waited
    this.waited = this.waiting && free ? before + dt : 0
    const since = this.waited - SHORT_WAIT
    const shown = since > 0
    this.bubble = towards(this.bubble, shown, dt / APPEAR)
    const there = shown && !this.calm
    this.aloft = towards(this.aloft, there, dt / FLY)
    if (this.bubble === 0) this.round = 0
    if (!there) {
      // Straight back down, as it has nothing to look at here
      if (before > SHORT_WAIT && free && !this.calm) {
        this.idle = REST_AFTER
        this.setOff()
      }
      return false
    }
    if (before <= SHORT_WAIT) {
      this.round = 0
      this.setOff()
    }
    this.penColour = WAITING_COLOUR
    this.turnBack(dt / FLY)
    if (since >= FLY) this.round = shareRound(since - FLY)
    const [x, y] = onOutline(this.round)
    const spot: Point = [
      this.camera.x + ((this.pixels - BUBBLE.width) / 2 + x) / this.scale,
      this.camera.y + (BUBBLE.top + y) / this.scale,
    ]
    if (since < FLY) this.glide(spot, since / FLY, FLY)
    else this.pen = spot
    return true
  }

  /** The size of the pen, in pixels for each of its own units. */
  get penSize(): number {
    return lerp(this.scale, PEN_SIZE, ease(this.aloft))
  }

  /** Seconds the pen needs to get to its next work. */
  get reach(): number {
    return this.aloft > 0 ? FLY : APPROACH
  }

  private fadeSeal(dt: number): void {
    if (!this.seal || !this.sealLeaves) return
    let left = 0
    for (const drawing of this.seal.drawings) left = drawing.opacity = towards(drawing.opacity, false, dt / APPEAR)
    if (left === 0) this.seal = null
  }

  /** Leave the pen where it stopped for a moment, then take it aside. */
  private rest(dt: number): void {
    if (this.idle < REST_AFTER) this.setOff()
    this.idle += dt
    if (this.idle < REST_AFTER) return
    this.glide(restIn(this.camera), (this.idle - REST_AFTER) / GO_TO_REST, GO_TO_REST)
    this.turnBack(dt / GO_TO_REST)
  }

  private turnBack(by: number): void {
    this.penTurn = Math.max(0, this.penTurn - by)
  }

  /** True if the pen was marking the lesson as over. */
  private signing(dt: number): boolean {
    if (this.sealLeaves || !this.seal?.advance(dt)) return false
    this.pen = this.seal.pen
    this.penTurn = this.seal.turn
    this.penColour = this.seal.colour
    return true
  }

  private setOff(): void {
    this.leftFrom = this.pen
    this.leftWith = this.speed
  }

  /** Part of the way to a place, in `seconds` altogether. It keeps its speed at first, and so never turns sharply. */
  private glide(to: Point, progress: number, seconds: number): void {
    const t = Math.min(1, progress)
    const carried = t * (1 - t) ** 2 * seconds
    const at = (axis: 0 | 1) => lerp(this.leftFrom[axis], to[axis], ease(t)) + this.leftWith[axis] * carried
    this.pen = [at(0), at(1)]
  }

  /** True if the pen was drawing, or on its way to draw. */
  private work(dt: number): boolean {
    let left = dt
    let penUsed = false
    while (this.queue.length > 0) {
      const job = this.queue[0]
      if (job.action.type === 'draw') {
        penUsed = true
        this.turnBack(dt / APPROACH)
        this.penColour = colourOf(job.action.element)
      }
      if (job.approached < job.approach) {
        if (job.approached === 0) this.setOff()
        const spent = Math.min(left, job.approach - job.approached)
        job.approached += spent
        left -= spent
        if (job.action.type === 'draw') this.approach(job.action.element, job.approached / job.approach, job.approach)
        if (left <= 0) return penUsed
      }
      const spent = Math.min(left, job.duration - job.elapsed)
      job.elapsed += spent
      left -= spent
      const progress = job.duration > 0 ? job.elapsed / job.duration : 1
      const finished = progress >= 1 - 1e-9
      if (job.action.type === 'draw') this.ink(job.action.element, finished ? 1 : progress)
      else this.fade(job.action.uid, finished ? 1 : progress)
      if (!finished) return penUsed
      this.queue.shift()
      job.done(true)
    }
    return penUsed
  }

  private approach(element: BoardElement, progress: number, seconds: number): void {
    const { motion, inked } = this.drawingOf(element)
    this.glide(motion.penAt(motion.timeAt(inked)) ?? this.pen, progress, seconds)
  }

  private ink(element: BoardElement, progress: number): void {
    const drawing = this.drawingOf(element)
    // Never go backwards: a pause may have inked ahead of the clock
    const { motion } = drawing
    const time = motion.duration * progress
    drawing.inked = progress === 1 ? drawing.total : Math.max(drawing.inked, motion.inkAt(time))
    this.pen = motion.penAt(time) ?? this.pen
  }

  private finishStroke(dt: number): boolean {
    const job = this.queue[0]
    if (this.stopAt === null || job?.action.type !== 'draw') return false
    const drawing = this.drawings.get(job.action.element.uid)!
    const speed = Math.max(drawing.total / job.duration, this.stopAt / STOP_WITHIN)
    drawing.inked = Math.min(this.stopAt, drawing.inked + speed * dt)
    const time = drawing.motion.timeAt(drawing.inked)
    job.elapsed = job.duration * Math.min(1, time / drawing.motion.duration)
    this.pen = drawing.motion.penAt(time) ?? this.pen
    if (drawing.inked >= this.stopAt) this.stopAt = null
    return true
  }

  private fade(uid: number, progress: number): void {
    const gone = this.model.attachedTo(uid)
    for (const id of gone) {
      const drawing = this.drawings.get(id)
      if (drawing) drawing.opacity = 1 - progress
    }
    if (progress < 1) return
    for (const id of gone) this.drawings.delete(id)
    this.model.remove(gone)
  }

  private drawingOf(element: BoardElement): Drawing {
    let drawing = this.drawings.get(element.uid)
    if (!drawing) {
      drawing = {
        uid: element.uid,
        colour: colourOf(element),
        parts: [],
        inked: 0,
        total: 0,
        motion: new Motion([]),
        opacity: 1,
      }
      this.drawings.set(element.uid, drawing)
      this.place(element.uid)
    }
    return drawing
  }

  /** Put a drawing where the current layout says, part-way through a move if one is on. */
  private place(uid: number): void {
    const drawing = this.drawings.get(uid)!
    const element = this.model.elements.get(uid)
    const target = this.to.get(uid)
    if (!element || !target) return
    const start = this.from.get(uid) ?? target
    const share = drawing.total > 0 ? drawing.inked / drawing.total : 0
    drawing.parts = partsOf(element, between(start, target, ease(this.moved)))
    drawing.motion = new Motion(drawing.parts)
    drawing.total = drawing.motion.ink
    drawing.inked = share * drawing.total
  }

  /** Put newly laid out diagrams on the board, starting with the one numbered `first`. */
  private arrange(first: number, layouts: Layout[], drawn: number[]): void {
    const to: Layout = new Map(this.to)
    for (const [i, layout] of layouts.entries()) {
      const above = this.bounds[first + i - 1]
      const gap = this.model.answers.has(first + i) ? DIVIDED_GAP : SECTION_GAP
      if (above) shift(layout, 0, above.y + above.height + gap)
      this.bounds[first + i] = boundsOf(layout)
      for (const [uid, placed] of layout) to.set(uid, placed)
    }

    const moves = [...this.drawings.keys()].some(
      (uid) => JSON.stringify(this.to.get(uid)) !== JSON.stringify(to.get(uid)),
    )
    if (moves) {
      const current: Layout = new Map()
      for (const [uid, target] of this.to) {
        current.set(uid, between(this.from.get(uid) ?? target, target, ease(this.moved)))
      }
      this.from = current
      this.moved = 0
    }
    this.to = to
    this.focus = union(drawn.map((uid) => to.get(uid)!.rect))
    this.aim()
    if (this.drawings.size === 0) this.cutTo(this.view)
  }

  /** Show another part of the board at once. The pen keeps its place in the window. */
  private cutTo(view: Rect): void {
    const { camera } = this
    const zoom = view.width / camera.width
    const moved = ([x, y]: Point): Point => [view.x + (x - camera.x) * zoom, view.y + (y - camera.y) * zoom]
    this.pen = moved(this.pen)
    this.leftFrom = moved(this.leftFrom)
    this.camera = view
  }

  /** Choose the view: wide enough for every diagram, and scrolled no further than it must be. */
  private aim(): void {
    const content = this.bounds.length > 0 ? union(this.bounds) : { ...START, x: 0, width: 0 }
    const wanted = content.width + 2 * MARGIN + PEN_ROOM
    const width = Math.max(wanted, SMALLEST_VIEW.width, SMALLEST_VIEW.height / this.aspect)
    const height = width * this.aspect
    const x = content.x - MARGIN - (width - wanted) / 2

    const last = this.bounds.at(-1)
    const diagram = last && this.seal && !this.sealLeaves ? union([last, this.seal.rect]) : last
    let { y } = this.view
    if (diagram && this.focus) {
      const whole = inflate(diagram, MARGIN)
      const { y: top, height: tall } = whole.height <= height ? whole : inflate(this.focus, MARGIN)
      y = Math.min(Math.max(y, top + tall - height), top)
    }
    this.view = { x, y, width, height }
  }
}
