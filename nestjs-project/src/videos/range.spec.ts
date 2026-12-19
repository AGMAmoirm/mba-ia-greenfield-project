import { interval } from './delivery.controller';
it.each([
  ['bytes=0-3', 0, 3],
  ['bytes=-2', 8, 9],
  ['bytes=7-', 7, 9],
  ['bytes=7-50', 7, 9],
])('parses %s', (header, start, end) =>
  expect(interval(String(header), 10)).toEqual({ start, end }),
);
it.each([
  'bytes=-0',
  'bytes=-',
  'bytes=10-',
  'bytes=5-2',
  'bytes=0-2,6-8',
  'x=1-2',
])('rejects %s', (header) => expect(interval(header, 10)).toBeNull());
