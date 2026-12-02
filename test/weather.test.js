'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../www/weatherlogic');
const { answer } = require('./fake-openmeteo');

const H = 3600000;

test('weather: request addresses (weather + plane 1 in one request, one more per plane)', () => {
    const urls = W.urls({ lat: 46.62, lon: 14.31 }, [{ kwp: 6, tilt: 30, azimuth: -45 }, { kwp: 5, tilt: 25, azimuth: 50 }], 'http://x/v1/forecast');
    assert.equal(urls.length, 2);
    assert.match(urls[0], /^http:\/\/x\/v1\/forecast\?latitude=46\.62&longitude=14\.31&timezone=auto&timeformat=unixtime&forecast_days=7/);
    assert.match(urls[0], /&current=temperature_2m,/);
    assert.match(urls[0], /&hourly=[^&]*,global_tilted_irradiance&tilt=30&azimuth=-45&daily=weather_code,/);
    assert.match(urls[1], /&hourly=global_tilted_irradiance&tilt=25&azimuth=50$/);
    // weather only
    const only = W.urls({ lat: 1, lon: 2 }, []);
    assert.equal(only.length, 1);
    assert.ok(only[0].startsWith('https://api.open-meteo.com/v1/forecast?'));
    assert.doesNotMatch(only[0], /tilt|global_tilted/);
});

test('weather: location from the tile, else the system settings; planes need kWp', () => {
    assert.deepEqual(W.location({ lat: 46.62345, lon: 14.3 }, { latitude: 48.2, longitude: 16.3 }), { lat: 46.6235, lon: 14.3 });
    assert.deepEqual(W.location({}, { latitude: '48.2', longitude: '16.37' }), { lat: 48.2, lon: 16.37 });
    assert.equal(W.location({}, null), null);
    assert.equal(W.location({ lat: 95, lon: 1 }, null), null);
    assert.deepEqual(W.planes({ planes: [{ label: 'SO', kwp: 6 }, { label: 'leer', kwp: 0 }] }), [{ label: 'SO', kwp: 6, tilt: 30, azimuth: 0 }]);
    assert.equal(W.factor({}), 0.85);
    assert.equal(W.factor({ pvFactor: 92 }), 0.92);
});

test('weather: PV model (temperature of the cells)', () => {
    // 1000 W/m² at 25 °C air -> cell 55 °C -> -11.1 %
    assert.ok(Math.abs(W.pvKw(1000, 25, 10) - 10 * (1 - 0.0037 * 30)) < 1e-9);
    // cold and weak light: a little more than nominal
    assert.ok(W.pvKw(300, -5, 10) > 3);
    assert.equal(W.pvKw(0, 20, 10), 0);
    assert.equal(W.pvKw(null, 20, 10), 0);
    assert.equal(W.pvKw(500, 20, 0), 0);
});

