'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RobotSequences, reasonText } = require('../lib/robotseq');
const RobotLogic = require('../www/robotlogic');

const P = 'roborock.0.Devices.abc';
const TILE = {
    type: 'robot',
    label: 'Roborock',
    status: `${P}.deviceStatus.state`,
    runAt: '5;11;16;17;18;29',
    cleanMode: `${P}.commands.set_clean_motor_mode`,
    segStart: `${P}.commands.app_segment_clean`,
    busy: `${P}.deviceStatus.in_cleaning`,
    lastStart: `${P}.cleaningInfo.records.0.startTime`,
    lastFinish: `${P}.cleaningInfo.records.0.finish_reason`,
    fanStatus: `${P}.deviceStatus.fan_power`,
    waterStatus: `${P}.deviceStatus.water_box_mode`,
    mopStatus: `${P}.deviceStatus.mop_mode`,
    segRooms: [
        { label: 'Küche', state: `${P}.floors.0.3`, floor: '' },
        { label: 'Büro', state: `${P}.floors.0.6`, floor: '' },
        { label: 'Flur', state: `${P}.floors.0.9`, floor: '' },
    ],
};
const VAC = { fan_power: 102, mop_mode: 300, water_box_mode: 200 };
const MOP = { fan_power: 105, mop_mode: 301, water_box_mode: 202 };
const MIN = 40;

/** fake house: states, writes, robot status changes */
function house() {
    const states = new Map();
    const writes = [];
    const status = [];
    const put = (id, val, ago = 0) => states.set(id, { val, ts: Date.now() - ago });
    put(TILE.status, 8, 600000);
    put(TILE.busy, 0, 600000);
    put(TILE.lastStart, 1700000000, 600000);
    put(TILE.lastFinish, 56, 600000);
    put(TILE.fanStatus, 102, 600000);
    put(TILE.waterStatus, 202, 600000);
    put(TILE.mopStatus, 300, 600000);
    put(TILE.segRooms[0].state, false);
    put(TILE.segRooms[1].state, true);
    put(TILE.segRooms[2].state, true);
    const log = { info() {}, warn() {}, debug() {} };
    const seq = new RobotSequences(
        {
            get: id => states.get(id) || null,
            set: async (id, val) => {
                writes.push([id, val]);
                put(id, val);
            },
            working: t => RobotLogic.working(t, states.get(t.status) || null),
            log,
            changed: s => status.push(s),
        },
        { minute: MIN, gap: 0, settle: 0, tickMs: 10 },
    );
    return { seq, states, writes, status, put };
}

const until = async (fn, ms = 3000) => {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timeout');
        await new Promise(r => setTimeout(r, 5));
    }
};
const wait = ms => new Promise(r => setTimeout(r, ms));

/** the robot runs a cleaning and writes its report (start time now, finish reason) */
async function robotRuns(h, finish) {
    h.put(TILE.status, 18);
    h.put(TILE.busy, 3);
    h.seq.check();
    await until(() => Object.values(h.seq.status()).some(s => s.phase === 'running'));
    h.put(TILE.status, 8);
    h.put(TILE.busy, 0);
    // every report has its own start time (seconds)
    h.n = (h.n || 0) + 1;
    h.put(TILE.lastStart, Math.floor(Date.now() / 1000) + h.n);
    h.put(TILE.lastFinish, finish);
    h.seq.check();
}

test('robot order: vacuum only, then (after the report says finished) mop only, then the old mode', async () => {
    const h = house();
    const st = h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[0].state, TILE.segRooms[2].state], vac: { ...VAC, water_box_mode: 203 }, mop: { ...MOP, fan_power: 102 }, source: 'Paul' });
    assert.equal(st.step, 1);
    await until(() => h.writes.some(w => w[0] === TILE.segStart));
    assert.deepEqual(h.writes, [
        [TILE.cleanMode, JSON.stringify(VAC)], // water forced off
        [TILE.segRooms[0].state, true],
        [TILE.segRooms[1].state, false], // not chosen: off
        [TILE.segStart, true],
    ], 'Flur was on already: not written again');
    assert.equal(h.seq.status()['start/r'].text, 'Schritt 1 von 2: Saugen startet …');
    await robotRuns(h, 56);
    assert.equal(h.seq.status()['start/r'].phase, 'pause');
    // emptying the dust bin at the station: waits
    h.put(TILE.status, 22);
    await wait(MIN + 10);
    h.seq.check();
    assert.equal(h.seq.status()['start/r'].phase, 'pause');
    h.put(TILE.status, 8);
    h.writes.length = 0;
    h.seq.check();
    await until(() => h.writes.some(w => w[0] === TILE.segStart));
    assert.deepEqual(h.writes, [[TILE.cleanMode, JSON.stringify(MOP)], [TILE.segStart, true]], 'suction forced off, rooms still set');
    assert.equal(h.seq.status()['start/r'].step, 2);
    await robotRuns(h, 57);
    assert.equal(h.seq.status()['start/r'].phase, 'restore');
    h.writes.length = 0;
    await wait(MIN + 10);
    h.seq.check();
    await until(() => h.writes.length === 1);
    assert.deepEqual(h.writes, [[TILE.cleanMode, JSON.stringify({ fan_power: 102, mop_mode: 300, water_box_mode: 202 })]], 'mode as before');
    await until(() => h.seq.status()['start/r'].done);
    assert.deepEqual(h.seq.status()['start/r'], { done: true, ok: true, text: 'Saugen, dann Wischen fertig', at: h.seq.status()['start/r'].at });
    assert.equal(h.seq.timer, null, 'no timer left');
});

