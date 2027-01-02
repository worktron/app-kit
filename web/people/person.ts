// A made-up person at a web app: a hidden browser that stays open while they decide, answering each act with a picture of
// the screen and nothing else. Between two acts the page keeps its state, as it does for a person, and what the page says
// to a screen reader is never told. Each act carries what the person thinks their last one did, kept beside what really
// happened, for whoever checks the run. Moved here from Getter's scripts/simulated-person.ts, and holds nothing of any one
// app: what an app sells, and its made-up outside pages, come from its people file (people-file.ts).
//
// A task can come after another person's (day.ts). Whoever finishes a task waits, their command with them, until the next
// one may be handed over. An agent's shell can cut that command off, so an act that comes while the person is between
// tasks only waits for the same words, and one that would end a task whose words never reached them gets those instead.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, CDPSession, Page, Request } from '@playwright/test'
import { ON_THE_APP, readAct, type Act, type Decision, type Device, type Point } from './acts'
import type { Day, Ending, TaskOf } from './day'

export type Task = {
  words: string
  /** The most acts the person may spend on it before they must finish or give up. */
  acts: number
  /** Another person's task that must have ended first. */
  after?: TaskOf
  /** Real minutes that pass before the person hears of it, counted from when it could first have come. */
  minutesBefore?: number
}

/** A thing the person could buy, by its name on their screen, and all it is shown as now: its product, and any it offers. With none it is shown as ''. */
export type Buyable = { name: string; as: string[] }

/** What the app sells, as far as a run needs it: which taps buy something, and what was bought. */
export type Buying<Truth> = {
  things: (truth: Truth) => Buyable[]
  /**
   * What pressing the thing with this label would buy, each as it is shown; none when it buys nothing. `part` is the name of
   * the part of the page it is in, the aria-label of the nearest section that has one: two parts can have the same button.
   */
  tapped: (label: string, truth: Truth, part?: string) => { name: string; as: string }[]
  /** What is bought or on its way there, such as what a cart holds: its name on their screen, which can change, and the product, which can't. */
  got: (truth: Truth) => { name: string; as: string }[]
}


export type PersonSetup<Truth = unknown> = {
  name: string
  /** The app's own address: any other is outside, and never reached. */
  address: string
  /** The page of the app their first screen is, such as an invitation's; the app's own front page unless given. */
  link?: string
  /** Where they start, first. */
  devices: Device[]
  tasks: Task[]
  /** The day they share with the others. */
  day: Day
  /** Where the pictures go, which the person can open. */
  pictures: string
  /** Where each act and what really happened are written, which the person can't open. */
  record: string
  /** Cookies and scripts a device's browser needs before its first page. */
  prepare?: (context: BrowserContext, device: Device) => Promise<void>
  /** The made-up page to show in place of one on another site, or null for a plain one naming the site. */
  outside?: (url: URL, device: Device) => Promise<string | null>
  /** What is really so in the app right now, for the record: asked before each act, and as each picture is taken. */
  truth: () => Promise<Truth>
  /** Has them say whether they would really buy each thing before they do. */
  buying?: Buying<Truth>
  /** The picture to show for an image on another site, as SVG, or null for a grey square. */
  picture?: (url: URL) => string | null
  /** Something that reaches the person off the screen, such as an email with a code, given what the screen says. */
  arrives?: (screenWords: string) => string | null
  /** Called as each task is handed over, counted from 1. */
  onTask?: (task: number) => void
  /** How long after an act the first picture is taken, and the second, in milliseconds. */
  pictureAfter?: [number, number]
}

/** A decision as the record keeps it: the thing it was about, null when the app has none by that name, all it was shown as then, the one in question first, and whether it came only after the thing was bought. */
export type Decided = Decision & { name: string | null; as: string[]; late: boolean }

/**
 * A line of a person's acts.jsonl: an act done, one refused, what they decided, a task handed over (`begins`, its
 * words), or another person's task that let theirs come (`handoff`), with what the app really held then (`truth`).
 */
export type RecordLine = {
  at: string
  task: number
  act?: Act
  refused?: string
  /** Why no picture came of an act that was done, or that broke off on the way. */
  failed?: string
  decisions?: Decided[]
  begins?: string
  handoff?: TaskOf & { ended: Ending }
  truth?: unknown
  device?: Device
  pictures?: string[]
  buys?: string[]
  tapped?: string
  onApp?: boolean
  refusedRequests?: string[]
  before?: unknown
  atOnce?: unknown
  later?: unknown
}

/**
 * Pixels in the picture for each point on the screen. Kept under 2,000 a side, past which a picture is shrunk on its way to
 * the person. `like` is the Playwright device whose browser name it goes by.
 */
const SCREENS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, like: 'iPhone 15' },
  computer: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, isMobile: false, hasTouch: false, like: 'Desktop Chrome' },
} as const

/** Asks for a decision, without a word of what buying it did or would do, which is for the screen to say. */
const askWhether = (names: string[]) => `first say, with a "decide", whether you would really buy ${names.length === 1 ? 'this' : 'each of these'}: ${names.join('; ')}.`

/** An act the driver would not do: nothing happened, and it costs the person nothing. */
class Refused extends Error {}

const GREY = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#bbb"/></svg>'
const escaped = (text: string) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)
const plainPage = (host: string) => `<!doctype html><meta name="viewport" content="width=device-width"><title>${escaped(host)}</title><body style="font:16px sans-serif;margin:32px;color:#222"><p>${escaped(host)}</p><p>Another website opened here. This copy goes no further.</p></body>`

