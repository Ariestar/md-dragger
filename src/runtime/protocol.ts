/** Render-protocol class names shared by hosts across adapters. */
export const HANDLE_CLASS = 'md-dragger-handle';
export const DRAG_SOURCE_LINE_CLASS = 'md-dragger-drag-source';
export const DROP_SEAM_CLASS = 'md-dragger-drop-seam';
export const INVALID_CLASS = 'is-invalid';

export type LineBand = {
    left: number;
    right: number;
    top: number;
    bottom: number;
};

export type DropSeam = {
    left: number;
    right: number;
    y: number;
};
