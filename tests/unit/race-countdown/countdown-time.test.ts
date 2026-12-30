import { describe, expect, it } from 'vitest';

import {
  formatCountdownDigits,
  splitRemainingTime,
} from '@/src/features/race-countdown/countdown-time';

describe('splitRemainingTime', () => {
  it('keeps three day digits and two digits for other units', () => {
    const parts = splitRemainingTime(
      Date.parse('2027-03-15T07:00:00Z'),
      Date.parse('2026-08-15T07:00:00Z'),
    );

    expect(formatCountdownDigits(parts)).toEqual(['2', '1', '2', '0', '0', '0', '0', '0', '0']);
  });

  it('omits the leading zero and returns 8 digits when days is between 1 and 99', () => {
    const twoDigitDays = splitRemainingTime(
      Date.parse('2027-04-18T07:00:00Z'),
      Date.parse('2027-02-02T13:09:39Z'),
    );
    expect(twoDigitDays.days).toBe(74);
    expect(formatCountdownDigits(twoDigitDays)).toEqual(['7', '4', '1', '7', '5', '0', '2', '1']);

    const singleDigitDays = {
      days: 5, hours: 3, minutes: 7, seconds: 9, elapsed: false,
    };
    expect(formatCountdownDigits(singleDigitDays)).toEqual(['0', '5', '0', '3', '0', '7', '0', '9']);
  });

  it('clamps elapsed countdowns to zero and formats 6 digits when days is 0', () => {
    const elapsed = splitRemainingTime(100, 101);
    expect(elapsed).toEqual({
      days: 0, hours: 0, minutes: 0, seconds: 0, elapsed: true,
    });
    expect(formatCountdownDigits(elapsed)).toEqual(['0', '0', '0', '0', '0', '0']);
  });

  it('keeps an exact target instant active at zero', () => {
    expect(splitRemainingTime(100, 100)).toEqual({
      days: 0, hours: 0, minutes: 0, seconds: 0, elapsed: false,
    });
  });
});
