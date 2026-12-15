'use strict';
// "Sonnenbahn & Energie": sun position / path (lib/sky.js), picture (www/skylogic.js), layout of the tile type
const test = require('node:test');
const assert = require('node:assert');
const { sunPosition, moonPhase, skyInfo } = require('../lib/sky');
const SkyLogic = require('../www/skylogic');
const { cleanLayout, stateIds } = require('../lib/layout');

const VIENNA = [48.21, 16.37];
const KLAGENFURT = [46.62, 14.31];

test('sky: elevation at true noon matches 90° - latitude + declination', () => {
    // solar noon in Vienna is about 11:55 UTC; declination +23.4 (June), 0 (March), -23.4 (December)
    const noon = (y, m, d) => {
        let best = { el: -90 };
        for (let min = 10 * 60; min < 13 * 60; min += 2) {
            const p = sunPosition(Date.UTC(y, m - 1, d, 0, min), ...VIENNA);
            if (p.el > best.el) best = p;
        }
        return best;
    };
    const june = noon(2026, 6, 21);
    const march = noon(2026, 3, 20);
    const dec = noon(2026, 12, 21);
    assert.ok(Math.abs(june.el - (90 - 48.21 + 23.44)) < 0.6, `June ${june.el}`);
    assert.ok(Math.abs(march.el - (90 - 48.21)) < 0.8, `March ${march.el}`);
    assert.ok(Math.abs(dec.el - (90 - 48.21 - 23.44)) < 0.6, `December ${dec.el}`);
    // at noon the sun stands in the south
    assert.ok(Math.abs(dec.az - 180) < 3, `azimuth ${dec.az}`);
    // morning = east, evening = west
    assert.ok(sunPosition(Date.UTC(2026, 5, 21, 5, 0), ...VIENNA).az < 110);
    assert.ok(sunPosition(Date.UTC(2026, 5, 21, 17, 0), ...VIENNA).az > 250);
});

test('sky: path of the day with sunrise / sunset / highest point', () => {
    const now = new Date(2026, 11, 12, 12, 0).getTime();
    const s = skyInfo(now, ...KLAGENFURT);
    assert.equal(s.path.length, 145, 'every 10 minutes from midnight to midnight');
    assert.ok(s.rise < s.top.t && s.top.t < s.set);
    assert.ok(s.top.el > 18 && s.top.el < 23, `top ${s.top.el}`);
    assert.ok(Math.abs(s.top.az - 180) < 4);
    // the path crosses the horizon near sunrise / sunset
    const near = (t) => SkyLogic.at(s.path, t).el;
    assert.ok(Math.abs(near(s.rise) + 0.8) < 1.2, `at rise ${near(s.rise)}`);
    assert.ok(Math.abs(near(s.set) + 0.8) < 1.2, `at set ${near(s.set)}`);
    assert.equal(s.day, '2026-12-12');
    assert.ok(s.moon >= 0 && s.moon < 1);
    assert.equal(JSON.stringify(s).includes('46.62'), false, 'no location in the data');
});

test('sky: moon phase', () => {
    // full moon 24.12.2026 ~ 01:28 UTC, new moon 9.12.2026 ~ 00:52 UTC
    assert.ok(Math.abs(moonPhase(Date.UTC(2026, 11, 24, 1, 28)) - 0.5) < 0.03);
    const nm = moonPhase(Date.UTC(2026, 11, 9, 0, 52));
    assert.ok(nm < 0.03 || nm > 0.97, `new moon ${nm}`);
});