test('weather: normalize - hours, days, PV per day / plane, inverter limit, learned multiplier', () => {
    const start = Date.UTC(2026, 5, 10);
    // irradiance in the hours ending 10:00 .. 15:00 (= 9-15 h) and one value at 00:00 of day 2 (= 23-24 h of day 1)
    const sunny = (v, mid = 0) => t => {
        const h = new Date(t).getUTCHours();
        if (t === start + 24 * H) return mid;
        return t < start + 24 * H && h >= 10 && h <= 15 ? v : 0;
    };
    const a1 = answer({ start, temp: () => 25, gti: sunny(500, 100) });
    const a2 = { hourly: { time: a1.hourly.time, global_tilted_irradiance: a1.hourly.time.map(s => sunny(200)(s * 1000)) } };
    const planes = [{ label: 'Süd/Ost', kwp: 10, tilt: 30, azimuth: -45 }, { label: 'Süd/West', kwp: 5, tilt: 30, azimuth: 45 }];
    const d = W.normalize([a1, a2], { planes, factor: 0.85 });
    assert.equal(d.pv, true);
    assert.deepEqual(d.planes, ['Süd/Ost', 'Süd/West']);
    assert.equal(d.days.length, 2);
    assert.equal(d.days[0].d, '2026-06-10');
    assert.equal(d.hours.length, 48);
    const p1 = 10 * 0.5 * (1 - 0.0037 * 15) * 0.85;
    const p2 = 5 * 0.2 * (1 - 0.0037 * 6) * 0.85;
    const night = (10 * 0.1 * (1 - 0.0037 * 3)) * 0.85; // 23-24 h on day 1, only plane 1 has it
    assert.ok(Math.abs(d.days[0].pv - (6 * (p1 + p2) + night)) < 0.02, `day 1 ${d.days[0].pv}`);
    assert.ok(Math.abs(d.days[0].pvp[0] - (6 * p1 + night)) < 0.02);
    assert.ok(Math.abs(d.days[0].pvp[1] - 6 * p2) < 0.02);
    assert.equal(d.days[1].pv, 0, 'the value at 00:00 belongs to the day before');
    assert.equal(d.hours.find(h => h.t === start + 12 * H).pv, Math.round((p1 + p2) * 1000) / 1000);
    assert.equal(d.days[0].pvRaw, d.days[0].pv);
    // weather of the day and now
    assert.deepEqual([d.days[0].code, d.days[0].max, d.days[0].min, d.days[0].pr, d.days[0].pp, d.days[0].sun], [3, 5.4, -2.6, 1.2, 60, 1.5]);
    assert.equal(d.days[0].rise, start + 7.5 * H);
    assert.deepEqual([d.now.temp, d.now.code, d.now.hum, d.now.dir, d.now.cloud], [-3.2, 45, 83, 229, 100]);

    // inverter limit 4 kW and a learned multiplier 1.1 (raw without it)
    const c = W.normalize([a1, a2], { planes, factor: 0.85, max: 4, learn: 1.1 });
    assert.equal(c.hours.find(h => h.t === start + 12 * H).pv, 4);
    assert.ok(Math.abs(c.days[0].pv - (6 * 4 + night * 1.1)) < 0.02);
    assert.ok(Math.abs(c.days[0].pvRaw - (6 * 4 + night)) < 0.02);
    // the per-plane share follows the clipped total
    assert.ok(Math.abs(c.days[0].pvp[0] + c.days[0].pvp[1] - c.days[0].pv) < 0.03);

    // no planes: weather only
    const w = W.normalize([answer({ start })], {});
    assert.equal(w.pv, false);
    assert.equal(w.days[0].pv, null);
    assert.equal(w.hours[5].pv, null);
    assert.equal(w.days[0].pvp, undefined);
    assert.throws(() => W.normalize([{ error: true }], {}), /Unerwartete Antwort/);
});

test('weather: days of 7 are kept, hours only for 3 days; local day keys by the utc offset', () => {
    const off = 3600;
    const start = Date.UTC(2026, 11, 2) - off * 1000; // midnight in Vienna (UTC+1)
    const d = W.normalize([answer({ start, days: 7, off })], {});
    assert.equal(d.days.length, 7);
    assert.equal(d.days[0].d, '2026-12-02');
    assert.equal(d.days[6].d, '2026-12-08');
    assert.equal(d.hours.length, 72);
    assert.equal(d.off, 3600000);
});

test('weather: PV now and rest of today', () => {
    const t0 = Date.UTC(2026, 5, 10);
    const hours = [10, 11, 12, 13].map((h, i) => ({ t: t0 + h * H, pv: [1, 2, 3, 4][i] }));
    // 10:30 lies in the hour ending 11:00 (2 kW)
    assert.equal(W.pvNow(hours, t0 + 10.5 * H), 2);
    // rest from 10:30 until 12:00: half of 2 kWh + 3 kWh
    assert.equal(W.pvRest(hours, t0 + 10.5 * H, t0 + 12 * H), 4);
    assert.equal(W.pvRest(hours, t0 + 10.5 * H, t0 + 24 * H), 8);
    assert.equal(W.pvRest([{ t: t0, pv: null }], t0 - H, t0), null);
    assert.equal(W.pvNow(hours, t0 + 20 * H), null);
});