/** Whether a request is for the page itself, rather than something in it. A new tab's first has no frame yet, which Playwright throws for. */
function isWholePage(request: Request): boolean {
  if (!request.isNavigationRequest()) return false
  try {
    return request.frame().parentFrame() === null
  } catch {
    return true
  }
}

/**
 * What a browser is started with so that nothing but the app is ever reached. The routes below show a person what stands in
 * for another site, but Playwright asks them only for the first address of a redirect, and never for what an app's service
 * worker asks for, so the browser itself knows no other address: not a name, not a number, not another port of this machine.
 */
export function onlyTheApp(address: string): string[] {
  const { hostname, port, protocol } = new URL(address)
  const app = `${hostname}:${port || (protocol === 'https:' ? '443' : '80')}`
  // Through a proxy it would be the proxy that looks a name up.
  return ['--no-proxy-server', `--host-resolver-rules=MAP ${app} ${app}, MAP * ~NOTFOUND`]
}

/** Asks the browser about where a tab has been. Just after a page took another's place, it has for a moment no page to answer for. */
async function onHistory<Result>(page: Page, ask: (browser: CDPSession) => Promise<Result>): Promise<Result> {
  for (let tries = 1; ; tries += 1) {
    const browser = await page.context().newCDPSession(page)
    try {
      return await ask(browser)
    } catch (error) {
      if (tries === 50 || !String(error).includes('Not attached to an active page')) throw error
      await Bun.sleep(50)
    } finally {
      await browser.detach().catch(() => {})
    }
  }
}

const historyOf = (page: Page) => onHistory(page, (browser) => browser.send('Page.getNavigationHistory'))

/** A person's place in one browser: the app's tab, and any tab opened over it. */
type Seat = {
  context: BrowserContext
  pages: Page[]
  /** The place their first page is, or the one on another site it sent them on to, where they are not in the app yet. */
  door: string
}

/** An address without what changes from one visit to the next. */
const placeAt = (url: string) => {
  const { origin, pathname } = new URL(url)
  return `${origin}${pathname}`
}

/**
 * What a tap at this place would press, or with no place the Enter key, by its name to a screen reader, else its words, and
 * the name of the part of the page it is in. Enter in a form's box presses the form's own button. Runs in the page.
 */
function labelOf(at: { x: number; y: number } | null): { label: string; part?: string } {
  const on = at ? document.elementFromPoint(at.x, at.y) : document.activeElement
  let pressed = on?.closest<HTMLElement>('a, button, input[type="submit"], input[type="button"], input[type="image"], [role="button"], [role="menuitem"]')
  if (!at && !pressed && on instanceof HTMLInputElement && on.form) {
    const { form } = on
    pressed = [...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')].find((one) => one.form === form && (one.type === 'submit' || one.type === 'image'))
  }
  const words = pressed instanceof HTMLInputElement ? pressed.value || pressed.alt : pressed?.innerText
  return { label: (pressed?.getAttribute('aria-label') ?? words ?? '').replace(/\s+/g, ' ').trim(), part: pressed?.closest('section[aria-label]')?.getAttribute('aria-label') ?? undefined }
}

/** Whether the first holds every word of the other, in order and together. */
function holds(text: string, name: string): boolean {
  // A name cut off on the screen ends in part of a word.
  const [whole, part] = [text, name].map((words) => ` ${words.replace(/\S*(\.\.\.|…)$/, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `)
  return part!.trim() !== '' && whole!.includes(part!)
}

/** Whether two names are of the same thing: the same words, or one holding the other whole, since a person shortens what they read. */
export const sameThing = (one: string, other: string): boolean => holds(one, other) || holds(other, one)

/**
 * Every piece of text whose own box is whole on the screen as it is scrolled now, with nothing of a solid color over it, such
 * as an open sheet. One the app cuts short, with "…" or after so many lines, goes by the box it is cut to, since no one could
 * see more of it. Runs in the page.
 */
async function wordsInView(): Promise<string[]> {
  const texts: { words: string; parent: Element; box: Element; lines: DOMRect[] }[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!node.textContent?.trim() || !parent) continue
    let box: Element | null = parent
    while (box && getComputedStyle(box).textOverflow !== 'ellipsis' && getComputedStyle(box).webkitLineClamp === 'none') box = box.parentElement
    const range = document.createRange()
    range.selectNodeContents(node)
    texts.push({ words: node.textContent, parent, box: box ?? parent, lines: [...range.getClientRects()] })
  }
  if (texts.length === 0) return []
  // The browser's own answer to how much of a box shows, past the edge of every list and frame it is in.
  const whole = await new Promise<Set<Element>>((answer) => {
    const observer = new IntersectionObserver((entries) => {
      observer.disconnect()
      answer(new Set(entries.filter(({ intersectionRatio }) => intersectionRatio > 0.99).map(({ target }) => target)))
    })
    for (const box of new Set(texts.map((text) => text.box))) observer.observe(box)
  })
  const shows = (x: number, y: number, { parent, box }: { parent: Element; box: Element }) => {
    const there = document.elementsFromPoint(x, y)
    const own = there.findIndex((element) => element === parent || element === box)
    // A color that lets what is under it through is written with how much, as rgba(...) or after a "/".
    return own !== -1 && there.slice(0, own).every((over) => /^rgba|\/|^transparent$/.test(getComputedStyle(over).backgroundColor))
  }
  return texts
    .filter((text) => {
      if (!whole.has(text.box)) return false
      const edge = text.box.getBoundingClientRect()
      const lines = text.lines
        .map((line) => ({ left: Math.max(line.left, edge.left), right: Math.min(line.right, edge.right), y: line.top + line.height / 2 }))
        .filter(({ left, right, y }) => right - left > 2 && y > edge.top && y < edge.bottom)
      return lines.length > 0 && lines.every(({ left, right, y }) => [left + 1, (left + right) / 2, right - 1].every((x) => shows(x, y, text)))
    })
    .map(({ words }) => words)
}

