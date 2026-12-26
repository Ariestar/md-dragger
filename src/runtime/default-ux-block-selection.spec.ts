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

function createHarness() {
    const doc = stringDoc('one\n\ntwo\n\nthree\n\nfour');
    let pressHandler!: (input: PressInput) => void;
    let moveHandler!: (input: MoveInput) => void;
    let releaseHandler!: (input: ReleaseInput) => void;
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
                dragEnabled: true,
                selectionMode: 'blocks',
                dragArmMs: 200,
                multiSelectMs: 700,
                dragStartMoveThresholdPx: 4,
                dragCancelMoveThresholdPx: 8,
                multiSelectEnabled: true,
            },
        },
        onChange: (change) => changes.push(change),
    });
    runtime.mount();
    const pointer = { id: 1, type: 'touch' };
    let point = { x: 0, y: 1 };
    const selectedLines = () => {
        const state = runtime.state;
        return state.type === 'selecting' ? state.selection.selection.blocks.map((block) => block.lines.startLine) : [];
    };
    const harness = {
        runtime,
        changes,
        press(line: number) {
            point = { x: 0, y: line };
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
        selectBlock(line: number) {
            harness.press(line);
            harness.advance(700);
            harness.release();
        },
        selectedLines,
    };
    return harness;
}

describe('DefaultUx block-selection mode', () => {
    it('enters persistent block selection without sweeping on later moves', () => {
        const harness = createHarness();

        harness.press(1);
        harness.advance(700);
        expect(harness.runtime.state.type).toBe('selecting');
        expect(harness.selectedLines()).toEqual([1]);

        harness.move({ x: 0, y: 7 });
        harness.release({ x: 0, y: 7 });
        expect(harness.selectedLines()).toEqual([1]);
        expect(harness.runtime.state.type).toBe('selecting');
    });

    it('adds a second isolated block after a long press', () => {
        const harness = createHarness();
        harness.selectBlock(1);

        harness.press(5);
        harness.advance(700);
        harness.release();

        expect(harness.selectedLines()).toEqual([1, 5]);
        expect(harness.runtime.state.type).toBe('selecting');
    });

    it('cancels a pending add when the pointer moves before the long press', () => {
        const harness = createHarness();
        harness.selectBlock(1);

        harness.press(5);
        harness.move({ x: 20, y: 5 });
        harness.advance(700);
        harness.release();

        expect(harness.selectedLines()).toEqual([1]);
    });

    it('cancels a selected-block press on movement without toggling selection', () => {
        const harness = createHarness();
        harness.selectBlock(1);
        harness.press(5);
        harness.advance(700);
        harness.release();

        harness.press(1);
        harness.move({ x: 20, y: 1 });
        harness.advance(700);
        harness.release();

        expect(harness.selectedLines()).toEqual([1, 5]);
        expect(harness.runtime.state.type).toBe('selecting');
    });

    it('drags the whole selected block set after a long press on a selected block', () => {
        const harness = createHarness();
        harness.selectBlock(1);
        harness.press(5);
        harness.advance(700);
        harness.release();

        harness.press(1);
        harness.advance(700);
        harness.move({ x: 20, y: 1 });

        expect(harness.runtime.state.type).toBe('dragging');
        if (harness.runtime.state.type === 'dragging') {
            expect(harness.runtime.state.drag.selection.blocks.map((block) => block.lines.startLine)).toEqual([1, 5]);
        }
        harness.release({ x: 20, y: 1 });
        expect(harness.runtime.state.type).toBe('idle');
    });
});
