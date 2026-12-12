'use strict';

/*
 * Sun position, the sun's path of a day and the moon's phase for the "Sonnenbahn & Energie" tile.
 * The adapter computes it from the location of the ioBroker system settings and sends only the path to the page, so the
 * location itself never reaches the browser. Accuracy: a few tenths of a degree (enough for a picture).
 */

const { sunTimes } = require('./sun');

const RAD = Math.PI / 180;
const DAY = 86400000;

const norm = d => ((d % 360) + 360) % 360;

/**
 * Sun position (simplified solar position of the Astronomical Almanac).
 * @param {number} ms time (UTC ms)
 * @param {number} lat degrees north
 * @param {number} lon degrees east
 * @returns {{az: number, el: number}} azimuth from north clockwise (east 90, south 180, west 270) and elevation in degrees
 */
function sunPosition(ms, lat, lon) {
    const d = ms / DAY + 2440587.5 - 2451545.0;
    const g = norm(357.529 + 0.98560028 * d) * RAD;
    const q = norm(280.459 + 0.98564736 * d);
    const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
    const e = (23.439 - 0.00000036 * d) * RAD;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
    const dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = norm((18.697374558 + 24.06570982441908 * d) * 15);
    const h = (norm(gmst + lon - ra / RAD) * RAD);
    const phi = lat * RAD;
    const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h));
    // azimuth from south (west positive), + 180 = from north
    const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
    return { az: norm(az / RAD + 180), el: el / RAD };
}

/** moon phase 0..1 (0 = new moon, 0.5 = full moon), mean synodic month from a known new moon */
function moonPhase(ms) {
    const ref = Date.UTC(2000, 0, 6, 18, 14);
    const syn = 29.530588853 * DAY;
    return (((ms - ref) % syn) + syn) % syn / syn;
}

/**
 * The day of `now` for the page: sunrise / sunset, the path every `step` minutes from local midnight to midnight
 * ([time, azimuth, elevation], one decimal), the highest point and the moon's phase.
 */
function skyInfo(now, lat, lon, step = 10) {
    const start = new Date(now).setHours(0, 0, 0, 0);
    const end = new Date(start + 36 * 3600000).setHours(0, 0, 0, 0);
    const path = [];
    let top = null;
    for (let t = start; t <= end; t += step * 60000) {
        const p = sunPosition(t, lat, lon);
        path.push([t, Math.round(p.az * 10) / 10, Math.round(p.el * 10) / 10]);
        if (!top || p.el > top.el) {
            top = { t, el: Math.round(p.el * 10) / 10, az: Math.round(p.az * 10) / 10 };
        }
    }
    const { rise, set } = sunTimes(now, lat, lon);
    const d = new Date(start);
    const pad = n => String(n).padStart(2, '0');
    return {
        day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
        rise,
        set,
        top,
        path,
        moon: Math.round(moonPhase(now) * 1000) / 1000,
    };
}

module.exports = { sunPosition, moonPhase, skyInfo };
