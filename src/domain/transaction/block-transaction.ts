import type { Doc } from '../markdown/document-types';
import type { LineRange } from '../markdown/line-range-types';

export type TextChange = {
    from: number;
    to: number;
    insert: string;
};

/** One document's worth of character patches. No selection UX fields. */
export type DocEdit = {
    doc: Doc;
    changes: TextChange[];
    /** Destination line mapping for a relocated collapsed list subtree. */
    moved?: { sourceDoc: Doc; sourceRanges: LineRange[]; targetStartLine: number };
};
