// md-dragger/domain — pure calculation layer.
// Public surface: host-facing types and plan/edit/parse APIs only.
// Internals (line-map, guards, capture details) stay unexported.

export { detectBlock } from './block/block-detector';
export { type BlockLinkAnchor, planBlockLinkAnchor } from './block/block-link-anchor';
export { type BlockTemplate, type ConvertTo, planConvert, resolveBlockTemplate } from './block/block-type-conversion';

// --- block identity ---
export { type Block, BlockType } from './block/block-types';
// --- drop ---
export type { DropPosition, DropZone } from './command/drop-position';
// --- document ---
export type { Doc, DocLine, MarkerType } from './markdown/document-types';
export {
    resolveTargetIndentWidth,
    sourceListIndentWidth,
    type TargetIndentInput,
} from './markdown/drop-indent';
export {
    type DropLocateInput,
    dropIndentWidth,
    listLevel,
    locateDropPosition,
    type SnapDropInput,
    seamRow,
    snapDrop,
} from './markdown/drop-locate';
export type { Gap } from './markdown/gap';
// --- line ranges ---
export { isLineNumberInRanges } from './markdown/line-range';
export type { LineRange } from './markdown/line-range-types';
export {
    type MovePlan,
    type MoveResult,
    type PlanMoveInput,
    planMove,
} from './move/move-plan';
// --- structure parse (not DocLine / not Block) ---
export {
    formatIndent,
    type Indent,
    isListLine,
    type LineMarker,
    listMarkerText,
    listMarkerType,
    type ParsedLine,
    parseLine,
} from './parse';
export { isReject, type Reject, type RejectReason, reject } from './result';
// --- plan / edit ---
export { ADAPTABLE_BLOCKS } from './rules/container-policy';
// --- selection ---
export {
    addBlocks,
    type BlockSelection,
    hasBlock,
    removeBlocks,
    selectBlocks,
    selectBlocksInLineRanges,
    selectionLineRanges,
    selectOne,
} from './selection/block-selection';
export type { DocEdit, TextChange } from './transaction/block-transaction';
export { planDelete } from './transaction/delete-blocks';
export { applyChanges, moveTx } from './transaction/move-blocks';
export { pointInViewport, type Viewport } from './viewport';
