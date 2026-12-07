'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { slug, unhex, coverKey, coverOf, inputOf, imageType, CoverImages, WiimCovers, wiimJson } = require('../lib/wiimcover');
const { cleanLayout, stateIds, tileWriteIds, coverIds } = require('../lib/layout');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const wait = ms => new Promise(r => setTimeout(r, ms));

test('wiimcover: cover address from getMetaInfo, hex and "un_known" handled', () => {
    assert.equal(coverOf({ metaData: { albumArtURI: 'https://resources.tidal.com/images/x/640x640.jpg' } }), 'https://resources.tidal.com/images/x/640x640.jpg');
    assert.equal(coverOf({ metaData: { albumArtURI: Buffer.from('http://cdn.example/a.png').toString('hex') } }), 'http://cdn.example/a.png');
    for (const none of ['un_known', 'unknow', '', null, 'file:///x.jpg', 'javascript:alert(1)']) {
        assert.equal(coverOf({ metaData: { albumArtURI: none } }), '', String(none));
    }
    assert.equal(coverOf(null), '');
    assert.equal(unhex('4f33'), 'O3');
    assert.equal(unhex('Ö3'), 'Ö3');
});

test('wiimcover: slug like sonos-radio, key of an address', () => {
    assert.equal(slug('Küche Nord'), 'kueche_nord');
    assert.equal(slug('WiiM Pro Plus'), 'wiim_pro_plus');
    assert.equal(coverKey('https://a/b.jpg'), coverKey('https://a/b.jpg'));
    assert.notEqual(coverKey('https://a/b.jpg'), coverKey('https://a/c.jpg'));
    assert.match(coverKey('x'), /^[0-9a-z]+$/);
});

test('wiimcover: picture type from the first bytes, no SVG', () => {
    assert.equal(imageType(JPEG), 'image/jpeg');
    assert.equal(imageType(PNG), 'image/png');
    assert.equal(imageType(Buffer.from('GIF89a......')), 'image/gif');
    assert.equal(imageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
    assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml'), '');
    assert.equal(imageType(Buffer.from('<html>'), 'text/html'), '');
});

test('wiimcover: https first, then http; the scheme that answered is kept', async () => {
    const asked = [];
    const get = async url => {
        asked.push(url);
        if (url.startsWith('https:')) {
            throw new Error('ECONNREFUSED');
        }
        return { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ metaData: { albumArtURI: 'http://x/a.jpg' } })) };
    };
    assert.deepEqual(await wiimJson('192.168.1.50', 'getMetaInfo', { get }), { metaData: { albumArtURI: 'http://x/a.jpg' } });
    await wiimJson('192.168.1.50', 'getMetaInfo', { get });
    assert.deepEqual(asked, ['https://192.168.1.50/httpapi.asp?command=getMetaInfo', 'http://192.168.1.50/httpapi.asp?command=getMetaInfo', 'http://192.168.1.50/httpapi.asp?command=getMetaInfo']);
});

test('wiimcover: pictures follow redirects, are kept, asked once for several devices', async () => {
    let loads = 0;
    const get = async url => {
        loads++;
        await wait(10);
        if (url === 'http://cdn/a.jpg') {
            return { status: 302, headers: { location: '/real/a.jpg' }, body: Buffer.alloc(0) };
        }
        if (url === 'http://cdn/real/a.jpg') {
            return { status: 200, headers: { 'content-type': 'binary/octet-stream' }, body: JPEG };
        }
        if (url === 'http://cdn/page.html') {
            return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<html>') };
        }
        return { status: 404, headers: {}, body: Buffer.alloc(0) };
    };
    const pics = new CoverImages({ get, keep: 2 });
    const [a, b] = await Promise.all([pics.image('http://cdn/a.jpg'), pics.image('http://cdn/a.jpg')]);
    assert.equal(a.type, 'image/jpeg');
    assert.equal(a, b);
    assert.equal(loads, 2, 'redirect + picture, once');
    await pics.image('http://cdn/a.jpg');
    assert.equal(loads, 2, 'from memory');
    await assert.rejects(pics.image('http://cdn/page.html'), /kein Bild/);
    await assert.rejects(pics.image('http://cdn/none.jpg'), /HTTP 404/);
});

