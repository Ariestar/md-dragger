import { describe, expect, it } from 'vitest';
import { stringDoc } from '../transaction/string-doc';
import { detectBlock } from './block-detector';
import { planBlockLinkAnchor } from './block-link-anchor';

const tabSize = 4;

function anchorFor(text: string, line = 1) {
    const doc = stringDoc(text);
    const block = detectBlock(doc, line, { tabSize });
    if (!block) throw new Error('missing block');
    return planBlockLinkAnchor(doc, block, { tabSize });
}

describe('planBlockLinkAnchor', () => {
    it('appends an inline ID to a paragraph', () => {
        expect(anchorFor('alpha\nbeta')).toEqual({
            existingId: null,
            insertion: { from: 5, prefix: ' ', suffix: '' },
        });
    });

    it('reads an inline existing ID', () => {
        expect(anchorFor('alpha ^my-id\nbeta').existingId).toBe('my-id');
    });

    it('places a fence ID on its own line', () => {
        expect(anchorFor('```ts\nconst a = 1;\n```')).toEqual({
            existingId: null,
            insertion: { from: 22, prefix: '\n', suffix: '' },
        });
    });

    it('reuses a fence ID from the next non-blank line', () => {
        expect(anchorFor('```ts\nconst a = 1;\n```\n\n^fence-id').existingId).toBe('fence-id');
    });

    it('links a quote to its whole container', () => {
        expect(anchorFor('> first\n> second\n\n^quote-id', 2)).toEqual({
            existingId: 'quote-id',
            insertion: { from: 16, prefix: '\n\n', suffix: '' },
        });
    });

    it('includes outer lines of a nested quote', () => {
        expect(anchorFor('> > inner\n> outer').insertion.from).toBe('> > inner\n> outer'.length);
    });

    it('adds a blank line around a table ID when a line follows', () => {
        expect(anchorFor('| A |\n| --- |\n| 1 |\nNext')).toEqual({
            existingId: null,
            insertion: { from: 19, prefix: '\n\n', suffix: '\n' },
        });
    });

    it('ends a callout at its container even when the cursor is on a body line', () => {
        expect(anchorFor('> [!note]\n> body\n\nNext', 2)).toEqual({
            existingId: null,
            insertion: { from: 16, prefix: '\n\n', suffix: '' },
        });
    });
});
