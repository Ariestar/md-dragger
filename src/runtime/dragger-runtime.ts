import type { DropPosition } from '../domain/command/drop-position';
import { type MoveResult, planMove } from '../domain/move/move-plan';
import type { BlockSelection } from '../domain/selection/block-selection';
import type { DocEdit } from '../domain/transaction/block-transaction';
import { moveTx } from '../domain/transaction/move-blocks';
import { DragPipeline } from '../pipeline/pipeline-reducer';
import type { DragCancelReason, DragDropSnapshot, DropResolution, PipelineState } from '../pipeline/pipeline-types';
import { DefaultUx } from './default-ux';
import {
    DEFAULT_GESTURE_CONFIG,
    type DefaultUxConfig,
    isPromiseLike,
    type Modifiers,
    type Point,
    type Pointer,
    type ResolvedConfig,
    type RuntimeOptions,
    samePointer,
    type Ux,
} from './dragger-runtime-types';
import type { CommitOutcome, CommitResult } from './ux-module';

type ActiveDragSession = {
    sessionId: string;
    pointer: Pointer;
    selection: BlockSelection;
    position: DropPosition | null;
    touchStart?: Point;
    modifiers?: Modifiers;
    releaseCapture?: () => void;
};

/**
 * Protocol for UX layers. Selection is a finished BlockSelection —
 * multi-select construction stays in DefaultUx / host.
 */
export type RuntimeController = {
    readonly state: PipelineState;
    isGestureActive(): boolean;
    isCommitPending(): boolean;
    createSessionId(): string;
    beginHold(sessionId: string, selection: BlockSelection, pointerType: string | null): void;
    markHoldReady(sessionId: string, pointerType: string | null): void;
    beginDrag(
        sessionId: string,
        selection: BlockSelection,
        point: Point,
        pointer: Pointer,
        pointerType: string | null,
        releaseCapture?: () => void,
        modifiers?: Modifiers,
        startPoint?: Point,
    ): void;
    moveDrag(
        sessionId: string,
        point: Point,
        pointer: Pointer,
        pointerType: string | null,
        modifiers?: Modifiers,
    ): void;
    commitDrop(
        sessionId: string,
        point: Point,
        pointer: Pointer,
        pointerType: string | null,
        modifiers?: Modifiers,
    ): CommitOutcome | undefined;
    /** Replace the persistent multi-select result. */
    setSelection(selection: BlockSelection): void;
    clearSelection(): void;
    cancel(reason: DragCancelReason, pointerType: string | null): void;
    /** Cancel/clear the active gesture; returns true when it consumed the
     * trigger (e.g. Escape), false when the pipeline was idle. */
    clearSelectionOrCancel(reason?: DragCancelReason): boolean;
};

export class DraggerRuntime implements RuntimeController {
    private readonly pipeline: DragPipeline;
    private activeDragSession: ActiveDragSession | null = null;
    private mounted = false;
    private nextSessionNumber = 1;
    private ux: Ux | null = null;
    private pendingCommitSessionId: string | null = null;

    constructor(private readonly options: RuntimeOptions) {
        this.pipeline = new DragPipeline({
            onChange: (result) => this.options.onChange?.(result),
        });
    }

    get state(): PipelineState {
        return this.pipeline.state;
    }

    mount(): void {
        if (this.mounted) return;
        this.mounted = true;
        this.ux = this.buildUx();
        this.ux.mount();
    }

    destroy(): void {
        this.ux?.destroy();
        this.ux = null;
        this.pendingCommitSessionId = null;
        this.endDragSession();
        this.pipeline.clear();
        this.mounted = false;
    }

    isGestureActive(): boolean {
        // The pipeline state is the single source of truth for "a drag is in
        // progress" — it stays in sync with activeDragSession (both are set and
        // cleared synchronously by beginDrag/endDragSession).
        return this.pipeline.state.type === 'dragging';
    }

    isCommitPending(): boolean {
        return this.pendingCommitSessionId !== null;
    }

    createSessionId(): string {
        const sessionId = `runtime-${this.nextSessionNumber}`;
        this.nextSessionNumber += 1;
        return sessionId;
    }

    beginHold(sessionId: string, selection: BlockSelection, pointerType: string | null): void {
        if (this.isCommitPending()) return;
        this.pipeline.enter({ type: 'hold_start', sessionId, selection, pointerType });
    }

    markHoldReady(sessionId: string, pointerType: string | null): void {
        if (this.pipeline.state.type !== 'holding') return;
        if (this.pipeline.state.hold.sessionId !== sessionId) return;
        this.pipeline.enter({ type: 'hold_ready', sessionId, pointerType });
    }

