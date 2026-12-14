import { describe, expect, it } from 'vitest';
import { resolveConfig, validateListIndentWidthPx } from './config';

describe('shared runtime config validation', () => {
    it.each([0, -1, NaN, Infinity])('rejects invalid config metric %s', (value) => {
        expect(() => resolveConfig({ tabSize: value, listIndentUnit: 4 })).toThrow();
        expect(() => resolveConfig({ tabSize: 4, listIndentUnit: value })).toThrow();
    });

    it('resolves a config factory', () => {
        expect(resolveConfig(() => ({ tabSize: 2, listIndentUnit: 4 }))).toEqual({ tabSize: 2, listIndentUnit: 4 });
    });

    it('allows a zero list indent width but rejects negative or non-finite values', () => {
        expect(validateListIndentWidthPx(0)).toBe(0);
        for (const value of [-1, NaN, Infinity]) expect(() => validateListIndentWidthPx(value)).toThrow();
    });
});
