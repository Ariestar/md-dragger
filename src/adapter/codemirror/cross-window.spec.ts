import type { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { nativePointerEvent, pointerInput } from './pointer-input';
import { locateEditor, pointerDocument, registerView, viewAtPoint } from './views';

// Hosts can move an editor into another document after building it: Obsidian
// builds a canvas card's editor in the main window, then moves it into the
// card's iframe. Plain EventTargets stand in for the windows here.

type FakeDocument = EventTarget & { visibilityState: string; defaultView: FakeWindow };
type FakeWindow = EventTarget & { document: FakeDocument };

function fakeWindow(): FakeWindow {
    const win = new EventTarget() as FakeWindow;
    win.document = Object.assign(new EventTarget(), { visibilityState: 'visible', defaultView: win });
    return win;
}

function editorIn(win: FakeWindow) {
    const dom = Object.assign(new EventTarget(), { ownerDocument: win.document });
    return {
        view: { dom } as unknown as EditorView,
        moveTo: (next: FakeWindow) => {
            dom.ownerDocument = next.document;
        },
    };
}

/** A pointer event as another window would create it: not an instance of this realm's PointerEvent. */
function pointer(type: string, pointerType = 'mouse'): Event {
    return Object.assign(new Event(type), { clientX: 5, clientY: 6, pointerId: 1, pointerType, button: 0 });
}

describe('adapter/codemirror pointerInput across windows', () => {
    it('moves its window listeners to the window that owns the editor when it is pressed', () => {
        const main = fakeWindow();
        const frame = fakeWindow();
        const { view, moveTo } = editorIn(main);
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onPress(() => seen.push('press'));
        input.onMove(() => seen.push('move'));
        input.onRelease(() => seen.push('release'));
        input.onEscape(() => {
            seen.push('escape');
            return false;
        });

        moveTo(frame);
        view.dom.dispatchEvent(pointer('pointerdown'));
        main.dispatchEvent(pointer('pointermove'));
        frame.dispatchEvent(pointer('pointermove'));
        frame.dispatchEvent(pointer('pointerup'));
        frame.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));

        expect(seen).toEqual(['press', 'move', 'release', 'escape']);
    });

    it("cancels on the owning window's blur and its document's visibility change", () => {
        const frame = fakeWindow();
        const { view, moveTo } = editorIn(fakeWindow());
        const input = pointerInput(view);
        let cancels = 0;
        input.onPress(() => {});
        input.onCancel(() => {
            cancels++;
        });

        moveTo(frame);
        view.dom.dispatchEvent(pointer('pointerdown'));
        // Moving into a pop-out blurs the source window while the pointer is still down.
        frame.dispatchEvent(new Event('blur'));
        expect(cancels).toBe(0);
        frame.document.visibilityState = 'hidden';
        frame.document.dispatchEvent(new Event('visibilitychange'));

        expect(cancels).toBe(1);
    });

    it('cancels a touch pointercancel even when another editor window exists', () => {
        const main = fakeWindow();
        const frame = fakeWindow();
        const { view } = editorIn(main);
        const other = editorIn(frame);
        const input = pointerInput(view);
        let cancels = 0;
        const unregister = registerView(other.view);
        input.onPress(() => {});
        input.onCancel(() => {
            cancels++;
        });

        try {
            view.dom.dispatchEvent(pointer('pointerdown', 'touch'));
            main.dispatchEvent(pointer('pointercancel', 'touch'));

            expect(cancels).toBe(1);
        } finally {
            unregister();
        }
    });

    it('ignores pointercancel from a different pointer', () => {
        const { view } = editorIn(fakeWindow());
        const input = pointerInput(view);
        let cancels = 0;
        input.onPress(() => {});
        input.onCancel(() => {
            cancels++;
        });

        view.dom.dispatchEvent(pointer('pointerdown', 'touch'));
        view.dom.ownerDocument.defaultView?.dispatchEvent(
            Object.assign(pointer('pointercancel', 'touch'), { pointerId: 2 }),
        );

        expect(cancels).toBe(0);
    });

    it('keeps the active pointer when a different pointer releases', () => {
        const { view } = editorIn(fakeWindow());
        const input = pointerInput(view);
        let cancels = 0;
        input.onPress(() => {});
        input.onRelease(() => {});
        input.onCancel(() => {
            cancels++;
        });

        view.dom.dispatchEvent(pointer('pointerdown', 'touch'));
        const win = view.dom.ownerDocument.defaultView as unknown as EventTarget;
        win.dispatchEvent(Object.assign(pointer('pointerup', 'touch'), { pointerId: 2 }));
        win.dispatchEvent(pointer('pointercancel', 'touch'));

        expect(cancels).toBe(1);
    });

    it('ignores non-primary presses while tracking the active pointer', () => {
        const { view } = editorIn(fakeWindow());
        const input = pointerInput(view);
        let presses = 0;
        let cancels = 0;
        input.onPress(() => {
            presses++;
        });
        input.onRelease(() => {});
        input.onCancel(() => {
            cancels++;
        });

        view.dom.dispatchEvent(pointer('pointerdown', 'touch'));
        view.dom.dispatchEvent(Object.assign(pointer('pointerdown', 'mouse'), { pointerId: 2, button: 2 }));
        const win = view.dom.ownerDocument.defaultView as unknown as EventTarget;
        win.dispatchEvent(pointer('pointercancel', 'touch'));

        expect(presses).toBe(1);
        expect(cancels).toBe(1);
    });

    it('cancels a touch gesture when the window loses focus with its pointer identity', () => {
        const frame = fakeWindow();
        const { view, moveTo } = editorIn(fakeWindow());
        const input = pointerInput(view);
        let cancels = 0;
        let cancelled: { id: number; type: string | null } | null = null;
        input.onPress(() => {});
        input.onCancel((event) => {
            cancels++;
            cancelled = event.pointer;
        });

        moveTo(frame);
        view.dom.dispatchEvent(pointer('pointerdown', 'touch'));
        frame.dispatchEvent(new Event('blur'));

        expect(cancels).toBe(1);
        expect(cancelled).toEqual({ id: 1, type: 'touch' });
    });

    it('receives pointerup on a window that was already listening before release was registered', () => {
        const { view } = editorIn(fakeWindow());
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onMove(() => seen.push('move'));
        input.onRelease(() => seen.push('release'));

        view.dom.ownerDocument.defaultView?.dispatchEvent(pointer('pointerup'));

        expect(seen).toEqual(['release']);
    });

    it('keeps the active drag when another pointer moves with no buttons', () => {
        const { view } = editorIn(fakeWindow());
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onPress(() => {});
        input.onMove((event) => seen.push(`${event.pointer.id}:${event.buttons}`));

        view.dom.dispatchEvent(pointer('pointerdown'));
        const win = view.dom.ownerDocument.defaultView;
        win?.dispatchEvent(Object.assign(pointer('pointermove'), { buttons: 1 }));
        win?.dispatchEvent(Object.assign(pointer('pointermove'), { pointerId: 2, buttons: 0 }));
        win?.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Alt', altKey: true }));

        expect(seen).toEqual(['1:1', '2:0', '1:1']);
    });

    it('resolves a modifier-key move in the document of the last pointer move', () => {
        const main = fakeWindow();
        Object.assign(main, { screenX: 0, screenY: 0, innerWidth: 800, innerHeight: 600 });
        const popout = fakeWindow();
        Object.assign(popout, { screenX: 900, screenY: 50, innerWidth: 800, innerHeight: 600 });
        const { view } = editorIn(main);
        const unregister = registerView({
            dom: { ownerDocument: popout.document },
        } as unknown as EditorView);
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onPress(() => {});
        input.onMove(() => {
            seen.push(pointerDocument() === popout.document ? 'popout' : 'other');
        });

        view.dom.dispatchEvent(pointer('pointerdown'));
        main.dispatchEvent(
            Object.assign(pointer('pointermove'), {
                view: main,
                clientX: 1100,
                clientY: 90,
                screenX: 1100,
                screenY: 90,
                buttons: 1,
            }),
        );
        main.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Alt', altKey: true }));
        unregister();

        expect(seen).toEqual(['popout', 'popout']);
    });

    it('forwards buttons on a move and does not cancel from the adapter', () => {
        const { view } = editorIn(fakeWindow());
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onPress(() => seen.push('press'));
        input.onMove((event) => seen.push(String(event.buttons)));
        input.onCancel(() => seen.push('cancel'));

        view.dom.dispatchEvent(pointer('pointerdown'));
        view.dom.ownerDocument.defaultView?.dispatchEvent(Object.assign(pointer('pointermove'), { buttons: 0 }));

        expect(seen).toEqual(['press', '0']);
    });

    it('reports a move that left the press window in the pop-out viewport', () => {
        const main = fakeWindow();
        Object.assign(main, { screenX: 0, screenY: 0, innerWidth: 800, innerHeight: 600 });
        const popout = fakeWindow();
        Object.assign(popout, { screenX: 900, screenY: 50, innerWidth: 800, innerHeight: 600 });
        const { view } = editorIn(main);
        const unregister = registerView({
            dom: { ownerDocument: popout.document },
        } as unknown as EditorView);
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onPress(() => {});
        input.onMove((event) => {
            seen.push(`${event.point.x},${event.point.y}`);
            seen.push(pointerDocument() === popout.document ? 'popout' : 'other');
        });

        view.dom.dispatchEvent(pointer('pointerdown'));
        main.dispatchEvent(
            Object.assign(pointer('pointermove'), {
                view: main,
                clientX: 1100,
                clientY: 90,
                screenX: 1100,
                screenY: 90,
                buttons: 1,
            }),
        );
        unregister();

        expect(seen).toEqual(['200,40', 'popout']);
    });

    it('keeps a move that is still inside the press window in that window', () => {
        const main = fakeWindow();
        Object.assign(main, { screenX: 0, screenY: 0, innerWidth: 800, innerHeight: 600 });
        const popout = fakeWindow();
        Object.assign(popout, { screenX: 0, screenY: 0, innerWidth: 800, innerHeight: 600 });
        const { view } = editorIn(main);
        const unregister = registerView({
            dom: { ownerDocument: popout.document },
        } as unknown as EditorView);
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onMove((event) => {
            seen.push(`${event.point.x},${event.point.y}`);
            seen.push(pointerDocument() === main.document ? 'main' : 'other');
        });

        main.dispatchEvent(
            Object.assign(pointer('pointermove'), {
                view: main,
                clientX: 12,
                clientY: 8,
                screenX: 12,
                screenY: 8,
                buttons: 1,
            }),
        );
        unregister();

        expect(seen).toEqual(['12,8', 'main']);
    });

    it('hears a move in another editor window', () => {
        const main = fakeWindow();
        const popout = fakeWindow();
        const { view } = editorIn(main);
        const unregister = registerView({
            dom: { ownerDocument: popout.document },
        } as unknown as EditorView);
        const input = pointerInput(view);
        const seen: string[] = [];
        input.onPress(() => {});
        input.onMove(() => seen.push('move'));

        view.dom.dispatchEvent(pointer('pointerdown'));
        popout.dispatchEvent(pointer('pointermove'));
        unregister();

        expect(seen).toEqual(['move']);
    });

    it('stops listening on the window it is bound to when unsubscribed', () => {
        const frame = fakeWindow();
        const { view, moveTo } = editorIn(fakeWindow());
        const input = pointerInput(view);
        let moves = 0;
        input.onPress(() => {});
        const off = input.onMove(() => {
            moves++;
        });
        moveTo(frame);
        view.dom.dispatchEvent(pointer('pointerdown'));

        off();
        frame.dispatchEvent(pointer('pointermove'));

        expect(moves).toBe(0);
    });

    it("accepts pointer events from another window's realm", () => {
        const event = pointer('pointerdown');
        expect(nativePointerEvent(event)).toBe(event);
        expect(nativePointerEvent(new Event('pointerdown'))).toBeNull();
    });
});