test('sky: picture for day / night / weather / car, ids unique per picture', () => {
    const noon = new Date(2026, 11, 12, 12, 10).getTime();
    const sky = skyInfo(noon, ...KLAGENFURT);
    const base = { w: 1400, ts: 1, now: noon, sky, wx: { code: 0, cloud: 5 }, planes: [{ az: 117, tilt: 20 }, { az: 208, tilt: 20 }], pv: 0.6, car: { soc: 63, charging: true, plugged: true }, uid: 'a' };
    const day = SkyLogic.svg(base);
    assert.match(day, /^<svg class="skysvg"/);
    assert.match(day, /class="sun"/);
    assert.match(day, /↑ \d\d:\d\d/);
    assert.match(day, /↓ \d\d:\d\d/);
    assert.match(day, /⚡ 63 %/);
    assert.match(day, /class="cable on"/);
    assert.match(day, /class="pvglow"/);
    assert.doesNotMatch(day, /class="moon"/);
    // every id ends with the picture's uid (several pictures on one page)
    const ids = [...day.matchAll(/ id="([^"]+)"/g)].map(x => x[1]);
    assert.ok(ids.length > 3 && ids.every(i => i.endsWith('-sa')), ids.join(' '));
    assert.equal(new Set(ids).size, ids.length);
    // night: moon and stars, no sun glow on the panels, car parked without cable
    const night = new Date(2026, 11, 12, 21, 30).getTime();
    const n = SkyLogic.svg({ ...base, now: night, pv: 0, car: { soc: 90, charging: false, plugged: false } });
    assert.match(n, /class="moon"/);
    assert.doesNotMatch(n, /class="pvglow"/);
    assert.doesNotMatch(n, /class="cable/);
    assert.match(n, />90 %</);
    // fog: fog bands, no clouds; rain: falling lines; animations can be switched off
    const fog = SkyLogic.svg({ ...base, wx: { code: 45, cloud: 100 } });
    assert.match(fog, /fogband/);
    assert.doesNotMatch(fog, /class="cloud/);
    assert.match(SkyLogic.svg({ ...base, wx: { code: 63, cloud: 100 } }), /class="rainfall"/);
    assert.match(SkyLogic.svg({ ...base, anim: false }), /class="skysvg still"/);
    // without a location: a hint instead of the path
    assert.match(SkyLogic.svg({ ...base, sky: null }), /Kein Standort/);
    assert.equal(SkyLogic.kind(45), 'fog');
    assert.equal(SkyLogic.kind(95), 'storm');
    assert.equal(SkyLogic.kind(73), 'snow');
});

test('sky: car as SUV in its own colour with black rims, sedan stays the default', () => {
    const t = new Date(2026, 11, 12, 12, 10).getTime();
    const m = { w: 1400, ts: 1, now: t, sky: skyInfo(t, ...KLAGENFURT), wx: { code: 0, cloud: 5 }, planes: [], pv: 0.5, uid: 'c' };
    const suv = SkyLogic.svg({ ...m, car: { soc: 63, charging: true, plugged: true, body: 'suv', color: '#f2f4f6', rims: 'black' } });
    assert.match(suv, /class="car suv"/);
    assert.match(suv, /fill="#f2f4f6"/, 'white body at day');
    assert.match(suv, /fill="#0b0c0f"/, 'black rims');
    const sedan = SkyLogic.svg({ ...m, car: { soc: 63, charging: false, plugged: false } });
    assert.match(sedan, /class="car"/);
    assert.doesNotMatch(sedan, /#0b0c0f/);
    // a forged colour does not get into the picture
    assert.doesNotMatch(SkyLogic.svg({ ...m, car: { soc: 1, body: 'suv', color: 'red"/><script>' } }), /script/);
    const k = SkyLogic.key({ ...m, car: { soc: 63, body: 'suv' } });
    assert.notEqual(SkyLogic.key({ ...m, car: { soc: 63, body: 'suv', rims: 'black' } }), k);
});

test('sky: bungalow with black modules, number of modules from the kWp, chimney', () => {
    const t = new Date(2026, 11, 13, 12, 10).getTime();
    const planes = [{ az: 117, tilt: 20, kwp: 5.475 }, { az: 208, tilt: 20, kwp: 5.475 }];
    const m = { w: 1500, ts: 1, now: t, sky: skyInfo(t, ...KLAGENFURT), wx: { code: 0, cloud: 5 }, planes, pv: 0.6, uid: 'h' };
    const svg = SkyLogic.svg({ ...m, house: { kind: 'bungalow', roof: 'anthracite', wall: 'white', pvBlack: true, chimney: true } });
    assert.match(svg, /class="house bungalow"/);
    assert.match(svg, /url\(#pvblk-sh\)/, 'black modules');
    assert.doesNotMatch(svg, /NaN|undefined/);
    // 5.475 kWp / 0.41 kW per module = 13 modules on each roof face
    const paths = [...svg.matchAll(/<path d="([^"]+)" fill="url\(#pvblk-sh\)"/g)].map(x => x[1].split('Z').filter(z => z.includes('M')).length);
    assert.deepEqual(paths, [13, 13]);
    assert.match(svg, /fill="#c9cdd2"/, 'chimney in the sun');
    // plot: lower floor + terrace and the access road first, then the garden with its stone walls and the drive; all
    // ground parts end at the horizon; no street running off along the front any more
    assert.match(svg, /<clipPath id="lowclip-sh"><rect y="372" width="1500" height="228"\/><\/clipPath>/);
    const ground = [...svg.matchAll(/<g clip-path="url\(#lowclip-sh\)">(.*?)<\/g>/g)].map(x => x[1]);
    assert.equal(ground.length, 2);
    assert.match(ground[0], /fill="#b6b8ba"/, 'access road');
    assert.doesNotMatch(svg, /#7d8084/, 'no street');
    const stones = ground[1].match(/stroke="#5a564f"/g).length;
    assert.ok(stones > 40, 'boulders in the walls: ' + stones);
    assert.match(ground[1], /fill="url\(#platg-sh\)"/, 'garden on the upper level');
    // the whole scene keeps a margin to every edge of the picture (wide picture: centred), also on a phone
    for (const w of [1500, 882]) {
        const pic = SkyLogic.svg({ ...m, w, house: { kind: 'bungalow', pvBlack: true, modules: 15 }, car: { soc: 63, body: 'suv' } });
        const house = pic.slice(pic.indexOf('<g class="house bungalow">'));
        const hx = [...house.matchAll(/<polygon points="([^"]+)"[^>]*fill="(?!url\(#platg)/g)].flatMap(x => x[1].trim().split(/\s+/).map(Number).filter((v, i) => i % 2 === 0));
        assert.ok(Math.min(...hx) >= 15, w + ': left margin ' + Math.min(...hx));
        assert.ok(Math.max(...hx) <= w - 15, w + ': right margin ' + Math.max(...hx));
        const hy = [...house.matchAll(/<polygon points="([^"]+)"/g)].flatMap(x => x[1].trim().split(/\s+/).map(Number).filter((v, i) => i % 2 === 1));
        assert.ok(Math.max(...hy) <= 520 - 12, w + ': bottom margin ' + Math.max(...hy));
    }
    // own count: 15 per face (fits on both faces of the bungalow)
    const own = SkyLogic.svg({ ...m, house: { kind: 'bungalow', pvBlack: true, modules: 15 } });
    assert.deepEqual([...own.matchAll(/<path d="([^"]+)" fill="url\(#pvblk-sh\)"/g)].map(x => x[1].split('Z').filter(z => z.includes('M')).length), [15, 15]);
    const plain = SkyLogic.svg({ ...m, house: { kind: 'bungalow' } });
    assert.doesNotMatch(plain, /#c9cdd2/, 'no chimney without the tick');
    assert.match(plain, /url\(#panelg-sh\)/, 'blue modules without the tick');
    // classic house stays the default; colours from the list only
    const classic = SkyLogic.svg({ ...m, house: { roof: 'x"><script>' } });
    assert.match(classic, /class="house"/);
    assert.doesNotMatch(classic, /lowclip/, 'no stone wall at the classic house');
    assert.doesNotMatch(classic, /script/);
    assert.notEqual(SkyLogic.key({ ...m, house: { kind: 'bungalow' } }), SkyLogic.key(m));
});

test('sky: shadows away from the sun, none at night or in fog; own car picture', () => {
    const base = { w: 1500, ts: 1, wx: { code: 0, cloud: 5 }, planes: [{ az: 117, tilt: 20, kwp: 5.475 }, { az: 208, tilt: 20, kwp: 5.475 }], pv: 0.5, uid: 'w',
        house: { kind: 'bungalow' }, car: { soc: 50, charging: false, plugged: false, body: 'suv' } };
    const at = (h, mi) => new Date(2027, 5, 21, h, mi).getTime();
    const pic = (t, wx) => SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), wx: wx || base.wx });
    const shadowXs = svg => {
        const m = svg.match(/<polygon class="shadow" points="([^"]+)"/);
        const xs = m[1].split(' ').filter((v, i) => i % 2 === 0).map(Number);
        return { min: Math.min(...xs), max: Math.max(...xs) };
    };
    // the house is seen from its PV side (south, east on the right): the morning shadow falls to the left (west), the
    // evening shadow to the right (east)
    const morning = shadowXs(pic(at(8, 0)));
    const evening = shadowXs(pic(at(18, 0)));
    assert.ok(morning.min < evening.min, `morning ${morning.min} < evening ${evening.min}`);
    assert.ok(evening.max > morning.max, `evening ${evening.max} > morning ${morning.max}`);
    assert.doesNotMatch(pic(at(23, 30)), /class="shadow"/, 'no shadow at night');
    assert.doesNotMatch(pic(at(12, 0), { code: 45, cloud: 100 }), /class="shadow"/, 'no shadow in fog');
    // own picture instead of the drawing; only names from files/; darker at night
    const t = at(12, 0);
    // at the bungalow the car stands along the concrete wall, front to the left: mirrored and slanted like the wall, the
    // tick turns it back
    const own = SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), car: { ...base.car, img: 'files/auto.png' } });
    assert.match(own, /<g transform="matrix\(1 -0\.\d+ 0 1 0 [\d.]+\) translate\([\d.]+ 0\) scale\(-1 1\)"><g class="car suv">[^]*?<image class="carimg" href="files\/auto.png"/);
    const back = SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), car: { ...base.car, img: 'files/auto.png', flip: true } });
    assert.doesNotMatch(back, /scale\(-1 1\)"><g class="car/);
    // at the bungalow the car stands in front of the car port, so it is drawn after the roof (seen whole), the cable after it
    assert.ok(own.indexOf('class="car suv"') > own.indexOf('class="pvglow"'), 'car in front of the roof');
    const drawn = SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), car: { ...base.car, charging: true } });
    assert.ok(drawn.indexOf('class="car suv"') < drawn.indexOf('class="cable on"'), 'cable over the car');
    // parallel to the concrete wall: the car's slant is the slope of the wall's foot
    const slant = Number(drawn.match(/<g transform="matrix\(1 (-?[\d.]+) 0 1 0 [-\d.]+\) translate/)[1]);
    const wallPts = drawn.slice(0, drawn.indexOf('stroke-opacity=".14"')).match(/<polygon points="([^"]+)" fill="[^"]+"\/><line[^>]*$/)[1].split(' ').map(Number);
    assert.ok(Math.abs(slant - (wallPts[3] - wallPts[1]) / (wallPts[2] - wallPts[0])) < 0.005, `car ${slant} along the wall`);
    // an own photo is first levelled on its wheels (measured by the page): both wheels end up on the car's ground line
    const foot = { w: 640, h: 317, l: [51.5, 243], r: [426.5, 316] };
    const lev = SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), car: { ...base.car, img: 'files/auto.png', foot } });
    const lm = lev.match(/<g class="carlevel" transform="matrix\(1 (-?[\d.]+) 0 1 0 (-?[\d.]+)\)"><image class="carimg" href="files\/auto.png" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/);
    assert.ok(lm, 'photo levelled');
    const [b, e, ix, iy, iw, ih] = lm.slice(1).map(Number);
    const sc = Math.min(iw / foot.w, ih / foot.h);
    const at0 = p => {
        const x = ix + (iw - foot.w * sc) / 2 + p[0] * sc;
        return iy + ih - foot.h * sc + p[1] * sc + b * x + e;
    };
    assert.ok(Math.abs(at0(foot.l) - (iy + ih)) < 0.3 && Math.abs(at0(foot.r) - (iy + ih)) < 0.3, 'both wheels on the ground line');
    assert.doesNotMatch(SkyLogic.svg({ ...base, house: { kind: 'standard' }, now: t, sky: skyInfo(t, ...KLAGENFURT), car: { ...base.car, img: 'files/auto.png', foot } }), /carlevel/, 'classic house: photo as it is');
    // the wallbox hangs on the concrete wall behind the car: drawn before the car, the cable starts at its bottom, the
    // charge chip above the car stays left of it
    const wbAt = drawn.indexOf('<g class="wallbox">');
    assert.ok(wbAt > 0 && wbAt < drawn.indexOf('class="car suv"'), 'wallbox behind the car');
    const wbXs = drawn.slice(wbAt, drawn.indexOf('</g>', wbAt)).match(/points="([^"]+)"/g).flatMap(p => p.slice(8, -1).split(' ').filter((v, i) => i % 2 === 0).map(Number));
    const start = drawn.match(/<path class="cable on" d="M([\d.]+) /);
    assert.ok(Number(start[1]) > Math.min(...wbXs) && Number(start[1]) < Math.max(...wbXs), 'cable from the wallbox');
    const chip = drawn.match(/<g class="carsoc" transform="translate\(([\d.]+) [\d.]+\) scale\(([\d.]+)\)/);
    assert.ok(Number(chip[1]) + 84 * Number(chip[2]) < Math.min(...wbXs), 'chip does not cover the wallbox');
    assert.doesNotMatch(SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), car: null }), /class="wallbox"/, 'no wallbox without a car');
    // the charge chip never touches the sun path (owner): his Energie page (866 x 469 px), evening and noon in December
    for (const when of [new Date(2026, 11, 13, 18, 23).getTime(), new Date(2026, 11, 13, 12, 0).getTime(), new Date(2026, 11, 13, 15, 30).getTime()]) {
        const pic = SkyLogic.svg({ ...base, w: 520 * 866 / 469, ts: 520 / 469, now: when, sky: skyInfo(when, ...KLAGENFURT), car: { ...base.car, img: 'files/auto.png', foot } });
        const cm = pic.match(/<g class="carsoc" transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)/).slice(1).map(Number);
        const box = { x0: cm[0], y0: cm[1], x1: cm[0] + 84 * cm[2], y1: cm[1] + 24 * cm[2] };
        const pts = [...pic.matchAll(/<polyline class="skypath [a-z]+" points="([^"]+)"/g)].flatMap(m => {
            const n = m[1].split(' ').map(Number);
            return n.filter((v, i) => i % 2 === 0).map((x, i) => ({ x, y: n[2 * i + 1] }));
        });
        assert.ok(pts.length > 10);
        for (let i = 1; i < pts.length; i++) {
            for (let j = 0; j <= 10; j++) {
                const x = pts[i - 1].x + ((pts[i].x - pts[i - 1].x) * j) / 10;
                const y = pts[i - 1].y + ((pts[i].y - pts[i - 1].y) * j) / 10;
                assert.ok(!(x > box.x0 - 2 && x < box.x1 + 2 && y > box.y0 - 2 && y < box.y1 + 2), `chip ${JSON.stringify(box)} touches the sun path at ${x}/${y}`);
            }
        }
    }
    assert.doesNotMatch(own, /class="car suv"[^]*?<path d="M[^"]+" fill="#f2f4f6"/, 'no drawn body');
    const night = SkyLogic.svg({ ...base, now: at(23, 30), sky: skyInfo(at(23, 30), ...KLAGENFURT), car: { ...base.car, img: 'files/auto.png' } });
    assert.match(night, /filter="url\(#carnf-sw\)"/);
    const bad = SkyLogic.svg({ ...base, now: t, sky: skyInfo(t, ...KLAGENFURT), car: { ...base.car, img: 'javascript:alert(1)' } });
    assert.doesNotMatch(bad, /<image/);
});

