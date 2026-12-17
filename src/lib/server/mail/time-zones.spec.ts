import { describe, expect, it } from 'vitest';
import {
	formatMailDate,
	formatOutlookDate,
	formatWallClock,
	isTimeZone,
	parseWallClock,
	zonedToUtc
} from './time-zones';

describe('time zones', () => {
	it('converts wall-clock times across daylight saving changes', () => {
		const summer = parseWallClock('2026-07-10T09:00')!;
		const winter = parseWallClock('2026-12-10T09:00')!;
		expect(new Date(zonedToUtc(summer, 'Europe/Vienna')).toISOString()).toBe(
			'2026-07-10T07:00:00.000Z'
		);
		expect(new Date(zonedToUtc(winter, 'Europe/Vienna')).toISOString()).toBe(
			'2026-12-10T08:00:00.000Z'
		);
		expect(formatWallClock(Date.parse('2026-07-10T07:00:00Z'), 'Europe/Vienna')).toBe(
			'2026-07-10T09:00'
		);
	});

	it('rejects malformed values', () => {
		expect(parseWallClock('2026-02-30T09:00')).toBeNull();
		expect(parseWallClock('2026-02-10T24:00')).toBeNull();
		expect(parseWallClock('10.02.2026')).toBeNull();
		expect(parseWallClock('2026-02-10')).toMatchObject({ day: 10, hour: 0 });
		expect(isTimeZone('Europe/Vienna')).toBe(true);
		expect(isTimeZone('Mars/Base')).toBe(false);
	});

	it('formats mail dates with the offset in effect at the time', () => {
		const winter = Date.parse('2026-12-14T07:15:53.900Z');
		const summer = Date.parse('2026-07-01T22:30:00Z');
		expect(formatMailDate(winter, 'Europe/Vienna')).toBe('Mon, 14 Dec 2026 08:15:53 +0100');
		expect(formatMailDate(summer, 'Europe/Vienna')).toBe('Thu, 2 Jul 2026 00:30:00 +0200');
		expect(formatMailDate(winter, 'UTC')).toBe('Mon, 14 Dec 2026 07:15:53 +0000');
		expect(formatMailDate(winter, 'America/St_Johns')).toBe('Mon, 14 Dec 2026 03:45:53 -0330');
	});

	it('formats dates as a German Outlook does', () => {
		const winter = Date.parse('2026-01-22T13:52:40Z');
		const summer = Date.parse('2026-07-01T22:05:00Z');
		expect(formatOutlookDate(winter, 'Europe/Vienna')).toBe('Donnerstag, 22. Jänner 2026 14:52');
		expect(formatOutlookDate(summer, 'Europe/Vienna')).toBe('Donnerstag, 2. Juli 2026 00:05');
	});
});
