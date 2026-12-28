import { readFile } from 'node:fs/promises'

import { expect, type Page, test, type WebSocketRoute } from '@playwright/test'

const ink = (page: Page) =>
  page.locator('.board').evaluate((board) =>
    [...board.querySelectorAll('g:not(.pen) > path')].map((path) => path.getAttribute('d')).join(),
  )

const seal = (page: Page) => page.locator('.seal path')

const STEPS = [
  { say: 'Every request starts at the client.', draw: [{ op: 'box', id: 'client', label: 'Client', cue: 'client' }] },
  {
    say: 'It talks to the server.',
    draw: [
      { op: 'box', id: 'api', label: 'Server', kind: 'db', cue: 'server' },
      { op: 'arrow', from: 'client', to: 'api', cue: 'talks' },
    ],
  },
]

const EXAMPLES = ['First example', 'Second example'].map((question) => ({ id: question, question, saved: false }))

/** The second does not fit under the first on one screen. */
const TWO_DIAGRAMS = ['One', 'Two'].map((title) => ({
  say: 'Here is another way to do it.',
  draw: [
    { op: 'diagram', title },
    ...['a', 'b', 'c', 'd'].flatMap((id) => [
      { op: 'box', id, label: id },
      ...(id === 'a' ? [] : [{ op: 'arrow', from: 'a', to: id }]),
    ]),
  ],
}))

const ANSWER = [
  {
    say: 'Let us look inside it.',
    asked: 'Client: Why?',
    draw: [{ op: 'diagram', title: 'Inside' }, { op: 'box', id: 'client', label: 'Part' }],
  },
]

type Steps = { say: string; draw: object[]; asked?: string }[]

/** The server, with silence for a voice. Returns the agent's part: putting a lesson on the board. */
async function serve(page: Page) {
  const sockets: WebSocketRoute[] = []
  let run = 0
  const teach = (steps: Steps, question = 'How do servers work?', { start = 0, follows = false } = {}) => {
    const send = (message: object) => sockets.at(-1)!.send(JSON.stringify({ run: `${run}`, ...message }))
    run++
    send({ type: 'lesson', question, start, follows })
    for (const step of steps) send({ type: 'step', step })
    const first = follows ? start : 0
    const numbers = steps.map((_, i) => first + i)
    // The part to start at gets its voice first
    for (const number of [...numbers.filter((n) => n >= start), ...numbers.filter((n) => n < start)]) {
      const step = steps[number - first]
      const words = step.say.split(' ').map((word, i) => ({ word, start: i * 0.2 }))
      const audio = Buffer.alloc(words.length * 0.2 * 24000 * 2).toString('base64')
      send({ type: 'speech', step: number, words, sampleRate: 24000, audio })
    }
    send({ type: 'written' })
    send({ type: 'end' })
  }
  // Playwright's own look at the page would otherwise count as the learner's click
  await page.addInitScript(() => {
    let hasBeenActive = false
    addEventListener('pointerdown', () => (hasBeenActive = true), true)
    Object.defineProperty(navigator, 'userActivation', { get: () => ({ hasBeenActive }) })
  })
  await page.routeWebSocket('**/ws', (socket) => {
    sockets.push(socket)
    socket.onMessage((data) => {
      const request = JSON.parse(String(data))
      if (request.type === 'ready') socket.send(JSON.stringify({ type: 'hello', lessons: EXAMPLES }))
      if (request.type === 'teach') teach(STEPS, request.lesson)
      if (request.type === 'explain') {
        explained.push(request)
        socket.send(JSON.stringify({ type: 'asked', listening: true }))
      }
    })
  })
  await page.goto('/')
  await expect(page.getByLabel('Lessons')).toBeEnabled()
  return { teach, send: (message: object) => sockets.at(-1)!.send(JSON.stringify(message)) }
}

/** Choose a lesson in the menu, as the learner would: with a click, which also allows sound. */
async function pick(page: Page, lesson = 'First example') {
  await page.getByRole('heading', { level: 1 }).click()
  await page.getByLabel('Lessons').selectOption(lesson)
}

let errors: string[]
/** Follow-up questions the server was sent. */
let explained: { about: string; question: string; steps: object[] }[]
test.beforeEach(({ page }) => {
  errors = []
  explained = []
  page.on('pageerror', (error) => errors.push(error.message))
})
test.afterEach(() => expect(errors).toEqual([]))

