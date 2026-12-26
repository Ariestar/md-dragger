import type { ScrollPort } from '../../runtime/modules';

// Edge auto-scroll port for a CodeMirror view: scrolls the .cm-scroller
// under the pointer (CM6's native scroll container). The platform DOM lives
// here in the adapter; the engine's autoScroll module only drives the loop.
// getDoc defaults to the main document; hosts with pop-out windows pass the
// active document getter so cross-window drags still hit the right scroller.

export function scrollPort(getDoc: () => Document = () => document): ScrollPort {
    let lastScroller: HTMLElement | null = null;
    return {
        nudge(point, cfg) {
            const doc = getDoc();
            const hit = doc.elementFromPoint(point.x, point.y);
            const under = hit?.closest('.cm-scroller') as HTMLElement | null;
            const cached = lastScroller;
            const scroller = under ?? (cached?.isConnected && cached.ownerDocument === doc ? cached : null);
            if (!scroller) return;
            lastScroller = scroller;
            if (!(cfg.edgeZonePx > 0) || !(cfg.maxSpeedPx > 0)) return;
            const rect = scroller.getBoundingClientRect();
            const top = point.y - rect.top;
            const bottom = rect.bottom - point.y;
            let dy = 0;
            if (point.y < rect.top) {
                dy = -cfg.maxSpeedPx;
            } else if (point.y > rect.bottom) {
                dy = cfg.maxSpeedPx;
            } else if (top < cfg.edgeZonePx) {
                dy = -cfg.maxSpeedPx * Math.min(1, Math.max(0, 1 - top / cfg.edgeZonePx));
            } else if (bottom < cfg.edgeZonePx) {
                dy = cfg.maxSpeedPx * Math.min(1, Math.max(0, 1 - bottom / cfg.edgeZonePx));
            }
            if (dy !== 0) scroller.scrollTop += dy;
        },
    };
}
