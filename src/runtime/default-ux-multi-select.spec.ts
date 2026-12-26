import { describe, expect, it } from 'vitest';
import { stringDoc } from '../domain/transaction/string-doc';
import { DraggerRuntime } from './dragger-runtime';
import type {
    InputSource,
    MoveInput,
    PipelineResult,
    PressInput,
    ReleaseInput,
    SchedulerHost,
} from './dragger-runtime-types';

function createSelectionHarness(gesture: { dragArmMs?: number; multiSelectMs?: number } = {}) {
    const doc = stringDoc('one\n\ntwo\n\nthree\n\nfour');
    let pressHandler!: (input: PressInput) => void;
    let moveHandler!: (input: MoveInput) => void;
    let releaseHandler!: (input: ReleaseInput) => void;
    let escapeHandler!: () => boolean;
    const input: InputSource = {
        onPress: (handler) => {
            pressHandler = handler;
            return () => undefined;
        },
        onMove: (handler) => {
            moveHandler = handler;
            return () => undefined;
        },
        onRelease: (handler) => {
            releaseHandler = handler;
            return () => undefined;
        },
        onEscape: (handler) => {
            escapeHandler = handler;
            return () => undefined;
        },
    };
    let now = 0;
    let nextTimer = 1;
    const timers = new Map<number, { due: number; callback: () => void }>();
    const scheduler: SchedulerHost = {
        setTimer(callback, delayMs) {
            const id = nextTimer++;
            timers.set(id, { due: now + delayMs, callback });
            return id;
        },
        clearTimer(id) {
            timers.delete(id);
        },
    };
    const changes: PipelineResult[] = [];
    const runtime = new DraggerRuntime({
        input,
        document: { getDoc: () => doc },
        locate: {
            sourceLineFromInput: (press) => (press.native as { line: number }).line,
            lineFromPoint: (point) => point.y,
            resolveDropPosition: () => ({ doc, line: doc.lines + 1, parent: null }),
        },
        commit: {},
        config: { tabSize: 4, listIndentUnit: 4 },
        scheduler,
        ux: {
            gesture: {
                dragArmMs: gesture.dragArmMs ?? 0,
                multiSelectMs: gesture.multiSelectMs ?? 700,
                dragStartMoveThresholdPx: 4,
                dragCancelMoveThresholdPx: 12,
                multiSelectEnabled: true,
            },
        },
        onChange: (change) => changes.push(change),
    });
    runtime.mount();
    const pointer = { id: 1, type: 'touch' };
    let point = { x: 0, y: 1 };
    return {
        runtime,
        changes,
        press(line: number, at = { x: 0, y: line }) {
            point = at;
            pressHandler({ point, pointer, native: { line } });
        },
        move(at: { x: number; y: number }) {
            point = at;
            moveHandler({ point, pointer, buttons: 1 });
        },
        release(at = point) {
            releaseHandler({ point: at, pointer });
        },
        advance(ms: number) {
            now += ms;
            for (const [id, timer] of [...timers]) {
                if (timer.due > now) continue;
                timers.delete(id);
                timer.callback();
            }
        },
        escape() {
            return escapeHandler();
        },
        selectedLines(): number[] {
            const state = runtime.state;
            if (state.type !== 'selecting') return [];
            return state.selection.selection.blocks.map((block) => block.lines.startLine);
        },
        stateChangedTypes(): string[] {
            return changes
                .flatMap((change) => change.outputs)
                .filter((output) => output.type === 'state_changed')
                .map((output) => output.state.type);
        },
    };
}

describe('DefaultUx multi-select state machine', () => {
    it('enters selecting after the hold and emits state_changed once', () => {
        const harness = createSelectionHarness();

        harness.press(1);
        harness.advance(700);

        expect(harness.runtime.state.type).toBe('selecting');
        expect(harness.selectedLines()).toEqual([1]);
        expect(harness.stateChangedTypes().filter((type) => type === 'selecting')).toHaveLength(1);
    });

    it('sweeps a contiguous range and keeps selection after release', () => {
        const harness = createSelectionHarness();

        harness.press(1);
        harness.advance(700);
        harness.move({ x: 0, y: 3 });
        harness.release();

        expect(harness.runtime.state.type).toBe('selecting');
        expect(harness.selectedLines()).toEqual([1, 3]);
    });

    it('toggles a disjoint sweep while selecting', () => {
        const harness = createSelectionHarness();

        harness.press(1);
        harness.advance(700);
        harness.move({ x: 0, y: 3 });
        harness.release();
        harness.press(5);
        harness.move({ x: 0, y: 7 });
        harness.release();

        expect(harness.selectedLines()).toEqual([1, 3, 5, 7]);
    });

    it('removes an already selected block on a short press', () => {
        const harness = createSelectionHarness();

        harness.press(1);
        harness.advance(700);
        harness.move({ x: 0, y: 3 });
        harness.release();
        harness.press(1);
        harness.release();

        expect(harness.selectedLines()).toEqual([3]);
    });

    it('drags the selected group after the group arm delay', () => {
        const harness = createSelectionHarness({ multiSelectMs: 50 });

        harness.press(1);
        harness.advance(50);
        harness.move({ x: 0, y: 3 });
        harness.release();
        harness.press(1);
        harness.advance(50);
        expect(harness.runtime.state.type).toBe('selecting');
        harness.move({ x: 10, y: 5 });

        expect(harness.runtime.state.type).toBe('dragging');
        if (harness.runtime.state.type === 'dragging') {
            expect(harness.runtime.state.drag.selection.blocks.map((block) => block.lines.startLine)).toEqual([1, 3]);
        }
        harness.release({ x: 10, y: 5 });
        expect(harness.runtime.state.type).toBe('idle');
    });

    it('clears an active multi-select with Escape', () => {
        const harness = createSelectionHarness();

        harness.press(1);
        harness.advance(700);
        harness.release();
        expect(harness.escape()).toBe(true);
        expect(harness.runtime.state.type).toBe('idle');
    });
});
