import type { editor } from 'monaco-editor';
import type { Config, DefaultUxConfig, LocateHost } from '../../runtime';
import { resolveConfig, validateListIndentWidthPx } from '../../runtime/config';
import { DRAG_SOURCE_LINE_CLASS, DROP_SEAM_CLASS, HANDLE_CLASS, INVALID_CLASS } from '../../runtime/protocol';

export { DRAG_SOURCE_LINE_CLASS, DROP_SEAM_CLASS, HANDLE_CLASS, INVALID_CLASS, resolveConfig };

export type ListIndentWidthPx = number | ((editor: editor.ICodeEditor) => number);

export type LocateOptions = {
    sourceLineFromInput?: LocateHost['sourceLineFromInput'];
    resolveDropPosition?: LocateHost['resolveDropPosition'];
    lineFromPoint?: LocateHost['lineFromPoint'];
};

export type MdDraggerMonacoOptions = {
    /** Tab size and list indent unit (in characters/spaces). */
    config: Config;
    /** Rendered pixel width of one list indentation step. */
    listIndentWidthPx: ListIndentWidthPx;
    /** Host-owned locate overrides. */
    locate?: LocateOptions;
    /** UX / gesture configuration. */
    ux?: DefaultUxConfig | ((editor: editor.ICodeEditor) => DefaultUxConfig);
    /** Enable/disable predicate. */
    enabled?: (editor: editor.ICodeEditor) => boolean;
};

export function resolveListIndentWidthPx(
    options: Pick<MdDraggerMonacoOptions, 'listIndentWidthPx'>,
    editor: editor.ICodeEditor,
): number {
    const width =
        typeof options.listIndentWidthPx === 'function' ? options.listIndentWidthPx(editor) : options.listIndentWidthPx;
    return validateListIndentWidthPx(width);
}
