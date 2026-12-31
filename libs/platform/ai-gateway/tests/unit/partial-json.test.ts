import { describe, expect, it } from 'vitest';
import { objectSoFar } from '../../src/domain/partial-json';

describe('an object while it is being written', () => {
  const whole = { kind: 'answer', text: 'Say "hi", {you}\n[1, 2] Åsa', table: { rows: [['a', 'b'], ['c']] }, n: 12 };

  it('only ever says what is there, and more each time', () => {
    const json = JSON.stringify(whole);
    let last = '';
    for (let end = 0; end <= json.length; end++) {
      const seen = objectSoFar(json.slice(0, end));
      const text = seen?.['text'];
      if (typeof text !== 'string') continue;
      expect(whole.text.startsWith(text)).toBe(true);
      expect(text.length).toBeGreaterThanOrEqual(last.length);
      last = text;
    }
    expect(last).toBe(whole.text);
    expect(objectSoFar(json)).toEqual(whole);
  });

  it('reads nothing from nothing', () => {
    expect(objectSoFar('')).toBeUndefined();
    expect(objectSoFar('{')).toEqual({});
    expect(objectSoFar('{"text":"half an \\u00')).toEqual({ text: 'half an ' });
    expect(objectSoFar('[1')).toBeUndefined();
  });
});
