import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { BlockType, detectBlock, snapDrop as domainSnap, selectOne } from '../../domain';
import { stringDoc } from '../../domain/transaction/string-doc';
import { resolveDropPositionAtPoint, snapDrop } from './locate';
import { registerView, withPointerDocument } from './views';

const tabSize = 4;
const indentUnit = 4;

describe('adapter/codemirror locate', () => {
    it('re-exports snapDrop from domain', () => {
        expect(snapDrop).toBe(domainSnap);
    });

    it('resolves nested list drop position when dragging into an editor in another window', () => {
        const sourceDoc = stringDoc('- source item');
        const targetDoc = stringDoc('- target 1\n- target 2');
        const sourceBlock = detectBlock(sourceDoc, 1, { tabSize });
        if (!sourceBlock) throw new Error('missing block');
        const selection = selectOne(sourceBlock);

        const targetDocObj = {
            elementFromPoint: () => null,
        } as unknown as Document;

        const targetView = {
            dom: {
                ownerDocument: targetDocObj,
                contains: () => false,
                getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 200 }),
            },
            contentDOM: {
                getBoundingClientRect: () => ({ left: 40, top: 0, right: 400, bottom: 200 }),
            },
            state: {
                doc: targetDoc,
                facet: () => tabSize,
                lineAt: (pos: number) => targetDoc.lineAt(pos),
            },
            lineBlockAt: () => ({ from: 0, to: targetDoc.line(1).to, top: 0, bottom: 20 }),
            posAtCoords: () => 1,
            documentTop: 0,
        } as unknown as EditorView;

        const unregister = registerView(targetView);
        try {
            const sourceDocObj = { elementFromPoint: () => null } as unknown as Document;
            const sourceView = {
                dom: { ownerDocument: sourceDocObj },
                state: {
                    doc: sourceDoc,
                    facet: () => tabSize,
                },
            } as unknown as EditorView;

            // Target content left is 40. listIndentWidthPx is 20.
            // Point at x: 65 is 25px right of contentLeft => 1 indent step!
            const position = withPointerDocument(targetDocObj, () =>
                resolveDropPositionAtPoint(sourceView, { x: 65, y: 15 }, selection, {
                    config: { tabSize, listIndentUnit: indentUnit },
                    listIndentWidthPx: 20,
                }),
            );

            expect(position).not.toBeNull();
            expect(position?.line).toBe(2);
            expect(position?.parent?.type).toBe(BlockType.ListItem);
            expect(position?.parent?.lines.startLine).toBe(1);

            // With centered line origin at x: 60 (20px right of contentDOM.left: 40):
            // Point at x: 65 is only 5px right of line origin => 0 indent steps (no parent)!
            const centeredPosition = withPointerDocument(targetDocObj, () =>
                resolveDropPositionAtPoint(sourceView, { x: 65, y: 15 }, selection, {
                    config: { tabSize, listIndentUnit: indentUnit },
                    listIndentWidthPx: 20,
                    contentLeft: () => 60,
                }),
            );
            expect(centeredPosition).not.toBeNull();
            expect(centeredPosition?.line).toBe(2);
            expect(centeredPosition?.parent).toBeNull();
        } finally {
            unregister();
        }
    });
});

describe('folded rows', () => {
    it('drops below a folded checklist parent after its hidden children', () => {
        const doc = stringDoc('- [ ] parent\n    - child\n    - child 2\n- next\n- move');
        const source = detectBlock(doc, 5, { tabSize });
        if (!source) throw new Error('missing source');
        const rect = { left: 0, top: 0, right: 400, bottom: 100 };
        const space = { elementFromPoint: () => null } as unknown as Document;
        const view = {
            dom: { ownerDocument: space, contains: () => false, getBoundingClientRect: () => rect },
            contentDOM: { getBoundingClientRect: () => rect },
            state: { doc, facet: () => tabSize },
            lineBlockAt: () => ({ from: 0, to: doc.line(3).to, top: 0, bottom: 20 }),
            posAtCoords: () => doc.line(1).from,
            documentTop: 0,
        } as unknown as EditorView;
        const unregister = registerView(view);
        try {
            const resolve = (x: number, y: number) =>
                withPointerDocument(space, () =>
                    resolveDropPositionAtPoint(view, { x, y }, selectOne(source), {
                        config: { tabSize, listIndentUnit: indentUnit },
                        listIndentWidthPx: 36,
                    }),
                );
            expect(resolve(0, 5)?.line).toBe(1);
            expect(resolve(0, 15)?.line).toBe(4);
        } finally {
            unregister();
        }
    });
});

describe('mobile drag intent', () => {
    it('preserves list indentation on vertical touch drag and allows deliberate nesting', () => {
        const doc = stringDoc('- parent\n- next\n- move');
        const source = detectBlock(doc, 3, { tabSize });
        if (!source) throw new Error('missing source');
        const rect = { left: 0, top: 0, right: 400, bottom: 100 };
        const space = { elementFromPoint: () => null } as unknown as Document;
        const view = {
            dom: { ownerDocument: space, contains: () => false, getBoundingClientRect: () => rect },
            contentDOM: { getBoundingClientRect: () => rect },
            state: { doc, facet: () => tabSize },
            lineBlockAt: () => ({ from: 0, to: doc.line(1).to, top: 0, bottom: 20 }),
            posAtCoords: () => doc.line(1).from,
            documentTop: 0,
        } as unknown as EditorView;
        const unregister = registerView(view);
        try {
            const resolve = (x: number, y: number, startX?: number) =>
                withPointerDocument(space, () =>
                    resolveDropPositionAtPoint(
                        view,
                        { x, y },
                        selectOne(source),
                        {
                            config: { tabSize, listIndentUnit: indentUnit },
                            listIndentWidthPx: 36,
                        },
                        startX === undefined ? undefined : { x: startX, y: 60 },
                    ),
                );
            expect(resolve(180, 15, 180)?.line).toBe(2);
            expect(resolve(180, 15, 180)?.parent).toBeNull();
            expect(resolve(216, 15, 180)?.parent?.lines.startLine).toBe(1);
        } finally {
            unregister();
        }
    });
});
