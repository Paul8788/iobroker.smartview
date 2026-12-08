'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Calendar = require('../lib/calendar');
const C = require('../www/callogic');
const { cleanLayout } = require('../lib/layout');
const { layoutFor } = require('../lib/users');

const VIENNA = [
    'BEGIN:VTIMEZONE', 'TZID:Europe/Vienna',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE',
];
// Outlook names its zones the Windows way and sends the definition along
const OUTLOOK_TZ = [
    'BEGIN:VTIMEZONE', 'TZID:W. Europe Standard Time',
    'BEGIN:STANDARD', 'DTSTART:16010101T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD',
    'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3', 'END:DAYLIGHT',
    'END:VTIMEZONE',
];
const ev = lines => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];
const cal = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...VIENNA, ...OUTLOOK_TZ, ...events.flat(), 'END:VCALENDAR'].join('\r\n');
const utc = s => Date.parse(s);

test('calendar: repeats with exceptions, moved dates, all-day, multi-day, time zones, cancelled', () => {
    const ics = cal(
        ev(['UID:fb', 'DTSTART;TZID=Europe/Vienna:20261103T160000', 'DTEND;TZID=Europe/Vienna:20261103T173000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH',
            'EXDATE;TZID=Europe/Vienna:20261203T160000', 'SUMMARY:Fußball Paul', 'LOCATION:Sportplatz']),
        ev(['UID:fb', 'RECURRENCE-ID;TZID=Europe/Vienna:20261210T160000', 'DTSTART;TZID=Europe/Vienna:20261210T170000', 'DTEND;TZID=Europe/Vienna:20261210T183000', 'SUMMARY:Fußball später']),
        ev(['UID:fb', 'RECURRENCE-ID;TZID=Europe/Vienna:20261208T160000', 'DTSTART;TZID=Europe/Vienna:20261208T160000', 'STATUS:CANCELLED', 'SUMMARY:Fußball']),
        ev(['UID:oma', 'DTSTART;VALUE=DATE:19800312', 'DTEND;VALUE=DATE:19800313', 'RRULE:FREQ=YEARLY', 'SUMMARY:Geburtstag Oma']),
        ev(['UID:ski', 'DTSTART;VALUE=DATE:20261221', 'DTEND;VALUE=DATE:20261224', 'SUMMARY:Skiurlaub']),
        ev(['UID:zahn', 'DTSTART:20261202T070000Z', 'DTEND:20261202T080000Z', 'SUMMARY:Zahnarzt\\, Kontrolle']),
        ev(['UID:out', 'DTSTART;TZID=W. Europe Standard Time:20261204T090000', 'DTEND;TZID=W. Europe Standard Time:20261204T100000', 'SUMMARY:Elternabend']),
        // IANA zone without VTIMEZONE in the file: 9:00 in New York = 15:00 in Vienna
        ev(['UID:ny', 'DTSTART;TZID=America/New_York:20261206T090000', 'DTEND;TZID=America/New_York:20261206T100000', 'SUMMARY:Anruf USA']),
        ev(['UID:night', 'DTSTART;TZID=Europe/Vienna:20261130T220000', 'DTEND;TZID=Europe/Vienna:20261201T060000', 'SUMMARY:Nachtdienst']),
        ev(['UID:old', 'DTSTART;VALUE=DATE:20261101', 'SUMMARY:Vorbei']),
        ev(['UID:gone', 'DTSTART;TZID=Europe/Vienna:20261205T100000', 'STATUS:CANCELLED', 'SUMMARY:Abgesagt']),
    );
    const from = utc('2026-11-30T23:00:00Z'); // 1.12. 00:00 Vienna
    const to = utc('2027-03-14T23:00:00Z');
    const out = Calendar.parse(ics, from, to);
    const fb = out.filter(x => x.u === 'fb');
    // 3.12. excluded, 8.12. cancelled, 10.12. moved to 17:00
    assert.deepEqual(fb.slice(0, 4).map(x => [x.t, x.s]), [
        ['Fußball Paul', utc('2026-12-01T15:00:00Z')],
        ['Fußball später', utc('2026-12-10T16:00:00Z')],
        ['Fußball Paul', utc('2026-12-15T15:00:00Z')],
        ['Fußball Paul', utc('2026-12-17T15:00:00Z')],
    ]);
    assert.equal(fb[0].l, 'Sportplatz');
    assert.equal(fb[0].e - fb[0].s, 90 * 60000);
    // winter time until the end of the range: 16:00 in Vienna = 15:00 UTC for every regular date
    assert.ok(fb.every(x => new Date(x.s).toISOString().endsWith('T15:00:00.000Z') || x.t === 'Fußball später'));
    const by = u => out.find(x => x.u === u);
    assert.deepEqual([by('oma').a, by('oma').d, by('oma').de], [true, '2027-03-12', '2027-03-12']);
    assert.deepEqual([by('ski').d, by('ski').de], ['2026-12-21', '2026-12-23'], 'DTEND of all-day events is the day after');
    assert.equal(by('zahn').t, 'Zahnarzt, Kontrolle');
    assert.equal(by('zahn').s, utc('2026-12-02T07:00:00Z'));
    assert.equal(by('out').s, utc('2026-12-04T08:00:00Z'), 'Outlook zone via its VTIMEZONE');
    assert.equal(by('ny').s, utc('2026-12-06T14:00:00Z'), 'IANA zone without VTIMEZONE via Intl');
    assert.ok(by('night'), 'running into the range');
    assert.equal(by('old'), undefined);
    assert.equal(by('gone'), undefined);
    // sorted by start
    const starts = out.map(x => (x.a ? new Date(x.d + 'T00:00').getTime() : x.s));
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
    // the zones of the file are not left behind
    const ICAL = require('ical.js');
    assert.equal(ICAL.TimezoneService.has('W. Europe Standard Time'), false);
    // not a calendar
    assert.throws(() => Calendar.parse('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:garbage', from, to), /Kalender kann nicht gelesen werden/);
});

