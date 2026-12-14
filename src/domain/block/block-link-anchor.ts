import type { Doc } from '../markdown/document-types';
import { blockquoteContainerRange } from './block-detector';
import { type Block, BlockType } from './block-types';

export type BlockLinkAnchor = {
    /** Block ID already present on the block, if any. */
    existingId: string | null;
    /** Where the host appends `<prefix>^<id><suffix>` when it generates a new ID. */
    insertion: { from: number; prefix: string; suffix: string };
};

const STANDALONE_TYPES = [BlockType.Blockquote, BlockType.Callout, BlockType.Table];
const BLOCK_ID_LINE = /^\^([a-zA-Z0-9-]+)\s*$/;
const BLOCK_ID_SUFFIX = /(?:^|\s)\^([a-zA-Z0-9-]+)$/;

/**
 * Where a block link target should place its block ID.
 *
 * A quote links to its whole container; fences, callouts, and tables carry the
 * ID on a standalone line after the block, while other blocks keep it at the
 * end of the last line.
 */
export function planBlockLinkAnchor(doc: Doc, block: Block, options: { tabSize: number }): BlockLinkAnchor {
    let endLineNumber = block.lines.endLine;
    if (block.type === BlockType.Blockquote) {
        endLineNumber = blockquoteContainerRange(doc, block.lines.startLine, 1, options.tabSize).endLine;
    }
    const endLine = doc.line(endLineNumber);

    const needsBlankLine = STANDALONE_TYPES.includes(block.type);
    const standalone = needsBlankLine || block.type === BlockType.CodeBlock;
    let followingLine = endLineNumber + 1;
    while (standalone && followingLine <= doc.lines && !doc.line(followingLine).text.trim()) followingLine += 1;

    const existingId = standalone
        ? ((followingLine <= doc.lines ? doc.line(followingLine).text : '').match(BLOCK_ID_LINE)?.[1] ?? null)
        : (endLine.text.match(BLOCK_ID_SUFFIX)?.[1] ?? null);
    const prefix = needsBlankLine ? '\n\n' : standalone ? '\n' : ' ';
    const suffix = needsBlankLine && followingLine === endLineNumber + 1 && followingLine <= doc.lines ? '\n' : '';
    return { existingId, insertion: { from: endLine.to, prefix, suffix } };
}