test('teaches a lesson to the end and leaves the diagram up', async ({ page }) => {
  await serve(page)
  await pick(page)
  await expect(page.locator('.caption')).toContainText('Every request')
  await expect(page.getByRole('img', { name: 'Teaching' })).toBeVisible()
  await expect(page.locator('.caption')).toContainText('It talks', { timeout: 15_000 })
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible({ timeout: 20_000 })
  expect((await ink(page)).length).toBeGreaterThan(1000)
  await expect(page.locator('.caption')).toContainText("That's all! Click any part")
  // The outline, the colour and the tick
  await expect(seal(page)).toHaveCount(3)

  await page.getByRole('button', { name: 'Restart' }).click()
  await expect(page.locator('.caption')).toContainText('Every request')
  await expect(seal(page)).toHaveCount(0)
})

test('teaches faster, also from the middle of a sentence, and remembers the speed', async ({ page }) => {
  const agent = await serve(page)
  await page.getByRole('heading', { level: 1 }).click()
  const say = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ')
  agent.teach([{ ...STEPS[0], say }])
  const speed = page.getByRole('combobox', { name: 'Speed' })
  await expect(speed).toHaveValue('1')
  await expect.poll(() => page.locator('.caption .said').count()).toBeGreaterThan(2)
  // 20 seconds of speech
  await speed.selectOption('5x')
  await expect(page.locator('.caption')).toContainText("That's all!", { timeout: 8000 })
  expect(await ink(page)).not.toBe('')

  await page.reload()
  await expect(speed).toHaveValue('5')
})

test('a lesson that is cut off does not look finished', async ({ page }) => {
  const agent = await serve(page)
  await pick(page)
  agent.send({ type: 'lesson', run: 'cut', question: 'Cut off', start: 0, follows: false })
  for (const step of STEPS) agent.send({ type: 'step', run: 'cut', step })
  const words = [{ word: 'Every', start: 0 }, { word: 'client.', start: 0.2 }]
  agent.send({ type: 'speech', run: 'cut', step: 0, words, sampleRate: 24000, audio: Buffer.alloc(19200).toString('base64') })
  agent.send({ type: 'written', run: 'cut' })
  await expect.poll(() => ink(page)).not.toBe('')
  agent.send({ type: 'error', run: 'cut', message: 'The voice does not work.' })
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.caption')).toContainText('The voice does not work.')
  await page.waitForTimeout(1500)
  await expect(seal(page)).toHaveCount(0)
})

test('an interruption holds the board still until the tutor carries on', async ({ page }) => {
  await serve(page)
  await pick(page)
  await expect.poll(() => ink(page)).not.toBe('')
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.waitForTimeout(300)
  const held = await ink(page)
  await page.waitForTimeout(1500)
  expect(await ink(page)).toBe(held)
  await expect(page.locator('.pen')).toBeVisible()

  await page.getByRole('button', { name: 'Carry on' }).click()
  await expect.poll(() => ink(page)).not.toBe(held)
})

test('Clear board empties the board and ends the lesson', async ({ page }) => {
  await serve(page)
  await pick(page)
  await expect.poll(() => ink(page)).not.toBe('')
  await page.getByRole('button', { name: 'Clear board' }).click()
  await page.waitForTimeout(500)
  expect(await ink(page)).toBe('')
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible()
})

test('scrolls to a new diagram, and leaves the student free to look back', async ({ page }) => {
  const agent = await serve(page)
  const board = page.getByRole('region', { name: 'Whiteboard' })
  const scrolled = () => board.evaluate((element) => element.scrollTop)
  const back = page.getByRole('button', { name: 'Back to the pen' })
  expect(await board.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0)

  agent.teach(TWO_DIAGRAMS)
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await expect.poll(scrolled, { timeout: 40_000 }).toBeGreaterThan(200)
  await expect(back).toBeHidden()

  await board.hover()
  await page.mouse.wheel(0, -2000)
  await expect(back).toBeVisible()
  await page.waitForTimeout(1000)
  // The board's own last bit of scrolling can land just after the wheel
  expect(await scrolled()).toBeLessThan(30)
  await back.click()
  await expect.poll(scrolled).toBeGreaterThan(200)
  await expect(back).toBeHidden()
})

test('downloads the board as a PDF', async ({ page }) => {
  const agent = await serve(page)
  const button = page.getByRole('button', { name: 'Download PDF' })
  await expect(button).toBeDisabled()
  agent.teach(STEPS)
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await expect.poll(async () => (await ink(page)).length).toBeGreaterThan(1000)
  const downloading = page.waitForEvent('download')
  await button.click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('how-do-servers-work.pdf')
  const pdf = await readFile(await download.path(), 'latin1')
  expect(pdf.startsWith('%PDF-')).toBe(true)
  expect(pdf).toContain('/Count 1 ')
})

