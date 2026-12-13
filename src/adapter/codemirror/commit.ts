import type { DocEdit } from '../../domain';
import { viewForDoc } from './views';

/**
 * Apply DocEdit[] by document identity.
 * Each edit goes to the live EditorView whose state.doc === edit.doc.
 * Unregistered / destroyed docs are skipped.
 */
export function applyCommit(edits: DocEdit[]): void {
    for (const edit of edits) {
        const view = viewForDoc(edit.doc);
        if (!view || edit.changes.length === 0) continue;
        view.dispatch({ changes: edit.changes });
        // Undo must target the editor whose document was changed.
        if (edits.length === 1) view.focus();
    }
}