test('weather: rest of today corrected by the real yield so far (fog)', () => {
    const t0 = Date.UTC(2026, 11, 2);
    const hours = [9, 10, 11, 12, 13, 14, 15, 16].map(h => ({ t: t0 + h * H, pv: 2 }));
    // 12:00: 8 kWh should have come (8-12 h), 2.4 kWh really came -> rest 8 kWh x 0.3
    const done = W.pvDone(hours, t0, t0 + 12 * H);
    assert.equal(done, 8);
    const f = W.restFactor(2.4, done);
    assert.equal(f, 0.3);
    assert.equal(Math.round(W.pvRest(hours, t0 + 12 * H, t0 + 24 * H) * f * 100) / 100, 2.4);
    // too early (less than 1 kWh expected so far) or no real value: no correction
    assert.equal(W.restFactor(0.1, W.pvDone(hours, t0, t0 + 8.4 * H)), null);
    assert.equal(W.restFactor(null, 6), null);
    assert.equal(W.restFactor(0, 6), 0.1);
    assert.equal(W.restFactor(20, 6), 1.5);
});

test('weather: learning from the real yield (median, snow days and other settings left out)', () => {
    const hist = {
        '2026-12-01': { fc: 10, act: 8, sig: 'a' },
        '2026-11-30': { fc: 10, act: 9, sig: 'a' },
        '2026-11-29': { fc: 10, act: 10, sig: 'a' },
        '2026-11-28': { fc: 10, act: 1, sig: 'a' }, // snow on the modules
        '2026-11-27': { fc: 10, act: 9.5, sig: 'b' }, // other plant settings
        '2026-11-26': { fc: 0.5, act: 0.4, sig: 'a' }, // too little to say anything
        '2026-12-02': { fc: 10, act: 2, sig: 'a' }, // today is not over
    };
    // upper quartile of 0.8 / 0.9 / 1.0
    assert.deepEqual(W.learnFactor(hist, '2026-12-02', 'a'), { factor: 0.95, days: 3 });
    assert.deepEqual(W.learnFactor(hist, '2026-12-02', 'b'), { factor: 1, days: 1 });
    assert.deepEqual(W.learnFactor({}, '2026-12-02', 'a'), { factor: 1, days: 0 });
    // many fog days (the forecast saw sun): the good days decide, not the median
    const fog = {};
    [0.95, 0.31, 0.35, 0.92, 0.4, 0.3, 0.97, 0.33].forEach((r, i) => (fog[`2026-11-${String(10 + i)}`] = { fc: 20, act: 20 * r, sig: 'f' }));
    const lf = W.learnFactor(fog, '2026-12-01', 'f');
    assert.equal(lf.days, 8);
    assert.ok(lf.factor > 0.9, `fog days do not pull the plant down (${lf.factor})`);
    // limited to 0.5 .. 1.5
    const low = { a: { fc: 10, act: 3, sig: 's' }, b: { fc: 10, act: 3, sig: 's' }, c: { fc: 10, act: 3, sig: 's' } };
    assert.equal(W.learnFactor(low, 'z', 's').factor, 0.5);
});

test('weather: texts, symbols, day names, wind direction, numbers', () => {
    assert.deepEqual(W.info(0, 1), { text: 'Sonnig', icon: 'clear', night: false });
    assert.deepEqual(W.info(0, 0), { text: 'Klar', icon: 'clear', night: true });
    assert.equal(W.info(45, 1).text, 'Nebel');
    assert.equal(W.info(63, 0).text, 'Regen');
    assert.equal(W.info(63, 0).night, false);
    assert.equal(W.info(123, 1).text, 'Code 123');
    for (const code of Object.keys(W.CODES)) {
        assert.match(W.svg(Number(code), 1), /^<svg class="wxi" viewBox="0 0 64 64"[^>]*>.+<\/svg>$/);
    }
    assert.match(W.svg(0, 0, 'big'), /class="wxi big".*class="m"/);
    const today = new Date(2026, 11, 2, 15, 0).getTime();
    assert.equal(W.dayLabel(new Date(2026, 11, 2).getTime(), today), 'Heute');
    assert.equal(W.dayLabel(new Date(2026, 11, 3).getTime(), today), 'Morgen');
    assert.equal(W.dayLabel(new Date(2026, 11, 4).getTime(), today), 'Fr');
    assert.equal(W.dayLabel(new Date(2026, 11, 4).getTime(), today, true), 'Freitag');
    assert.equal(W.windDir(229), 'SW');
    assert.equal(W.windDir(355), 'N');
    assert.equal(W.windDir(null), '');
    assert.equal(W.deg(-2.6), '−3°');
    assert.equal(W.deg(5.4), '5°');
    assert.equal(W.fmt(8.24), '8,2');
    assert.equal(W.fmt(12.6), '13');
    assert.equal(W.fmt(null), '–');
});

