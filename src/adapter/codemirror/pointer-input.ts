import type { EditorView } from '@codemirror/view';
import { pointInViewport, type Viewport } from '../../domain/viewport';
import type { InputSource, Point, Pointer } from '../../runtime';
import { liveViewWindows, pointerDocument, withPointerDocument } from './views';

type WindowBinding = {
    /** Picks the event target from the owner window: the window itself or its document. */
    on: (win: Window) => EventTarget;
    type: string;
    listener: EventListener;
    options: boolean | AddEventListenerOptions;
    /** Windows this binding is currently attached to. */
    windows: Set<Window>;
};

const theWindow = (win: Window): EventTarget => win;
const itsDocument = (win: Window): EventTarget => win.document;

/**
 * Adapt editor pointer events to subscribable input; each subscription returns
 * an unsubscribe callback. Moves and releases carry modifier state. While pressed,
 * modifier key changes replay the last active pointer move in its document.
 * Subscriptions requiring window listeners throw if the editor document has no window.
 */
export function pointerInput(view: EditorView): InputSource {
    // Window-level listeners follow the window that currently owns the editor.
    // A host may build the editor in one document and move it into another
    // after this input exists (Obsidian moves a canvas card's editor into the
    // card's iframe), so the owner is re-resolved on every press and the
    // listeners move over to it.
    const bindings = new Set<WindowBinding>();
    // Held from press until release. A mouse/pen drag can survive a pop-out
    // window blur; a touch stream cannot cross windows and is cancelled on blur.
    let pointerDown = false;
    let activePointerId: number | null = null;
    let activePointerType: string | null = null;
    let lastPoint: Point | null = null;
    let lastPointer: Pointer | null = null;
    let lastPointerDocument: Document | null = null;
    const clearPointer = () => {
        pointerDown = false;
        activePointerId = null;
        activePointerType = null;
        lastPoint = null;
        lastPointer = null;
        lastPointerDocument = null;
    };
    const ownerWindow = (): Window => {
        const win = view.dom.ownerDocument.defaultView;
        if (!win) throw new Error('md-dragger: editor document has no window');
        return win;
    };
    // Removal takes { capture } as an object: some EventTarget implementations
    // (Node 24) ignore a bare boolean there.
    const capture = (options: boolean | AddEventListenerOptions): EventListenerOptions => ({
        capture: typeof options === 'boolean' ? options : options.capture === true,
    });
    // The drag source's window plus every window that currently hosts an editor
    // (pop-out, card iframe). A pointer event's coordinates belong to the window
    // that received it.
    // Every binding is on the same set of windows: the editor's window and any
    // other window that currently hosts an editor. A newly registered binding
    // joins that set immediately — a window already being listened to must not
    // skip it, or pointerup never arrives and the drag stays held.
    const syncWindows = () => {
        const next = new Set<Window>([ownerWindow(), ...liveViewWindows()]);
        for (const binding of bindings) {
            for (const win of binding.windows) {
                if (next.has(win)) continue;
                binding.on(win).removeEventListener(binding.type, binding.listener, capture(binding.options));
                binding.windows.delete(win);
            }
            for (const win of next) {
                if (binding.windows.has(win)) continue;
                binding.on(win).addEventListener(binding.type, binding.listener, binding.options);
                binding.windows.add(win);
            }
        }
    };
    const listen = <E extends Event>(
        on: WindowBinding['on'],
        type: string,
        handler: (event: E) => void,
        options: boolean | AddEventListenerOptions,
    ): (() => void) => {
        const binding: WindowBinding = {
            on,
            type,
            listener: handler as EventListener,
            options,
            windows: new Set(),
        };
        bindings.add(binding);
        syncWindows();
        return () => {
            bindings.delete(binding);
            for (const win of binding.windows) {
                binding.on(win).removeEventListener(binding.type, binding.listener, capture(binding.options));
            }
            binding.windows.clear();
        };
    };
    const deliver = (event: Event, run: () => void) => {
        const win = (event as Event & { view?: Window | null }).view;
        withPointerDocument(win?.document ?? null, run);
    };
    // The press window keeps delivering the pointer after it has left, so the
    // screen position is what pointInViewport uses to pick a viewport.
    const measure = (win: Window): Viewport<Window> => ({
        id: win,
        left: win.screenX,
        top: win.screenY,
        width: win.innerWidth,
        height: win.innerHeight,
    });
    const deliverPointer = (event: PointerEvent, run: (point: { x: number; y: number }) => void) => {
        const originWin = event.view ?? null;
        const viewports = liveViewWindows().map(measure);
        const origin = originWin
            ? (viewports.find((viewport) => viewport.id === originWin) ?? measure(originWin))
            : null;
        const space = pointInViewport(origin, event.clientX, event.clientY, event.screenX, event.screenY, viewports);
        const doc = space?.viewport.id.document ?? originWin?.document ?? null;
        const point = space ? { x: space.x, y: space.y } : { x: event.clientX, y: event.clientY };
        withPointerDocument(doc, () => run(point));
    };

    return {
        onPress: (handler) => {
            const listener = (event: PointerEvent) => {
                if (event.button !== 0) return;
                clearPointer();
                pointerDown = true;
                activePointerId = event.pointerId;
                activePointerType = event.pointerType || null;
                syncWindows();
                deliver(event, () =>
                    handler({
                        point: { x: event.clientX, y: event.clientY },
                        pointer: { id: event.pointerId, type: event.pointerType },
                        button: event.button,
                        modifiers: {
                            altKey: event.altKey,
                            ctrlKey: event.ctrlKey,
                            metaKey: event.metaKey,
                            shiftKey: event.shiftKey,
                        },
                        native: event,
                        claim: () => claimPointerEvent(event),
                        capture: () => capturePointer(view.dom, event.pointerId),
                        releaseCapture: () => releasePointerCapture(view.dom, event.pointerId),
                    }),
                );
            };
            view.dom.addEventListener('pointerdown', listener, true);
            return () => view.dom.removeEventListener('pointerdown', listener, true);
        },
        onMove: (handler) => {
            const listener = (event: PointerEvent) => {
                if (event.buttons === 0 && event.pointerId === activePointerId) clearPointer();
                deliverPointer(event, (point) => {
                    const pointer = { id: event.pointerId, type: event.pointerType };
                    if (pointerDown && activePointerId === event.pointerId) {
                        lastPoint = point;
                        lastPointer = pointer;
                        lastPointerDocument = pointerDocument();
                    }
                    handler({
                        point,
                        pointer,
                        buttons: event.buttons,
                        modifiers: {
                            altKey: event.altKey,
                            ctrlKey: event.ctrlKey,
                            metaKey: event.metaKey,
                            shiftKey: event.shiftKey,
                        },
                        native: event,
                        claim: () => claimPointerEvent(event),
                    });
                });
            };
            const keyListener = (event: KeyboardEvent) => {
                if (!pointerDown || !lastPoint || !lastPointer) return;
                if (event.key === 'Alt' || event.key === 'Control' || event.key === 'Meta' || event.key === 'Shift') {
                    const point = lastPoint;
                    const pointer = lastPointer;
                    withPointerDocument(lastPointerDocument, () =>
                        handler({
                            point,
                            pointer,
                            buttons: 1,
                            modifiers: {
                                altKey: event.altKey,
                                ctrlKey: event.ctrlKey,
                                metaKey: event.metaKey,
                                shiftKey: event.shiftKey,
                            },
                            native: event,
                        }),
                    );
                }
            };
            const unlisten = [
                listen(theWindow, 'pointermove', listener, { capture: true, passive: false }),
                listen(theWindow, 'keydown', keyListener, true),
                listen(theWindow, 'keyup', keyListener, true),
            ];
            return () => {
                for (const off of unlisten) off();
            };
        },
        onRelease: (handler) => {
            const listener = (event: PointerEvent) => {
                if (event.pointerId === activePointerId) clearPointer();
                deliverPointer(event, (point) =>
                    handler({
                        point,
                        pointer: { id: event.pointerId, type: event.pointerType },
                        modifiers: {
                            altKey: event.altKey,
                            ctrlKey: event.ctrlKey,
                            metaKey: event.metaKey,
                            shiftKey: event.shiftKey,
                        },
                        native: event,
                        claim: () => claimPointerEvent(event),
                        releaseCapture: () => releasePointerCapture(view.dom, event.pointerId),
                    }),
                );
            };
            return listen(theWindow, 'pointerup', listener, { capture: true, passive: false });
        },
        onCancel: (handler) => {
            const pointerCancelListener = (event: PointerEvent) => {
                if (!pointerDown || event.pointerId !== activePointerId) return;
                releasePointerCapture(view.dom, event.pointerId);
                // Crossing into another editor window or out of a card iframe
                // cancels the captured mouse/pen pointer; the gesture continues
                // on the window that receives the next move. Touch cancellation
                // is owned by the browser/OS gesture system, so it always ends
                // the gesture even when another editor window exists.
                const win = event.view;
                const retarget =
                    event.pointerType !== 'touch' &&
                    (!!win?.frameElement || liveViewWindows().some((other) => other !== win));
                if (retarget) return;
                clearPointer();
                handler({
                    pointer: { id: event.pointerId, type: event.pointerType },
                    reason: 'pointer_cancelled',
                    native: event,
                    releaseCapture: () => releasePointerCapture(view.dom, event.pointerId),
                });
            };
            // A drag can lose its pointer stream entirely — window blur or tab
            // hidden — with no pointerup/pointercancel ever firing, leaving the
            // drag state and the host's grabbing cursor stuck. Force-cancel then,
            // preserving the active pointer so the runtime cancels a pending press.
            const cancelFallback = () => {
                const pointer = { id: activePointerId ?? -1, type: activePointerType };
                clearPointer();
                handler({
                    pointer,
                    reason: 'pointer_cancelled',
                });
            };
            const onWindowBlur = () => {
                // A mouse/pen drag can continue across a pop-out window blur.
                // Touch has no cross-window pointer stream; cancel it when the
                // app loses focus instead of leaving the gesture locked.
                if (pointerDown && activePointerType !== 'touch') return;
                cancelFallback();
            };
            const onVisibilityChange = () => {
                if (view.dom.ownerDocument.visibilityState === 'hidden') cancelFallback();
            };
            const unlisten = [
                listen(theWindow, 'pointercancel', pointerCancelListener, { capture: true, passive: false }),
                listen(theWindow, 'blur', onWindowBlur, false),
                listen(itsDocument, 'visibilitychange', onVisibilityChange, false),
            ];
            return () => {
                for (const off of unlisten) off();
            };
        },
        onEscape: (handler) => {
            const listener = (event: KeyboardEvent) => {
                if (event.key !== 'Escape') return;
                // Only claim the key when a gesture was actually active —
                // an idle editor must not swallow Obsidian's own Escape
                // (close modals, menus, command palette).
                if (handler()) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            };
            return listen(theWindow, 'keydown', listener, true);
        },
    };
}

// Cross-window safe checks: events and elements from an iframe or a pop-out
// window are instances of that window's classes, so `instanceof` rejects them.
export function nativePointerEvent(value: unknown): PointerEvent | null {
    return typeof value === 'object' && value !== null && typeof (value as PointerEvent).pointerId === 'number'
        ? (value as PointerEvent)
        : null;
}

export function elementTarget(event: unknown): Element | null {
    if (typeof event !== 'object' || event === null || !('target' in event)) return null;
    const target = (event as { target?: unknown }).target;
    // 1 is Node.ELEMENT_NODE. Cross-window events fail `instanceof Element`.
    return typeof target === 'object' && target !== null && (target as Node).nodeType === 1
        ? (target as Element)
        : null;
}

function claimPointerEvent(event: PointerEvent): void {
    event.preventDefault();
    event.stopPropagation();
}

function capturePointer(target: HTMLElement, pointerId: number): void {
    try {
        target.setPointerCapture(pointerId);
    } catch {
        // Pointer capture can fail when the pointer is no longer active.
    }
}

function releasePointerCapture(target: HTMLElement, pointerId: number): void {
    try {
        target.releasePointerCapture(pointerId);
    } catch {
        // Pointer capture can fail when the pointer is already released.
    }
}
