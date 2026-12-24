import { parsePages, tidyText } from './files';

describe('tidyText', () => {
  it('joins rows into a sentence', () => expect(tidyText('one two\nthree\r\nfour')).toBe('one two three four'));
  it('mends words split over two rows', () => expect(tidyText('an exam-\nple')).toBe('an example'));
  it('keeps list items on their own rows', () =>
    expect(tidyText('Steps\n• first\n• second\n1. third')).toBe('Steps\n• first\n• second\n1. third'));
});
describe('parsePages', () => {
  it('reads single pages and ranges', () => expect(parsePages('5, 1-3,3', 6)).toEqual([1, 2, 3, 5]));
  for (const bad of ['', '0', '7', '3-1', 'a', '1;2']) it(`rejects "${bad}"`, () => expect(parsePages(bad, 6)).toBeNull());
});
