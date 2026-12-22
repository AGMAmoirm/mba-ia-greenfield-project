import { parseByteRange } from './byte-range.util';

describe('parseByteRange', () => {
  it.each([
    ['bytes=0-3', 0, 3],
    ['bytes=-2', 8, 9],
    ['bytes=7-', 7, 9],
    ['bytes=7-50', 7, 9],
    ['bytes=-50', 0, 9],
    ['BYTES=1-1', 1, 1],
  ])('parses %s against 10 bytes', (header, start, end) => {
    expect(parseByteRange(header, 10)).toEqual({ start, end });
  });

  it.each([
    'bytes=-0',
    'bytes=-',
    'bytes=10-',
    'bytes=5-2',
    'bytes=0-2,6-8',
    'x=1-2',
    'bytes=a-b',
  ])('rejects %s', (header) => {
    expect(parseByteRange(header, 10)).toBeNull();
  });
});
