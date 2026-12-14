import { BlockType } from '../block/block-types';
import { parseLine } from '../parse/parse-line';
import { ADAPTABLE_BLOCKS } from '../rules/container-policy';
import type { BlockSelection } from '../selection/block-selection';
import type { Doc } from './document-types';

export type TargetIndentInput =
    | {
          kind: 'absolute';
          sourceType: BlockType;
          sourceIndentWidth: number;
          stepPx: number;
          indentUnit: number;
          pointX: number;
          contentLeft: number;
      }
    | {
          kind: 'touch';
          sourceType: BlockType;
          sourceIndentWidth: number;
          stepPx: number;
          indentUnit: number;
          deltaX: number;
      };

/** Rendered list-indent width of the drag source at its start line. */
export function sourceListIndentWidth(doc: Doc, selection: BlockSelection, tabSize: number): number {
    const source = selection.blocks[0];
    if (!source || source.type !== BlockType.ListItem) return 0;
    return parseLine(doc.line(source.lines.startLine).text, tabSize).indent.width;
}

/** Target list-indent width in columns, shared by every adapter. */
export function resolveTargetIndentWidth(input: TargetIndentInput): number {
    const { sourceType, sourceIndentWidth, stepPx, indentUnit } = input;
    if (sourceType !== BlockType.ListItem && !ADAPTABLE_BLOCKS.has(sourceType)) return sourceIndentWidth;
    if (!(stepPx > 0)) return sourceIndentWidth;
    if (input.kind === 'touch') {
        return Math.max(0, sourceIndentWidth + Math.round(input.deltaX / stepPx) * indentUnit);
    }
    const steps = Math.max(0, Math.round((input.pointX - input.contentLeft) / stepPx));
    return steps * indentUnit;
}