    /**
     * Start a drag, replacing any active session unless a commit is pending.
     * Alt selects copy mode; releaseCapture is called when the session ends or
     * an asynchronous commit begins. Locator, configuration, and planning errors propagate.
     */
    beginDrag(
        sessionId: string,
        selection: BlockSelection,
        point: Point,
        pointer: Pointer,
        pointerType: string | null,
        releaseCapture?: () => void,
        modifiers?: Modifiers,
        startPoint: Point = point,
    ): void {
        if (this.isCommitPending()) return;
        this.endDragSession();
        const mode = modifiers?.altKey ? 'copy' : 'move';
        const touchStart = pointer.type === 'touch' ? startPoint : undefined;
        const position = this.resolvePosition(point, selection, touchStart);
        this.activeDragSession = { sessionId, pointer, selection, position, releaseCapture, modifiers, touchStart };
        this.pipeline.enter({
            type: 'drag_start',
            sessionId,
            drop: this.buildDropSnapshot(selection, position, mode),
            sourceDoc: this.options.document.getDoc(),
            pointerType,
        });
    }

    /**
     * Refresh the matching drag's target and drop feedback. Omitted modifiers
     * retain their previous state; Alt selects copy mode. Other sessions or
     * pointers are ignored. Locator, configuration, and planning errors propagate.
     */
    moveDrag(
        sessionId: string,
        point: Point,
        pointer: Pointer,
        pointerType: string | null,
        modifiers?: Modifiers,
    ): void {
        const drag = this.activeDragSession;
        if (!drag || drag.sessionId !== sessionId || !samePointer(drag.pointer, pointer)) return;
        drag.position = this.resolvePosition(point, drag.selection, drag.touchStart);
        if (modifiers) drag.modifiers = modifiers;
        const mode = drag.modifiers?.altKey ? 'copy' : 'move';
        this.pipeline.enter({
            type: 'drag_over',
            sessionId: drag.sessionId,
            drop: this.buildDropSnapshot(drag.selection, drag.position, mode),
            pointerType,
        });
    }

    /**
     * Resolve and commit the matching drag at the release point. Omitted modifiers
     * retain their previous state; Alt selects copy mode. Returns undefined for
     * a pending commit or a nonmatching session or pointer, otherwise a commit
     * result or a promise that settles after the host's asynchronous apply.
     * Planning and transaction rejections and host apply errors become rejected
     * results. Locator, configuration, and transaction errors before apply propagate.
     */
    commitDrop(
        sessionId: string,
        point: Point,
        pointer: Pointer,
        pointerType: string | null,
        modifiers?: Modifiers,
    ): CommitOutcome | undefined {
        if (this.isCommitPending()) return;
        const drag = this.activeDragSession;
        if (!drag || drag.sessionId !== sessionId || !samePointer(drag.pointer, pointer)) return;

        if (modifiers) drag.modifiers = modifiers;
        const mode = drag.modifiers?.altKey ? 'copy' : 'move';
        drag.position = this.resolvePosition(point, drag.selection, drag.touchStart);
        const dropSnapshot = this.buildDropSnapshot(drag.selection, drag.position, mode);
        const planned = this.plan(drag.selection, drag.position, mode);

        if (planned.type !== 'ok' || !drag.position) {
            this.pipeline.enter({
                type: 'drop',
                sessionId: drag.sessionId,
                resolution: this.cancelDrop(dropSnapshot, planned.type === 'ok' ? 'no_target' : planned.reason),
                pointerType,
            });
            this.endDragSession();
            return { kind: 'rejected' };
        }

        const edits = moveTx({ sourceDoc: this.options.document.getDoc(), plan: planned.value });
        if (!Array.isArray(edits)) {
            this.pipeline.enter({
                type: 'drop',
                sessionId: drag.sessionId,
                resolution: this.cancelDrop(dropSnapshot, edits.reason),
                pointerType,
            });
            this.endDragSession();
            return { kind: 'rejected' };
        }

        const plannedEdits = edits as DocEdit[];
        try {
            const application = this.options.commit.apply?.(plannedEdits);
            if (isPromiseLike(application)) {
                this.pendingCommitSessionId = drag.sessionId;
                drag.releaseCapture?.();
                drag.releaseCapture = undefined;
                return application.then(
                    () =>
                        this.finishDrop(drag.sessionId, dropSnapshot, pointerType, {
                            kind: 'applied',
                            edits: plannedEdits,
                        }),
                    () => this.finishDrop(drag.sessionId, dropSnapshot, pointerType, { kind: 'rejected' }),
                );
            }
            return this.finishDrop(drag.sessionId, dropSnapshot, pointerType, { kind: 'applied', edits: plannedEdits });
        } catch {
            return this.finishDrop(drag.sessionId, dropSnapshot, pointerType, { kind: 'rejected' });
        }
    }

    setSelection(selection: BlockSelection): void {
        this.pipeline.enter({ type: 'selection_set', selection });
    }