describe('adapter/codemirror viewAtPoint', () => {
    let unregister: (() => void)[] = [];
    afterEach(() => {
        for (const off of unregister) off();
        unregister = [];
    });

    // Two editors in different documents can cover the same coordinates: a
    // card's iframe-local point also names a spot in the main window.
    function editorAt(doc: Document): EditorView {
        const view = {
            dom: {
                ownerDocument: doc,
                contains: () => false,
                getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100 }),
            },
        } as unknown as EditorView;
        unregister.push(registerView(view));
        return view;
    }

    it('only considers editors in the given document', () => {
        const main = { elementFromPoint: () => null } as unknown as Document;
        const frame = { elementFromPoint: () => null } as unknown as Document;
        const inMain = editorAt(main);
        const inFrame = editorAt(frame);

        expect(viewAtPoint(10, 10, frame)).toBe(inFrame);
        expect(viewAtPoint(10, 10, main)).toBe(inMain);
    });

    it('hit-tests in the given document', () => {
        const hit = {};
        const frame = { elementFromPoint: () => hit } as unknown as Document;
        editorAt({ elementFromPoint: () => null } as unknown as Document);
        const inFrame = editorAt(frame);
        (inFrame.dom as unknown as { contains: (node: unknown) => boolean }).contains = (node) => node === hit;

        expect(viewAtPoint(10, 10, frame)).toBe(inFrame);
    });

    it('descends into an iframe and reports coordinates in that editor', () => {
        const innerHit = {};
        const inner = {
            elementFromPoint: () => innerHit,
        } as unknown as Document;
        const frame = {
            tagName: 'IFRAME',
            contentDocument: inner,
            clientLeft: 0,
            clientTop: 0,
            offsetWidth: 100,
            offsetHeight: 40,
            getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 80 }),
        };
        const main = { elementFromPoint: () => frame } as unknown as Document;
        const inFrame = editorAt(inner);
        (inFrame.dom as unknown as { contains: (node: unknown) => boolean }).contains = (node) => node === innerHit;

        expect(locateEditor(110, 60, main)).toEqual({ view: inFrame, x: 50, y: 20 });
    });

    it('maps a point that has left an iframe back onto the parent editor', () => {
        const parentHit = {};
        const parent = {
            elementFromPoint: () => parentHit,
        } as unknown as Document;
        const frame = {
            ownerDocument: parent,
            clientLeft: 0,
            clientTop: 0,
            offsetWidth: 100,
            offsetHeight: 40,
            getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 40 }),
        };
        const card = {
            elementFromPoint: () => null,
            defaultView: { frameElement: frame },
        } as unknown as Document;
        const outside = editorAt(parent);
        (outside.dom as unknown as { contains: (node: unknown) => boolean }).contains = (node) => node === parentHit;

        expect(locateEditor(-10, 5, card)).toEqual({ view: outside, x: 0, y: 25 });
    });
});
