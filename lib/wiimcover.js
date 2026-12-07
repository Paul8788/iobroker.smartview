'use strict';

/*
 * Album covers of WiiM (LinkPlay) streamers for the radio tile. sonos-radio has no cover data point, so SmartView asks the
 * WiiM itself ("HTTP API for WiiM Products"):
 *   https://<host>/httpapi.asp?command=getMetaInfo -> {"metaData": {"album", "title", "artist", "albumArtURI", …}}
 *   https://<host>/httpapi.asp?command=getStatusEx -> {"DeviceName", …} (to find the room of a WiiM without a name in sonos-radio)
 * WiiM: HTTPS with an own certificate; older LinkPlay devices: http. Not every source has a cover (empty / "un_known").
 * The cover address goes into an own data point (smartview.N.covers.<room>); the app loads the picture through SmartView
 * (/api/cover) so it shows on the iPhone (HTTPS) too.
 *   https://<host>/httpapi.asp?command=getPlayerStatus -> {"status", "mode", …}: `mode` says where the sound comes from.
 * On an input (HDMI from the TV, optical, line-in, Bluetooth …) sonos-radio keeps reporting the last station / preset as
 * playing (the API does not tell it what plays) - so SmartView writes the input into smartview.N.sources.<room> and the
 * tile shows that instead (no cover then: getMetaInfo has nothing for an input).
 */

const http = require('node:http');
const https = require('node:https');

/** Object ID part from a name - the same as sonos-radio's lib/util.js slug() (room ids there are made with it). */
function slug(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

/** Short key of a cover address for the picture's URL (?v=) - the same function is in www/app.js (coverKey) */
function coverKey(url) {
    let h = 5381;
    const s = String(url || '');
    for (let i = 0; i < s.length; i++) {
        h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    }
    return h.toString(36);
}

/** LinkPlay sends some texts hex coded ("68747470…" = "http…"); plain text is returned as it is */
function unhex(s) {
    const t = String(s || '');
    if (t.length >= 2 && t.length % 2 === 0 && /^[0-9a-f]+$/i.test(t)) {
        try {
            return Buffer.from(t, 'hex').toString('utf8');
        } catch {
            return t;
        }
    }
    return t;
}

/** Cover address from a getMetaInfo answer; '' when there is none */
function coverOf(json) {
    const m = json && typeof json === 'object' ? json.metaData || json : null;
    const u = unhex(String((m && m.albumArtURI) || '').trim());
    return /^https?:\/\/\S+$/i.test(u) ? u : '';
}

/** GET with a time limit, own certificates accepted (WiiM); {status, headers, body} - body at most maxBytes */
function request(url, { timeout = 5000, maxBytes = 256 * 1024 } = {}) {
    return new Promise((resolve, reject) => {
        let u;
        try {
            u = new URL(url);
        } catch {
            return reject(new Error('ungültige Adresse'));
        }
        if (!/^https?:$/.test(u.protocol)) {
            return reject(new Error('nur http / https'));
        }
        const req = (u.protocol === 'https:' ? https : http).get(u, { rejectUnauthorized: false, timeout, headers: { 'User-Agent': 'ioBroker.smartview' } }, res => {
            const chunks = [];
            let size = 0;
            res.on('data', c => {
                size += c.length;
                if (size > maxBytes) {
                    req.destroy(new Error('zu groß'));
                } else {
                    chunks.push(c);
                }
            });
            res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('timeout', () => req.destroy(new Error('keine Antwort')));
        req.on('error', reject);
    });
}

/** Base addresses to try for a WiiM host: as given with http(s)://, else https first, then http */
function bases(host) {
    const h = String(host || '').trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(h) ? [h] : [`https://${h}`, `http://${h}`];
}

const schemes = new Map(); // host -> base that answered last

/** One command of the LinkPlay HTTP API as JSON */
async function wiimJson(host, command, { timeout = 4000, get = request } = {}) {
    const list = schemes.has(host) ? [schemes.get(host)] : bases(host);
    let last;
    for (const base of list) {
        try {
            const res = await get(`${base}/httpapi.asp?command=${command}`, { timeout });
            if (res.status !== 200) {
                throw new Error(`HTTP ${res.status}`);
            }
            schemes.set(host, base);
            return JSON.parse(res.body.toString('utf8'));
        } catch (err) {
            last = err;
        }
    }
    schemes.delete(host);
    throw last || new Error('keine Antwort');
}

/**
 * Inputs of a WiiM by getPlayerStatus `mode` (WiiM API doc: 40 AUX-In, 41 BT, 43 Optical-In; 45 / 47 / 49 / 51 as the
 * ioBroker wiim adapter maps them - 49 = HDMI checked on a real WiiM Amp: its wiim.0 mode said "HDMI" while TV played).
 * Streaming (AirPlay, DLNA, Spotify / TIDAL Connect, presets, radio) is not an input: sonos-radio's station / preset stays.
 */
const INPUTS = { 40: 'Line-In', 41: 'Bluetooth', 43: 'Optisch', 45: 'Koaxial', 47: 'Line-In 2', 49: 'TV', 51: 'PC (USB)' };

/** label of the input the WiiM plays from ('' = no input, i.e. network / streaming) */
function inputOf(status) {
    const mode = status && typeof status === 'object' ? String(status.mode == null ? '' : status.mode).trim() : '';
    return INPUTS[mode] || '';
}

/** Cover address of what the WiiM plays now ('' = none) */
async function wiimCover(host, opts) {
    return coverOf(await wiimJson(host, 'getMetaInfo', opts));
}

/** What the WiiM plays now: {source: input label or '', cover: cover address or ''} */
async function wiimNow(host, opts) {
    const source = inputOf(await wiimJson(host, 'getPlayerStatus', opts));
    return source ? { source, cover: '' } : { source: '', cover: await wiimCover(host, opts) };
}

/** Name of the WiiM as sonos-radio uses it when no name is set there */
async function wiimName(host, opts) {
    const j = await wiimJson(host, 'getStatusEx', opts);
    return String((j && (j.DeviceName || j.ssid)) || '').trim();
}

/** Kind of picture from its first bytes (covers are only shown as jpeg / png / gif / webp - no SVG) */
function imageType(buf, header = '') {
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'image/jpeg';
    }
    if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return 'image/png';
    }
    if (buf.length > 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) {
        return 'image/gif';
    }
    if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
        return 'image/webp';
    }
    const h = String(header || '').split(';')[0].trim().toLowerCase();
    return /^image\/(avif|heic|bmp)$/.test(h) ? h : '';
}

