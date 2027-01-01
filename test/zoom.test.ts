import { describe, expect, test } from 'bun:test';
import { clamp, doubleTap, DOUBLE_TAP, fitted, glide, MOST, pair, refit, rest, settle, stretched, wheelFactor, wheelPixels, zoomAround } from '../web/zoom';

// The arithmetic of app-kit/web's PinchZoom (web/zoom.ts), moved with it from metamax's photo zoom. The gestures themselves run
// in a browser (web/e2e/pinch-zoom.e2e.ts).

const box = { width: 400, height: 700 };
const picture = fitted({ width: 300, height: 500 }, box);

describe('something zoomed by itself', () => {
  test('fits whole in its box, centered', () => {
    expect(picture).toEqual({ width: 400, height: 400 * 500 / 300 });
    expect(rest(picture, box)).toEqual({ scale: 1, x: 0, y: (700 - picture.height) / 2 });
    expect(fitted({ width: 1000, height: 100 }, box)).toEqual({ width: 400, height: 40 });
    // A size not known yet, as a video's before it plays: the whole box.
    expect(fitted({ width: 0, height: 0 }, box)).toEqual(box);
  });

  test('a pinch keeps the spot under the fingers where it is', () => {
    const from = rest(picture, box);
    const at = { x: 120, y: 300 };
    const spot = { x: (at.x - from.x) / from.scale, y: (at.y - from.y) / from.scale };
    const v = zoomAround(from, 3, at);
    expect(v.scale).toBe(3);
    expect(v.x + spot.x * v.scale).toBeCloseTo(at.x);
    expect(v.y + spot.y * v.scale).toBeCloseTo(at.y);
  });

  test('kept in its box: centered on a side it is narrower than, edges past the box on a side it covers', () => {
    expect(clamp({ scale: 1, x: 50, y: 0 }, picture, box)).toEqual(rest(picture, box));
    const zoomed = clamp({ scale: 2, x: 30, y: -2000 }, picture, box);
    expect(zoomed.x).toBe(0);
    expect(zoomed.y).toBe(700 - picture.height * 2);
    expect(clamp({ scale: 2, x: -150, y: -300 }, picture, box)).toEqual({ scale: 2, x: -150, y: -300 });
  });

  test('a pinch may go past fitted and the most while the fingers are down, and settles back on release', () => {
    expect(stretched(0.2)).toBeGreaterThan(0.5);
    expect(stretched(0.2)).toBeLessThan(1);
    expect(stretched(50)).toBeGreaterThan(MOST);
    expect(stretched(50)).toBeLessThan(MOST * 2);
    expect(settle({ scale: 0.8, x: 40, y: 90 }, { x: 200, y: 350 }, picture, box)).toEqual(rest(picture, box));
    expect(settle({ scale: 6, x: -1000, y: -1000 }, { x: 200, y: 350 }, picture, box).scale).toBe(MOST);
    expect(settle({ scale: 2, x: -150, y: -300 }, { x: 200, y: 350 }, picture, box)).toEqual({ scale: 2, x: -150, y: -300 });
  });

  test('a double tap zooms in about where it landed, and another from any zoom comes back to fitted', () => {
    const at = { x: 130, y: 300 };
    const from = rest(picture, box);
    const v = doubleTap(from, at, picture, box);
    expect(v.scale).toBe(DOUBLE_TAP);
    expect(v.x + ((at.x - from.x) / from.scale) * v.scale).toBeCloseTo(at.x);
    expect(doubleTap(v, at, picture, box)).toEqual(from);
    expect(doubleTap({ scale: 4, x: -300, y: -900 }, at, picture, box)).toEqual(from);
  });

  test('a pan let go glides on with its speed, and stops at the edge', () => {
    const v = { scale: 2, x: -200, y: -300 };
    expect(glide(v, { x: 0.5, y: 0 }, picture, box).x).toBe(-200 + 0.5 * 200);
    expect(glide(v, { x: 5, y: 0 }, picture, box).x).toBe(0);
    expect(glide(v, { x: 0, y: -50 }, picture, box).y).toBe(700 - picture.height * 2);
  });

  test('a pinch on a trackpad zooms by its own scale; a mouse notch or a line is held to a small step', () => {
    // Chrome sends a pinch to 1.1 times as deltaY = 100 · ln(1 / 1.1).
    expect(wheelFactor(100 * Math.log(1 / 1.1), 0)).toBeCloseTo(1.1);
    expect(wheelFactor(-100 * Math.log(1 / 1.1), 0)).toBeCloseTo(1 / 1.1);
    expect(wheelFactor(-100, 0)).toBeCloseTo(Math.exp(0.5));
    expect(wheelFactor(100, 0)).toBeCloseTo(Math.exp(-0.5));
    expect(wheelFactor(-3, 1)).toBeCloseTo(Math.exp(0.5));
    expect(wheelFactor(0, 0)).toBe(1);
  });

  test('two touches: how far apart, and the point between', () => {
    expect(pair({ x: 0, y: 0 }, { x: 30, y: 40 })).toEqual({ distance: 50, middle: { x: 15, y: 20 } });
  });

  test('a new size or a turned box keeps the zoom and what is in the middle', () => {
    const was = { content: picture, box };
    const zoomed = { scale: 5, x: -900, y: -1600 };
    const middle = (v: { scale: number; x: number; y: number }, content: typeof picture, room: typeof box) => ({
      across: (room.width / 2 - v.x) / (content.width * v.scale),
      down: (room.height / 2 - v.y) / (content.height * v.scale),
    });
    const turned = { width: 700, height: 400 };
    const content = fitted({ width: 300, height: 500 }, turned);
    const v = refit(zoomed, was, content, turned);
    expect(v.scale).toBe(5);
    expect(middle(v, content, turned).across).toBeCloseTo(middle(zoomed, picture, box).across);
    expect(middle(v, content, turned).down).toBeCloseTo(middle(zoomed, picture, box).down);
    // The same size again moves nothing, one at fitted stays fitted, and no gap is left at an edge.
    expect(refit(zoomed, was, picture, box)).toEqual(zoomed);
    expect(refit(rest(picture, box), was, content, turned)).toEqual(rest(content, turned));
    expect(refit({ scale: 2, x: 0, y: -100 }, was, content, turned).x).toBe(clamp({ scale: 2, x: 400, y: 0 }, content, turned).x);
    // The first size it is given, from none.
    const none = { width: 0, height: 0 };
    expect(refit({ scale: 1, x: 0, y: 0 }, { content: none, box: none }, picture, box)).toEqual(rest(picture, box));
  });

  test("a wheel's lines and pages are read as pixels", () => {
    expect([wheelPixels(3, 0), wheelPixels(3, 1), wheelPixels(1, 2)]).toEqual([3, 60, 400]);
  });
});