test('robot order: stopped by hand while vacuuming -> no mopping; an old report or a fresh one still being written is not taken', async () => {
    const h = house();
    h.seq.settle = 30;
    h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[1].state], vac: VAC, mop: MOP });
    await until(() => h.writes.some(w => w[0] === TILE.segStart));
    h.put(TILE.busy, 3);
    h.seq.check();
    await until(() => h.seq.status()['start/r'].phase === 'running');
    // back in the station, the report is the old one: still waiting
    h.put(TILE.busy, 0);
    h.seq.check();
    assert.equal(h.seq.status()['start/r'].phase, 'running');
    // new start time just written, the reason is still the previous report's (56): not yet
    h.put(TILE.lastStart, Math.floor(Date.now() / 1000));
    h.seq.check();
    assert.equal(h.seq.status()['start/r'].phase, 'running');
    h.put(TILE.lastFinish, 60);
    await wait(40);
    h.seq.check();
    const s = h.seq.status()['start/r'];
    assert.equal(s.phase, 'restore');
    assert.match(s.text, /von Hand abgebrochen.*Wischen wird nicht gestartet/);
    h.writes.length = 0;
    await wait(MIN + 10);
    h.seq.check();
    await until(() => h.seq.status()['start/r'].done);
    assert.deepEqual(h.writes.map(w => w[0]), [TILE.cleanMode], 'only the old mode, no second start');
    assert.equal(h.seq.status()['start/r'].ok, false);
});

test('robot order: refused while working / without rooms / twice; robot does not start; cancel lets the cleaning finish', async () => {
    const h = house();
    assert.throws(() => h.seq.start('start/r', TILE, { rooms: ['x.y'], vac: VAC, mop: MOP }), /Keine Räume/);
    assert.throws(() => h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[0].state], vac: { fan_power: 'x' }, mop: MOP }), /Unbekannte Einstellungen/);
    assert.throws(() => h.seq.start('start/r', { ...TILE, lastFinish: '' }, { rooms: [TILE.segRooms[0].state], vac: VAC, mop: MOP }), /Felder fehlen/);
    h.put(TILE.status, 18);
    assert.throws(() => h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[0].state], vac: VAC, mop: MOP }), /arbeitet gerade/);
    h.put(TILE.status, 8);

    // does not start within 3 "minutes"
    h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[0].state], vac: VAC, mop: MOP });
    assert.throws(() => h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[0].state], vac: VAC, mop: MOP }), /läuft schon/);
    await until(() => h.seq.status()['start/r'].phase === 'starting');
    await wait(3 * MIN + 20);
    h.seq.check();
    assert.match(h.seq.status()['start/r'].text, /nicht losgefahren/);
    await wait(MIN + 10);
    h.seq.check();
    await until(() => h.seq.status()['start/r'].done);

    // cancelled while vacuuming: the cleaning goes on, the old mode comes back when it is idle, no mopping
    h.seq.start('start/r', TILE, { rooms: [TILE.segRooms[0].state], vac: VAC, mop: MOP });
    await until(() => h.seq.status()['start/r'].phase === 'starting');
    h.put(TILE.busy, 3);
    h.seq.check();
    h.seq.cancel('start/r', 'Paul');
    assert.match(h.seq.status()['start/r'].text, /Abgebrochen – der laufende Durchgang läuft zu Ende/);
    h.writes.length = 0;
    await wait(MIN + 10);
    h.seq.check();
    assert.equal(h.writes.length, 0, 'nothing while it still cleans');
    h.put(TILE.busy, 0);
    h.seq.check();
    await wait(MIN + 10);
    h.seq.check();
    await until(() => h.seq.status()['start/r'].done);
    assert.deepEqual(h.writes.map(w => w[0]), [TILE.cleanMode]);
    assert.equal(h.seq.status()['start/r'].text, 'Abgebrochen', 'once the robot stands');
    assert.throws(() => h.seq.cancel('start/r'), /kein/);
    assert.ok(h.seq.watches(TILE.busy) === false, 'nothing watched any more');
});

test('robot order: reasons in words; Roborock template has the fields', () => {
    assert.equal(reasonText(56), 'fertig');
    assert.equal(reasonText(61), 'fertig, ein Bereich war nicht erreichbar');
    assert.equal(reasonText(60), 'von Hand abgebrochen');
    assert.equal(reasonText(999), 'Grund 999');
    const tpl = RobotLogic.template(`${P}.deviceStatus.state`);
    assert.equal(tpl.fields.busy, `${P}.deviceStatus.in_cleaning`);
    assert.equal(tpl.fields.lastStart, `${P}.cleaningInfo.records.0.startTime`);
    assert.equal(tpl.fields.lastFinish, `${P}.cleaningInfo.records.0.finish_reason`);
    const { cleanLayout, stateIds } = require('../lib/layout');
    const l = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: P }] }] });
    const ids = stateIds(l);
    assert.ok(ids.read.includes(`${P}.deviceStatus.in_cleaning`) && ids.read.includes(`${P}.cleaningInfo.records.0.finish_reason`));
    assert.ok(!ids.write.includes(`${P}.deviceStatus.in_cleaning`));
    assert.ok(RobotSequences.supports({ ...l.pages[0].tiles[0], segRooms: TILE.segRooms }));
});
