'use strict';

/*
 * Weather + PV forecast of the tile "weather": Open-Meteo addresses, normalising the answers, the PV model, learning
 * from the real yield and the display helpers (texts, symbols). UMD like wastelogic.js: the adapter fetches and
 * computes, the page shows, the tests check.
 *
 * Open-Meteo (open-meteo.com, data CC BY 4.0, free without a key for non-commercial use): one request for the weather +
 * the tilted irradiance of the first roof plane, one more per further plane (tilt / azimuth take one value per request).
 * Times come as unix seconds (timeformat=unixtime), the days start at local midnight of the location (timezone=auto).
 * Hourly radiation is the mean of the PRECEDING hour: the value at t is the energy of (t - 1 h, t].
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.WeatherLogic = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    const H = 3600000;
    const BASE = 'https://api.open-meteo.com/v1/forecast';
    const CURRENT = 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation,cloud_cover';
    const HOURLY = 'temperature_2m,precipitation_probability,precipitation,weather_code,is_day,wind_speed_10m';
    const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,snowfall_sum,sunrise,sunset,sunshine_duration,wind_speed_10m_max,wind_gusts_10m_max';
    const DAYS = 7; // today + 6
    const KEEP_HOURS = 72; // hours handed to the page: today, tomorrow, the day after
    // PV model: crystalline modules lose about 0.37 %/K above 25 °C cell temperature; the cell is warmer than the air by
    // about 0.03 K per W/m² (NOCT 45 °C at 800 W/m², 20 °C). The rest (inverter, cables, dirt, reflection) is the
    // plant factor of the tile, 85 % unless set.
    const TEMP_COEF = -0.0037;
    const CELL_K = 0.03;
    const FACTOR = 85;

    function num(v) {
        return typeof v === 'number' && Number.isFinite(v) ? v : null;
    }

    function round(v, d) {
        if (v === null || v === undefined || !Number.isFinite(v)) {
            return null;
        }
        const f = Math.pow(10, d);
        return Math.round(v * f) / f;
    }

    /** {lat, lon} from the tile (own location) or the ioBroker system settings; null without one */
    function location(tile, sys) {
        const ok = (a, b) => a !== '' && a !== null && a !== undefined && b !== '' && b !== null && b !== undefined && Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a)) <= 90 && Math.abs(Number(b)) <= 180;
        if (tile && ok(tile.lat, tile.lon)) {
            return { lat: round(Number(tile.lat), 4), lon: round(Number(tile.lon), 4) };
        }
        if (sys && ok(sys.latitude, sys.longitude)) {
            return { lat: round(Number(sys.latitude), 4), lon: round(Number(sys.longitude), 4) };
        }
        return null;
    }

    /** roof planes with a power (kWp > 0) */
    function planes(tile) {
        return (tile && Array.isArray(tile.planes) ? tile.planes : []).filter(p => p && Number(p.kwp) > 0).map(p => ({
            label: String(p.label || ''),
            kwp: Number(p.kwp),
            tilt: Number.isFinite(Number(p.tilt)) ? Number(p.tilt) : 30,
            azimuth: Number.isFinite(Number(p.azimuth)) ? Number(p.azimuth) : 0,
        }));
    }

    /** plant factor 0..1.2 (tile option in %, default 85) */
    function factor(tile) {
        const f = Number(tile && tile.pvFactor);
        return (Number.isFinite(f) && f > 0 ? Math.min(f, 120) : FACTOR) / 100;
    }

    /** request addresses: [weather (+ irradiance of plane 1), irradiance of plane 2, …] */
    function urls(loc, planeList, base) {
        const common = 'latitude=' + loc.lat + '&longitude=' + loc.lon + '&timezone=auto&timeformat=unixtime&forecast_days=' + DAYS;
        const tilt = p => '&tilt=' + p.tilt + '&azimuth=' + p.azimuth;
        const list = planeList || [];
        const first = (base || BASE) + '?' + common + '&current=' + CURRENT + '&hourly=' + HOURLY + (list[0] ? ',global_tilted_irradiance' + tilt(list[0]) : '') + '&daily=' + DAILY;
        return [first].concat(list.slice(1).map(p => (base || BASE) + '?' + common + '&hourly=global_tilted_irradiance' + tilt(p)));
    }

    /** DC power of one plane in kW from the tilted irradiance (W/m²) and the air temperature (°C) */
    function pvKw(gti, temp, kwp) {
        if (!(gti > 0) || !(kwp > 0)) {
            return 0;
        }
        const cell = (num(temp) === null ? 15 : temp) + gti * CELL_K;
        const t = 1 + TEMP_COEF * (cell - 25);
        return (kwp * gti) / 1000 * Math.max(0.5, Math.min(1.25, t));
    }

    /** 'YYYY-MM-DD' of a time at the location (utc offset of the answer) */
    function dayKeyAt(ms, offMs) {
        return new Date(ms + (offMs || 0)).toISOString().slice(0, 10);
    }

    /**
     * Open-Meteo answers -> {now, hours, days, pv, planes, tz, off}.
     * opts: {planes, factor (0..1.2), max (kW AC of the inverter, 0 = none), learn (multiplier from the real yield)}
     * hours: {t, temp, code, day, pp, pr, wind, pv (kW, mean of the hour before t)}; days: {t, d, code, max, min, pr, pp,
     * snow, sun (h), rise, set, wind, gust, pv (kWh), pvRaw (kWh without the learned multiplier), pvp (kWh per plane)}
     */
    function normalize(answers, opts) {
        opts = opts || {};
        const w = answers && answers[0];
        if (!w || !w.hourly || !Array.isArray(w.hourly.time) || !w.daily || !Array.isArray(w.daily.time)) {
            throw new Error('Unerwartete Antwort von Open-Meteo');
        }
        const pl = opts.planes || [];
        const f = Number.isFinite(opts.factor) ? opts.factor : FACTOR / 100;
        const learn = Number.isFinite(opts.learn) && opts.learn > 0 ? opts.learn : 1;
        const max = Number(opts.max) > 0 ? Number(opts.max) : Infinity;
        const off = (num(w.utc_offset_seconds) || 0) * 1000;
        const hr = w.hourly;
        const times = hr.time.map(s => s * 1000);
        // irradiance per plane by time (further planes come in their own answers)
        const gti = pl.map((p, i) => {
            const src = i === 0 ? w : answers[i];
            const map = new Map();
            if (src && src.hourly && Array.isArray(src.hourly.time)) {
                src.hourly.time.forEach((s, k) => map.set(s * 1000, num((src.hourly.global_tilted_irradiance || [])[k])));
            }
            return map;
        });
        const dl = w.daily;
        const days = dl.time.map((s, i) => ({
            t: s * 1000,
            d: dayKeyAt(s * 1000, off),
            code: num((dl.weather_code || [])[i]),
            max: num((dl.temperature_2m_max || [])[i]),
            min: num((dl.temperature_2m_min || [])[i]),
            pr: num((dl.precipitation_sum || [])[i]),
            pp: num((dl.precipitation_probability_max || [])[i]),
            snow: num((dl.snowfall_sum || [])[i]),
            sun: num((dl.sunshine_duration || [])[i]) === null ? null : round(dl.sunshine_duration[i] / 3600, 1),
            rise: num((dl.sunrise || [])[i]) === null ? null : dl.sunrise[i] * 1000,
            set: num((dl.sunset || [])[i]) === null ? null : dl.sunset[i] * 1000,
            wind: num((dl.wind_speed_10m_max || [])[i]),
            gust: num((dl.wind_gusts_10m_max || [])[i]),
            pv: pl.length ? 0 : null,
            pvRaw: pl.length ? 0 : null,
            pvp: pl.map(() => 0),
        }));
        const dayOf = start => {
            for (let j = days.length - 1; j >= 0; j--) {
                const end = j + 1 < days.length ? days[j + 1].t : days[j].t + 24 * H + H; // DST day: 25 h
                if (start >= days[j].t && start < end) {
                    return j;
                }
            }
            return -1;
        };
        const hours = times.map((t, i) => {
            const temp = num((hr.temperature_2m || [])[i]);
            const h = {
                t,
                temp,
                code: num((hr.weather_code || [])[i]),
                day: num((hr.is_day || [])[i]),
                pp: num((hr.precipitation_probability || [])[i]),
                pr: num((hr.precipitation || [])[i]),
                wind: num((hr.wind_speed_10m || [])[i]),
                pv: null,
            };
            if (pl.length) {
                const per = pl.map((p, k) => pvKw(gti[k].get(t), temp, p.kwp) * f);
                const sum = per.reduce((a, b) => a + b, 0);
                const raw = Math.min(sum, max);
                const fin = Math.min(sum * learn, max);
                h.pv = round(fin, 3);
                // energy of the hour before t belongs to the day that hour starts in
                const j = dayOf(t - H);
                if (j >= 0) {
                    days[j].pv += fin;
                    days[j].pvRaw += raw;
                    // per plane in the share of the (maybe clipped) total
                    per.forEach((x, k) => (days[j].pvp[k] += sum > 0 ? (x * fin) / sum : 0));
                }
            }
            return h;
        });
        for (const d of days) {
            if (pl.length) {
                d.pv = round(d.pv, 2);
                d.pvRaw = round(d.pvRaw, 2);
                d.pvp = d.pvp.map(x => round(x, 2));
            } else {
                delete d.pvp;
            }
        }
        const c = w.current || {};
        const now = {
            t: num(c.time) === null ? Date.now() : c.time * 1000,
            code: num(c.weather_code),
            day: num(c.is_day),
            temp: num(c.temperature_2m),
            feels: num(c.apparent_temperature),
            hum: num(c.relative_humidity_2m),
            wind: num(c.wind_speed_10m),
            gust: num(c.wind_gusts_10m),
            dir: num(c.wind_direction_10m),
            pr: num(c.precipitation),
            cloud: num(c.cloud_cover),
        };
        const first = days.length ? days[0].t : times[0];
        return {
            tz: String(w.timezone || ''),
            off,
            now,
            hours: hours.filter(h => h.t >= first && h.t < first + KEEP_HOURS * H),
            days,
            pv: pl.length > 0,
            planes: pl.map(p => p.label),
        };
    }

    /**
     * multiplier learned from the real yield: upper quartile of real / forecast (without the multiplier) of the last 14
     * days that count (same plant settings, forecast >= 1 kWh, ratio 0.25..2 - snow on the modules or a dead inverter are
     * left out), at least 3 days; 0.5..1.5. hist = {'YYYY-MM-DD': {fc, act, sig}}
     * Not the median: fog / clouds the weather models did not see only ever make the real yield LOWER (2.12.2026: all 12
     * models at Open-Meteo said ~21 kWh, fog all day gave 6.9). What the plant itself does shows on the good days.
     */
    function learnFactor(hist, today, sig) {
        const ratios = Object.keys(hist || {})
            .filter(d => d < today)
            .sort()
            .reverse()
            .map(d => hist[d])
            .filter(x => x && x.sig === sig && x.fc >= 1 && x.act > 0 && x.act / x.fc >= 0.25 && x.act / x.fc <= 2)
            .slice(0, 14)
            .map(x => x.act / x.fc)
            .sort((a, b) => a - b);
        if (ratios.length < 3) {
            return { factor: 1, days: ratios.length };
        }
        const pos = (ratios.length - 1) * 0.75;
        const lo = Math.floor(pos);
        const q = ratios[lo] + (ratios[Math.min(lo + 1, ratios.length - 1)] - ratios[lo]) * (pos - lo);
        return { factor: round(Math.max(0.5, Math.min(1.5, q)), 3), days: ratios.length };
    }

    /** forecast energy from `from` until now (kWh) - what should have come so far today */
    function pvDone(hours, from, now) {
        return pvRest(hours, from, now);
    }

    /**
     * rest of today corrected by what really came so far (fog the models did not see): factor real / forecast so far,
     * only once the forecast so far is >= 1 kWh; 0.1..1.5. null = no correction (no real value yet / too early)
     */
    function restFactor(act, done) {
        if (act === null || act === undefined || !Number.isFinite(act) || !(done >= 1)) {
            return null;
        }
        return round(Math.max(0.1, Math.min(1.5, act / done)), 3);
    }

    /**
     * today as it goes (fog boundary: no forecast knows in the morning on which side the house will be, the real yield
     * shows it by mid-morning): rest = forecast from now on in the ratio of what really came so far, exp = real so far +
     * that rest - the whole day as expected now; null while nothing tells yet (no real value / < 1 kWh forecast so far).
     * from = start of today, end = start of tomorrow, act = real yield of today (kWh)
     */
    function todayExpected(hours, from, now, end, act) {
        let rest = pvRest(hours, now, end);
        const adj = restFactor(act, pvDone(hours, from, now));
        if (adj !== null && rest !== null) {
            rest = round(rest * adj, 2);
        }
        const exp = adj !== null ? round(act + (rest || 0), 2) : null;
        return { rest, adj, exp };
    }

    /** index of today in days (by time), -1 if the data is old */
    function dayIndex(days, now) {
        for (let j = 0; j < (days || []).length; j++) {
            const end = j + 1 < days.length ? days[j + 1].t : days[j].t + 25 * H;
            if (now >= days[j].t && now < end) {
                return j;
            }
        }
        return -1;
    }

    /** expected PV power now (kW): the hour that is running */
    function pvNow(hours, now) {
        const h = (hours || []).find(x => x.t - H <= now && now < x.t);
        return h && h.pv !== null ? h.pv : null;
    }

    /** expected PV energy from now until `until` (kWh) */
    function pvRest(hours, now, until) {
        let sum = 0;
        let any = false;
        for (const h of hours || []) {
            if (h.pv === null || h.t <= now || h.t - H >= until) {
                continue;
            }
            any = true;
            const from = Math.max(now, h.t - H);
            const to = Math.min(until, h.t);
            sum += (h.pv * (to - from)) / H;
        }
        return any ? round(sum, 2) : null;
    }

    // ---------------- Solcast (second PV source: satellite cloud tracking + weather models) ----------------
    // Hobbyist accounts (free for a home PV system): up to 2 rooftop sites, 10 requests per UTC day (older accounts 50).
    // GET /rooftop_sites?format=json -> {sites: [{resource_id, name, capacity, azimuth (0 = north, east < 0), tilt, …}]}
    // (does not count), GET /rooftop_sites/<id>/forecasts?format=json&hours=168 -> {forecasts: [{period_end (ISO, UTC),
    // period 'PT30M', pv_estimate (kW, mean of the period), pv_estimate10, pv_estimate90}]} (counts). Key: Bearer header.
    const SOLCAST = 'https://api.solcast.com.au';

    function solcastSitesUrl(base) {
        return (base || SOLCAST) + '/rooftop_sites?format=json';
    }

    function solcastForecastUrl(base, id) {
        return (base || SOLCAST) + '/rooftop_sites/' + encodeURIComponent(id) + '/forecasts?format=json&hours=168';
    }

    /** 'PT30M' -> 30 (minutes of a period; 30 if unknown) */
    function periodMin(p) {
        const m = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(String(p || ''));
        const v = m ? Number(m[1] || 0) * 60 + Number(m[2] || 0) : 0;
        return v > 0 && v <= 120 ? v : 30;
    }

    /**
     * one site's answer into its series {period end ms: kWh}: newer answers win, past periods keep the last value they got
     * before they passed (so today's morning stays known without "estimated actuals", which would cost requests);
     * older than 3 days is dropped
     */
    function solcastMerge(series, forecasts, now) {
        const out = {};
        for (const [k, v] of Object.entries(series || {})) {
            if (Number(k) >= now - 72 * H) {
                out[k] = v;
            }
        }
        for (const f of forecasts || []) {
            const t = Date.parse(f && f.period_end);
            const kw = num(f && f.pv_estimate);
            if (Number.isFinite(t) && kw !== null) {
                out[t] = round((Math.max(0, kw) * periodMin(f.period)) / 60, 4);
            }
        }
        return out;
    }

    /** sum of the sites' series */
    function solcastTotal(seriesList) {
        const out = {};
        for (const s of seriesList || []) {
            for (const [k, v] of Object.entries(s || {})) {
                out[k] = round((out[k] || 0) + v, 4);
            }
        }
        return out;
    }

    /**
     * times of today's requests: the day's budget (requests per day / sites) spread from one hour before sunrise to one
     * hour before sunset - satellites see fog only once it is light, the morning request gives the whole day
     */
    function solcastSlots(rise, set, perDay) {
        const n = Math.max(1, Math.floor(perDay));
        const a = rise - H;
        const b = Math.max(a, set - H);
        if (n === 1) {
            return [a];
        }
        return Array.from({ length: n }, (_, i) => Math.round(a + ((b - a) * i) / (n - 1)));
    }

    /**
     * Solcast into the data (a copy): hours.sc = mean kW of the hour, days.sc = kWh (null when the series does not cover the
     * day from sunrise to sunset - e.g. today on the first day); main 'solcast' -> pv = sc where Solcast has it (days.src
     * says which one a day shows), Open-Meteo stays in om. Without Open-Meteo planes Solcast is the only PV source.
     */
    function withSolcast(data, energy, main) {
        const keys = Object.keys(energy || {}).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
        if (!data || !keys.length) {
            return data;
        }
        const first = keys[0];
        const last = keys[keys.length - 1];
        const sumIn = (from, to) => {
            let e = 0;
            let any = false;
            for (const k of keys) {
                if (k > from && k <= to) {
                    e += energy[k];
                    any = true;
                }
            }
            return any ? e : null;
        };
        const useSc = main === 'solcast' || !data.pv;
        const hours = data.hours.map(h => {
            const e = sumIn(h.t - H, h.t);
            const out = { ...h, sc: e === null ? null : round(e, 3) };
            if (useSc && out.sc !== null) {
                out.om = h.pv;
                out.pv = out.sc;
            }
            return out;
        });
        const days = data.days.map((d, j) => {
            const end = j + 1 < data.days.length ? data.days[j + 1].t : d.t + 24 * H;
            const from = d.rise || d.t;
            const to = d.set || end;
            const covered = first <= from + 30 * 60000 && last >= to;
            const e = covered ? sumIn(d.t, end) : null;
            const out = { ...d, sc: e === null ? null : round(e, 2), src: data.pv ? 'om' : null };
            if (useSc && out.sc !== null) {
                out.om = d.pv;
                out.pv = out.sc;
                out.src = 'sc';
                delete out.pvp;
            }
            return out;
        });
        return { ...data, hours, days, pv: true, sc: true, main: useSc ? 'solcast' : 'openmeteo', om: data.pv };
    }

    // WMO weather codes: [text by day, text at night, symbol]
    const CODES = {
        0: ['Sonnig', 'Klar', 'clear'],
        1: ['Überwiegend sonnig', 'Überwiegend klar', 'mostly'],
        2: ['Teilweise bewölkt', 'Teilweise bewölkt', 'partly'],
        3: ['Bedeckt', 'Bedeckt', 'cloudy'],
        45: ['Nebel', 'Nebel', 'fog'],
        48: ['Nebel mit Reif', 'Nebel mit Reif', 'fog'],
        51: ['Leichter Nieselregen', '', 'drizzle'],
        53: ['Nieselregen', '', 'drizzle'],
        55: ['Starker Nieselregen', '', 'drizzle'],
        56: ['Gefrierender Nieselregen', '', 'sleet'],
        57: ['Gefrierender Nieselregen', '', 'sleet'],
        61: ['Leichter Regen', '', 'rain'],
        63: ['Regen', '', 'rain'],
        65: ['Starker Regen', '', 'heavyrain'],
        66: ['Gefrierender Regen', '', 'sleet'],
        67: ['Starker gefrierender Regen', '', 'sleet'],
        71: ['Leichter Schneefall', '', 'snow'],
        73: ['Schneefall', '', 'snow'],
        75: ['Starker Schneefall', '', 'heavysnow'],
        77: ['Schneegriesel', '', 'snow'],
        80: ['Leichte Regenschauer', '', 'showers'],
        81: ['Regenschauer', '', 'showers'],
        82: ['Heftige Regenschauer', '', 'heavyrain'],
        85: ['Leichte Schneeschauer', '', 'snowshowers'],
        86: ['Starke Schneeschauer', '', 'heavysnow'],
        95: ['Gewitter', '', 'thunder'],
        96: ['Gewitter mit Hagel', '', 'thunder'],
        97: ['Starkes Gewitter', '', 'thunder'],
        99: ['Starkes Gewitter mit Hagel', '', 'thunder'],
    };

    /** {text, icon} of a weather code (night = moon instead of sun where it matters) */
    function info(code, day) {
        const c = CODES[code];
        if (!c) {
            return { text: code === null || code === undefined ? '' : 'Code ' + code, icon: 'cloudy', night: false };
        }
        const night = day === 0;
        return { text: (night && c[1]) || c[0], icon: c[2], night: night && ['clear', 'mostly', 'partly', 'showers', 'snowshowers'].includes(c[2]) };
    }

    // ---------------- symbols (SVG, colours by class: s sun, m moon, c cloud, k dark cloud, r rain, n snow, f fog, b bolt) ----------------

    const SUN = '<circle class="s" cx="32" cy="32" r="11"/><g class="sr">' +
        [0, 45, 90, 135, 180, 225, 270, 315].map(a => {
            const r = (a * Math.PI) / 180;
            const xy = (n, d) => 'x' + n + '="' + (32 + Math.cos(r) * d).toFixed(1) + '" y' + n + '="' + (32 + Math.sin(r) * d).toFixed(1) + '"';
            return '<line ' + xy(1, 16) + ' ' + xy(2, 22) + '/>';
        }).join('') + '</g>';
    const MOON = '<path class="m" d="M38 12a20 20 0 1 0 14 30a16 16 0 0 1-14-30z"/>';
    const CLOUD = 'M19 50a11 11 0 0 1-1.6-21.9A15 15 0 0 1 46 26.5a11.8 11.8 0 0 1 1 23.5z';
    const cloud = (cls, tf) => '<path class="' + cls + '" d="' + CLOUD + '"' + (tf ? ' transform="' + tf + '"' : '') + '/>';
    const behind = night => '<g transform="translate(-6 -8) scale(.78)">' + (night ? MOON : SUN) + '</g>';
    const drops = (n, y) => {
        const xs = n === 2 ? [24, 38] : n === 4 ? [18, 28, 38, 48] : [22, 32, 42];
        return '<g class="r">' + xs.map((x, i) => '<line x1="' + x + '" y1="' + (y + (i % 2) * 3) + '" x2="' + (x - 3) + '" y2="' + (y + 8 + (i % 2) * 3) + '"/>').join('') + '</g>';
    };
    const flakes = (n, y) => {
        const xs = n === 4 ? [18, 28, 38, 48] : [22, 32, 42];
        return '<g class="n">' + xs.map((x, i) => '<circle cx="' + x + '" cy="' + (y + 3 + (i % 2) * 5) + '" r="2.6"/>').join('') + '</g>';
    };
    const UP = 'translate(0 -9)';
    const ICONS = {
        clear: n => (n ? MOON : SUN),
        mostly: n => behind(n) + cloud('c', 'translate(14 10) scale(.62)'),
        partly: n => behind(n) + cloud('c', 'translate(6 4) scale(.85)'),
        cloudy: () => cloud('c', 'translate(-6 -3) scale(.8)') + cloud('k', 'translate(4 4) scale(.9)'),
        fog: () => cloud('c', 'translate(0 -10)') + '<g class="f"><line x1="12" y1="48" x2="52" y2="48"/><line x1="16" y1="55" x2="48" y2="55"/></g>',
        drizzle: () => cloud('k', UP) + drops(2, 46),
        rain: () => cloud('k', UP) + drops(3, 45),
        heavyrain: () => cloud('k', UP) + drops(4, 44),
        showers: n => behind(n) + cloud('k', 'translate(6 -2) scale(.85)') + drops(2, 48),
        sleet: () => cloud('k', UP) + '<g class="r"><line x1="22" y1="45" x2="19" y2="53"/><line x1="42" y1="45" x2="39" y2="53"/></g><g class="n"><circle cx="32" cy="50" r="2.6"/></g>',
        snow: () => cloud('c', UP) + flakes(3, 44),
        heavysnow: () => cloud('k', UP) + flakes(4, 44),
        snowshowers: n => behind(n) + cloud('c', 'translate(6 -2) scale(.85)') + flakes(3, 46),
        thunder: () => cloud('k', UP) + '<path class="b" d="M34 40l-8 12h6l-3 10l10-14h-6l3-8z"/>',
    };

    /** weather symbol as SVG (class wxi, colours in app.css) */
    function svg(code, day, cls) {
        const i = info(code, day);
        const draw = ICONS[i.icon] || ICONS.cloudy;
        return '<svg class="wxi' + (cls ? ' ' + cls : '') + '" viewBox="0 0 64 64" aria-hidden="true">' + draw(i.night) + '</svg>';
    }

    const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const WEEKDAYS_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

    /** "Heute" / "Morgen" / "Fr" (long: "Freitag") for the day starting at t */
    function dayLabel(t, today, long) {
        const a = new Date(t);
        const b = new Date(today);
        const da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
        const db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
        const diff = Math.round((da - db) / 86400000);
        if (diff === 0) {
            return 'Heute';
        }
        if (diff === 1) {
            return 'Morgen';
        }
        return (long ? WEEKDAYS_LONG : WEEKDAYS)[a.getDay()];
    }

    /** wind direction (degrees, where it comes from) -> N, NO, O, … */
    function windDir(deg) {
        if (num(deg) === null) {
            return '';
        }
        return ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
    }

    /** German number: 1 decimal below 10 (PV kWh), else none unless d is given */
    function fmt(v, d) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) {
            return '–';
        }
        const n = Number(v);
        const dec = d !== undefined ? d : Math.abs(n) < 10 ? 1 : 0;
        return n.toLocaleString('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    /** "−3°" with a real minus sign */
    function deg(v) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) {
            return '–';
        }
        const r = Math.round(Number(v));
        return (r < 0 ? '−' + Math.abs(r) : String(r)) + '°';
    }

    return {
        BASE, FACTOR, CODES, SOLCAST, location, planes, factor, urls, pvKw, normalize, learnFactor, dayIndex, pvNow, pvRest, pvDone, restFactor, todayExpected,
        solcastSitesUrl, solcastForecastUrl, periodMin, solcastMerge, solcastTotal, solcastSlots, withSolcast,
        info, svg, dayLabel, windDir, fmt, deg, dayKeyAt,
    };
});