test('the progress bar jumps forward and back', async ({ page }) => {
  await serve(page)
  await pick(page)
  const progress = page.getByRole('slider', { name: 'Progress' })
  const caption = page.locator('.caption')
  await expect(progress).toHaveAttribute('aria-valuetext', 'Part 1 of 2')
  await progress.locator('.part').nth(1).click()
  await expect(caption).toContainText('It talks')
  // What the first step draws is there at once
  expect((await ink(page)).length).toBeGreaterThan(1000)
  await expect(progress).toHaveAttribute('aria-valuetext', 'Part 2 of 2')
  await progress.press('ArrowLeft')
  await expect(caption).toContainText('Every request')

  await progress.press('End')
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible({ timeout: 20_000 })
  await progress.locator('.part').first().click()
  await expect(caption).toContainText('Every request')
})

test('answers a question about part of the drawing, below it on the same board', async ({ page }) => {
  const agent = await serve(page)
  await pick(page)
  await expect(page.locator('.caption')).toContainText('It talks')
  const client = page.getByRole('button', { name: 'Ask about Client' })
  const form = page.getByRole('form', { name: 'Ask about Client' })

  // Changing your mind carries on with the lesson
  await client.click()
  await expect(page.getByRole('img', { name: 'Paused' })).toBeVisible()
  await expect(form).toContainText('This lesson will stop here.')
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()
  await expect(page.getByRole('img', { name: 'Teaching' })).toBeVisible()

  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.locator('.hint')).toBeVisible()
  await client.click()
  await page.keyboard.type('Why?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.caption')).toContainText('Your agent is working on the answer.')
  const working = page.locator('.working')
  await expect(working).toHaveText('Thinking about your question')
  // Nothing is being thought about while nobody has heard the question
  agent.send({ type: 'asked', listening: false })
  await expect(working).toBeHidden()
  agent.send({ type: 'asked', listening: true })
  await expect(working).toBeVisible()
  // The pen leaves the board for the bubble: it is the same one, not a second
  await expect(page.locator('.aloft .pen')).toBeVisible()
  await expect(page.locator('.pen')).toHaveCount(1)
  // The answer has begun to arrive, but not its voice
  agent.send({ type: 'lesson', run: 'early', question: 'Client: Why?', start: 2, follows: true })
  await expect(page.locator('.caption')).not.toContainText('Your agent is working on the answer.')
  await expect(working).toHaveText('Thinking about your question')
  agent.teach(ANSWER, 'Client: Why?', { start: 2, follows: true })
  await expect(page.locator('.caption')).toContainText('Let us look inside it.')
  await expect(working).toBeHidden()
  await expect(page.locator('.board .pen')).toBeVisible()
  expect(explained).toMatchObject([{ about: 'Client', question: 'Why?', steps: STEPS, unheard: [] }])
  await expect(page.locator('.divider')).toHaveCount(1)
  await expect(page.getByRole('slider', { name: 'Progress' })).toHaveAttribute('aria-valuetext', 'Part 3 of 3')
  // The old drawing is still there
  await expect(client).toBeAttached()
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Ask about Part' })).toBeVisible()
  await expect(seal(page)).toHaveCount(3)

  // It is no longer the end once there is another question
  await client.click()
  await page.keyboard.type('And then?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.caption')).toContainText('Your agent is working on the answer.')
  await expect(seal(page)).toHaveCount(0)
})