/** Where on the screen the words are, one place per thing they would tap. Runs in the page. */
function placesOf(words: string): { x: number; y: number }[] {
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
  const wanted = plain(words)
  const found = new Map<Element, { x: number; y: number }>()
  const consider = (element: Element, box: DOMRect) => {
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
    if (box.width === 0 || box.height === 0 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || style.opacity === '0') return
    const top = document.elementFromPoint(x, y)
    // Under something else, so the person can't see it.
    // A box's label lets a tap through to the box beside it, so there it is the box that is found.
    const through = style.pointerEvents === 'none' && top !== null && element.parentElement?.contains(top) === true
    if (!top || !(through || top === element || element.contains(top) || top.contains(element))) return
    const target = element.closest('a, button, input, textarea, select, label, summary, [role="button"], [role="tab"], [role="menuitem"]') ?? element
    if (!found.has(target)) found.set(target, { x, y })
  }
  for (const box of document.querySelectorAll('input, textarea')) {
    const field = box as HTMLInputElement | HTMLTextAreaElement
    if (plain(field.value || field.placeholder) === wanted) consider(field, field.getBoundingClientRect())
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest('script, style, noscript')) continue
    if (!plain(node.textContent ?? '')) continue
    // The words can be split between elements, such as a link inside a sentence, so the smallest element holding all of them counts too.
    let element: Element | null = parent
    while (element && element !== document.body && plain((element as HTMLElement).innerText ?? '').length < wanted.length) element = element.parentElement
    if (plain(node.textContent ?? '') === wanted) {
      const range = document.createRange()
      range.selectNodeContents(node)
      consider(parent, range.getBoundingClientRect())
    } else if (element && element !== document.body && plain((element as HTMLElement).innerText ?? '') === wanted) consider(element, element.getBoundingClientRect())
  }
  return [...found.values()]
}

/**
 * Scrolls the nearest box under one of these places that can still move that way, as a finger or a wheel there would,
 * else the page itself, else whatever can move in the middle of the screen. Runs in the page.
 */
function scrollNearest({ to, places }: { to: 'down' | 'up' | 'top' | 'bottom'; places: { x: number; y: number }[] }) {
  const down = to === 'down' || to === 'bottom'
  const page = document.scrollingElement ?? document.documentElement
  const canMove = (box: Element) => (down ? box.scrollTop + box.clientHeight < box.scrollHeight - 1 : box.scrollTop > 0)
  const boxAt = ({ x, y }: { x: number; y: number }) => {
    for (let box = document.elementFromPoint(x, y); box && box !== page && box !== document.body; box = box.parentElement) {
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY) && canMove(box)) return box
    }
    return null
  }
  const under = places.map(boxAt).find((box) => box !== null)
  const box = under ?? (canMove(page) ? page : (boxAt({ x: innerWidth / 2, y: innerHeight / 2 }) ?? page))
  const screen = (box === page ? innerHeight : box.clientHeight) * 0.8
  box.scrollBy({ top: { down: screen, up: -screen, top: -box.scrollHeight, bottom: box.scrollHeight }[to], behavior: 'instant' })
}

export class SimulatedPerson<Truth = unknown> {
  private readonly seats = new Map<Device, Seat>()
  private device: Device
  private task = 0
  private spent = 0
  private count = 0
  private readonly arrived: string[] = []
  /** What the screen last brought the person, so it comes once and not again for as long as the screen still says so. */
  private lastArrival: string | null = null
  private busy: Promise<unknown> = Promise.resolve()
  /** The next task on its way to the person: the same words for every act that comes before it does. */
  private coming: Promise<string> | null = null
  /** Each task's wait before it may be handed over, begun once. */
  private readonly waits = new Map<number, Promise<void>>()
  /** The act that ended the last task, word for word: sent again, it is that one repeated and never the end of the next. */
  private lastEnding = ''
  /** Whether the words of the task they are on reached them, which a command cut off on its way back leaves undone. */
  private heard = false
  /** The last tap, which is what a scroll moves. */
  private touched: { page: Page; at: { x: number; y: number } } | null = null
  /** Each thing they decided on, and their latest answer for each product it was about. */
  private readonly decided = new Map<string, Map<string, Decision['buy']>>()
  /** What was bought before they began. */
  private had: { name: string; as: string }[] | null = null
  /** What was bought with no word from them and they have seen since, or must answer for before they end: asked about before anything else. */
  private owed: string[] = []
  /** What their last refused tap would have bought. */
  private asked: { name: string; as: string }[] = []
  /** The things they answered for, in their own words: a product a row only offers goes into a cart by its own name, not the row's. */
  private readonly answered = new Set<string>()
  /** What the act being done would buy or choose, for the record. */
  private buys: string[] = []
  /** The words of what was tapped, where it was something to tap. */
  private tapped = ''
  private reported = false
  /** The page that stands in for another site, on its way to a tab the app sent there. */
  private elsewhere: Promise<void> = Promise.resolve()
  /** How many times such a page has come. */
  private stoodIn = 0
  /** The last task announced to the project, and whether the one they are on failed to reach them, so their next act asks for it again. */
  private announced = 0
  private unbrought = false
  /** Every request to another site that was refused, by its address without what follows the "?". */
  readonly refusedRequests: string[] = []

