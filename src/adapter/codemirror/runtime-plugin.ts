import { EditorState, type Extension, StateEffect } from '@codemirror/state';
import { type EditorView, ViewPlugin } from '@codemirror/view';
import type { BlockSelection, DropPosition } from '../../domain';
import { type Change, DraggerRuntime, type InputSource, type Point } from '../../runtime';
import { applyCommit } from './commit';
import { isDraggerEnabled, type MdDraggerCodeMirrorOptions, resolveConfig, resolvePerView } from './config';
import { lineAtPoint, lineAtScreenPoint, resolveDropPositionAtPoint, sourceLineFromInput } from './locate';
import { pointerInput } from './pointer-input';
import { broadcastToLiveViews, registerView } from './views';

// Broadcast channel between the runtime plugin and any visual plugin
// (drop indicator, selection highlight, ...) that wants to derive from
// the pipeline output stream. dragRuntime dispatches one effect per
// change; visual plugins read them off update.transactions.
export const dragTransitionEffect = StateEffect.define<Change>();

const runtimes = new WeakMap<EditorView, DraggerRuntime>();

/** Cancel an active drag or clear a persistent multi-select on this editor. */
export function clearDragInteraction(view: EditorView): void {
    runtimes.get(view)?.clearSelectionOrCancel('session_interrupted');
}

/** Replace the active host-driven block selection on this editor. */
export function setDragSelection(view: EditorView, selection: BlockSelection): void {
    const runtime = runtimes.get(view);
    if (!runtime || runtime.state.type !== 'selecting') return;
    if (selection.blocks.length === 0) runtime.clearSelectionOrCancel('session_interrupted');
    else runtime.setSelection(selection);
}

// Constructs the headless runtime, wires it to CodeMirror's pointer input,
// multi-doc hit-test and commit, and rebroadcasts every pipeline transition
// as a dragTransitionEffect so visual plugins can derive from it.
//
// Every mounted instance registers its EditorView. Cross-pane drop/commit is
// the default path: locate uses viewAtPoint, commit routes by edit.doc.
// tabSize is always read live from EditorState.tabSize.
export function dragRuntime(options: MdDraggerCodeMirrorOptions): Extension {
    return ViewPlugin.fromClass(
        class {
            private readonly runtime: DraggerRuntime | null = null;
            private readonly unregisterView: (() => void) | null = null;
            private destroyed = false;

            constructor(private readonly view: EditorView) {
                // Views the host marks disabled (e.g. Obsidian's nested
                // table-cell editor) get no runtime at all: no pointer
                // handlers, no live-view registration, no drag effects.
                if (!isDraggerEnabled(options, view)) return;
                this.unregisterView = registerView(view);
                const locateOverride = resolvePerView(options.locate, view);
                const externalTarget = resolvePerView(options.externalTarget, view);
                const ux = resolvePerView(options.ux, view);
                const commit = resolvePerView(options.commit, view) ?? { apply: applyCommit };
                // The predicate is re-checked per press as well: such editors
                // are mounted detached and only become identifiable once
                // Obsidian attaches them into the table widget.
                const rawInput = pointerInput(view);
                const input: InputSource = {
                    ...rawInput,
                    onPress: (handler) =>
                        rawInput.onPress((press) => {
                            if (isDraggerEnabled(options, view)) handler(press);
                        }),
                };
                this.runtime = new DraggerRuntime({
                    input,
                    document: {
                        getDoc: () => view.state.doc,
                    },
                    locate: {
                        sourceLineFromInput: (input) =>
                            locateOverride?.sourceLineFromInput?.(input) ?? sourceLineFromInput(view, input),
                        resolveDropPosition: (point, context) =>
                            resolveDropPositionWithExternalTarget(
                                externalTarget?.resolveDropPosition,
                                (fallbackPoint, fallbackContext) =>
                                    locateOverride?.resolveDropPosition?.(fallbackPoint, fallbackContext) ??
                                    resolveDropPositionAtPoint(
                                        view,
                                        fallbackPoint,
                                        fallbackContext.selection,
                                        options,
                                        fallbackContext.touchStart,
                                    ),
                                point,
                                context,
                            ),
                        lineFromPoint: (point) =>
                            locateOverride?.lineFromPoint?.(point) ??
                            lineAtScreenPoint(point, view.dom.ownerDocument) ??
                            lineAtPoint(view, point),
                    },
                    commit,
                    onChange: (output) => {
                        // Drag-lifecycle batches reach every live view; each
                        // painter filters by doc identity (dropSeamState /
                        // dragSelectionDoc), so the pane under the pointer
                        // shows the seam and a pane that stops being the
                        // target clears itself on the next batch. Selection-
                        // only batches stay on the source view — multi-select
                        // is single-view by nature and its outputs carry no doc.
                        const hasDragOutput = output.outputs.some(
                            (o) =>
                                o.type === 'drag_source_changed' ||
                                o.type === 'drag_over' ||
                                o.type === 'dropped' ||
                                o.type === 'cancelled' ||
                                o.type === 'terminal',
                        );
                        if (hasDragOutput) {
                            broadcastToLiveViews((v) => v.dispatch({ effects: dragTransitionEffect.of(output) }));
                        } else if (!this.destroyed) {
                            view.dispatch({ effects: dragTransitionEffect.of(output) });
                        }
                        options.onChange?.(output);
                    },
                    config: () => {
                        const raw = typeof options.config === 'function' ? options.config() : options.config;
                        return resolveConfig({
                            tabSize: view.state.facet(EditorState.tabSize),
                            listIndentUnit: raw.listIndentUnit,
                        });
                    },
                    ux,
                });
                runtimes.set(view, this.runtime);
                this.runtime.mount();
            }

            destroy(): void {
                // CodeMirror destroys plugins inside an update when the view is
                // reset or reconfigured, and rejects any dispatch to the view
                // until that update ends. So teardown sends nothing to this
                // view: onChange skips it once destroyed, and leaving the live
                // views first keeps it out of teardown's broadcast (and
                // unregistered even if teardown throws).
                this.destroyed = true;
                this.unregisterView?.();
                this.runtime?.destroy();
                if (this.runtime && runtimes.get(this.view) === this.runtime) runtimes.delete(this.view);
            }
        },
    );
}

export function resolveDropPositionWithExternalTarget(
    resolveExternal:
        | ((
              point: Point,
              context: { selection: BlockSelection; touchStart?: Point },
          ) => DropPosition | null | undefined)
        | undefined,
    resolveFallback: (point: Point, context: { selection: BlockSelection; touchStart?: Point }) => DropPosition | null,
    point: Point,
    context: { selection: BlockSelection; touchStart?: Point },
): DropPosition | null {
    const external = resolveExternal?.(point, context);
    return external === undefined ? resolveFallback(point, context) : external;
}
