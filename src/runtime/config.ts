import type { Config, ResolvedConfig } from './dragger-runtime-types';

/** Resolve and validate the structural metrics shared by every adapter. */
export function resolveConfig(config: Config): ResolvedConfig {
    const raw = typeof config === 'function' ? config() : config;
    if (!Number.isFinite(raw.tabSize) || raw.tabSize <= 0) {
        throw new Error(`mdDragger: config.tabSize must be finite and positive, got ${String(raw.tabSize)}`);
    }
    if (!Number.isFinite(raw.listIndentUnit) || raw.listIndentUnit <= 0) {
        throw new Error(
            `mdDragger: config.listIndentUnit must be finite and positive, got ${String(raw.listIndentUnit)}`,
        );
    }
    return raw;
}

/** Zero is valid: a single-level list has no nesting step to measure. */
export function validateListIndentWidthPx(value: number): number {
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`mdDragger: listIndentWidthPx must be a finite non-negative number, got ${String(value)}`);
    }
    return value;
}