test('sky: the picture is only rebuilt when something visible changed', () => {
    const t0 = new Date(2026, 11, 12, 12, 10).getTime();
    const sky = skyInfo(t0, ...KLAGENFURT);
    const m = { w: 1400, ts: 1, now: t0, sky, wx: { code: 0, cloud: 5 }, planes: [], pv: 0.5, car: { soc: 63, charging: true, plugged: true } };
    const k = SkyLogic.key(m);
    assert.equal(SkyLogic.key({ ...m, now: t0 + 30000 }), k, '30 s later: same picture');
    assert.notEqual(SkyLogic.key({ ...m, now: t0 + 40 * 60000 }), k, 'the sun moved');
    assert.notEqual(SkyLogic.key({ ...m, car: { ...m.car, soc: 64 } }), k);
    assert.notEqual(SkyLogic.key({ ...m, wx: { code: 45, cloud: 100 } }), k);
    assert.notEqual(SkyLogic.key({ ...m, w: 900 }), k);
});

test('sky: texts stay inside the picture, sunrise time goes above the roof', () => {
    // summer evening on a narrow picture: sunset far right
    const t = new Date(2027, 5, 21, 15, 20).getTime();
    const sky = skyInfo(t, ...KLAGENFURT);
    const w = 660;
    const svg = SkyLogic.svg({ w, ts: 1.7, now: t, sky, wx: { code: 1, cloud: 10 }, planes: [], pv: null, car: null });
    for (const [, x, txt] of svg.matchAll(/<text x="([\d.]+)"[^>]*class="skytxt"[^>]*>([^<]+)</g)) {
        const half = txt.length * 4.6 * 1.7;
        assert.ok(Number(x) - half >= 0 && Number(x) + half <= w, `${txt} at ${x}`);
    }
});

