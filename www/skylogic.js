'use strict';

/*
 * "Sonnenbahn & Energie": the picture of the tile - sky by time of day and weather, the sun's path of today with the sun's
 * place now, the moon at night, the house with its PV roof planes and the car. Pure functions (page + unit tests), the
 * drawing is one SVG string that the page rebuilds only when something visible changed (minute, weather, light, car).
 *
 * Own work for SmartView (no code of other projects). The adapter sends the path (lib/sky.js), never the location.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SkyLogic = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    const H = 520; // height of the picture in its own units; the width follows the tile (aspect ratio)
    const HORIZON = 372;
    const GROUND = 478; // front corner of the house / wheels of the car
    // bungalow in metres: main body Lx x Ly, a roofed wing Wy deep on the left from xT (open: terrace + car port), walls H,
    // eaves o (a generic house type: an L-shaped bungalow with a low hip roof, no real building)
    const BUNGALOW = { Lx: 17, Ly: 14, Wy: 4.5, xT: 8.5, H: 3, o: 0.6 };
    const ROOFS = { anthracite: '#4a4d53', black: '#2c2e33', red: '#a4523d', brown: '#6e4a3a', grey: '#7d8189' };
    const WALLS = { white: '#f5f4f0', cream: '#efe6d3', grey: '#c9ccd0', sand: '#e3d3b6' };

    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const r1 = v => Math.round(v * 10) / 10;
    const r3 = v => Math.round(v * 1000) / 1000;

    /** weather code (WMO, Open-Meteo) -> what the picture shows */
    function kind(code) {
        const c = Number(code);
        if (!Number.isFinite(c)) return 'clear';
        if (c === 45 || c === 48) return 'fog';
        if (c >= 95) return 'storm';
        if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
        if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
        if (c === 3) return 'cloudy';
        if (c === 1 || c === 2) return 'partly';
        return 'clear';
    }

    /** '#rrggbb' mixed: a + (b - a) * k */
    function mix(a, b, k) {
        const p = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
        const x = p(a);
        const y = p(b);
        return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * clamp(k, 0, 1)).toString(16).padStart(2, '0')).join('');
    }

    // sky colours (top, bottom) by the sun's elevation: night, blue hour, golden hour, day - clear / grey (overcast, fog)
    const KEYS = [
        { el: -12, clear: ['#070d22', '#16223f'], grey: ['#0d1220', '#1c2130'] },
        { el: -4, clear: ['#1d2a57', '#5b4a78'], grey: ['#262b3a', '#4a4b57'] },
        { el: 3, clear: ['#3a5da0', '#f2a66a'], grey: ['#59616f', '#a39a92'] },
        { el: 14, clear: ['#3f7fcb', '#a8d3f4'], grey: ['#7d8996', '#c3cbd2'] },
    ];

    /** sky gradient [top, bottom] for the elevation, grey 0..1 (overcast / fog) */
    function skyColors(el, grey) {
        const e = Number.isFinite(el) ? el : -20;
        let i = 0;
        while (i < KEYS.length - 1 && e > KEYS[i + 1].el) i++;
        const a = KEYS[i];
        const b = KEYS[Math.min(i + 1, KEYS.length - 1)];
        const k = a === b ? 0 : clamp((e - a.el) / (b.el - a.el), 0, 1);
        const g = clamp(grey || 0, 0, 1);
        return [0, 1].map(j => mix(mix(a.clear[j], b.clear[j], k), mix(a.grey[j], b.grey[j], k), g));
    }

    /** 0 (night) .. 1 (day) - for walls, ground, windows */
    function daylight(el) {
        return clamp(((Number.isFinite(el) ? el : -20) + 6) / 14, 0, 1);
    }

    /** sun position at `now` from the day's path [[t, az, el], …] (linear between the points); null without a path */
    function at(path, now) {
        if (!Array.isArray(path) || !path.length) return null;
        if (now <= path[0][0]) return { az: path[0][1], el: path[0][2] };
        for (let i = 1; i < path.length; i++) {
            const [t1, az1, el1] = path[i];
            if (now <= t1) {
                const [t0, az0, el0] = path[i - 1];
                const k = (now - t0) / (t1 - t0 || 1);
                let da = az1 - az0;
                if (da > 180) da -= 360;
                if (da < -180) da += 360;
                return { az: (az0 + da * k + 360) % 360, el: el0 + (el1 - el0) * k };
            }
        }
        const p = path[path.length - 1];
        return { az: p[1], el: p[2] };
    }

    /**
     * place in the picture: east-north-east (70°) left .. west-north-west (290°) right, 0° on the horizon; `span` = the
     * elevation at the top of the picture (from today's highest point, at least 45° - so a winter day still fills the sky)
     */
    function project(az, el, w, span) {
        const x = w * 0.05 + ((clamp(az, 70, 290) - 70) / 220) * w * 0.9;
        const y = HORIZON - (el / (span || 68)) * (HORIZON - 52);
        return { x: r1(x), y: r1(y) };
    }

    /** elevation at the top of the picture for a day's highest point */
    function span(top) {
        return Math.max(45, (top && top.el ? top.el : 45) * 1.18);
    }

    /**
     * light on a roof plane 0..1: cosine of the angle between sun and plane normal (0 when the sun is behind it or down).
     * plane: {az (compass, south 180), tilt}
     */
    function planeLight(sun, plane) {
        if (!sun || sun.el <= 0) return 0;
        const R = Math.PI / 180;
        const tilt = (Number(plane.tilt) || 0) * R;
        const c = Math.sin(sun.el * R) * Math.cos(tilt) + Math.cos(sun.el * R) * Math.sin(tilt) * Math.cos((sun.az - plane.az) * R);
        return clamp(c, 0, 1);
    }

    /** the moon's lit part as a path (phase 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter) */
    function moonPath(cx, cy, r, phase) {
        const p = ((Number(phase) % 1) + 1) % 1;
        const rx = r1(Math.abs(Math.cos(2 * Math.PI * p)) * r);
        const top = cx + ' ' + r1(cy - r);
        const bottom = cx + ' ' + r1(cy + r);
        if (p < 0.5) {
            // waxing: right limb lit, terminator right of the centre while crescent
            return 'M' + top + 'A' + r + ' ' + r + ' 0 0 1 ' + bottom + 'A' + rx + ' ' + r + ' 0 0 ' + (p < 0.25 ? 0 : 1) + ' ' + top + 'Z';
        }
        return 'M' + top + 'A' + r + ' ' + r + ' 0 0 0 ' + bottom + 'A' + rx + ' ' + r + ' 0 0 ' + (p > 0.75 ? 1 : 0) + ' ' + top + 'Z';
    }

    /** "07:41" */
    function hhmm(ms) {
        const d = new Date(ms);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    // small deterministic "random" numbers for stars, clouds, drops (same picture on every redraw)
    function seq(seed) {
        let s = seed >>> 0 || 1;
        return () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };
    }

    /**
     * The house is looked at from the side its PV faces look to (a south roof from its south corner, east on the right):
     * [left front face, right front face] = [the more western plane, the more eastern one], whatever order m.planes has.
     */
    function facePlanes(list) {
        const ps = (Array.isArray(list) ? list : []).filter(p => p && Number.isFinite(Number(p.az))).slice(0, 2);
        if (ps.length < 2) return ps;
        const d = (((Number(ps[1].az) - Number(ps[0].az)) % 360) + 360) % 360;
        return d <= 180 ? [ps[1], ps[0]] : [ps[0], ps[1]];
    }

    /** compass directions the two front faces look to: [left, right]; a missing face = the other one turned by 90° */
    function faceDirs(planes) {
        const n = a => ((Number(a) % 360) + 360) % 360;
        if (planes[0] && planes[1]) return [n(planes[0].az), n(planes[1].az)];
        if (planes[0]) return [n(planes[0].az), n(planes[0].az - 90)];
        return [225, 135];
    }

    /**
     * Ground shadow per metre of height in house metres (+x = left back, +y = right back) for the house looked at from
     * the side its front faces look to: away from the sun, behind the house at noon. Capped at 2.5 so long winter shadows
     * stay in the picture. dirs = faceDirs(...)
     */
    function shadowVec(sun, dirs) {
        const R = Math.PI / 180;
        const a = dirs[0] * R;
        const b = dirs[1] * R;
        // the viewer stands where the two faces look to (their mean direction) and looks the opposite way
        const look = Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b)) / R + 180;
        const len = Math.min(1 / Math.tan((Math.max(sun.el, 3) * Math.PI) / 180), 2.5);
        return {
            dx: -len * Math.cos((sun.az - (look - 45)) * R),
            dy: -len * Math.cos((sun.az - (look + 45)) * R),
        };
    }

    const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    const pt = p => r1(p.x) + ' ' + r1(p.y);
    const poly = ps => ps.map(pt).join(' ');
    // convex hull of screen points (monotone chain), for the shadows
    function hull(ps) {
        const p = ps.slice().sort((a, b) => a.x - b.x || a.y - b.y);
        if (p.length < 3) return p;
        const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
        const lo = [];
        for (const q of p) {
            while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
            lo.push(q);
        }
        const hi = [];
        for (let i = p.length - 1; i >= 0; i--) {
            const q = p[i];
            while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
            hi.push(q);
        }
        return lo.slice(0, -1).concat(hi.slice(0, -1));
    }

    /** a soft cloud of four ellipses at (x, y), size s */
    function cloud(x, y, s, fill, op) {
        return '<g opacity="' + op + '" fill="' + fill + '">' +
            [[0, 0, 46, 18], [-30, 6, 30, 14], [30, 6, 34, 15], [6, -12, 30, 18]]
                .map(([dx, dy, rx, ry]) => '<ellipse cx="' + r1(x + dx * s) + '" cy="' + r1(y + dy * s) + '" rx="' + r1(rx * s) + '" ry="' + r1(ry * s) + '"/>').join('') + '</g>';
    }

    /**
     * The picture as SVG.
     * m: {w (width in units; height is 520), now, sky: {path, rise, set, top, moon}, wx: {code, cloud} | null,
     *     planes: [{az (compass), tilt}] (up to 2, any order: left face = the more western one), pv: 0..1 share of the plant producing now | null,
     *     car: {soc, charging, plugged} | null, anim: true}
     */
    function svg(m) {
        const w = Math.round(clamp(Number(m.w) || 1000, 460, 2400));
        const now = m.now || Date.now();
        const sky = m.sky || null;
        const sun = sky ? at(sky.path, now) : null;
        const el = sun ? sun.el : -20;
        const wx = m.wx || {};
        const k = kind(wx.code);
        const cloudPct = Number.isFinite(Number(wx.cloud)) ? Number(wx.cloud) : { clear: 5, partly: 40, cloudy: 95, fog: 100, rain: 90, snow: 90, storm: 100 }[k];
        const grey = k === 'fog' || k === 'storm' ? 0.9 : k === 'rain' || k === 'snow' || k === 'cloudy' ? 0.75 : clamp((cloudPct - 50) / 60, 0, 0.5);
        const [top, bottom] = skyColors(el, grey);
        const day = daylight(el);
        const rnd = seq(1234);
        const sp = span(sky && sky.top);
        // own ids per picture: several pictures on one page (tile + sheet) must not share their gradients
        const u = 's' + String(m.uid || 'x').replace(/[^\w-]/g, '');
        const id = n => n + '-' + u;
        const out = [];
        // texts keep a readable size on small pictures (m.ts = picture units per 1/520 of the height, 1 = 520 px high)
        const ts = clamp(Number(m.ts) || 1, 1, 2.6);
        out.push('<svg class="skysvg' + (m.anim === false ? ' still' : '') + '" viewBox="0 0 ' + w + ' ' + H + '" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Sonnenbahn" font-size="' + r1(15 * ts) + '">');
        out.push('<defs>' +
            '<linearGradient id="' + id('skyg') + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + top + '"/><stop offset="1" stop-color="' + bottom + '"/></linearGradient>' +
            '<radialGradient id="' + id('sung') + '"><stop offset="0" stop-color="#fff6c8" stop-opacity=".95"/><stop offset=".35" stop-color="#ffd36b" stop-opacity=".45"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>' +
            '<linearGradient id="' + id('fogg') + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9edf1" stop-opacity="0"/><stop offset=".55" stop-color="#e9edf1" stop-opacity=".78"/><stop offset="1" stop-color="#e9edf1" stop-opacity=".9"/></linearGradient>' +
            '<linearGradient id="' + id('groundg') + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + mix(k === 'snow' ? '#4a5160' : '#1e2a1f', k === 'snow' ? '#e6ebf0' : '#6f8f52', day) + '"/><stop offset="1" stop-color="' + mix(k === 'snow' ? '#353b47' : '#141c15', k === 'snow' ? '#cdd5dd' : '#4c6a39', day) + '"/></linearGradient>' +
            '<linearGradient id="' + id('panelg') + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2d4f7c"/><stop offset="1" stop-color="#16283f"/></linearGradient>' +
            '<linearGradient id="' + id('pvblk') + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a3240"/><stop offset=".45" stop-color="#14181f"/><stop offset="1" stop-color="#0c0e12"/></linearGradient>' +
            // shadows lie on the ground: nothing above the horizon (behind the house they would reach into the mountains)
            '<clipPath id="' + id('shclip') + '"><rect y="' + HORIZON + '" width="' + w + '" height="' + (H - HORIZON) + '"/></clipPath>' +
            '</defs>');
        out.push('<rect width="' + w + '" height="' + H + '" fill="url(#' + id('skyg') + ')"/>');

        // stars + moon at night
        if (el < -3) {
            const starOp = clamp((-3 - el) / 8, 0, 1) * (1 - clamp(cloudPct / 100, 0, 0.9));
            if (starOp > 0.05) {
                let st = '<g class="stars" fill="#ffffff" opacity="' + r1(starOp) + '">';
                for (let i = 0; i < Math.round(w / 22); i++) {
                    st += '<circle cx="' + r1(rnd() * w) + '" cy="' + r1(rnd() * (HORIZON - 80)) + '" r="' + r1(0.6 + rnd() * 1.3) + '"/>';
                }
                out.push(st + '</g>');
            }
            if (sky && sky.moon !== undefined) {
                const mx = r1(w * 0.8);
                const my = 92;
                const mOp = k === 'fog' || k === 'storm' ? 0.35 : cloudPct > 80 ? 0.5 : 1;
                out.push('<g class="moon" opacity="' + mOp + '"><circle cx="' + mx + '" cy="' + my + '" r="22" fill="#2a3352" opacity=".55"/>' +
                    '<path d="' + moonPath(mx, my, 22, sky.moon) + '" fill="#f1eedb"/></g>');
            }
        }

        // today's path: passed part solid, the rest dashed; sunrise / sunset on the horizon, the highest point (labels are
        // drawn after the mountains, `late`)
        const late = [];
        const ends = [];
        // centred texts stay inside the picture (about 0.6 em per character)
        const half = (txt, em) => txt.length * 4.6 * ts * (em || 1) + 4;
        const fitX = (x, txt, em) => clamp(x, half(txt, em), w - half(txt, em));
        const label = (x, y, txt, anchor, cls) => '<text x="' + r1(anchor === 'middle' ? fitX(x, txt, cls ? 0.87 : 1) : x) + '" y="' + r1(y) + '" text-anchor="' + anchor + '" class="skytxt' + (cls ? ' ' + cls : '') + '">' + txt + '</text>';
        let sunLbl = null;
        let sunAt = null;
        // the drawn sun path in the picture (the charge chip keeps clear of it)
        let pathXY = [];
        if (sky && Array.isArray(sky.path)) {
            const dim = el < -1 ? ' opacity=".45"' : '';
            const vis = sky.path.filter(p => p[2] > -0.9);
            pathXY = vis.map(p => project(p[1], p[2], w, sp));
            const done = vis.filter(p => p[0] <= now).map(p => project(p[1], p[2], w, sp));
            const todo = vis.filter(p => p[0] >= now).map(p => project(p[1], p[2], w, sp));
            if (sun && sun.el > -0.9 && done.length && todo.length) {
                const s = project(sun.az, sun.el, w, sp);
                done.push(s);
                todo.unshift(s);
            }
            if (todo.length > 1) out.push('<polyline class="skypath todo" points="' + poly(todo) + '" fill="none" stroke="#ffffff" stroke-opacity=".6" stroke-width="2.5" stroke-dasharray="7 9" stroke-linecap="round"' + dim + '/>');
            if (done.length > 1) out.push('<polyline class="skypath done" points="' + poly(done) + '" fill="none" stroke="#ffd36b" stroke-opacity=".9" stroke-width="3.5" stroke-linecap="round"' + dim + '/>');
            if (sky.rise && sky.set && sky.set > sky.rise) {
                const rp = at(sky.path, sky.rise);
                const spp = at(sky.path, sky.set);
                const a = project(rp.az, 0, w, sp);
                const b = project(spp.az, 0, w, sp);
                late.push('<g class="skyends"><circle cx="' + a.x + '" cy="' + (HORIZON + 2) + '" r="5" fill="#ffd36b" stroke="#000" stroke-opacity=".3"/><circle cx="' + b.x + '" cy="' + (HORIZON + 2) + '" r="5" fill="#ff9e5e" stroke="#000" stroke-opacity=".3"/></g>');
                // the times are written last: above the roof where the house stands in front of the point
                ends.push({ x: a.x, txt: '↑ ' + hhmm(sky.rise) }, { x: b.x, txt: '↓ ' + hhmm(sky.set) });
            }
            // highest point: only while the sun is not standing right there (its own label says the elevation)
            if (sky.top && sky.top.el > 0 && Math.abs(now - sky.top.t) > 50 * 60000) {
                const tp = project(sky.top.az, sky.top.el, w, sp);
                late.push(label(tp.x, tp.y - 12, 'Höchststand ' + Math.round(sky.top.el) + '° · ' + hhmm(sky.top.t), 'middle'));
            }
        }

        // the sun (behind the clouds and the mountains when low)
        if (sun && sun.el > -2) {
            const s = project(sun.az, sun.el, w, sp);
            sunAt = s;
            const op = k === 'fog' ? 0.45 : k === 'storm' || k === 'rain' || k === 'snow' ? 0.35 : cloudPct > 80 ? 0.5 : 1;
            out.push('<g class="sun" opacity="' + op + '"><circle cx="' + s.x + '" cy="' + s.y + '" r="78" fill="url(#' + id('sung') + ')"/>' +
                '<circle cx="' + s.x + '" cy="' + s.y + '" r="21" fill="#fff1b0" stroke="#ffd36b" stroke-width="3"/></g>');
            // elevation under the sun, written with the other texts at the end (left out where it would cover one)
            if (sun.el > 3) sunLbl = { x: s.x, y: s.y + 26 + 14 * ts, txt: Math.round(sun.el) + '°' };
        }

        // clouds (more with more cloud cover), grey veil when overcast
        const nClouds = k === 'fog' ? 0 : k === 'clear' ? (cloudPct > 20 ? 1 : 0) : Math.round(clamp(cloudPct, 0, 100) / 22) + (k === 'storm' ? 1 : 0);
        if (nClouds > 0) {
            const fill = mix('#4a5268', k === 'rain' || k === 'storm' || k === 'snow' ? '#aeb6c1' : '#ffffff', day);
            let cl = '<g class="clouds">';
            for (let i = 0; i < nClouds; i++) {
                const x = w * (0.12 + ((i * 0.23 + rnd() * 0.12) % 0.8));
                const y = 70 + rnd() * 120;
                cl += '<g class="cloud c' + (i % 3) + '">' + cloud(x, y, 1 + rnd() * 0.7, fill, r1(0.75 + rnd() * 0.2)) + '</g>';
            }
            out.push(cl + '</g>');
        }
        if (grey > 0.6) out.push('<rect width="' + w + '" height="' + HORIZON + '" fill="' + mix('#20242e', '#9aa3ad', day) + '" opacity="' + r1((grey - 0.6) * 0.9) + '"/>');

        // mountains (two layers) and the ground
        const hills = (base, amp, seed, color) => {
            const r = seq(seed);
            let d = 'M0 ' + HORIZON;
            const n = Math.max(6, Math.round(w / 110));
            for (let i = 0; i <= n; i++) {
                const x = (i / n) * w;
                d += ' L' + r1(x) + ' ' + r1(base - amp * (0.35 + r() * 0.65));
            }
            return '<path d="' + d + ' L' + w + ' ' + HORIZON + ' Z" fill="' + color + '"/>';
        };
        out.push(hills(HORIZON, 70, 7, mix('#1b2235', k === 'snow' ? '#c9d2dc' : '#8ea0b8', day * (1 - grey * 0.3))));
        out.push(hills(HORIZON + 4, 34, 11, mix('#131a24', k === 'snow' ? '#dfe5ea' : '#5d7a5a', day)));
        out.push('<rect y="' + HORIZON + '" width="' + w + '" height="' + (H - HORIZON) + '" fill="url(#' + id('groundg') + ')"/>');
        out.push(late.join(''));

        // fog behind the house (bank over the valley)
        if (k === 'fog') out.push('<rect class="fogband back" y="' + (HORIZON - 90) + '" width="' + w + '" height="150" fill="url(#' + id('fogg') + ')"/>');

        // the house: seen from the side its PV faces look to (south corner, east on the right), the PV planes on the two front
        // roof faces (left = the more western plane)
        // smaller on narrow pictures (phone), on the left so the sun's path of a winter day stays free
        const hs = clamp(w / 1250, 0.6, 0.88);
        const hm = m.house || {};
        const bung = hm.kind === 'bungalow';
        const up = (p, d) => ({ x: p.x, y: p.y - d });
        const planes = facePlanes(m.planes);
        const dirs = faceDirs(planes);
        const lights = planes.map(p => planeLight(sun, p));
        const lsum = lights.reduce((a, b) => a + b, 0);
        const pv = m.pv === null || m.pv === undefined ? null : clamp(Number(m.pv) || 0, 0, 1);
        // glow of plane i: the real production split by the light on the planes, else the light itself
        const glowOf = i => {
            const share = planes.length ? (lsum > 0 ? lights[i] / lsum : 0.5) * planes.length : 1;
            return pv === null ? (lights[i] || 0) * (1 - grey * 0.6) : clamp(pv * share, 0, 1);
        };
        // walls lit by the sun: left walls look the way of the left (more western) plane, right walls the right one's
        const faceAz = i => dirs[i];
        // shadows on the ground, away from the sun as it really stands at the house (looked at from its PV side, so behind
        // the house at noon, to the left back in the morning, to the right back in the evening; the sky above still shows the
        // sun's path as seen looking south). Weaker with clouds, none in fog / at night
        const shA = sun && grey < 0.85 ? clamp((sun.el - 1) / 8, 0, 1) * (1 - grey * 0.9) : 0;
        let shadow = null;
        if (shA > 0.04) shadow = Object.assign(shadowVec(sun, dirs), { a: shA });
        // ground shadow of a body given as 3D points [x, y, z] (metres), drawn under it
        const castShadow = (pts, P3) => {
            if (!shadow) return '';
            const g = [];
            for (const q of pts) {
                g.push(P3(q[0], q[1], 0));
                if (q[2] > 0) g.push(P3(q[0] + shadow.dx * q[2], q[1] + shadow.dy * q[2], 0));
            }
            return '<polygon class="shadow" points="' + poly(hull(g)) + '" clip-path="url(#' + id('shclip') + ')" fill="#000000" opacity="' + Math.round(26 * shadow.a) / 100 + '"/>';
        };
        let axis = null;
        const wallLight = face => (sun && sun.el > 0 ? 0.75 + 0.25 * Math.cos(((sun.az - face) * Math.PI) / 180) : 0.6);
        const wallBase = WALLS[hm.wall] || (bung ? WALLS.white : '#f1ece3');
        const wallCol = (face, shade) => mix('#3b4150', mix(mix(wallBase, '#5d5a54', 0.24), wallBase, wallLight(face) * (shade || 1)), day);
        const roofBase = ROOFS[hm.roof] || (bung ? ROOFS.anthracite : '#8b5a4a');
        const roofCol = i => mix('#22252d', mix(mix(roofBase, '#000000', 0.3), roofBase, 0.55 + 0.45 * (lights[i] || 0)), day);
        const lit = el < -2 ? '#ffd27a' : mix('#3a4a63', '#9cc6ea', day);
        const pvFill = hm.pvBlack ? 'url(#' + id('pvblk') + ')' : 'url(#' + id('panelg') + ')';
        const pvLine = hm.pvBlack ? '#3a414d' : '#9fb6d4';
        let F, L, R, Le, Re, A, wbUp;
        // where the car stands: classic house = right in front, bungalow = on the drive in front of the car port, parallel
        // to the house front, wallbox on the concrete wall behind it; `at` = index in out to draw it before the house
        let carPlace = null;
        const PH = H; // the picture height (H inside the bungalow branch = wall height)
        out.push('<g class="house' + (bung ? ' bungalow' : '') + '">');
        if (bung) {
            // bungalow: low hip roof (pitch of the first plane), a wing on the left with a covered terrace in the corner;
            // a small 3D model in metres, projected like the classic house (x = along the left wall, y = along the right wall)
            const { Lx, Ly, Wy, xT, H, o } = BUNGALOW;
            const tilt = clamp(Number(planes[0] && planes[0].tilt) || 22, 12, 40);
            const tan = Math.tan((tilt * Math.PI) / 180);
            const ze = H - o * tan;
            const half = (Lx - xT) / 2;
            const xr = xT + half;
            const zM = ze + (Ly / 2 + o) * tan;
            const zW = ze + (half + o) * tan;
            // the plot (like the owner's, from his photos), in metres: right of the house and behind it the ground is one storey
            // lower (zLow); the garden in front ends in a wall of boulders (front y = yE, right x = xR); at its lower left
            // corner the access road starts (zS) and climbs in a curve to the paved drive in front of the car port (from yC)
            const zLow = -3;
            const zS = -1.2;
            const yW = 0.6;
            const xR = -1.6;
            const yE = -Wy - 6;
            const xA = Lx + 0.8;
            const Wr = 3.4;
            const xD = Lx + 7;
            const yB = 1.5;
            const yC = -Wy - 2.2;
            const rIn = 2;
            // ground in front of the garden wall: lowest at the right corner, as low as the road's start by the access road
            const zf = x => (x <= xR ? zLow : x >= xA ? zS : zLow + (zS - zLow) * (x - xR) / (xA - xR));
            // the access road: from the foot of the wall's left end up (in the picture), swinging out to the left and back
            // into the drive; centre line = cubic curve in metres, rising from the foot of the wall to the drive
            const c0 = [xA + Wr / 2, yE - 0.2];
            const c1 = [xA + Wr / 2 + 2.6, yE + 1.6];
            const c2 = [xA + Wr / 2 + 2.6, yC - 1.8];
            const c3 = [xA + Wr / 2 + 0.4, yC + 0.9];
            const bez = t => {
                const u = 1 - t;
                const f = (i) => u * u * u * c0[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * c3[i];
                const d = (i) => 3 * u * u * (c1[i] - c0[i]) + 6 * u * t * (c2[i] - c1[i]) + 3 * t * t * (c3[i] - c2[i]);
                const dx = d(0);
                const dy = d(1);
                const n = Math.hypot(dx, dy) || 1;
                const e = t * t * (3 - 2 * t);
                return { x: f(0), y: f(1), z: zS * (1 - e), nx: -dy / n, ny: dx / n };
            };
            const edge = (t, side) => {
                const b = bez(t);
                return [b.x + side * b.nx * Wr / 2, b.y + side * b.ny * Wr / 2, b.z];
            };
            // the car stands parallel to the concrete wall (owner), a little in front of it, front towards the access road;
            // the wallbox hangs on the wall just past the car's rear, so the wall goes on a bit behind the drive (yWb). The
            // drawing is 192 units long = 8.5 m here (the car is drawn larger than real, like the wallbox)
            const xCar = xD - 1.5;
            const yFront = yC - 0.6;
            const carLen = (192 * 0.64) / 15 / 0.961;
            const carAt = [xCar, yFront + carLen];
            const wbY = carAt[1] + 2.2;
            const yWb = wbY + 0.75;
            // scale: the ground of the plot (from the foot of the front wall up to the drive's far corner) has to fit between
            // the horizon and the bottom of the picture, with some room
            const unit = (mm1, x, y, z) => ({ x: (-0.963 * x + 0.961 * y) * mm1, y: (-0.269 * x - 0.278 * y - (z || 0)) * mm1 });
            const span = unit(1, xR, yE, zLow).y - unit(1, ...edge(1, 1)).y;
            const room = PH - Math.max(14, PH * 0.035) - (HORIZON + 8);
            const mm = Math.min(15 * hs, room / span);
            const ux = { x: -0.963 * mm, y: -0.269 * mm };
            const uy = { x: 0.961 * mm, y: -0.278 * mm };
            const cs = 0.64 * hs * mm / (15 * hs);
            // frame the whole scene: everything that is drawn, measured with the house corner at 0 / 0
            const raw = (x, y, z) => unit(mm, x, y, z);
            const pts = [raw(-o, Ly + o, ze), raw(-o, -o, ze), raw(xR, yE, zLow), raw(-3.4, yW, zLow), raw(Lx + o, -Wy - o, ze),
                raw(xD, yC, 2.8), raw(xD, yWb, 2.8), raw(Lx - Ly / 2, Ly / 2, zM + 1)];
            for (let i = 0; i <= 12; i++) pts.push(raw(...edge(i / 12, 1)), raw(...edge(i / 12, -1)));
            if (m.car) {
                // rear (right end) and front (left end, lower) of the car on the ground, its roof and the charge chip above
                const r = raw(carAt[0], carAt[1], 0);
                const f = raw(xCar, yFront, 0);
                pts.push({ x: f.x - 8 * cs, y: f.y + 4 }, { x: r.x + 6 * cs, y: r.y - 84 * cs - 30 * ts }, { x: (f.x + r.x) / 2, y: (f.y + r.y) / 2 - 84 * cs - 30 * ts });
            }
            const minX = Math.min(...pts.map(q => q.x));
            const maxX = Math.max(...pts.map(q => q.x));
            const maxY = Math.max(...pts.map(q => q.y));
            const mX = Math.max(18, w * 0.05);
            // centred when there is room, else the left end (car, road) stays in the picture
            const xh = maxX - minX + 2 * mX <= w ? clamp(w / 2 - (minX + maxX) / 2, mX - minX, w - mX - maxX) : mX - minX;
            const G0 = Math.min(GROUND, PH - Math.max(14, PH * 0.035) - maxY);
            const P = (x, y, z) => ({ x: xh + x * ux.x + y * uy.x, y: G0 + x * ux.y + y * uy.y - z * mm });
            const Q = pts => poly(pts.map(q => P(q[0], q[1], q[2] || 0)));
            const quad = (a, b, z0, z1) => [[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]];
            const pg = (pts, fill, extra) => '<polygon points="' + Q(pts) + '" fill="' + fill + '"' + (extra || '') + '/>';
            const ln = (a, b, stroke, wd, extra) => {
                const pa = P(a[0], a[1], a[2] || 0);
                const pb = P(b[0], b[1], b[2] || 0);
                return '<line x1="' + r1(pa.x) + '" y1="' + r1(pa.y) + '" x2="' + r1(pb.x) + '" y2="' + r1(pb.y) + '" stroke="' + stroke + '" stroke-width="' + r1(wd) + '"' + (extra || '') + '/>';
            };
            // window / door in a wall: wall along x (y = const) or along y (x = const), a..b along it, z0..z1 high
            const frame = mix('#15171b', '#33363c', day);
            const win = (alongX, c, a, b, z0, z1, split) => {
                const pts = alongX ? quad([a, c], [b, c], z0, z1) : quad([c, a], [c, b], z0, z1);
                let g = pg(pts, lit, ' stroke="' + frame + '" stroke-width="' + r1(2.2 * hs) + '"');
                if (split) {
                    const mid = (a + b) / 2;
                    g += alongX ? ln([mid, c, z0], [mid, c, z1], frame, 1.8 * hs) : ln([c, mid, z0], [c, mid, z1], frame, 1.8 * hs);
                }
                return g;
            };
            // the plot (like the owner's, from his photos): the house stands on a terrace of the slope. Right of the house and
            // behind it the ground is one storey lower (the lower floor shows there, with a tiled terrace). In front the garden
            // ends in a wall of boulders, 3 m high at the right corner and lower towards the left; at the wall's lower left
            // corner the access road starts, climbs along the garden and turns in a curve into the paved drive.
            // ground parts end at the horizon (the plot fades into the far land there)
            const below = id('lowclip');
            out.push('<clipPath id="' + below + '"><rect y="' + HORIZON + '" width="' + w + '" height="' + (PH - HORIZON + 80) + '"/></clipPath>');
            // the upper level is painted again over what it hides, in the colours of the land
            const platGrad = id('platg');
            out.push('<linearGradient id="' + platGrad + '" gradientUnits="userSpaceOnUse" x1="0" y1="' + HORIZON + '" x2="0" y2="' + PH + '"><stop offset="0" stop-color="' +
                mix(k === 'snow' ? '#4a5160' : '#1e2a1f', k === 'snow' ? '#e6ebf0' : '#6f8f52', day) + '"/><stop offset="1" stop-color="' +
                mix(k === 'snow' ? '#353b47' : '#141c15', k === 'snow' ? '#cdd5dd' : '#4c6a39', day) + '"/></linearGradient>');
            const plat = 'url(#' + platGrad + ')';
            // quarter circle from angle a0 to a1 (degrees) around (cx, cy) at height 0
            const arc = (cx, cy, r, a0, a1) => {
                const pts3 = [];
                for (let i = 0; i <= 8; i++) {
                    const a = ((a0 + (a1 - a0) * i / 8) * Math.PI) / 180;
                    pts3.push([cx + r * Math.cos(a), cy + r * Math.sin(a), 0]);
                }
                return pts3;
            };
            const slab = mix('#3a3f47', '#cdd0d2', day);
            const paver = mix('#2c2f33', '#b6b8ba', day);
            const joint = (a, b) => ln(a, b, '#000000', 0.7, ' stroke-opacity=".12"');
            // tiled terrace in front of the lower floor
            let lowG = pg([[-3.4, yW, zLow], [0, yW, zLow], [0, Ly + 2.5, zLow], [-3.4, Ly + 2.5, zLow]], slab);
            // the access road: paved like the drive, kerbs along both sides, joints across about every metre
            const left = [];
            const right = [];
            const steps = 32;
            const lens = [0];
            for (let i = 0; i <= steps; i++) {
                left.push(edge(i / steps, 1));
                right.unshift(edge(i / steps, -1));
                if (i) {
                    const a = bez((i - 1) / steps);
                    const b = bez(i / steps);
                    lens.push(lens[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
                }
            }
            lowG += pg(left.concat(right), paver);
            const total = lens[steps];
            for (let d = 1; d < total - 0.4; d += 1) {
                const i = lens.findIndex(v => v >= d);
                const t = (i - 1 + (d - lens[i - 1]) / ((lens[i] - lens[i - 1]) || 1)) / steps;
                lowG += joint(edge(t, 1), edge(t, -1));
            }
            const kerb = mix('#1a1c20', '#8d9095', day);
            const line3 = pts3 => '<polyline points="' + Q(pts3) + '" fill="none" stroke="' + kerb + '" stroke-width="' + r1(Math.max(0.8, 1.3 * hs)) + '" stroke-linejoin="round"/>';
            lowG += line3(left) + line3(right.slice().reverse());
            out.push('<g clip-path="url(#' + below + ')">' + lowG + '</g>');
            // the lower floor of the house (grey plaster) with its two big glass doors
            const lowWall = mix('#2a2d31', mix('#7c8087', '#9a9ea4', wallLight(faceAz(1))), day);
            out.push(pg(quad([0, yW], [0, Ly], zLow, 0), lowWall) + ln([0, yW, 0], [0, Ly, 0], mix('#15171b', '#c8cacd', day), Math.max(0.8, 1.4 * hs)) +
                win(false, 0, 3.4, 5.2, zLow + 0.02, -0.75) + win(false, 0, 6.8, 9.8, zLow + 0.02, -0.75, true));
            // boulders in a wall: along x (y = c) or along y (x = c) from a to b, bottom zb(u) .. top zt(u)
            const rs = seq(4711);
            const boulders = (alongX, c, a, b, zb, zt) => {
                const top = zt || (() => 0);
                const at = (u, z) => (alongX ? [u, c, z] : [c, u, z]);
                let g = pg([at(a, zb(a)), at(b, zb(b)), at(b, top(b)), at(a, top(a))], mix('#202326', '#6f6b64', day));
                const low0 = Math.min(zb(a), zb(b));
                for (let z1 = Math.max(top(a), top(b)); z1 > low0 + 0.2; z1 -= 0.74) {
                    for (let u = a + rs() * 0.4; u < b - 0.3;) {
                        const wd = 0.8 + rs() * 0.8;
                        const u1 = Math.min(b, u + wd);
                        const um = (u + u1) / 2;
                        const t1 = Math.min(z1, top(um));
                        const z0 = Math.max(z1 - 0.7, zb(um));
                        if (t1 - z0 >= 0.22) {
                            const j = () => (rs() - 0.5) * 0.18;
                            const zm = (z0 + t1) / 2;
                            const pts = [[u + 0.06 + j(), z0 + 0.12], [um + j(), z0 + 0.04], [u1 - 0.06 + j(), z0 + 0.14], [u1 - 0.04, zm + j() * 0.5],
                                [u1 - 0.1 + j(), t1 - 0.05], [um + j(), t1 - 0.02], [u + 0.08 + j(), t1 - 0.08], [u + 0.03, zm + j() * 0.5]];
                            const tone = ['#9a958c', '#8a877f', '#a8a397', '#7d7a73', '#b1ab9f'][Math.floor(rs() * 5)];
                            g += pg(pts.map(q => at(q[0], Math.max(zb(q[0]), Math.min(top(q[0]), q[1])))), mix('#2a2d31', tone, day),
                                ' stroke="' + mix('#111316', '#5a564f', day) + '" stroke-width="' + r1(Math.max(0.6, 0.9 * hs)) + '"');
                        }
                        u = u1 + 0.05;
                    }
                }
                return g;
            };
            // the garden on the upper level, its corner by the road rounded off for the curve
            const gardenArc = arc(xA - rIn, yC - rIn, rIn, 0, 90);
            let topG = pg([[xR, yE], [xA, yE]].concat(gardenArc, [[xA - rIn, yW], [xR, yW]]), plat);
            // walls of boulders right of the garden and in front of it
            topG += boulders(false, xR, yE, yW, () => zLow) + boulders(true, yE, xR, xA, zf);
            out.push('<g clip-path="url(#' + below + ')">' + topG + '</g>');
            // the paved drive in front of the car port and along the concrete wall (not clipped: the car stands on it near
            // the wall, which reaches above the horizon line)
            let drive = pg([[Lx - 4.6, yC], [xD, yC], [xD, yWb], [Lx, yWb], [Lx, yB], [Lx - 4.6, yB]], paver);
            for (let x = Lx - 4; x < xD; x += 1) drive += joint([x, yC, 0], [x, x > Lx ? yWb : yB, 0]);
            for (let y = yC + 0.6; y < yWb; y += 1) drive += joint([y < yB ? Lx - 4.6 : Lx, y, 0], [xD, y, 0]);
            out.push(drive);
            const concrete = f => mix('#26292d', mix('#9a9c9b', '#c9cac6', f), day);
            let forms = '';
            for (let y = yC + 2.4; y < yWb; y += 2.4) forms += ln([xD - 0.01, y, 0], [xD - 0.01, y, 2.8], '#000000', 0.8, ' stroke-opacity=".14"');
            out.push(pg(quad([xD, yC], [xD, yWb], 0, 2.8), concrete(wallLight(faceAz(1)))) + forms +
                pg([[xD, yC, 2.8], [xD + 0.3, yC, 2.8], [xD + 0.3, yWb, 2.8], [xD, yWb, 2.8]], mix('#2a2d30', '#d8d8d4', day)));
            let wbPoint = null;
            if (m.car) {
                // wallbox on the concrete wall (a bit larger than real, like the car): box standing out from the wall with its
                // side and top, display and LED on the front; the cable leaves at the bottom
                const wy = wbY;
                const y0 = wy - 0.32;
                const y1 = wy + 0.32;
                const z0 = 1.2;
                const z1 = 2.05;
                const xf = xD - 0.18;
                const box = mix('#3a3f47', '#eef0f2', day);
                const edgeCol = mix('#0d0f12', '#5b6472', day);
                const sw = ' stroke="' + edgeCol + '" stroke-width="' + r1(Math.max(0.6, hs)) + '" stroke-linejoin="round"';
                out.push('<g class="wallbox">' +
                    pg([[xf, y0, z0], [xD, y0, z0], [xD, y0, z1], [xf, y0, z1]], mix('#2a2e35', '#c4c8ce', day), sw) +
                    pg([[xf, y0, z1], [xD, y0, z1], [xD, y1, z1], [xf, y1, z1]], mix('#454a53', '#f8f9fa', day), sw) +
                    pg(quad([xf, y0], [xf, y1], z0, z1), box, sw) +
                    pg(quad([xf - 0.01, wy - 0.19], [xf - 0.01, wy + 0.19], 1.66, 1.9), mix('#15181c', '#2b2f38', day)) +
                    pg(quad([xf - 0.01, wy - 0.09], [xf - 0.01, wy + 0.09], 1.42, 1.5), m.car.charging ? '#3fcf7a' : mix('#3a3f47', '#9aa3ae', day)) +
                    '</g>');
                wbPoint = P(xf, wy, z0 + 0.04);
                // the charge chip above the car must not cover the box: its right end stays left of it
                wbPoint.chipMaxX = Math.min(P(xD, y0, z1).x, P(xf, y0, z1).x) - 6;
            }
            out.push(pg([[-0.3, -Wy - 1.4], [Lx - 4.6, -Wy - 1.4], [Lx - 4.6, 0], [-0.3, 0]], slab));
            axis = { ux, uy };
            out.push(castShadow([[0, 0, 0], [Lx, 0, 0], [Lx, Ly, 0], [0, Ly, 0], [Lx, -Wy, 0], [xT, -Wy, 0],
                [-o, -o, ze], [-o, Ly + o, ze], [Lx + o, Ly + o, ze], [Lx + o, -o, ze], [xT - o, -Wy - o, ze], [Lx + o, -Wy - o, ze],
                [Ly / 2, Ly / 2, zM], [Lx - Ly / 2, Ly / 2, zM], [xr, half - Wy, zW], [Ly / 2 - 0.8, Ly / 2 - 1.2, hm.chimney ? zM + 0.9 : 0]], P));
            // walls: right wall (x = 0), left wall up to the terrace, under the wing roof the grey back wall (open terrace +
            // car port), the car stands under the left end of that roof
            out.push(pg(quad([0, 0], [0, Ly], 0, H), wallCol(faceAz(1))) +
                win(false, 0, 1.6, 4.6, 0.05, 2.5, true) + win(false, 0, 6.2, 9.2, 0.05, 2.5, true) + win(false, 0, 10.8, 12.4, 0.9, 2.3));
            out.push(pg(quad([0, 0], [xT, 0], 0, H), wallCol(faceAz(0))) + win(true, 0, 0.8, 1.9, 0.05, 2.5) + win(true, 0, 5.3, 8.2, 0.05, 2.5, true));
            const grey = f => mix('#2a2d31', mix('#7f8184', '#a9aaa8', f), day);
            out.push(pg(quad([xT, 0], [Lx, 0], 0, H), grey(0.55)) + win(true, 0, xT + 0.6, xT + 2.4, 0.05, 2.3) +
                win(true, 0, xT + 2.9, xT + 6.4, 1.15, 1.6) + pg(quad([xT + 7, 0], [xT + 8, 0], 0.02, 2.2), mix('#16181b', '#3a3e44', day)));
            // columns at the front corners of the covered terrace / car port
            const stone = c2 => mix('#2b2e33', c2, day);
            for (const cx0 of [xT, Lx - 0.25]) {
                out.push(pg(quad([cx0 - 0.15, -Wy - 0.15], [cx0 + 0.15, -Wy - 0.15], 0, ze), stone('#5f6368')) + pg(quad([cx0 - 0.15, -Wy - 0.15], [cx0 - 0.15, -Wy + 0.15], 0, ze), stone('#4a4d52')));
            }
            // downpipes at the corners
            const pipe = mix('#0f1114', '#3b3e44', day);
            out.push(ln([-0.12, 0.25, 0], [-0.12, 0.25, ze], pipe, Math.max(1.2, 2.2 * hs)) + ln([-0.12, Ly - 0.3, zLow], [-0.12, Ly - 0.3, ze], pipe, Math.max(1.2, 2.2 * hs)));
            // roof: faces at the back first (seen almost edge-on), then the front faces
            const backCol = mix('#1b1e24', mix(roofBase, '#000000', 0.4), day);
            out.push(pg([[Lx + o, Ly + o, ze], [-o, Ly + o, ze], [Ly / 2, Ly / 2, zM], [Lx - Ly / 2, Ly / 2, zM]], backCol) +
                pg([[Lx + o, -o, ze], [Lx + o, Ly + o, ze], [Lx - Ly / 2, Ly / 2, zM]], backCol));
            // the front faces in face coordinates: corner e, eave direction eu, inward dn, u range at run d
            const faces = [
                { e: [-o, -o], eu: [0, 1], dn: [1, 0], top: Ly / 2 + o, umin: d => d, umax: d => Ly + 2 * o - d, col: roofCol(1),
                    pts: [[-o, -o, ze], [-o, Ly + o, ze], [Ly / 2, Ly / 2, zM]] },
                { e: [-o, -o], eu: [1, 0], dn: [0, 1], top: Ly / 2 + o, umin: d => d, umax: d => (d <= half + o ? Math.min(xT + d, Lx + 2 * o - d) : Lx + 2 * o - d), col: roofCol(0),
                    pts: [[-o, -o, ze], [xT - o, -o, ze], [xr, half, zW], [Lx - Ly / 2, Ly / 2, zM], [Ly / 2, Ly / 2, zM]] },
            ];
            const FP = (f, u, d) => [f.e[0] + f.eu[0] * u + f.dn[0] * d, f.e[1] + f.eu[1] * u + f.dn[1] * d, ze + d * tan];
            const tiles = f => {
                let g = '';
                for (let d = 0.5; d < f.top - 0.2; d += 0.5) {
                    const a = f.umin(d);
                    const b = f.umax(d);
                    if (b - a > 0.2) g += ln(FP(f, a, d), FP(f, b, d), '#000', 1, ' stroke-opacity=".16"');
                }
                return g;
            };
            for (const f of faces) out.push(pg(f.pts, f.col) + tiles(f));
            // PV modules (portrait 1.13 x 1.72 m) in rows along the eave, close to the middle hip like on the real roof
            const kwp = i => (planes[i] && Number(planes[i].kwp) > 0 ? Number(planes[i].kwp) : 5);
            const modules = (f, n, i) => {
                const mw = 1.134;
                const dh = 1.722 * Math.cos((tilt * Math.PI) / 180);
                const gap = 0.03;
                let left = n;
                let path = '';
                for (let d0 = o + 0.35; left > 0 && d0 + dh < f.top - 0.3; d0 += dh + gap) {
                    const d1 = d0 + dh;
                    const a = Math.max(f.umin(d0), f.umin(d1)) + 0.3;
                    const b = Math.min(f.umax(d0), f.umax(d1)) - 0.3;
                    const cnt = Math.min(left, Math.floor((b - a + gap) / (mw + gap)));
                    for (let c = 0; c < cnt; c++) {
                        const u0 = a + c * (mw + gap);
                        path += 'M' + [FP(f, u0, d0), FP(f, u0 + mw, d0), FP(f, u0 + mw, d1), FP(f, u0, d1)].map(q => pt(P(q[0], q[1], q[2]))).join(' L') + ' Z';
                    }
                    left -= Math.max(0, cnt);
                }
                if (!path) return '';
                const glow = glowOf(i);
                // black modules stay black: the production shows as a warm sheen and golden frames
                const frameCol = hm.pvBlack ? mix(pvLine, '#f0c45a', glow) : pvLine;
                return '<path d="' + path + '" fill="' + pvFill + '" stroke="' + frameCol + '" stroke-opacity="' + r1(0.7 + 0.3 * glow) + '" stroke-width="' + r1(Math.max(0.8, hs)) + '"/>' +
                    (glow > 0.02 ? '<path class="pvglow" d="' + path + '" fill="' + (hm.pvBlack ? '#ffd36b' : '#ffe9a3') + '" opacity="' + r1(glow * (hm.pvBlack ? 0.16 : 0.55)) + '"/>' : '');
            };
            // left face = first plane (more western), right face = second plane
            const count = i => clamp(Math.round(Number(hm.modules) > 0 ? Number(hm.modules) : kwp(i) / 0.41), 1, 40);
            out.push(modules(faces[1], count(0), 0) + modules(faces[0], count(1), 1));
            // chimney (stainless steel) just below the top of the hips
            let chimTop = null;
            if (hm.chimney) {
                const cx0 = Ly / 2 - 1.1;
                const cy0 = Ly / 2 - 1.5;
                const cs = 0.55;
                const zf = y => ze + (y + o) * tan;
                const zt = zM + 0.75;
                const steel = c2 => mix('#30343a', c2, day);
                out.push(pg([[cx0, cy0, zf(cy0)], [cx0 + cs, cy0, zf(cy0)], [cx0 + cs, cy0, zt], [cx0, cy0, zt]], steel('#c9cdd2')) +
                    pg([[cx0, cy0, zf(cy0)], [cx0, cy0 + cs, zf(cy0 + cs)], [cx0, cy0 + cs, zt], [cx0, cy0, zt]], steel('#959ba2')) +
                    pg([[cx0 - 0.08, cy0 - 0.08, zt + 0.12], [cx0 + cs + 0.08, cy0 - 0.08, zt + 0.12], [cx0 + cs + 0.08, cy0 + cs + 0.08, zt + 0.12], [cx0 - 0.08, cy0 + cs + 0.08, zt + 0.12]], steel('#dfe2e6')) +
                    pg([[cx0 - 0.08, cy0 - 0.08, zt], [cx0 + cs + 0.08, cy0 - 0.08, zt], [cx0 + cs + 0.08, cy0 - 0.08, zt + 0.12], [cx0 - 0.08, cy0 - 0.08, zt + 0.12]], steel('#aeb3b9')));
                chimTop = P(cx0, cy0, zt + 0.12);
            }
            // wing roof over the wing and the covered terrace: back face, side face over the terrace, hip end in front
            const wingFaces = [
                { e: [xT - o, -Wy - o], eu: [0, 1], dn: [1, 0], top: half + o, umin: d => d, umax: d => Wy + d, col: roofCol(1),
                    pts: [[xT - o, -Wy - o, ze], [xT - o, -o, ze], [xr, half, zW], [xr, half - Wy, zW]] },
                { e: [xT - o, -Wy - o], eu: [1, 0], dn: [0, 1], top: half + o, umin: d => d, umax: d => Lx - xT + 2 * o - d, col: roofCol(0),
                    pts: [[xT - o, -Wy - o, ze], [Lx + o, -Wy - o, ze], [xr, half - Wy, zW]] },
            ];
            out.push(pg([[Lx + o, -Wy - o, ze], [Lx + o, -o, ze], [xr, half, zW], [xr, half - Wy, zW]], backCol));
            for (const f of wingFaces) out.push(pg(f.pts, f.col) + tiles(f));
            // ridge and hip caps, valley, eaves
            const cap = mix('#2a2d33', mix(roofBase, '#ffffff', 0.18), day);
            const cw = 2.4 * hs;
            out.push(ln([-o, -o, ze], [Ly / 2, Ly / 2, zM], cap, cw) + ln([-o, Ly + o, ze], [Ly / 2, Ly / 2, zM], cap, cw) +
                ln([Ly / 2, Ly / 2, zM], [Lx - Ly / 2, Ly / 2, zM], cap, cw) + ln([xr, half, zW], [Lx - Ly / 2, Ly / 2, zM], cap, cw) +
                ln([xT - o, -o, ze], [xr, half, zW], mix('#0c0d10', mix(roofBase, '#000000', 0.45), day), 1.6 * hs) +
                ln([xr, half - Wy, zW], [xr, half, zW], cap, cw) + ln([xT - o, -Wy - o, ze], [xr, half - Wy, zW], cap, cw) + ln([Lx + o, -Wy - o, ze], [xr, half - Wy, zW], cap, cw));
            const eave = mix('#0f1114', '#2c2f34', day);
            out.push(ln([-o, Ly + o, ze], [-o, -o, ze], eave, 2.4 * hs) + ln([-o, -o, ze], [xT - o, -o, ze], eave, 2.4 * hs) +
                ln([xT - o, -o, ze], [xT - o, -Wy - o, ze], eave, 2.4 * hs) + ln([xT - o, -Wy - o, ze], [Lx + o, -Wy - o, ze], eave, 2.4 * hs));
            F = P(0, 0, 0);
            R = P(0, Ly, 0);
            L = P(Lx, -Wy, 0);
            Le = P(Lx + o, -Wy - o, ze);
            Re = P(-o, Ly + o, ze);
            const topY = Math.min(P(Ly / 2, Ly / 2, zM).y, P(Lx - Ly / 2, Ly / 2, zM).y, chimTop ? chimTop.y : Infinity);
            A = { x: P(Ly / 2, Ly / 2, zM).x, y: topY };
            wbUp = 1.3 * mm;
            if (m.car) {
                // the car in front of everything of the house, slanted along the wall (front to the left), the cable hangs from
                // the wallbox past its rear; an own photo is levelled on its wheels first (`level`)
                const rear = P(carAt[0], carAt[1], 0);
                const k = uy.y / uy.x;
                carPlace = { cx: rear.x - 192 * cs, gy: rear.y - 96 * cs * k, s: cs, mirror: true, skew: k, level: true, at: null, wb: wbPoint, sag: 4 * hs, chipAbove: true, chipMaxX: wbPoint ? wbPoint.chipMaxX : null };
            }
        } else {
            const xh = clamp(w * 0.17, 175 * hs + 12, w - 420 * hs);
            F = { x: xh, y: GROUND };
            L = { x: xh - 165 * hs, y: GROUND - 46 * hs };
            R = { x: xh + 145 * hs, y: GROUND - 42 * hs };
            const wallH = 96 * hs;
            const Ft = up(F, wallH);
            const Lt = up(L, wallH);
            const Rt = up(R, wallH);
            const C = { x: (Lt.x + Rt.x) / 2, y: (Lt.y + Rt.y) / 2 };
            A = { x: C.x, y: C.y - 118 * hs };
            const ext = (p, k2) => ({ x: p.x + (p.x - C.x) * k2, y: p.y + (p.y - C.y) * k2 + 6 * hs });
            Le = ext(Lt, 0.08);
            const Fe = ext(Ft, 0.08);
            Re = ext(Rt, 0.08);
            wbUp = 30 * hs;
            const cux = { x: (L.x - F.x) / 10, y: (L.y - F.y) / 10 };
            const cuy = { x: (R.x - F.x) / 9, y: (R.y - F.y) / 9 };
            const kz = wallH / 5.5;
            axis = { ux: cux, uy: cuy };
            const CP = (x, y, z) => ({ x: F.x + x * cux.x + y * cuy.x, y: F.y + x * cux.y + y * cuy.y - z * kz });
            const ztop = (wallH + 118 * hs) / kz;
            out.push(castShadow([[0, 0, 0], [10, 0, 0], [10, 9, 0], [0, 9, 0], [0, 0, 5.5], [10, 0, 5.5], [10, 9, 5.5], [0, 9, 5.5], [5, 4.5, ztop]], CP));
            out.push('<polygon points="' + poly([L, F, Ft, Lt]) + '" fill="' + wallCol(faceAz(0)) + '"/>');
            out.push('<polygon points="' + poly([F, R, Rt, Ft]) + '" fill="' + wallCol(faceAz(1)) + '"/>');
            const winOn = (a, b, u0, u1, v0, v1) => {
                // window in the wall a..b (bottom edge), u along, v up (0..1 of the wall height)
                const p = (uu, v) => up(lerp(a, b, uu), v * wallH);
                return '<polygon points="' + poly([p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1)]) + '" fill="' + lit + '" stroke="' + mix('#20242c', '#6b6458', day) + '" stroke-width="2"/>';
            };
            out.push(winOn(L, F, 0.12, 0.34, 0.35, 0.75) + winOn(L, F, 0.52, 0.8, 0.35, 0.75) + winOn(F, R, 0.18, 0.45, 0.35, 0.75));
            // door on the right wall
            const dp = (uu, v) => up(lerp(F, R, uu), v * wallH);
            out.push('<polygon points="' + poly([dp(0.62, 0), dp(0.8, 0), dp(0.8, 0.68), dp(0.62, 0.68)]) + '" fill="' + mix('#2a221d', '#6d4c3d', day) + '"/>');
            // roof faces
            out.push('<polygon points="' + poly([Le, Fe, A]) + '" fill="' + roofCol(0) + '"/>');
            out.push('<polygon points="' + poly([Fe, Re, A]) + '" fill="' + roofCol(1) + '"/>');
            // PV fields: glow by the share of the plant producing now, split by the light on each plane
            const field = (a, b, i) => {
                const q = (uu, v) => lerp(lerp(a, b, uu), A, v);
                const u0 = 0.16;
                const u1 = 0.84;
                const v0 = 0.12;
                const v1 = 0.58;
                let g = '<polygon points="' + poly([q(u0, v0), q(u1, v0), q(u1, v1), q(u0, v1)]) + '" fill="' + pvFill + '" stroke="' + pvLine + '" stroke-opacity=".7" stroke-width="1.5"/>';
                g += '<g stroke="' + pvLine + '" stroke-opacity=".45" stroke-width="1">';
                for (let c = 1; c < 5; c++) {
                    const uu = u0 + ((u1 - u0) * c) / 5;
                    g += '<line x1="' + r1(q(uu, v0).x) + '" y1="' + r1(q(uu, v0).y) + '" x2="' + r1(q(uu, v1).x) + '" y2="' + r1(q(uu, v1).y) + '"/>';
                }
                for (let r = 1; r < 3; r++) {
                    const v = v0 + ((v1 - v0) * r) / 3;
                    g += '<line x1="' + r1(q(u0, v).x) + '" y1="' + r1(q(u0, v).y) + '" x2="' + r1(q(u1, v).x) + '" y2="' + r1(q(u1, v).y) + '"/>';
                }
                g += '</g>';
                const glow = glowOf(i);
                if (glow > 0.02) g += '<polygon class="pvglow" points="' + poly([q(u0, v0), q(u1, v0), q(u1, v1), q(u0, v1)]) + '" fill="#ffe9a3" opacity="' + r1(glow * 0.6) + '"/>';
                return g;
            };
            out.push(field(Le, Fe, 0) + field(Fe, Re, 1));
        }
        out.push('</g>');

        // the car (own generic drawings: sedan or SUV, colour and rims from the tile, or an own photo) with the charging
        // cable from the wallbox to the charging port at the rear
        let carTop = null;
        if (m.car) {
            if (!carPlace) carPlace = { cx: R.x + 40 * hs, gy: GROUND + 4, s: 1.15 * hs, mirror: false, skew: 0, at: null, wb: up(lerp(F, R, 0.92), wbUp), wbBox: true };
            const cx = carPlace.cx;
            const gy = carPlace.gy;
            const s = carPlace.s;
            const cxm = cx + 96 * s;
            const P = (x, y) => r1(cx + x * s) + ' ' + r1(gy - y * s);
            const Q = (x1, y1, x, y) => ' Q' + P(x1, y1) + ' ' + P(x, y);
            const suv = m.car.body === 'suv';
            const base = /^#[0-9a-f]{6}$/i.test(String(m.car.color || '')) ? m.car.color : suv ? '#f2f4f6' : '#e9edf2';
            const carCol = mix(mix('#1e2330', base, 0.32), base, day);
            const line = mix('#20242c', '#9aa3ae', day);
            const glassCol = mix('#11151c', '#2c3a4c', day);
            const ch = Boolean(m.car.charging);
            const plug = ch || m.car.plugged === true;
            const img0 = /^files\/[A-Za-z0-9._%-]+$/.test(String(m.car.img || '')) ? m.car.img : '';
            // mirrored (front to the left) by the place, flipped again by the tile's tick; a photo is slanted only where it is
            // first levelled on its wheels (bungalow: along the wall), elsewhere it stays as it is
            const mirror = Boolean(carPlace.mirror) !== Boolean(m.car.flip);
            const skew = img0 && !carPlace.level ? 0 : carPlace.skew || 0;
            // photo: natural size + lowest points of the wheels (measured by the page) -> the picture box and a shear + shift
            // (`lv`, in the car's own coordinates before mirroring) that puts both wheels on the ground line y = gy
            let photo = null;
            if (img0) {
                const bw0 = 200 * s;
                const bh0 = 82 * s;
                photo = { x: cx - 4 * s, y: gy - bh0, w: bw0, h: bh0, b: 0, dy: 0 };
                const ft = m.car.foot;
                const ok = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
                if (carPlace.level && ft && ft.w > 0 && ft.h > 0 && ok(ft.l) && ok(ft.r) && ft.r[0] - ft.l[0] > ft.w * 0.2) {
                    const sc = Math.min(bw0 / ft.w, bh0 / ft.h);
                    const x0 = cx - 4 * s + (bw0 - ft.w * sc) / 2;
                    const y0 = gy - ft.h * sc;
                    const L = [x0 + ft.l[0] * sc, y0 + ft.l[1] * sc];
                    const R = [x0 + ft.r[0] * sc, y0 + ft.r[1] * sc];
                    const b = clamp(-(L[1] - R[1]) / (L[0] - R[0]), -0.6, 0.6);
                    photo.b = b;
                    photo.dy = gy - L[1] - b * (L[0] - cxm);
                }
            }
            const lv = (x, y) => (photo ? y + photo.b * (x - cxm) + photo.dy : y);
            // charging port at the rear light (a photo: about the left rear light of a car looking right)
            const port = img0 ? [12, 56] : suv ? [5, 36] : [4, 22];
            const toScreen = (x, y) => {
                let X = cx + x * s;
                const Y = lv(X, gy - y * s);
                if (mirror) X = 2 * cxm - X;
                return { x: X, y: Y + (skew ? (X - cxm) * skew : 0) };
            };
            const portXY = toScreen(port[0], port[1]);
            let cable = '';
            if (plug && carPlace.wb) {
                const wb = carPlace.wb;
                if (carPlace.wbBox) out.push('<rect x="' + r1(wb.x - 9 * hs) + '" y="' + r1(wb.y - 16 * hs) + '" width="' + r1(18 * hs) + '" height="' + r1(28 * hs) + '" rx="4" fill="' + mix('#2b2f38', '#5b6472', day) + '"/>');
                const sag = Math.max(wb.y, portXY.y) + (carPlace.sag === undefined ? 10 * hs + 6 : carPlace.sag);
                cable = '<path class="cable' + (ch ? ' on' : '') + '" d="M' + r1(wb.x) + ' ' + r1(carPlace.wbBox ? wb.y + 12 * hs : wb.y) + ' C ' + r1(wb.x + (portXY.x - wb.x) * 0.2) + ' ' + r1(sag) + ', ' + r1(portXY.x + (wb.x - portXY.x) * 0.2) + ' ' + r1(sag) + ', ' + r1(portXY.x) + ' ' + r1(portXY.y) + '" fill="none" stroke="' + (ch ? '#3fcf7a' : '#8a929e') + '" stroke-width="' + r1(Math.max(2, 3.5 * hs)) + '" stroke-linecap="round"' + (ch ? ' stroke-dasharray="8 7"' : '') + '/>';
            }
            // wheel: tyre, rim (silver or black) with five spokes, hub
            const black = m.car.rims === 'black';
            const wheel = (x, y, rt) => {
                const c = { x: cx + x * s, y: gy - y * s };
                const rr = rt * 0.72 * s;
                let w = '<circle cx="' + r1(c.x) + '" cy="' + r1(c.y) + '" r="' + r1(rt * s) + '" fill="#16181c"/>' +
                    '<circle cx="' + r1(c.x) + '" cy="' + r1(c.y) + '" r="' + r1(rr) + '" fill="' + (black ? '#0b0c0f' : mix('#4c525b', '#737a84', day)) + '" stroke="' + (black ? mix('#3a3f47', '#6c727b', day) : mix('#7d848e', '#c4cad1', day)) + '" stroke-width="1.4"/>';
                for (let k = 0; k < 5; k++) {
                    const a = (k * 72 + 18) * Math.PI / 180;
                    w += '<line x1="' + r1(c.x + Math.cos(a) * rr * 0.25) + '" y1="' + r1(c.y + Math.sin(a) * rr * 0.25) + '" x2="' + r1(c.x + Math.cos(a) * rr * 0.92) + '" y2="' + r1(c.y + Math.sin(a) * rr * 0.92) + '" stroke="' + (black ? mix('#262a30', '#454b54', day) : mix('#8a919b', '#d3d8de', day)) + '" stroke-width="' + r1(Math.max(1.2, rr * 0.22)) + '" stroke-linecap="round"/>';
                }
                return w + '<circle cx="' + r1(c.x) + '" cy="' + r1(c.y) + '" r="' + r1(rr * 0.22) + '" fill="' + (black ? '#2a2e34' : mix('#6b717a', '#aab0b8', day)) + '"/>';
            };
            // wheel well above the sill (dark half disc)
            const well = (x, sill, r) => '<path d="M' + P(x - r, sill) + ' A' + r1(r * s) + ' ' + r1(r * s) + ' 0 0 1 ' + P(x + r, sill) + ' Z" fill="' + mix('#07080a', '#15181d', day) + '"/>';
            // contact shadow (a photo not levelled stands on its lowest wheel: a bit higher; narrower)
            const sy = img0 && !(photo && photo.b) ? gy - 5 * s : gy + 2;
            const srx = img0 ? 84 * s : 100 * s;
            let g = '<g class="car' + (suv ? ' suv' : '') + '"><ellipse cx="' + r1(cx + 96 * s) + '" cy="' + r1(sy) + '" rx="' + r1(srx) + '" ry="' + r1(Math.max(3, 9 * s)) + '" fill="#000" opacity=".25"/>';
            // shadow of the car by the sun (about 1 m high body)
            if (shadow && axis) {
                // drawn inside the (maybe mirrored) car group: the screen offset is mirrored back
                const ox = clamp((axis.ux.x * shadow.dx + axis.uy.x * shadow.dy) * 0.9, -70 * s, 70 * s) * (mirror ? -1 : 1);
                const oy = clamp((axis.ux.y * shadow.dx + axis.uy.y * shadow.dy) * 0.9, -14 * s, 10 * s);
                g += '<ellipse class="shadow" cx="' + r1(cx + 96 * s + ox / 2) + '" cy="' + r1(sy - 1 + oy / 2) + '" rx="' + r1(srx - 2 * s + Math.abs(ox) / 2) + '" ry="' + r1(Math.max(3, 8 * s) + Math.abs(oy) / 2) + '" fill="#000000" opacity="' + Math.round(22 * shadow.a) / 100 + '"/>';
            }
            const img = img0;
            if (img) {
                // own picture of the car (side view without background), darker at night, mirrored if it looks to the left
                const bx = cx - 4 * s;
                const bw = 200 * s;
                const bh = 82 * s;
                const k2 = 0.32 + 0.68 * day;
                let attr = '';
                if (k2 < 0.98) {
                    g += '<defs><filter id="' + id('carnf') + '" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="linear" slope="' + r1(k2 * 100) / 100 + '"/><feFuncG type="linear" slope="' + r1(k2 * 100) / 100 + '"/><feFuncB type="linear" slope="' + r1(Math.min(1, k2 * 1.15) * 100) / 100 + '"/></feComponentTransfer></filter></defs>';
                    attr += ' filter="url(#' + id('carnf') + ')"';
                }
                const pic = '<image class="carimg" href="' + img + '" x="' + r1(bx) + '" y="' + r1(gy - bh) + '" width="' + r1(bw) + '" height="' + r1(bh) + '" preserveAspectRatio="xMidYMax meet"' + attr + '/>';
                g += photo.b || photo.dy ? '<g class="carlevel" transform="matrix(1 ' + r3(photo.b) + ' 0 1 0 ' + r1(photo.dy - photo.b * cxm) + ')">' + pic + '</g>' : pic;
            } else if (suv) {
                // SUV / crossover with a sloping rear, short bonnet, no grille, big wheels
                const body = 'M' + P(4, 13) + ' L' + P(1, 22) + ' L' + P(2, 39) + Q(3, 48, 14, 53) + ' L' + P(40, 66) + Q(76, 73, 108, 70) +
                    ' L' + P(140, 52) + Q(152, 47, 168, 45) + ' L' + P(183, 41) + Q(192, 38, 192, 28) + ' L' + P(191, 17) + Q(190, 13, 184, 13) + ' Z';
                const glass = 'M' + P(24, 50) + ' L' + P(44, 62) + Q(76, 68, 106, 66) + ' L' + P(133, 51) + ' L' + P(131, 47) + ' L' + P(26, 47) + ' Z';
                g += '<path d="' + body + '" fill="' + carCol + '" stroke="' + line + '" stroke-width="1.5"/>' +
                    '<path d="M' + P(8, 13) + ' L' + P(184, 13) + ' L' + P(183, 19) + ' L' + P(9, 19) + ' Z" fill="#000" opacity=".12"/>' +
                    '<path d="' + glass + '" fill="' + glassCol + '"/>' +
                    '<line x1="' + P(90, 47).replace(' ', '" y1="') + '" x2="' + P(90, 66).replace(' ', '" y2="') + '" stroke="' + carCol + '" stroke-width="' + r1(3 * s) + '"/>' +
                    '<path d="M' + P(14, 44) + ' L' + P(178, 43) + '" stroke="#fff" stroke-opacity="' + r1(0.15 + 0.25 * day) + '" stroke-width="1.2" fill="none"/>' +
                    '<path d="M' + P(90, 46) + ' L' + P(90, 15) + ' M' + P(132, 46) + Q(130, 30, 132, 18) + ' M' + P(60, 46) + Q(57, 36, 58, 30) + '" stroke="' + line + '" stroke-opacity=".55" stroke-width="1" fill="none"/>' +
                    '<path d="M' + P(74, 41) + ' L' + P(82, 41) + ' M' + P(116, 41) + ' L' + P(124, 41) + '" stroke="' + line + '" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/>' +
                    '<path d="M' + P(133, 49) + ' L' + P(142, 50) + ' L' + P(142, 45) + ' L' + P(135, 44) + ' Z" fill="' + carCol + '" stroke="' + line + '" stroke-width="1"/>' +
                    '<path d="M' + P(179, 40) + ' L' + P(190, 37) + ' L' + P(190, 35) + ' L' + P(181, 37.5) + ' Z" fill="' + mix('#4a5361', '#b9c6d4', day) + '" stroke="' + line + '" stroke-width=".8"/>' +
                    '<path d="M' + P(1.5, 38) + ' L' + P(11, 40) + ' L' + P(11, 37.5) + ' L' + P(2, 35.5) + ' Z" fill="' + mix('#6e1b21', '#c3313a', day) + '"/>' +
                    well(38, 13, 19.5) + well(154, 13, 19.5) + wheel(38, 16, 16) + wheel(154, 16, 16);
            } else {
                const body = 'M' + P(0, 14) + ' L' + P(4, 30) + ' L' + P(40, 36) + ' L' + P(70, 58) + ' L' + P(132, 60) + ' L' + P(168, 40) + ' L' + P(188, 34) + ' L' + P(192, 16) + ' L' + P(186, 10) + ' L' + P(6, 8) + ' Z';
                const glass = 'M' + P(76, 54) + ' L' + P(130, 55) + ' L' + P(158, 40) + ' L' + P(52, 38) + ' Z';
                g += '<path d="' + body + '" fill="' + carCol + '" stroke="' + line + '" stroke-width="1.5"/>' +
                    '<path d="' + glass + '" fill="' + glassCol + '"/>' + wheel(38, 9, 14) + wheel(152, 9, 14);
            }
            g += '</g>';
            // mirror first, then slant along the house front (skewY around the car's bottom middle)
            const tr = (skew ? 'matrix(1 ' + skew + ' 0 1 0 ' + r1(-cxm * skew) + ') ' : '') + (mirror ? 'translate(' + r1(2 * cxm) + ' 0) scale(-1 1)' : '');
            if (tr) g = '<g transform="' + tr.trim() + '">' + g + '</g>';
            if (carPlace.at !== null && carPlace.at !== undefined) out.splice(carPlace.at, 0, g);
            else out.push(g);
            if (cable) out.push(cable);
            carTop = { x0: cx - 4 * s, x1: cx + 196 * s, y: gy - (img ? 82 : 75) * s - 96 * s * Math.abs(skew) };
            if (m.car.soc !== null && m.car.soc !== undefined) {
                const soc = clamp(Math.round(m.car.soc), 0, 100);
                // below the car, beside it when the picture is too low for that (phone); at the bungalow above the car, the
                // access road below it stays free
                // above the car would cover a low sun: then beside it on the left
                const sunHit = (x, y) => sunAt && sunAt.x > x - 30 && sunAt.x < x + 84 * ts + 30 && sunAt.y > y - 30 && sunAt.y < y + 24 * ts + 30;
                let above = Boolean(carPlace.chipAbove);
                let left = false;
                // above: over the middle of the car, moved left when something (the wallbox) stands right of it
                const aboveX = clamp(Math.min(cx + 96 * s - 42 * ts, carPlace.chipMaxX ? carPlace.chipMaxX - 84 * ts : Infinity), 4, w - 90 * ts);
                if (above && sunHit(aboveX, carTop.y - 24 * ts - 6)) {
                    above = false;
                    left = cx - 4 * s - 84 * ts - 8 >= 4;
                }
                const below = !above && !left && gy + 12 + 26 * ts <= H;
                let bx = left ? cx - 4 * s - 84 * ts - 8 : above ? aboveX : clamp(below ? cx + 96 * s - 42 * ts : cx + 196 * s + 6, 4, w - 90 * ts);
                const by = above ? carTop.y - 24 * ts - 6 : below ? gy + 12 : gy - 30 * s - 12 * ts;
                // the chip must not touch the sun path (owner): moved to the left until it is clear - below the sunrise
                // time, which then stands above it
                const hitsPath = x0 => {
                    const x1 = x0 + 84 * ts;
                    const y1 = by + 24 * ts;
                    for (let i = 1; i < pathXY.length; i++) {
                        const a = pathXY[i - 1];
                        const b = pathXY[i];
                        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3));
                        for (let j = 0; j <= n; j++) {
                            const x = a.x + ((b.x - a.x) * j) / n;
                            const y = a.y + ((b.y - a.y) * j) / n;
                            if (x > x0 - 6 && x < x1 + 6 && y > by - 6 && y < y1 + 6) return true;
                        }
                    }
                    return false;
                };
                while (bx > 4 && hitsPath(bx)) bx = Math.max(4, bx - 4);
                carTop = { x0: Math.min(carTop.x0, bx), x1: Math.max(carTop.x1, bx + 84 * ts), y: Math.min(carTop.y, by) };
                out.push('<g class="carsoc" transform="translate(' + r1(bx) + ' ' + r1(by) + ') scale(' + r1(ts * 100) / 100 + ')"><rect width="84" height="24" rx="12" fill="#0b0f16" opacity=".62"/>' +
                    '<rect x="8" y="16" width="68" height="4" rx="2" fill="#ffffff" opacity=".25"/>' +
                    '<rect x="8" y="16" width="' + r1(0.68 * soc) + '" height="4" rx="2" fill="' + (soc < 20 ? '#ff6b6b' : '#3fcf7a') + '"/>' +
                    '<text x="42" y="13" text-anchor="middle" class="skytxt chip">' + (ch ? '⚡ ' : '') + soc + ' %</text></g>');
            }
        }

        for (const e of ends) {
            const behind = e.x > Math.min(Le.x, L.x) - 34 && e.x < Math.max(Re.x, R.x) + 34;
            e.y = behind ? A.y - 12 : HORIZON - 12;
            // also above a car parked beside the house
            e.x = fitX(e.x, e.txt);
            if (carTop && e.x + half(e.txt) > carTop.x0 - 6 && e.x - half(e.txt) < carTop.x1 + 6) e.y = Math.min(e.y, carTop.y - 12);
            out.push(label(e.x, e.y, e.txt, 'middle'));
        }
        // the sun's elevation is left out where it would cover a time or the car (low sun behind the car)
        const onCar = carTop && sunLbl && sunLbl.x + half(sunLbl.txt, 0.87) > carTop.x0 && sunLbl.x - half(sunLbl.txt, 0.87) < carTop.x1 && sunLbl.y > carTop.y - 4;
        if (sunLbl && !onCar && !ends.some(e => Math.abs(e.x - sunLbl.x) < half(e.txt) + half(sunLbl.txt, 0.87) && Math.abs(e.y - sunLbl.y) < 20 * ts)) {
            out.push(label(sunLbl.x, sunLbl.y, sunLbl.txt, 'middle', 'small'));
        }

        // fog in front, rain / snow on top
        if (k === 'fog') out.push('<rect class="fogband front" y="' + (GROUND - 70) + '" width="' + w + '" height="' + (H - GROUND + 70) + '" fill="url(#' + id('fogg') + ')" opacity=".75"/>');
        if (k === 'rain' || k === 'storm' || k === 'snow') {
            const n = Math.round(w / (k === 'snow' ? 16 : 20));
            let g = '<g class="' + (k === 'snow' ? 'snowfall' : 'rainfall') + '">';
            for (let i = 0; i < n; i++) {
                const x = rnd() * w;
                const y = rnd() * H;
                g += k === 'snow'
                    ? '<circle cx="' + r1(x) + '" cy="' + r1(y) + '" r="' + r1(1.6 + rnd() * 1.8) + '" fill="#ffffff" opacity=".85"/>'
                    : '<line x1="' + r1(x) + '" y1="' + r1(y) + '" x2="' + r1(x - 5) + '" y2="' + r1(y + 16) + '" stroke="#cfe0f5" stroke-opacity=".6" stroke-width="1.6"/>';
            }
            out.push(g + '</g>');
        }
        if (!sky) out.push('<text x="' + r1(w / 2) + '" y="40" text-anchor="middle" class="skytxt">Kein Standort in den ioBroker-Systemeinstellungen</text>');
        out.push('</svg>');
        return out.join('');
    }

    /** what the picture depends on, to rebuild it only when needed (minute of the sun, weather, light, car) */
    function key(m) {
        const sun = m.sky ? at(m.sky.path, m.now) : null;
        return [Math.round(m.w / 10), m.sky ? m.sky.day : '', sun ? Math.round(sun.el * 2) + '/' + Math.round(sun.az) : '', m.wx ? kind(m.wx.code) + '/' + Math.round((Number(m.wx.cloud) || 0) / 10) : '',
            m.pv === null || m.pv === undefined ? '' : Math.round(m.pv * 20), m.car ? [Math.round(m.car.soc || 0), Boolean(m.car.charging), m.car.plugged, m.car.body, m.car.color, m.car.rims, m.car.img, Boolean(m.car.flip), m.car.foot ? 'f' : ''].join('/') : '',
            m.house ? [m.house.kind, m.house.roof, m.house.wall, Boolean(m.house.pvBlack), Boolean(m.house.chimney), m.house.modules].join('/') : '', m.anim === false ? 's' : '', Math.round((Number(m.ts) || 1) * 10)].join('|');
    }

    return { H, HORIZON, kind, mix, skyColors, daylight, at, project, span, planeLight, facePlanes, faceDirs, shadowVec, moonPath, hhmm, svg, key };
});