test('calendar: day list (today, ongoing, past, multi-day, hide, time texts)', () => {
    const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime(); // December 2026, local time
    const events = [
        { t: 'Frühstück', s: at(1, 7), e: at(1, 8), c: [0] },
        { t: 'Fußball', s: at(1, 16), e: at(1, 17, 30), c: [0, 1] },
        { t: 'Nachtdienst', s: at(1, 22), e: at(2, 6), c: [1] },
        { t: 'Urlaub', a: true, d: '2026-11-29', de: '2026-12-03', c: [0] },
        { t: 'Geburtstag Oma', a: true, d: '2026-12-02', de: '2026-12-02', c: [2] },
        { t: 'Namenstag Paul', a: true, d: '2026-12-02', de: '2026-12-02', c: [2] },
        { t: 'Weit weg', s: at(20, 10), e: at(20, 11), c: [0] },
    ];
    const now = at(1, 9);
    const days = C.days(events, now, 7, 'namenstag');
    assert.deepEqual(days.map(d => [d.date, d.items.map(i => [i.ev.t, i.time, i.note])]), [
        ['2026-12-01', [['Urlaub', 'ganztägig', 'bis Do 3.12.'], ['Fußball', '16:00–17:30', ''], ['Nachtdienst', 'ab 22:00', 'bis morgen 06:00']]],
        ['2026-12-02', [['Geburtstag Oma', 'ganztägig', '']]],
    ]);
    // the sheet shows today's finished events too
    const full = C.days(events, now, 31, '', { past: true });
    assert.equal(full[0].items.find(i => i.ev.t === 'Frühstück').past, true);
    assert.equal(full.at(-1).date, '2026-12-20');
    // a night shift that began yesterday is listed under today
    const next = C.days(events, at(2, 5), 1);
    // all-day ones first (by name), then by time
    assert.deepEqual(next[0].items.map(i => [i.ev.t, C.timeText(i.ev, '2026-12-02')]), [['Geburtstag Oma', 'ganztägig'], ['Namenstag Paul', 'ganztägig'], ['Urlaub', 'ganztägig · bis morgen'], ['Nachtdienst', 'bis 06:00']]);
    assert.equal(C.timeText(events[3], '2026-12-03'), 'ganztägig · letzter Tag');
    // a three-day timed event on its middle day
    assert.deepEqual(C.timeParts({ s: at(1, 18), e: at(3, 12) }, '2026-12-02'), { time: 'ganztägig', note: 'bis morgen 12:00' });
    assert.equal(C.dayText('2026-12-01', '2026-12-01'), 'Heute');
    assert.equal(C.dayText('2026-12-02', '2026-12-01'), 'Morgen');
    assert.equal(C.dayText('2026-12-03', '2026-12-01'), 'Do 3.12.');
    assert.equal(C.longDate(new Date(2026, 11, 1)), 'Dienstag, 1. Dezember');
    assert.equal(C.longDate(new Date(2027, 0, 6)), 'Mittwoch, 6. Jänner');
    assert.equal(C.next(events, now).ev.t, 'Fußball');
});

test('calendar: overview tile in the layout (links checked, webcal, colours, parts) and hidden from users who cannot edit', () => {
    const layout = cleanLayout({
        pages: [{ id: 'start', name: 'Start', tiles: [{
            id: 'ov', type: 'overview', label: 'Familie', ovLights: false, ovShop: false, ovDate: true, calDays: 99, hide: 'Namenstag',
            winTiles: ['w1', 'bad id!'], lightTiles: ['l1'],
            rows: [{ label: 'Außen', state: 'knx.0.Aussentemp', unit: '°C' }],
            calSources: [
                { label: 'Familie', url: 'https://calendar.google.com/calendar/ical/x%40group.calendar.google.com/private-abc/basic.ics', color: '#E76624' },
                { label: 'iCloud', url: 'webcal://p01-caldav.icloud.com/published/2/abc' },
                { label: 'kaputt', url: 'javascript:alert(1)' },
                { label: 'Farbe', url: 'https://x.example/y.ics', color: 'red' },
            ],
        }] }],
    });
    const t = layout.pages[0].tiles[0];
    assert.equal(t.type, 'overview');
    assert.equal(t.ovLights, false);
    assert.equal(t.ovShop, false, 'shopping line can be switched off');
    assert.equal(t.ovDate, true);
    assert.equal(t.ovWindows, undefined, 'not set = shown');
    assert.equal(t.calDays, 31);
    assert.deepEqual(t.winTiles, ['w1']);
    assert.deepEqual(t.calSources.map(s => [s.label, s.url.slice(0, 30), s.color]), [
        ['Familie', 'https://calendar.google.com/ca', '#e76624'],
        ['iCloud', 'https://p01-caldav.icloud.com/', undefined],
        ['Farbe', 'https://x.example/y.ics', undefined],
    ]);
    assert.equal(t.rows[0].state, 'knx.0.Aussentemp');
    // the secret links stay with the adapter: users without admin get the names and colours only
    const user = layoutFor(layout, { admin: false, pages: null, control: true, intercom: true });
    assert.deepEqual(user.pages[0].tiles[0].calSources.map(s => [s.label, s.url]), [['Familie', ''], ['iCloud', ''], ['Farbe', '']]);
    assert.equal(layout.pages[0].tiles[0].calSources[0].url.startsWith('https://'), true, 'the stored layout keeps them');
    assert.equal(layoutFor(layout, { admin: true }).pages[0].tiles[0].calSources[0].url.startsWith('https://'), true);
});
