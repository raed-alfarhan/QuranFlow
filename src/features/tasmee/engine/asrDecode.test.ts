import { describe, expect, it } from 'vitest';
import { loopAt } from './asrDecode';

const w = (s: string) => s.split(' ');

describe('loopAt (the model repeating itself)', () => {
  it('leaves a normal reading alone', () => {
    expect(loopAt(w('اللَّهُ لَا إِلَهَ إِلَّا هُوَ'), 4)).toBe(-1);
  });
  it('cuts a phrase of three words or more read again at once', () => {
    expect(loopAt(w('لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ'), 6)).toBe(5);
  });
  it('keeps a two-word repeat that fits the time, cuts it when the reading is too fast', () => {
    expect(loopAt(w('اللَّهُ لَا إِلَهَ إِلَّا إِلَهَ إِلَّا'), 6)).toBe(-1);
    expect(loopAt(w('اللَّهُ لَا إِلَهَ إِلَّا إِلَهَ إِلَّا'), 1.5)).toBe(4);
  });
  it('cuts a single word coming a third time', () => {
    expect(loopAt(w('اللَّهُ اللَّهُ'), 3)).toBe(-1);
    expect(loopAt(w('اللَّهُ اللَّهُ اللَّهُ'), 3)).toBe(1);
  });
});
