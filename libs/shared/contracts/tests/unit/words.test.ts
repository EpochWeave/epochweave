import { expect, it } from 'vitest';
import { withArticle } from '../../src';

it('says "an" by the sound a word starts with', () => {
  const words = ['visit', 'attendant', 'order', 'unit', 'user', 'uninvited guest', 'umbrella', 'hour', 'house', 'one-off job', 'Invoice'];
  expect(words.map(withArticle)).toEqual([
    'a visit',
    'an attendant',
    'an order',
    'a unit',
    'a user',
    'an uninvited guest',
    'an umbrella',
    'an hour',
    'a house',
    'a one-off job',
    'an Invoice',
  ]);
});