    clearSelection(): void {
        this.pipeline.enter({ type: 'selection_clear' });
    }

    cancel(reason: DragCancelReason = 'press_cancelled', pointerType: string | null = null): void {
        if (this.isCommitPending()) return;
        this.endDragSession();
        this.pipeline.enter({ type: 'cancel', reason, pointerType });
    }

    clearSelectionOrCancel(reason: DragCancelReason = 'press_cancelled'): boolean {
        if (this.isCommitPending()) return true;
        const hadPress = this.ux?.reset?.() === true;
        if (!this.isGestureActive() && this.pipeline.state.type === 'selecting') {
            this.clearSelection();
            return true;
        }
        if (this.pipeline.state.type === 'idle') return hadPress;
        this.cancel(reason);
        return true;
    }

    private buildUx(): Ux {
        if (typeof this.options.ux === 'function') return this.options.ux(this);
        const uxConfig = this.options.ux ?? {};
        const scheduler = this.options.scheduler ?? {
            setTimer: (cb, ms) => setTimeout(cb, ms),
            clearTimer: (token) => clearTimeout(token),
        };
        return new DefaultUx({
            input: this.options.input,
            runtime: this,
            getDoc: () => this.options.document.getDoc(),
            sourceLineFromInput: (input) => this.options.locate.sourceLineFromInput(input),
            lineFromPoint: (point) => this.options.locate.lineFromPoint?.(point) ?? null,
            tabSize: this.config().tabSize,
            gestureConfig: () => this.resolveGestureConfig(uxConfig),
            selectionFromInput: uxConfig.selectionFromInput,
            scheduler,
            modules: uxConfig.modules ?? [],
        });
    }

    private finishDrop(
        sessionId: string,
        drop: DragDropSnapshot,
        pointerType: string | null,
        result: CommitResult,
    ): CommitResult {
        if (this.activeDragSession?.sessionId !== sessionId) return { kind: 'rejected' };
        this.pendingCommitSessionId = null;
        this.pipeline.enter({
            type: 'drop',
            sessionId,
            resolution:
                result.kind === 'applied' ? { type: 'platform_commit', drop } : this.cancelDrop(drop, 'commit_failed'),
            pointerType,
        });
        this.endDragSession();
        return result;
    }

    private resolveGestureConfig(uxConfig: DefaultUxConfig) {
        const raw = typeof uxConfig.gesture === 'function' ? uxConfig.gesture() : uxConfig.gesture;
        return { ...DEFAULT_GESTURE_CONFIG, ...raw };
    }

    private endDragSession(): void {
        this.activeDragSession?.releaseCapture?.();
        this.activeDragSession = null;
    }

    private resolvePosition(point: Point, selection: BlockSelection, touchStart?: Point): DropPosition | null {
        const position = this.options.locate.resolveDropPosition(point, { selection, touchStart });
        if (!position) return null;
        const doc = position.doc;
        const line = Math.max(1, Math.min(doc.lines + 1, position.line));
        return { ...position, line };
    }

    private plan(selection: BlockSelection, position: DropPosition | null, mode?: 'move' | 'copy'): MoveResult {
        if (position === null) return { type: 'reject', reason: 'no_target' };
        const { tabSize, listIndentUnit } = this.config();
        return planMove({
            sourceDoc: this.options.document.getDoc(),
            selection,
            position,
            tabSize,
            indentUnit: listIndentUnit,
            mode,
        });
    }

    /** The drop as the indicator paints it: the planned position, where the write puts the payload, when the plan is
     * ok; the located one, with the rejection, otherwise. */
    private buildDropSnapshot(
        selection: BlockSelection,
        position: DropPosition | null,
        mode?: 'move' | 'copy',
    ): DragDropSnapshot {
        const planned = this.plan(selection, position, mode);
        return planned.type === 'ok'
            ? { position: planned.value.position, mode, rejectReason: null }
            : { position, mode, rejectReason: planned.reason };
    }

    private cancelDrop(drop: DragDropSnapshot, reason: DragCancelReason): DropResolution {
        return {
            type: 'cancel',
            drop,
            reason,
        };
    }

    private config(): ResolvedConfig {
        const raw = typeof this.options.config === 'function' ? this.options.config() : this.options.config;
        if (!raw) {
            throw new Error('DraggerRuntime: config is required (tabSize, listIndentUnit)');
        }
        if (!(raw.tabSize > 0)) {
            throw new Error(`DraggerRuntime: config.tabSize must be positive, got ${String(raw.tabSize)}`);
        }
        if (!(raw.listIndentUnit > 0)) {
            throw new Error(
                `DraggerRuntime: config.listIndentUnit must be positive, got ${String(raw.listIndentUnit)}`,
            );
        }
        return raw;
    }
}
