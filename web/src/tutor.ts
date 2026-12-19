/** The connection to the local server, which passes on what the agent writes. */

import type { Target } from './board/engine'
import type { Step } from './board/script'
import type { Word } from './board/schedule'
import type { Lesson } from './lesson'

export interface MenuItem {
  id: string
  question: string
  /** Written by the agent, rather than an example. */
  saved: boolean
}

type Message =
  | { type: 'hello'; lessons: MenuItem[] }
  | { type: 'saved'; lesson: string; lessons: MenuItem[] }
  | { type: 'notice'; text: string }
  | { type: 'asked'; listening: boolean }
  | { type: 'moved' }
  | { type: 'lesson'; run: string; question: string; start: number; follows: boolean }
  | { type: 'step'; run: string; step: Step }
  | { type: 'speech'; run: string; step: number; words: Word[]; sampleRate: number; audio: string }
  | { type: 'written'; run: string }
  | { type: 'end'; run: string }
  | { type: 'error'; run: string; message: string }

const RETRY = 1000

export class Tutor {
  lessons: MenuItem[] = []
  /** The lesson on the board, if it is in the menu. */
  chosen = ''
  connected = false
  /** Something the learner should know. */
  notice = ''
  /** What the lesson on the board is about. */
  topic = ''
  /** Whether the agent owes an answer. */
  asked = false
  /** Whether what is coming is an answer, rather than a new lesson. */
  answering = false
  /** Whether the agent has heard the question. */
  heard = true
  private moved = false
  private socket: WebSocket | null = null
  private retry: ReturnType<typeof setTimeout> | undefined
  /** The lesson whose steps are wanted. Others may still be on their way. */
  private run: string | null = null

  private readonly lesson: Lesson

  constructor(lesson: Lesson) {
    this.lesson = lesson
  }

  connect(): void {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
    this.socket = socket
    socket.onopen = () => socket.send(JSON.stringify({ type: 'ready', run: this.run }))
    socket.onmessage = ({ data }) => {
      if (socket === this.socket) this.receive(JSON.parse(data))
    }
    socket.onclose = () => {
      if (socket !== this.socket) return
      this.connected = false
      // Whatever has already arrived can still be taught
      this.lesson.end()
      if (!this.moved) this.retry = setTimeout(() => this.connect(), RETRY)
    }
  }

  disconnect(): void {
    clearTimeout(this.retry)
    const { socket } = this
    this.socket = null
    socket?.close()
  }

  /** Teach a lesson from the menu. */
  teach(lesson: string): void {
    this.chosen = lesson
    this.reset()
    this.lesson.start()
    this.send({ type: 'teach', lesson })
  }

  /** Stop the lesson, and have the agent add an answer to the board below it. */
  explain({ name, diagram }: Target, question: string): void {
    const steps = this.lesson.continueFrom()
    this.reset()
    this.asked = this.heard = this.answering = true
    this.send({ type: 'explain', about: name, diagram, question, steps, unheard: this.lesson.unheard })
  }

  stop(): void {
    this.chosen = this.topic = ''
    this.reset()
    this.lesson.stop()
    this.send({ type: 'stop' })
  }

  private reset(): void {
    this.notice = ''
    this.asked = this.answering = false
    this.run = null
  }

  private list(lessons: MenuItem[]): void {
    this.lessons = lessons
    if (!lessons.some(({ id }) => id === this.chosen)) this.chosen = ''
  }

  /** Have the menu show the lesson about `question`, if it is there. */
  private find(question: string): void {
    const about = this.lessons.filter((lesson) => lesson.question === question)
    if (!about.some(({ id }) => id === this.chosen)) this.chosen = about[0]?.id ?? ''
  }

  private send(message: object): void {
    if (this.connected) this.socket?.send(JSON.stringify(message))
  }

  private receive(message: Message): void {
    switch (message.type) {
      case 'hello':
        this.connected = true
        this.list(message.lessons)
        return
      case 'saved':
        this.list(message.lessons)
        this.chosen = message.lesson
        return
      case 'notice':
        this.notice = message.text
        return
      case 'asked':
        this.heard = message.listening
        this.notice = message.listening
          ? 'Your agent is working on the answer.'
          : 'Your agent is not listening. Tell it: answer my question on the whiteboard.'
        return
      case 'moved':
        this.moved = true
        this.notice = 'The board is open in another tab.'
        this.lesson.pause()
        this.socket?.close()
        return
      case 'lesson':
        if (!message.follows) {
          this.lesson.start(message.start)
          this.topic = message.question
          this.answering = false
        }
        this.find(message.question)
        if (this.asked) this.notice = ''
        this.asked = false
        this.run = message.run
        return
    }
    if (message.run !== this.run) return
    if (message.type === 'step') this.lesson.add(message.step)
    else if (message.type === 'speech') {
      const { step, words, sampleRate, audio } = message
      this.lesson.speak(step, { words, sampleRate, samples: decode(audio) })
    } else if (message.type === 'written') this.lesson.written()
    else {
      if (message.type === 'error') this.notice = message.message
      this.lesson.end()
    }
  }
}

/** 16-bit samples, as the server sends them. */
function decode(audio: string): Float32Array<ArrayBuffer> {
  const bytes = Uint8Array.from(atob(audio), (c) => c.charCodeAt(0))
  return Float32Array.from(new Int16Array(bytes.buffer), (sample) => sample / 32768)
}