test('sky: layout keeps the tile, forces energie live data, drops a forged weather tile id', () => {
    const l = cleanLayout({
        pages: [{
            id: 'e', name: 'Energie', tiles: [
                { id: 's', type: 'sky', label: 'Energie jetzt', instance: 'energie.1', state: 'knx.0.Licht', wxTile: 'wx', carTile: 'car', skyStill: true, carBody: 'suv', carColor: '#F2F4F6', carRims: 'black', houseKind: 'bungalow', roofColor: 'anthracite', wallColor: 'white', pvBlack: true, houseChimney: true, pvCount: '15', carImg: 'tesla_1.png', carFlip: true },
                { id: 's2', type: 'sky', wxTile: '../x"><script>', carBody: 'truck', carColor: 'red', carRims: 'gold', houseKind: 'castle', roofColor: '#ff0000', pvBlack: 'yes', pvCount: '', carImg: '../etc/passwd' },
            ],
        }],
    });
    const [a, b] = l.pages[0].tiles;
    assert.equal(a.type, 'sky');
    assert.equal(a.state, 'energie.1.live');
    assert.equal(a.wxTile, 'wx');
    assert.equal(a.carTile, 'car');
    assert.equal(a.skyStill, true);
    assert.deepEqual([a.carBody, a.carColor, a.carRims], ['suv', '#f2f4f6', 'black']);
    assert.deepEqual([b.carBody, b.carColor, b.carRims], ['sedan', undefined, 'silver']);
    assert.deepEqual([a.houseKind, a.roofColor, a.wallColor, a.pvBlack, a.houseChimney], ['bungalow', 'anthracite', 'white', true, true]);
    assert.deepEqual([b.houseKind, b.roofColor], ['standard', '']);
    assert.notEqual(b.pvBlack, 'yes');
    assert.equal(a.pvCount, 15);
    assert.equal(b.pvCount, undefined);
    assert.deepEqual([a.carImg, a.carFlip, b.carImg], ['tesla_1.png', true, undefined]);
    assert.ok(!b.wxTile);
    assert.ok(!b.state, 'no instance = no data point');
    const ids = stateIds(l);
    assert.ok(ids.read.includes('energie.1.live'));
    assert.ok(!ids.write.includes('energie.1.live'), 'read only');
});

