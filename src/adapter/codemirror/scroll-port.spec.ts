import { describe, expect, it } from 'vitest';
import { scrollPort } from './scroll-port';

const cfg = { edgeZonePx: 60, maxSpeedPx: 12 };

function scroller(top = 100, bottom = 500): HTMLElement {
    return {
        scrollTop: 200,
        isConnected: true,
        getBoundingClientRect: () => ({ top, bottom, left: 0, right: 400, width: 400, height: bottom - top }),
    } as unknown as HTMLElement;
}

function doc(hit: Element | null): Document {
    return { elementFromPoint: () => hit } as unknown as Document;
}

describe('adapter/codemirror scrollPort', () => {
    it('scrolls up when the pointer is above the scroller, including outside its box', () => {
        const el = scroller();
        const port = scrollPort(() => doc({ closest: () => el } as unknown as Element));

        port.nudge({ x: 20, y: 20 }, cfg);
        expect(el.scrollTop).toBeLessThan(200);

        const previous = el.scrollTop;
        port.nudge({ x: 20, y: -50 }, cfg);
        expect(el.scrollTop).toBe(previous - cfg.maxSpeedPx);
    });

    it('scrolls down at the bottom edge but not in the middle', () => {
        const el = scroller();
        const port = scrollPort(() => doc({ closest: () => el } as unknown as Element));

        port.nudge({ x: 20, y: 300 }, cfg);
        expect(el.scrollTop).toBe(200);

        port.nudge({ x: 20, y: 520 }, cfg);
        expect(el.scrollTop).toBe(212);
    });

    it('keeps scrolling the last scroller when the pointer moves onto app chrome', () => {
        const el = scroller();
        let hit: Element | null = { closest: () => el } as unknown as Element;
        const port = scrollPort(() => doc(hit));

        port.nudge({ x: 20, y: 120 }, cfg);
        const afterTop = el.scrollTop;
        hit = null;
        port.nudge({ x: 20, y: 40 }, cfg);

        expect(el.scrollTop).toBe(afterTop - cfg.maxSpeedPx);
    });
});