test('a saved answer starts at the answer, with what it builds on above it', async ({ page }) => {
  const agent = await serve(page)
  const caption = page.locator('.caption')
  const progress = page.getByRole('slider', { name: 'Progress' })
  const restart = page.getByRole('button', { name: 'Restart' })
  agent.teach([...TWO_DIAGRAMS, ...ANSWER], 'Client: Why?', { start: 2 })
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await expect(caption).toContainText('Let us look inside it.')
  await expect(progress).toHaveAttribute('aria-valuetext', 'Part 3 of 3')
  await expect(page.locator('.divider')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Ask about a', exact: true }).first()).toBeAttached()
  await expect(page.getByRole('button', { name: 'Ask about Part' })).toBeInViewport()
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible({ timeout: 20_000 })

  await restart.click()
  await expect(caption).toContainText('Let us look inside it.')
  // The lesson it came from is still there to go back to
  await progress.press('Home')
  await expect(caption).toContainText('Here is another way')
  await expect(page.locator('.divider')).toHaveCount(0)
})

test('a lesson from the agent waits for one click, and the next one does not', async ({ page }) => {
  const agent = await serve(page)
  await expect(page.getByText('What would you like to understand?')).toBeVisible()
  agent.teach(STEPS, 'What is a server?')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('What is a server?')
  await page.waitForTimeout(500)
  expect(await ink(page)).toBe('')
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await expect.poll(() => ink(page)).not.toBe('')

  agent.teach(TWO_DIAGRAMS, 'Another question')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Another question')
  await expect(page.locator('.caption')).toContainText('Here is another way')
})

test('the caption goes from one sentence straight to the next', async ({ page }) => {
  const agent = await serve(page)
  const sentences = ['This comes first.', 'This comes second.', 'And this is the next step.']
  // What is on screen in each frame: the sentence, and whether any word not said yet looks as if it was
  await page.evaluate(() => {
    const seen: { text: string; early: boolean }[] = []
    Object.assign(window, { seen })
    requestAnimationFrame(function look() {
      const words = [...document.querySelectorAll('.caption span')]
      const text = words.map((word) => word.textContent).join('').trim()
      const early = words.some((word) => !word.className && getComputedStyle(word).color !== 'rgb(100, 116, 139)')
      const last = seen.at(-1)
      if (text && (text !== last?.text || early !== last.early)) seen.push({ text, early })
      requestAnimationFrame(look)
    })
  })
  agent.teach([
    { say: sentences.slice(0, 2).join(' '), draw: [{ op: 'box', id: 'a', label: 'A' }] },
    { say: sentences[2], draw: [{ op: 'box', id: 'b', label: 'B' }] },
  ])
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await expect(page.locator('.caption')).toContainText(sentences[2])
  await expect(page.getByRole('img', { name: 'Idle' })).toBeVisible({ timeout: 20_000 })
  expect(await page.evaluate(() => (window as unknown as { seen: object[] }).seen)).toEqual(
    sentences.map((text) => ({ text, early: false })),
  )
})

test('says what is going on', async ({ page }) => {
  const agent = await serve(page)
  const caption = page.locator('.caption')
  agent.send({ type: 'notice', text: 'Downloading the voice. This happens only once: 40%' })
  await expect(caption).toContainText('40%')
  agent.send({ type: 'saved', lesson: '1', lessons: [{ id: '1', question: 'Mine', saved: true }, ...EXAMPLES] })
  await expect(page.getByLabel('Lessons').locator('option:checked')).toHaveText('Mine')
  agent.send({ type: 'asked', listening: false })
  await expect(caption).toContainText('Your agent is not listening.')
})

test('says so when the server has stopped', async ({ page }) => {
  await page.routeWebSocket('**/ws', (socket) => socket.close())
  await page.goto('/')
  await expect(page.locator('.caption')).toContainText('The board has lost its connection.')
  await expect(page.getByLabel('Lessons')).toBeDisabled()
})

test('a formula is drawn, and can be asked about', async ({ page }) => {
  const agent = await serve(page)
  const label = '$\\frac{a}{b}$'
  agent.teach([{ say: 'Divide a by b.', draw: [{ op: 'box', id: 'ratio', label }] }])
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await page.getByRole('button', { name: `Ask about ${label}` }).click()
  const form = page.getByRole('form', { name: `Ask about ${label}` })
  await expect(form.locator('mfrac')).toBeVisible()
  await expect(form).not.toContainText('$')
})

test('Restart replays the lesson on the board', async ({ page }) => {
  const agent = await serve(page)
  const restart = page.getByRole('button', { name: 'Restart' })
  await expect(restart).toBeDisabled()
  agent.teach(STEPS)
  await page.getByRole('button', { name: 'Start the lesson' }).click()
  await expect(page.locator('.caption')).toContainText('It talks')
  await restart.click()
  await expect(page.locator('.caption')).toContainText('Every request')
  await page.getByRole('button', { name: 'Clear board' }).click()
  await expect(restart).toBeDisabled()
})

test('choosing a lesson starts it, and the menu shows what is on the board', async ({ page }) => {
  const agent = await serve(page)
  const title = page.getByRole('heading', { level: 1 })
  const chosen = page.getByLabel('Lessons').locator('option:checked')
  await expect(chosen).toHaveText('Choose a lesson')
  await pick(page, 'First example')
  await expect(title).toHaveText('First example')
  await expect(page.locator('.caption')).toContainText('Every request')

  // In the middle of another lesson
  await pick(page, 'Second example')
  await expect(title).toHaveText('Second example')
  await expect(page.locator('.caption')).toContainText('Every request')
  await expect(chosen).toHaveText('Second example')

  // A lesson from the agent is not in the menu until it is saved
  agent.teach(STEPS, 'Something new')
  await expect(chosen).toHaveText('Choose a lesson')
  await pick(page, 'Second example')
  await expect(title).toHaveText('Second example')

  await page.getByRole('button', { name: 'Clear board' }).click()
  await expect(title).toHaveText('Chalk it up')
  await expect(chosen).toHaveText('Choose a lesson')
  await pick(page, 'Second example')
  await expect(page.locator('.caption')).toContainText('Every request')
})
