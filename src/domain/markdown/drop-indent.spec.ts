import { describe, expect, it } from 'vitest';
import { BlockType } from '../block/block-types';
import { selectOne } from '../selection/block-selection';
import { stringDoc } from '../transaction/string-doc';
import { resolveTargetIndentWidth, sourceListIndentWidth } from './drop-indent';

const base = { sourceType: BlockType.ListItem, sourceIndentWidth: 0, stepPx: 20, indentUnit: 4 };

describe('sourceListIndentWidth', () => {
    it('reads the list indentation of the drag source', () => {
        const doc = stringDoc('- one\n    - two');
        const selection = selectOne({ type: BlockType.ListItem, lines: { startLine: 2, endLine: 2 } });
        expect(sourceListIndentWidth(doc, selection, 4)).toBe(4);
    });

    it('returns zero for a non-list source', () => {
        const doc = stringDoc('plain');
        const selection = selectOne({ type: BlockType.Paragraph, lines: { startLine: 1, endLine: 1 } });
        expect(sourceListIndentWidth(doc, selection, 4)).toBe(0);
    });
});

describe('resolveTargetIndentWidth', () => {
    it('snaps absolute content offset to indent steps', () => {
        expect(resolveTargetIndentWidth({ ...base, kind: 'absolute', pointX: 45, contentLeft: 5 })).toBe(8);
    });

    it('clamps absolute positions left of the content edge to zero', () => {
        expect(resolveTargetIndentWidth({ ...base, kind: 'absolute', pointX: 0, contentLeft: 20 })).toBe(0);
    });

    it('measures touch deltas from the source indent and clamps at zero', () => {
        expect(resolveTargetIndentWidth({ ...base, kind: 'touch', deltaX: 25 })).toBe(4);
        expect(resolveTargetIndentWidth({ ...base, kind: 'touch', deltaX: -80, sourceIndentWidth: 4 })).toBe(0);
    });

    it('keeps the source indent for non-adaptable blocks or a zero step', () => {
        expect(
            resolveTargetIndentWidth({
                ...base,
                kind: 'absolute',
                sourceType: BlockType.Table,
                pointX: 100,
                contentLeft: 0,
            }),
        ).toBe(0);
        expect(resolveTargetIndentWidth({ ...base, kind: 'touch', deltaX: 40, stepPx: 0 })).toBe(0);
    });
});
