import { validate } from 'class-validator';
import { Draft } from './video.service';
import { MAX, PART, count } from './storage';
it.each([1, PART, PART + 1, MAX])('accepts %i bytes', async (size) => {
  expect(
    await validate(Object.assign(new Draft(), { size, title: 'clip' })),
  ).toEqual([]);
  expect(count(size)).toBe(Math.ceil(size / 67108864));
});
it.each([0, -1, 1.5, MAX + 1])('rejects %i bytes', async (size) => {
  expect(
    await validate(Object.assign(new Draft(), { size, title: 'clip' })),
  ).not.toHaveLength(0);
});