test('sky: house seen from its PV side - left face = the western plane, shadow behind the house at noon', () => {
    // owner's planes (compass 117° / 208°): the 208° face is the left one (above the terrace of the bungalow), any input order
    for (const planes of [[{ az: 117, tilt: 20 }, { az: 208, tilt: 20 }], [{ az: 208, tilt: 20 }, { az: 117, tilt: 20 }]]) {
        assert.deepEqual(SkyLogic.facePlanes(planes).map(p => p.az), [208, 117]);
    }
    // a north roof (faces 300° / 30°, seen from the north): the clockwise one (30°) is on the left
    assert.deepEqual(SkyLogic.facePlanes([{ az: 300 }, { az: 30 }]).map(p => p.az), [30, 300]);
    assert.deepEqual(SkyLogic.faceDirs([]), [225, 135]);
    const dirs = SkyLogic.faceDirs(SkyLogic.facePlanes([{ az: 117 }, { az: 208 }]));
    const sunAt = (h, mi) => {
        const t = new Date(2026, 11, 15, h, mi).getTime();
        return SkyLogic.at(skyInfo(t, ...KLAGENFURT).path, t);
    };
    // +x = left back, +y = right back: both positive = behind the house
    const noon = SkyLogic.shadowVec(sunAt(12, 0), dirs);
    assert.ok(noon.dx > 0 && noon.dy > 0, 'noon behind: ' + JSON.stringify(noon));
    const after = SkyLogic.shadowVec(sunAt(13, 28), dirs);
    assert.ok(after.dy > 2 && Math.abs(after.dx) < 0.6, '13:28 behind, to the right: ' + JSON.stringify(after));
    const morning = SkyLogic.shadowVec(sunAt(8, 30), dirs);
    assert.ok(morning.dx > morning.dy && morning.dx > 0, 'morning to the left back: ' + JSON.stringify(morning));
    // default house (no planes): south corner, shadow behind at noon too
    const plain = SkyLogic.shadowVec({ az: 180, el: 30 }, SkyLogic.faceDirs([]));
    assert.ok(plain.dx > 0 && plain.dy > 0);
    // 13:28: the face above the terrace (left, 208°) glows more than the right one (117°)
    const t = new Date(2026, 11, 15, 13, 28).getTime();
    const svg = SkyLogic.svg({ w: 1500, ts: 1, now: t, sky: skyInfo(t, ...KLAGENFURT), wx: { code: 0, cloud: 5 }, pv: 0.6, uid: 'f',
        planes: [{ az: 117, tilt: 20, kwp: 5.475 }, { az: 208, tilt: 20, kwp: 5.475 }], house: { kind: 'bungalow' } });
    const glow = [...svg.matchAll(/<path class="pvglow" d="[^"]+" fill="#ffe9a3" opacity="([\d.]+)"/g)].map(x => Number(x[1]));
    assert.equal(glow.length, 2);
    assert.ok(glow[0] > glow[1], 'left face brighter: ' + glow);
});
