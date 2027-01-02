// Plays AI testers at a made-up shop for people-buying.e2e.ts, which runs it under Bun, since the driver (web/people/person.ts)
// needs Bun and Playwright's tests run under Node. Each case is one person at one page, and the shop is a plain object changed
// between two acts, so what is told and recorded is the driver's alone. Prints, for each case, what the person was told,
// by the name given to the act, and the lines of their record. Run as: bun people-buying-child.ts <an empty folder>
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { Day } from '../people/day.ts';
import { onlyTheApp, SimulatedPerson, type Buying, type RecordLine, type Task } from '../people/person.ts';

type Shop = { cart: { name: string; as: string }[]; offers: string[]; landed: number };
type Player = { act: (name: string, input: object) => Promise<void>; decide: (name: string, things: string[], buy?: string) => Promise<void>; shop: Shop };

const THOUGHT = { lastTap: 'It did what I asked.', sure: 4, confusion: 'none' };
const WAIT = { do: 'wait', seconds: 1, ...THOUGHT };
const FINISH = { do: 'finish', answer: 'Done.', why: 'It says so.', ...THOUGHT };
const REPORT = { do: 'report', problems: [], instead: 'No.' };
const tap = (words: string) => ({ do: 'tap', words, ...THOUGHT });
// In the picture's own pixels, of which a computer's has one and a half for each of the page's.
const at = (x: number, y: number): [number, number] => [x * 1.5, y * 1.5];

const placed = (top: number, html: string) => `<div style="position:absolute;left:0;top:${top}px">${html}</div>`;
const ADD_ALL = '<button style="width:200px;height:40px">Add all 3 to cart</button>';
const PAGES: Record<string, string> = {
  '/parts': `<section aria-label="Groceries">${placed(0, ADD_ALL)}</section><section aria-label="Everything else">${placed(100, ADD_ALL)}${placed(200, '<form onsubmit="return false"><input placeholder="A note"><button>Add all 3 to cart</button></form>')}</section>${placed(300, ADD_ALL)}`,
  // Soap is at the bottom of a list that scrolls by itself, over the words that follow the list, and Limes far down the page.
  '/seen': '<div style="height:200px;width:300px;overflow-y:auto"><div style="height:350px">Shelf</div><p>Soap</p></div><div style="height:300px">Notes</div><p>Bananas</p><p>Pears</p><p style="margin-top:3000px">Limes</p>',
  // Tofu is under a sheet that covers the page, and only the first lines of Oat flakes and Rye crackers are above the edge of their lists, and the
  // lower part of Sunflower seeds is below the edge of its own. The
  // app itself cuts the two names after it short, one after two lines and one with "…". All but the start of Chickpeas is covered, and
  // all but the start of Dried figs is past the side of its list. Olives is at the top of a part far taller than the window.
  '/covered': '<p><span>Tofu</span></p><div style="height:20px;width:50px;overflow:hidden"><div style="height:20px;line-height:20px;overflow-y:auto"><p style="margin:0">Oat flakes</p></div></div><div style="width:50px;height:20px;line-height:20px;overflow-y:auto">Rye crackers</div><div style="height:12px;width:200px;line-height:20px;overflow-y:auto">Sunflower seeds</div><div style="width:60px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">Barley soup with herbs and cream</div><div style="width:60px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"><a>Buckwheat noodles from the north</a></div><div style="position:relative;width:200px"><span>Chickpeas in salted water</span><div style="position:absolute;top:0;left:40px;width:160px;height:20px;background:#fff"></div></div><div style="width:60px;overflow-x:auto;white-space:nowrap"><span>Dried figs from the south</span></div><div style="height:3000px">Olives</div><div id="sheet" style="position:fixed;inset:0;background:#fff"><button onclick="sheet.remove()">Close</button></div><div id="shade" style="position:fixed;inset:0;background:rgba(0,0,0,0.3);pointer-events:none"></div>',
  '/offers': ['White Rolls', 'Plain Buns', 'Seeded Buns', 'Red Penne', 'Blue Penne', 'Green Penne', 'Mint Tea', 'Iced Mint Tea', 'Black Tea', 'White Beans', 'Farfalle'].map((name) => `<button>${name}</button> `).join('') + '<button>Help</button>',
  '/pictures': '<p>Shelf</p>',
};

