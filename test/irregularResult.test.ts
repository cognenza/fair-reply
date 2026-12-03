import { describe, expect, it } from 'vitest';
import { explainCoverage } from '../src/detect/coverage';

describe('English results with an irregular participle', () => {
  const point = 'I demand compensation for the food that spoiled.';

  it('counts "we have paid" as a decision', () => {
    const [row] = explainCoverage([point], ['We have paid the compensation for the food that spoiled.']);
    expect(row?.answered).toBe(true);
  });

  it('counts "has been sent" as a decision', () => {
    const [row] = explainCoverage(['Send me the corrected invoice for March.'], ['The corrected invoice for March has been sent.']);
    expect(row?.answered).toBe(true);
  });

  it('still does not count a promise or an echo', () => {
    expect(explainCoverage([point], ['We will pay the compensation for the food that spoiled.'])[0]?.answered).toBe(false);
    expect(explainCoverage([point], ['We have noted the compensation for the food that spoiled.'])[0]?.answered).toBe(false);
  });
});