  private constructor(
    private readonly browser: Browser,
    private readonly setup: PersonSetup<Truth>,
  ) {
    this.device = setup.devices[0]!
  }

  static async open<Truth>(browser: Browser, setup: PersonSetup<Truth>): Promise<SimulatedPerson<Truth>> {
    const person = new SimulatedPerson(browser, setup)
    for (const device of setup.devices) await person.sit(device)
    return person
  }

  async close() {
    for (const { context } of this.seats.values()) await context.close()
  }

  private async sit(device: Device) {
    const { address, prepare, outside, picture } = this.setup
    // Loaded here, not at the top, so the kit's other commands run in an app that has no Playwright.
    const { devices } = await import('@playwright/test')
    const { offlineAudio } = await import('../playwright-offline-audio.js')
    const { like, ...screen } = SCREENS[device]
    const own = new URL(address)
    const context = await this.browser.newContext({ ...screen, userAgent: devices[like]!.userAgent })
    await offlineAudio(context)
    // The people file's own code: a mistake in it costs one page or picture, and never the run.
    const made = async (make: () => string | null | undefined | Promise<string | null>) => {
      try {
        return (await make()) ?? null
      } catch (error) {
        console.error(`[people] the people file could not say what ${this.setup.name} sees in place of another site`, error)
        return null
      }
    }
    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === own.origin) return route.continue()
      if (isWholePage(request)) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: (await made(() => outside?.(url, device))) ?? plainPage(url.host) })
      const drawn = request.resourceType() === 'image' ? await made(() => picture?.(url)) : null
      if (drawn !== null) return route.fulfill({ contentType: 'image/svg+xml', body: drawn })
      this.refusedRequests.push(`${url.origin}${url.pathname}`)
      if (request.resourceType() === 'image') return route.fulfill({ contentType: 'image/svg+xml', body: GREY })
      return route.abort()
    })
    // What the app redirected to another site passes the routes above by, and the browser fails it.
    context.on('requestfailed', (request) => {
      const url = new URL(request.url())
      if (request.redirectedFrom() && url.origin !== own.origin && !isWholePage(request)) this.refusedRequests.push(`${url.origin}${url.pathname}`)
    })
    // A web socket passes them by as well.
    await context.routeWebSocket(
      (url) => url.host !== own.host,
      (socket) => {
        this.refusedRequests.push(socket.url().replace(/\?.*$/, ''))
        void socket.close()
      },
    )
    await prepare?.(context, device)
    const seat: Seat = { context, pages: [], door: '' }
    context.on('page', (page) => {
      seat.pages.push(page)
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) this.standIn(page, own.origin)
      })
      this.standIn(page, own.origin)
      page.on('close', () => seat.pages.splice(seat.pages.indexOf(page), 1))
      page.on('filechooser', () => this.arrived.push('Your device asked you to pick a file or a photo. There is nothing on it to pick, so you closed that again.'))
      // The browser draws these outside the page, so no picture shows them, and unanswered they would hold the page still.
      page.on('dialog', (dialog) => {
        this.arrived.push(`A box came up that said "${dialog.message()}", and you pressed OK.`)
        void dialog.accept().catch(() => {})
      })
    })
    this.seats.set(device, seat)
    await context.newPage()
  }

  /** Asks again for another site's page the app redirected a tab to, which the browser failed: asked outright, the routes answer it. */
  private standIn(page: Page, app: string) {
    if (!page.url().startsWith('chrome-error:')) return
    this.elsewhere = (async () => {
      const { currentIndex, entries } = await historyOf(page)
      const url = entries[currentIndex]?.url ?? ''
      if (!/^https?:/.test(url) || new URL(url).origin === app) return
      // In the failed page's place, so going back is one step.
      const shown = page.waitForURL(url, { waitUntil: 'domcontentloaded' })
      await Promise.all([shown, page.evaluate((to) => location.replace(to), url).catch(() => {})])
      this.stoodIn += 1
    })().catch((error: unknown) => console.error(`[people] the page in place of another site did not come for ${this.setup.name}`, error))
  }

  /** The page their first screen is. */
  private get first() {
    return new URL(this.setup.link ?? '/', this.setup.address).href
  }

  private async openFirst(seat: Seat) {
    const page = seat.pages[0]!
    await this.load(page, this.first)
    seat.door = placeAt(new URL(page.url()).origin === new URL(this.setup.address).origin ? this.first : page.url())
  }

  /** Loads a page of the app. One that sends them on to another site has loaded once the page in that site's place has. */
  private async load(page: Page, url: string) {
    const before = this.stoodIn
    try {
      await page.goto(url)
    } catch (error) {
      // The browser knows the app's own address, so a name it can't find is another site's.
      if (!/ERR_NAME_NOT_RESOLVED|interrupted by another navigation/.test(String(error))) throw error
      // Counted rather than read from the page's address, since the page they come from can be in another site's place too.
      const until = Date.now() + 30_000
      while (this.stoodIn === before) {
        if (Date.now() > until) throw error
        await Bun.sleep(20)
      }
    }
  }

  /** The page on top, on the device in hand. */
  private get page() {
    return this.seats.get(this.device)!.pages.at(-1)!
  }

  /** Resolves once the person's first task can be handed over, so nobody is started only to wait. */
  ready(): Promise<void> {
    return this.waited(1)
  }

  /**
   * Does one act and says what to tell the person. Acts sent at once are done one after another. `gone` is aborted once
   * nobody is left to hear the answer.
   */
  act(input: unknown, gone?: AbortSignal): Promise<string> {
    // What is told comes apart from the turn, since a next task can take hours and must not hold up the acts behind it.
    const turn = this.busy.then(async () => (this.coming || this.unbrought ? { told: this.meanwhile(input, this.coming ?? this.bring()) } : await this.one(input)))
    this.busy = turn.catch(() => {})
    return turn.then(async ({ told }) => {
      const answer = await told
      if (!gone?.aborted && this.task >= 1 && this.task <= this.setup.tasks.length && answer.includes(this.words)) this.heard = true
      return answer
    })
  }

  private write(line: Omit<RecordLine, 'at'> & { at?: string; input?: unknown }) {
    appendFileSync(this.setup.record, `${JSON.stringify({ at: new Date().toISOString(), ...line })}\n`)
  }

  /** An act that came while the person is between two tasks: it is not done, and it gets the next task's words. */
  private async meanwhile(input: unknown, coming: Promise<string>): Promise<string> {
    this.write({ task: this.task, refused: 'it came while they waited for their next task', input })
    return `Nothing was done with that, since your next task had not come yet. Here it is.\n${await coming}`
  }

  private async one(input: unknown): Promise<{ told: string | Promise<string> }> {
    const at = new Date().toISOString()
    const before = await this.setup.truth()
    this.had ??= this.setup.buying?.got(before) ?? []
    let act: Act
    let broke: string | null = null
    this.buys = []
    this.tapped = ''
    try {
      act = this.checked(input, before)
      if (act.do === 'decide') return { told: this.decide(at, act.things, before) }
      if (act.do === 'report') {
        this.reported = true
        this.write({ at, task: this.task, act })
        return { told: 'Thank you. Now reply with your report in words, and end there.' }
      }
      if (act.do === 'start' || act.do === 'finish' || act.do === 'give up') {
        this.write({ at, task: this.task, device: this.device, act, before })
        if (act.do !== 'start') this.setup.day.end({ person: this.setup.name, task: this.task }, act.do)
        this.lastEnding = JSON.stringify(input)
        return { told: this.moveOn() }
      }
      broke = await this.perform(act, before).then(
        () => null,
        (error: unknown) => {
          if (error instanceof Refused) throw error
          return String(error)
        },
      )
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      this.write({ at, task: this.task, refused: error.message, input })
      return { told: `Nothing was done: ${error.message}` }
    }
    this.spent += 1
    // Told to try again after an act that was done, they would do it twice, and the record would hold it once.
    const looked = broke ?? (await this.look().catch((error: unknown) => String(error)))
    if (typeof looked === 'string') {
      this.write({ at, task: this.task, act, buys: this.buys, tapped: this.tapped, before, device: this.device, failed: looked })
      const done = broke === null ? 'That was done, but no picture of it could be taken.' : 'That may have been done, but it could not be seen to the end.'
      return { told: [`${done} Before you do it again, do a "wait" of a few seconds to see your screen.`, ...(this.spent === 1 ? [this.words] : []), ...this.standing()].join('\n') }
    }
    const { seen, told } = looked
    this.write({ at, task: this.task, act, buys: this.buys, tapped: this.tapped, before, ...seen })
    // The reply that brought the task can have been cut off on its way, so its words come once more with the first act in it.
    const again = this.spent === 1 ? [this.words] : []
    return { told: [...told, ...again, ...this.standing()].join('\n') }
  }

  /** The screen after something was done: what the record keeps of it, and what the person is told. */
  private async look(): Promise<{ seen: Partial<RecordLine>; told: string[] }> {
    const pictures = await this.pictures()
    const words = await this.page.evaluate(() => document.body.innerText).catch(() => '')
    const arrival = this.setup.arrives?.(words) ?? null
    const news = [...this.arrived.splice(0), ...(arrival !== null && arrival !== this.lastArrival ? [arrival] : [])]
    this.lastArrival = arrival
    const unasked = this.unasked(pictures.later)
    // Asked about a thing they have not laid eyes on, they could only say "not yet", which says nothing of the app.
    const inView = unasked.length > 0 ? await this.looking(() => this.page.evaluate(wordsInView)).catch((): string[] => []) : []
    this.owed = unasked.filter(({ name, as }) => inView.some((text) => holds(text, name) || holds(text, as))).map(({ name }) => name)
    return {
      seen: { device: this.device, pictures: pictures.names, onApp: new URL(this.page.url()).origin === new URL(this.setup.address).origin, refusedRequests: this.refusedRequests.splice(0), atOnce: pictures.atOnce, later: pictures.later },
      // By its whole path: told only a name, an agent looked for it beside the command it had run, and played on without ever seeing the app.
      told: [`Picture of your ${this.device}: ${join(this.setup.pictures, pictures.names[0]!)}`, ...pictures.names.slice(1).map((name) => `A few seconds later it had changed: ${join(this.setup.pictures, name)}`), ...news],
    }
  }

  /** What is bought now that they neither had when they began nor have said a word about, by its name or as the product of a row that goes by another. */
  private unasked(truth: Truth): { name: string; as: string }[] {
    return (this.setup.buying?.got(truth) ?? []).filter(
      ({ name, as }) => !this.had!.some((one) => one.name === name || one.as === as) && ![...this.decided.keys(), ...this.answered].some((known) => sameThing(known, name)) && ![...this.decided.values()].some((answers) => as !== '' && answers.has(as)),
    )
  }

  /** Notes what they would really buy, each thing as it is shown now, and takes no picture, since nothing changed. */
  private decide(at: string, things: Decision[], truth: Truth): string {
    const shown = this.setup.buying?.things(truth) ?? []
    const unasked = this.unasked(truth)
    const settled = new Set<string>()
    const decisions = things.map((decision): Decided => {
      const found = shown.find(({ name }) => name.toLowerCase() === decision.thing.toLowerCase()) ?? shown.find(({ name, as }) => [name, ...as].some((known) => sameThing(known, decision.thing)))
      // One they were not asked about yet goes by a name like it only where no row does, whose own answer this is otherwise.
      const owed =
        this.owed.find((name) => name === found?.name) ??
        this.owed.find((name) => sameThing(name, decision.thing)) ??
        unasked.find(({ name }) => (found ? name === found.name : sameThing(name, decision.thing)))?.name
      const asked = this.asked.find(({ name }) => name === found?.name) ?? this.asked.find(({ name }) => sameThing(name, decision.thing))
      const name = asked?.name ?? owed ?? found?.name ?? null
      // What the refused tap would have bought first, since that is what they are looking at.
      const as = [...new Set([...(asked ? [asked.as] : []), ...(found?.as ?? [])])]
      // An answer is about one product, what the refused tap would have bought or else the row's own, unless its words fit only others.
      // On a row with none of its own, a yes that names none is about whichever they then choose of all it offers now, until
      // they say otherwise of the row.
      const isIt = (product: string) => product.toLowerCase() === decision.thing.toLowerCase()
      const named = !found || isIt(found.name) ? [] : found.as.some(isIt) ? found.as.filter(isIt) : found.as.filter((product) => sameThing(product, decision.thing))
      const ofTheRow = named.length === 0 && !asked && as[0] === ''
      const about = named.length > 0 && !named.includes(as[0]!) ? named : ofTheRow && decision.buy === 'yes' ? as : as.slice(0, 1)
      const answers = this.decided.get(name ?? decision.thing) ?? new Map<string, Decision['buy']>()
      if (ofTheRow && decision.buy !== 'yes') answers.clear()
      for (const product of about) answers.set(product, decision.buy)
      this.decided.set(name ?? decision.thing, answers)
      if (owed !== undefined) {
        settled.add(owed)
        this.answered.add(owed)
      }
      this.answered.add(decision.thing)
      return { ...decision, name, as, late: owed !== undefined }
    })
    this.owed = this.owed.filter((name) => !settled.has(name))
    this.write({ at, task: this.task, device: this.device, decisions })
    return ['Noted.', ...this.standing()].join('\n')
  }

  private get left() {
    return this.setup.tasks[this.task - 1]!.acts - this.spent
  }

  /** The task they are on, as they are told it. */
  private get words() {
    return `Task ${this.task}: ${this.setup.tasks[this.task - 1]!.words}`
  }

  private standing(): string[] {
    if (this.owed.length > 0) return [askWhether(this.owed)]
    if (this.task > this.setup.tasks.length) return []
    if (this.left <= 0) return ['You have spent as long on this task as you would. Your next act must be "finish" or "give up".']
    return [`You would try ${this.left} more ${this.left === 1 ? 'thing' : 'things'} on this task before giving up.`]
  }

  /** The act, or the reason it can't be done, which costs the person nothing. */
  private checked(input: unknown, truth: Truth): Act {
    const read = readAct(input, { buying: this.setup.buying !== undefined })
    if ('wrong' in read) throw new Refused(`that is not an act: ${read.wrong}.`)
    const { act } = read
    const tasks = this.setup.tasks.length
    if (act.do === 'start') {
      if (this.task > 0) throw new Refused(`you have already started.${this.task <= tasks && this.spent === 0 ? ` ${this.words}` : ''}`)
      return act
    }
    if (this.task === 0) throw new Refused('your first act is { "do": "start" }.')
    if (act.do === 'report' && this.task <= tasks) throw new Refused('your tasks are not over yet.')
    // What has left the cart since, or goes by another name now, could never be answered for.
    const bought = this.setup.buying?.got(truth) ?? []
    this.owed = this.owed.filter((owed) => bought.some(({ name }) => name === owed))
    if (this.owed.length > 0 && act.do !== 'decide') throw new Refused(askWhether(this.owed))
    if (act.do === 'report') {
      if (this.reported) throw new Refused('you have handed that in already. Reply with your report in words.')
      const missing = act.problems.find(({ picture }) => !existsSync(join(this.setup.pictures, picture)))
      if (missing) throw new Refused(`you have no picture called ${missing.picture}.`)
      this.askBeforeEnding(truth)
      return act
    }
    // What the report is held back for can still be answered.
    if (this.task > tasks && !(act.do === 'decide' && this.owed.length > 0)) throw new Refused(this.reported ? 'there are no more tasks. Reply with your report in words.' : 'there are no more tasks. Your next act is a "report".')
    if (act.do === 'decide') return act
    if ((act.do === 'finish' || act.do === 'give up') && this.spent === 0 && (!this.heard || JSON.stringify(input) === this.lastEnding)) {
      throw new Refused(`this task is new, and you have done nothing in it yet. ${this.words}\nIf you mean to end this one too, say so again, in words about this task.`)
    }
    if (act.do === 'tap' && (act.words === undefined) === (act.point === undefined)) throw new Refused('a tap names either "words" or a "point".')
    if (act.do === 'switch' && (!this.seats.has(act.device) || act.device === this.device)) throw new Refused(this.seats.has(act.device) ? `you are already on your ${act.device}.` : `you have no ${act.device} with you.`)
    if (this.spent > 0 && (act.lastTap === undefined || act.sure === undefined || act.confusion === undefined)) throw new Refused('say what you think your last act did: "lastTap", "sure" and "confusion" are missing.')
    if (this.left <= 0 && ON_THE_APP.has(act.do)) throw new Refused('you have spent as long on this task as you would. Finish it or give up.')
    if (act.do === 'finish' || act.do === 'give up') this.askBeforeEnding(truth)
    return act
  }

  /** Refuses an end that nothing else stands in the way of, while anything is bought that they have said no word about, seen or not. */
  private askBeforeEnding(truth: Truth) {
    this.owed = this.unasked(truth).map(({ name }) => name)
    if (this.owed.length > 0) throw new Refused(askWhether(this.owed))
  }

  private async perform(act: Exclude<Act, { do: 'start' | 'finish' | 'give up' | 'decide' | 'report' }>, truth: Truth) {
    if (act.do === 'tap') await this.tap(act, truth)
    else if (act.do === 'type') await this.type(act.text, act.replace === true)
    else if (act.do === 'press') await this.press(act.key, truth)
    else if (act.do === 'scroll') await this.scroll(act.to, act.point)
    else if (act.do === 'back') await this.back()
    else if (act.do === 'wait') await Bun.sleep(act.seconds * 1000)
    else if (act.do === 'reopen') await this.reopen()
    else this.device = act.device
  }

  /** Ends the task they are on, and gives the words of the next once it may come. */
  private moveOn(): Promise<string> | string {
    this.task += 1
    this.spent = 0
    this.heard = false
    if (this.task > this.setup.tasks.length) return 'That was your last task. Your next act is a "report".'
    return this.bring()
  }

  /** Brings them the task they are on, once it may come. One that failed on its way comes with their next act instead. */
  private bring(): Promise<string> {
    this.unbrought = false
    const coming = this.handOver()
      .catch((error: unknown) => {
        this.unbrought = true
        throw error
      })
      .finally(() => {
        this.coming = null
      })
    this.coming = coming
    // Whoever sent the act hears of a failure; with nobody left to hear it, it must not end the whole run.
    coming.catch(() => {})
    return coming
  }

  private async handOver(): Promise<string> {
    await this.waited(this.task)
    // They open the app as their day begins, not as the run does, which can be hours before their first task and show a day
    // that others have changed since. One already opened by a handover that then failed stays, since a link can work only once.
    if (this.task === 1) for (const seat of this.seats.values()) if (!seat.door) await this.openFirst(seat)
    if (this.announced !== this.task) this.setup.onTask?.(this.task)
    this.announced = this.task
    const { seen, told } = await this.look()
    this.write({ task: this.task, begins: this.setup.tasks[this.task - 1]!.words, ...seen })
    return [this.words, ...told, ...this.standing()].join('\n')
  }

  /** Waits until a task may be handed over: the one it comes after has ended, and its own minutes have passed. */
  private waited(number: number): Promise<void> {
    const waiting =
      this.waits.get(number) ??
      (async () => {
        const { after, minutesBefore } = this.setup.tasks[number - 1]!
        if (after) {
          const ended = await this.setup.day.when(after)
          const truth: unknown = await this.setup.truth().catch((error: unknown) => ({ couldNotBeRead: String(error) }))
          this.write({ task: number, handoff: { ...after, ended }, truth })
        }
        if (minutesBefore) await Bun.sleep(minutesBefore * 60_000)
      })()
    this.waits.set(number, waiting)
    return waiting
  }

  /** A place in the picture as a place on the screen. */
  private placeOf(point: Point): { x: number; y: number } {
    const { viewport, deviceScaleFactor } = SCREENS[this.device]
    const at = { x: point[0] / deviceScaleFactor, y: point[1] / deviceScaleFactor }
    if (at.x < 0 || at.y < 0 || at.x >= viewport.width || at.y >= viewport.height) throw new Refused(`the picture is ${viewport.width * deviceScaleFactor} by ${viewport.height * deviceScaleFactor}, so that place is off it.`)
    return at
  }

  private async tap({ words, point }: { words?: string; point?: Point }, truth: Truth) {
    let at: { x: number; y: number }
    if (point) at = this.placeOf(point)
    else {
      const places = await this.looking(() => this.page.evaluate(placesOf, words!))
      if (places.length === 0) throw new Refused(`nothing on the screen says exactly "${words}". Give all of its words, or tap its place with "point".`)
      if (places.length > 1) throw new Refused(`"${words}" is on the screen ${places.length} times. Say which with "point".`)
      at = places[0]!
    }
    const label = await this.toPress(at, truth)
    this.tapped = label.slice(0, 80)
    this.touched = { page: this.page, at }
    if (SCREENS[this.device].hasTouch) await this.page.touchscreen.tap(at.x, at.y)
    else await this.page.mouse.click(at.x, at.y)
  }

  private async press(key: string, truth: Truth) {
    if (key === 'Enter') await this.toPress(null, truth)
    await this.page.keyboard.press(key)
  }

  /** The words of what a tap at this place, or Enter, is about to press, refused while it would buy what they have not said yes to. */
  private async toPress(at: { x: number; y: number } | null, truth: Truth): Promise<string> {
    const { label, part } = await this.looking(() => this.page.evaluate(labelOf, at))
    const buys = this.setup.buying?.tapped(label, truth, part) ?? []
    const answer = ({ name, as }: { name: string; as: string }) => this.decided.get(name)?.get(as)
    this.asked = buys.filter((one) => answer(one) !== 'yes')
    const undecided = this.asked.filter((one) => answer(one) === undefined)
    if (undecided.length > 0) throw new Refused(askWhether(undecided.map(({ name }) => name)))
    if (this.asked.length > 0) throw new Refused(`that would buy ${this.asked.map((one) => `${one.name}, to which you said "${answer(one)}"`).join(', and ')}. If you changed your mind, say so first, with another "decide".`)
    this.buys = buys.map(({ name }) => name)
    return label
  }

  private async type(text: string, replace: boolean) {
    const typing = await this.page.evaluate(() => {
      const focused = document.activeElement
      return focused instanceof HTMLTextAreaElement || (focused instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit'].includes(focused.type)) || (focused instanceof HTMLElement && focused.isContentEditable)
    })
    if (!typing) throw new Refused('no box is ready to type in. Tap one first.')
    if (replace) await this.page.keyboard.press('ControlOrMeta+a')
    await this.page.keyboard.type(text, { delay: 20 })
  }

  private async scroll(to: 'down' | 'up' | 'top' | 'bottom', point?: Point) {
    const at = point ? this.placeOf(point) : this.touched?.page === this.page ? this.touched.at : null
    await this.page.evaluate(scrollNearest, { to, places: at ? [at] : [] })
  }

  private async back() {
    const { pages } = this.seats.get(this.device)!
    if (pages.length > 1) {
      await pages.at(-1)!.close()
      // A browser on a screen tells the page under a closed one that it is back; this one, which has no window, does not.
      await this.page.evaluate(() => {
        window.dispatchEvent(new Event('focus'))
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      })
      return
    }
    // Asked before moving, since going and coming again would load the app anew. Before the app there is only the browser's empty first page.
    const { currentIndex, entries } = await historyOf(this.page)
    if ((entries[currentIndex - 1]?.url ?? 'about:blank') === 'about:blank') throw new Refused('there is nothing to go back to.')
    await this.page.goBack({ waitUntil: 'domcontentloaded' })
  }

  private async reopen() {
    const seat = this.seats.get(this.device)!
    for (const over of seat.pages.slice(1)) await over.close()
    this.touched = null
    // Someone not in the app yet goes in by their first page again, since they may have no other way. Later it is the app's
    // front, since an invitation already used would only turn them away.
    if (placeAt(this.page.url()) === seat.door) await this.openFirst(seat)
    else await this.load(this.page, this.setup.address)
    // An app just opened has nothing behind it.
    await onHistory(this.page, (browser) => browser.send('Page.resetNavigationHistory'))
  }

  /**
   * The screen as it is, with the typing line drawn steady, so its blink is not taken for a change, and what is really so,
   * asked for as the picture is begun and not once it is done: what lands in between would make either look wrong. A picture
   * begun as another page takes this one's place can never come, so it is given up after a few seconds and both are asked for again.
   */
  private shoot = () => this.looking(() => Promise.all([this.page.screenshot({ timeout: 5000, caret: 'initial', style: '* { caret-animation: manual !important }' }), this.setup.truth()]))

  /** Does something that only looks at the page, and again when the page moved on underneath it. Never for what changes the app. */
  private async looking<Result>(look: () => Promise<Result>): Promise<Result> {
    for (let tries = 1; ; tries += 1) {
      await this.elsewhere
      await this.page.waitForLoadState('domcontentloaded')
      try {
        return await look()
      } catch (error) {
        if (tries === 5 || !/context was destroyed|Cannot find context|Unable to capture screenshot|navigat|Timeout/i.test(String(error))) throw error
        await Bun.sleep(100)
      }
    }
  }

  /** The screen a moment after the act and, when it has changed, a few seconds later, and what was really so at each. */
  private async pictures(): Promise<{ names: string[]; atOnce: Truth; later: Truth }> {
    const [soon, afterwards] = this.setup.pictureAfter ?? [800, 5000]
    this.count += 1
    const name = String(this.count).padStart(3, '0')
    await this.page.waitForLoadState('domcontentloaded')
    await Bun.sleep(soon)
    const [first, atOnce] = await this.shoot()
    writeFileSync(join(this.setup.pictures, `${name}.png`), first)
    await Bun.sleep(afterwards - soon)
    const [second, later] = await this.shoot()
    if (second.equals(first)) return { names: [`${name}.png`], atOnce, later }
    writeFileSync(join(this.setup.pictures, `${name}-later.png`), second)
    return { names: [`${name}.png`, `${name}-later.png`], atOnce, later }
  }
}

