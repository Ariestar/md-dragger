import type { EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import { stringDoc } from '../../domain/transaction/string-doc';
import { applyCommit } from './commit';
import { registerView } from './views';

describe('applyCommit', () => {
    it('focuses the edited pane instead of the previously active pane after a same-document move', () => {
        const doc = stringDoc('one\ntwo');
        const otherDoc = stringDoc('other');
        const edited = { state: { doc }, dispatch: vi.fn(), focus: vi.fn() };
        const other = { state: { doc: otherDoc }, dispatch: vi.fn(), focus: vi.fn() };
        const unregister = registerView(edited as unknown as EditorView);
        const unregisterOther = registerView(other as unknown as EditorView);
        try {
            const changes = [{ from: 0, to: 7, insert: 'two\none' }];
            applyCommit([{ doc, changes }]);
            expect(edited.dispatch).toHaveBeenCalledWith({ changes });
            expect(edited.focus).toHaveBeenCalledOnce();
            expect(other.dispatch).not.toHaveBeenCalled();
            expect(other.focus).not.toHaveBeenCalled();
        } finally {
            unregister();
            unregisterOther();
        }
    });
});