/**
 * Picture of a cover address (follows up to 3 redirects, max 5 MB) -> {type, body}. The last pictures are kept in memory,
 * several devices asking at the same time cause one download.
 */
class CoverImages {
    constructor({ get = request, keep = 24 } = {}) {
        this.get = get;
        this.keep = keep;
        this.cache = new Map(); // url -> {type, body}
        this.pending = new Map(); // url -> Promise
    }

    async image(url) {
        if (this.cache.has(url)) {
            const hit = this.cache.get(url);
            this.cache.delete(url);
            this.cache.set(url, hit);
            return hit;
        }
        if (!this.pending.has(url)) {
            this.pending.set(
                url,
                this._load(url).finally(() => this.pending.delete(url)),
            );
        }
        return this.pending.get(url);
    }

    async _load(url) {
        let target = url;
        for (let hop = 0; hop <= 3; hop++) {
            const res = await this.get(target, { timeout: 10000, maxBytes: 5e6 });
            if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
                target = new URL(res.headers.location, target).toString();
                continue;
            }
            if (res.status !== 200) {
                throw new Error(`HTTP ${res.status}`);
            }
            const type = imageType(res.body, res.headers['content-type']);
            if (!type) {
                throw new Error('kein Bild');
            }
            const img = { type, body: res.body };
            this.cache.set(url, img);
            while (this.cache.size > this.keep) {
                this.cache.delete(this.cache.keys().next().value);
            }
            return img;
        }
        throw new Error('zu viele Weiterleitungen');
    }
}

const truthy = v => v === true || v === 1 || v === 'true' || v === '1' || v === 'on';

/**
 * Keeps the cover (and input) data points of the radio rooms up to date: asks the WiiM shortly after its station, title,
 * preset or "playing" changed (and once more a few seconds later - the cover often comes after the title), and every
 * `every` ms while it plays. Stopped = no cover, no input.
 */
class WiimCovers {
    /**
     * @param {object} o
     * @param {(id: string, val: string) => Promise<void>} o.write  writes a cover / input data point (ack)
     * @param {(id: string) => any} o.value  current value of a data point
     * @param {(host: string) => Promise<{source: string, cover: string}|string>} [o.fetchNow]  (a string = cover only)
     */
    constructor({ write, value, log, fetchNow = host => wiimNow(host), delay = 1500, again = 5000, every = 15000 }) {
        this.write = write;
        this.value = value;
        this.log = log || { debug() {}, warn() {} };
        this.fetchNow = fetchNow;
        this.delay = delay;
        this.again = again;
        this.every = every;
        this.rooms = [];
        this.timer = null;
    }

    /** rooms [{cover (data point), source (data point, optional), host, playing (data point), watch [data points]}] */
    update(rooms) {
        this.stop();
        this.rooms = (rooms || []).filter(r => r && r.cover && r.host).map(r => ({ ...r, watch: new Set((r.watch || []).filter(Boolean)), timers: [], busy: false }));
        for (const r of this.rooms) {
            this._soon(r, 0);
        }
        if (this.rooms.length) {
            this.timer = setInterval(() => {
                for (const r of this.rooms) {
                    if (truthy(this.value(r.playing))) {
                        this.refresh(r).catch(() => {});
                    }
                }
            }, this.every);
        }
    }

    /** a data point changed: rooms watching it get their cover again shortly */
    changed(id) {
        for (const r of this.rooms) {
            if (r.watch.has(id)) {
                this._soon(r, this.delay, this.again);
            }
        }
    }

    _soon(r, ...waits) {
        for (const t of r.timers) {
            clearTimeout(t);
        }
        r.timers = waits.map(ms => setTimeout(() => this.refresh(r).catch(() => {}), ms));
    }

    async refresh(r) {
        if (r.busy) {
            return;
        }
        r.busy = true;
        try {
            let now = { source: '', cover: '' };
            if (truthy(this.value(r.playing))) {
                try {
                    const got = await this.fetchNow(r.host);
                    now = typeof got === 'string' ? { source: '', cover: got } : { source: (got && got.source) || '', cover: (got && got.cover) || '' };
                } catch (err) {
                    // not reachable: keep the picture (sonos-radio reports "not playing" if it is really gone)
                    this.log.debug(`Cover ${r.host}: ${err.message}`);
                    return;
                }
            }
            if (r.source && (this.value(r.source) || '') !== now.source) {
                await this.write(r.source, now.source);
            }
            if ((this.value(r.cover) || '') !== now.cover) {
                await this.write(r.cover, now.cover);
            }
        } finally {
            r.busy = false;
        }
    }

    stop() {
        clearInterval(this.timer);
        this.timer = null;
        for (const r of this.rooms) {
            for (const t of r.timers) {
                clearTimeout(t);
            }
        }
    }
}

module.exports = { slug, unhex, coverKey, coverOf, inputOf, INPUTS, imageType, wiimJson, wiimCover, wiimNow, wiimName, CoverImages, WiimCovers };
