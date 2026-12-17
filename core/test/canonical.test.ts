import { describe, it, expect } from 'vitest';
import { canonicalize } from '../src/canonical';

describe('canonicalize', () => {
  it('sorts keys and removes whitespace', () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });
  it('sorts nested keys', () => {
    expect(canonicalize({ z: { y: 1, x: [{ b: 1, a: 2 }] } })).toBe('{"z":{"x":[{"a":2,"b":1}],"y":1}}');
  });
  it('normalizes composed and decomposed characters to the same output', () => {
    expect(canonicalize({ n: '\u00e9' })).toBe(canonicalize({ n: 'e\u0301' }));
  });
  it('normalizes keys too', () => {
    expect(canonicalize({ '\u00e9': 1 })).toBe(canonicalize({ 'e\u0301': 1 }));
  });
  it('round-trips Arabic with diacritics and emoji', () => {
    const x = { drug: 'باراسيتامول ٥٠٠ مِلِّغ 💊', note: 'x'.repeat(5000) };
    const back = JSON.parse(canonicalize(x));
    expect(back.drug).toBe(x.drug.normalize('NFC'));
    expect(back.note).toBe(x.note);
    expect(canonicalize(back)).toBe(canonicalize(x));
  });
  it('keeps null, booleans and numbers', () => {
    expect(canonicalize({ a: null, b: true, c: 1.5 })).toBe('{"a":null,"b":true,"c":1.5}');
  });
});