const ROWS: Buying<Shop> = {
  things: ({ offers }) => [
    { name: 'Rolls', as: ['', 'White Rolls'] },
    { name: 'Buns', as: ['', 'Plain Buns', 'Seeded Buns'] },
    { name: 'Penne', as: ['', ...offers] },
    { name: 'Tea', as: ['', 'Mint Tea', 'Iced Mint Tea', 'Black Tea'] },
    { name: 'Beans', as: ['', 'White Beans'] },
    { name: 'Pasta', as: ['', 'Farfalle'] },
  ],
  tapped: (label, shop) => ROWS.things(shop).filter(({ as }) => as.includes(label)).map(({ name }) => ({ name, as: label })),
  got: ({ cart }) => cart,
};
const IN_PARTS: Buying<Shop> = {
  things: () => [],
  tapped: (label, _, part) => (label === 'Add all 3 to cart' ? [{ name: `What is in ${part ?? 'no part'}`, as: '' }] : []),
  got: () => [],
};
const CART_ALONE: Buying<Shop> = { things: () => [], tapped: () => [], got: ({ cart }) => cart };

const folder = process.argv[2]!;

async function play(browser: Browser, address: string, page: string, { buying, tasks = [{ words: 'Get some.', acts: 60 }] }: { buying?: Buying<Shop>; tasks?: Task[] }, day: (player: Player) => Promise<void>) {
  const own = join(folder, page);
  mkdirSync(own);
  const shop: Shop = { cart: [], offers: [], landed: 0 };
  const told: Record<string, string> = {};
  const person = await SimulatedPerson.open<Shop>(browser, {
    name: 'shopper',
    address,
    link: page,
    devices: ['computer'],
    tasks,
    day: new Day(),
    pictures: own,
    record: join(own, 'acts.jsonl'),
    // Something lands in the shop the moment each picture is done.
    prepare: async (context) => {
      context.on('page', (opened) => {
        const shoot = opened.screenshot.bind(opened);
        opened.screenshot = async (options) => {
          const picture = await shoot(options);
          shop.landed += 1;
          return picture;
        };
      });
    },
    truth: async () => structuredClone(shop),
    buying,
    pictureAfter: [10, 20],
  });
  const act = async (name: string, input: object) => {
    if (name in told) throw new Error(`two acts are called "${name}"`);
    told[name] = await person.act(input);
  };
  await act('start', { do: 'start' });
  await day({ shop, act, decide: (name, things, buy = 'yes') => act(name, { do: 'decide', things: things.map((thing) => ({ thing, getting: 'a box', buy, why: 'For dinner.' })) }) });
  await person.close();
  const lines = readFileSync(join(own, 'acts.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as RecordLine);
  return { told, lines };
}

const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => new Response(`<!doctype html><body style="margin:0">${PAGES[new URL(request.url).pathname] ?? ''}`, { headers: { 'content-type': 'text/html' } }) });
const address = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({ headless: true, args: onlyTheApp(address) });
try {
  const parts = await play(browser, address, '/parts', { buying: IN_PARTS }, async ({ act }) => {
    await act('groceries', { do: 'tap', point: at(50, 20), ...THOUGHT });
    await act('everything else', { do: 'tap', point: at(50, 120), ...THOUGHT });
    await act('no part', { do: 'tap', point: at(50, 320), ...THOUGHT });
    await act('note', tap('A note'));
    await act('enter', { do: 'press', key: 'Enter', ...THOUGHT });
  });

  const seen = await play(browser, address, '/seen', { buying: CART_ALONE, tasks: [{ words: 'Get some.', acts: 60 }, { words: 'Look again.', acts: 60 }] }, async ({ act, decide, shop }) => {
    shop.cart.push({ name: 'Limes', as: 'Limes' }, { name: 'Soap', as: 'Soap' }, { name: 'Salsa', as: 'Red Salsa' });
    await act('out of view', WAIT);
    await act('report too early', REPORT);
    await act('after that report', WAIT);
    await act('down the page', { do: 'scroll', to: 'bottom', ...THOUGHT });
    await act('before they answer', WAIT);
    await act('report too early, with a question open', REPORT);
    await decide('limes', ['Limes']);
    await act('back up', { do: 'scroll', to: 'top', ...THOUGHT });
    await act('down the list', { do: 'scroll', to: 'bottom', point: at(50, 100), ...THOUGHT });
    await decide('soap', ['Soap']);
    // In view, asked about, and gone from the cart before they answer.
    shop.cart.push({ name: 'Bananas', as: 'Bananas' });
    await act('bananas', WAIT);
    shop.cart.pop();
    await act('bananas gone', WAIT);
    // The same, for a line that takes another name.
    shop.cart.push({ name: 'Pears', as: 'Pears' });
    await act('pears', WAIT);
    shop.cart.splice(-1, 1, { name: 'Orchard bag', as: 'Orchard bag' });
    await act('pears renamed', WAIT);
    await act('an end refused for its own sake', { do: 'finish', answer: 'Done.', why: 'It says so.' });
    await act('after that end', WAIT);
    await act('give up', { do: 'give up', why: 'It is too slow.', ...THOUGHT });
    await decide('one of two', ['Salsa']);
    await decide('the other', ['Orchard bag'], 'no');
    await act('give up again', { do: 'give up', why: 'It is too slow.', ...THOUGHT });
    await act('second task', WAIT);
    // Lands after their last picture.
    shop.cart.push({ name: 'Rice', as: 'Rice' });
    await act('finish', FINISH);
    await decide('rice', ['Rice']);
    await act('finish again', FINISH);
    // And after their last task.
    shop.cart.push({ name: 'Mints', as: 'Mints' });
    await act('report', REPORT);
    await decide('mints', ['Mints'], 'not yet');
    await act('report again', REPORT);
    await decide('nothing left to answer', ['Mints']);
  });

  const covered = await play(browser, address, '/covered', { buying: CART_ALONE }, async ({ act, shop }) => {
    shop.cart.push({ name: 'Tofu', as: 'Tofu' }, ...['Oat flakes', 'Rye crackers', 'Sunflower seeds', 'Barley soup with herbs and cream', 'Buckwheat noodles from the north', 'Chickpeas in salted water', 'Dried figs from the south', 'Olives'].map((name) => ({ name, as: name })));
    await act('under the sheet', WAIT);
    await act('the sheet closed', tap('Close'));
  });

  const offers = await play(browser, address, '/offers', { buying: ROWS }, async ({ act, decide, shop }) => {
    await decide('rolls', ['Rolls'], 'not yet');
    await act('after a not yet', tap('White Rolls'));
    await decide('buns', ['Buns']);
    await act('after a yes', tap('Plain Buns'));
    await decide('no buns', ['Buns'], 'no');
    await act('after the yes is taken back', tap('Seeded Buns'));
    // Said before the row offered any, it is about none of them.
    await decide('penne', ['Penne']);
    shop.offers = ['Red Penne', 'Blue Penne', 'Green Penne'];
    await act('offered since', tap('Red Penne'));
    // A yes to what a refused tap would have bought is about that one.
    await decide('yes to red', ['Penne']);
    await act('red', tap('Red Penne'));
    await act('blue', tap('Blue Penne'));
    await decide('yes to green', ['Green Penne']);
    await act('green', tap('Green Penne'));
    await act('blue still', tap('Blue Penne'));
    await act('red still', tap('Red Penne'));
    await decide('tea', ['Tea']);
    await decide('no black', ['Black Tea'], 'no');
    await act('mint', tap('Mint Tea'));
    await act('black', tap('Black Tea'));
    await act('red after black', tap('Red Penne'));
    // Words that fit two of those offered: the no is about those two, and then the yes is.
    await decide('tea again', ['Tea']);
    await decide('no mint', ['mint'], 'no');
    await act('black after no mint', tap('Black Tea'));
    await act('iced mint', tap('Iced Mint Tea'));
    await decide('no tea', ['Tea'], 'no');
    await act('clears the refused tap', WAIT);
    await act('a button that buys nothing', tap('Help'));
    await decide('no tea at all', ['Tea'], 'no');
    await decide('yes to mint', ['mint']);
    await act('iced mint after all', tap('Iced Mint Tea'));
    await act('black never named', tap('Black Tea'));
    // Said after that refused tap, and still of the two it names alone.
    await decide('mint once more', ['mint']);
    await act('black still not named', tap('Black Tea'));
    // A product's whole name is that product, though the one just refused has a name within it.
    await decide('not the iced one', ['Iced Mint Tea'], 'no');
    await decide('no tea to begin again', ['Mint Tea'], 'no');
    await act('mint refused', tap('Mint Tea'));
    await decide('yes to the iced one', ['Iced Mint Tea']);
    await act('mint still refused', tap('Mint Tea'));
    await act('the iced one', tap('Iced Mint Tea'));
    // In the cart by its own name, which is not its row's: answered for with the row.
    await decide('pasta', ['Pasta']);
    await act('farfalle', tap('Farfalle'));
    shop.cart.push({ name: 'Farfalle', as: 'Farfalle' });
    await act('farfalle in the cart', WAIT);
    await decide('no white beans', ['White Beans'], 'no');
    await decide('beans', ['Beans']);
    await act('the latest counts', tap('White Beans'));
    // A thing in the cart with no product to tell it by is no row's.
    shop.cart.push({ name: 'Soap', as: '' });
    await act('no product to tell it by', FINISH);
  });

  const pictures = await play(browser, address, '/pictures', {}, async ({ act }) => {
    await act('wait', WAIT);
  });
  console.log(JSON.stringify({ parts, seen, covered, offers, pictures }));
} finally {
  await browser.close();
  await server.stop(true);
}