test('wiimcover: cover data point follows playing, title changes and stop', async () => {
    const vals = { 'r.playing': false, 'r.title': 'A', cov: '' };
    const writes = [];
    let cover = 'https://img/1.jpg';
    let asks = 0;
    const w = new WiimCovers({
        write: async (id, url) => {
            writes.push(url);
            vals[id] = url;
        },
        value: id => vals[id],
        fetchNow: async () => {
            asks++;
            return cover;
        },
        delay: 10,
        again: 40,
        every: 100000,
    });
    w.update([{ cover: 'cov', host: 'h', playing: 'r.playing', watch: ['r.playing', 'r.title'] }]);
    await wait(20);
    assert.deepEqual(writes, [], 'not playing: nothing asked, nothing written');
    assert.equal(asks, 0);
    vals['r.playing'] = true;
    w.changed('r.playing');
    await wait(25);
    assert.deepEqual(writes, ['https://img/1.jpg']);
    cover = 'https://img/2.jpg';
    vals['r.title'] = 'B';
    w.changed('r.title');
    w.changed('other.state');
    await wait(70);
    assert.deepEqual(writes, ['https://img/1.jpg', 'https://img/2.jpg'], 'new cover once (second ask the same)');
    vals['r.playing'] = false;
    w.changed('r.playing');
    await wait(25);
    assert.deepEqual(writes, ['https://img/1.jpg', 'https://img/2.jpg', ''], 'stopped = no cover');
    w.stop();
});

test('wiimcover: WiiM not reachable keeps the picture', async () => {
    const vals = { p: true, cov: 'https://img/1.jpg' };
    const writes = [];
    const w = new WiimCovers({ write: async (id, url) => writes.push(url), value: id => vals[id], fetchNow: async () => Promise.reject(new Error('keine Antwort')), delay: 5, again: 5, every: 100000 });
    w.update([{ cover: 'cov', host: 'h', playing: 'p', watch: ['p'] }]);
    await wait(20);
    assert.deepEqual(writes, []);
    w.stop();
});

test('layout: radio cover data point kept read only for the tile and its rooms', () => {
    const l = cleanLayout({ pages: [{ id: 'a', name: 'A', tiles: [{ id: 'r', type: 'radio', station: 'sonos-radio.0.rooms.wz.station', cover: 'smartview.0.covers.sonos-radio_0_wz',
        rooms: [{ label: 'Bad', station: 'sonos-radio.0.rooms.bad.station', cover: 'smartview.0.covers.sonos-radio_0_bad' }] }] }] });
    const t = l.pages[0].tiles[0];
    assert.equal(t.cover, 'smartview.0.covers.sonos-radio_0_wz');
    assert.equal(t.rooms[0].cover, 'smartview.0.covers.sonos-radio_0_bad');
    const ids = stateIds(l);
    assert.ok(ids.read.includes('smartview.0.covers.sonos-radio_0_bad'));
    assert.ok(!ids.write.includes('smartview.0.covers.sonos-radio_0_bad'), 'cover stays read only');
    assert.ok(!tileWriteIds(t).includes('smartview.0.covers.sonos-radio_0_wz'));
    assert.deepEqual(coverIds(l).sort(), ['smartview.0.covers.sonos-radio_0_bad', 'smartview.0.covers.sonos-radio_0_wz']);
});

test('layout: own names of a radio tile are kept', () => {
    const l = cleanLayout({ pages: [{ id: 'a', name: 'A', tiles: [{ id: 'r', type: 'radio', station: 'sonos-radio.0.rooms.wz.station', presetNames: 'Liked Songs=Paul; Chill Mix=Abends' }] }] });
    assert.equal(l.pages[0].tiles[0].presetNames, 'Liked Songs=Paul; Chill Mix=Abends');
});

test('layout: radio tile can hide the station list', () => {
    const l = cleanLayout({ pages: [{ id: 'a', name: 'A', tiles: [{ id: 'r', type: 'radio', station: 'sonos-radio.0.rooms.wz.station', hideStations: 'on' }, { id: 's', type: 'radio', station: 'sonos-radio.0.rooms.wz.station' }] }] });
    assert.equal(l.pages[0].tiles[0].hideStations, true);
    assert.equal(l.pages[0].tiles[1].hideStations, undefined);
});

test('layout: blind tile with slat position (Lamellen) - kept, read and writable', () => {
    const K = 'openknx.0.Wohnhaus.';
    const l = cleanLayout({ pages: [{ id: 'a', name: 'A', tiles: [
        { id: 'b', type: 'blind', state: K + 'Pos', stop: K + 'Stop', status: K + 'PosStat', slat: K + 'Lam', slatStatus: K + 'LamStat', slatInvert: true },
        { id: 'c', type: 'blind', state: K + 'Fahren', slat: '   ', slatInvert: false },
    ] }] });
    const [b, c] = l.pages[0].tiles;
    assert.equal(b.slat, K + 'Lam');
    assert.equal(b.slatStatus, K + 'LamStat');
    assert.equal(b.slatInvert, true);
    assert.equal(c.slat, undefined);
    assert.notEqual(c.slatInvert, true);
    const ids = stateIds(l);
    assert.ok(ids.read.includes(K + 'Lam') && ids.read.includes(K + 'LamStat'));
    assert.ok(ids.write.includes(K + 'Lam') && !ids.write.includes(K + 'LamStat'));
    const w = tileWriteIds(b);
    assert.ok(w.includes(K + 'Lam'));
    assert.ok(!w.includes(K + 'LamStat'));
});

test('wiimcover: input of the WiiM from getPlayerStatus mode (HDMI = TV)', () => {
    assert.equal(inputOf({ status: 'play', mode: '49' }), 'TV');
    assert.equal(inputOf({ mode: 49 }), 'TV');
    assert.equal(inputOf({ mode: '43' }), 'Optisch');
    assert.equal(inputOf({ mode: '40' }), 'Line-In');
    assert.equal(inputOf({ mode: '41' }), 'Bluetooth');
    for (const net of ['0', '1', '2', '10', '31', '32', '99', '', undefined]) {
        assert.equal(inputOf({ mode: net }), '', String(net));
    }
    assert.equal(inputOf(null), '');
});

test('wiimcover: switching to the TV writes the input and drops the cover, back to radio the other way round', async () => {
    const vals = { p: true, cov: '', src: '' };
    let now = { source: '', cover: 'https://img/oe3.png' };
    const w = new WiimCovers({
        write: async (id, v) => {
            vals[id] = v;
        },
        value: id => vals[id],
        fetchNow: async () => now,
        delay: 5,
        again: 30,
        every: 100000,
    });
    w.update([{ cover: 'cov', source: 'src', host: 'h', playing: 'p', watch: ['t'] }]);
    await wait(15);
    assert.deepEqual([vals.src, vals.cov], ['', 'https://img/oe3.png']);
    now = { source: 'TV', cover: '' };
    w.changed('t');
    await wait(15);
    assert.deepEqual([vals.src, vals.cov], ['TV', '']);
    now = { source: '', cover: 'https://img/song.jpg' };
    w.changed('t');
    await wait(15);
    assert.deepEqual([vals.src, vals.cov], ['', 'https://img/song.jpg']);
    vals.p = false;
    now = { source: 'TV', cover: '' };
    w.changed('t');
    await wait(15);
    assert.deepEqual([vals.src, vals.cov], ['', ''], 'not playing: no input, no cover');
    w.stop();
});
