'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../www/robotlogic');
const { cleanLayout, stateIds } = require('../lib/layout');
const RobotMap = require('../lib/robotmap');

test('robot: templates fill the data points of dreame / husqvarna devices, own fields stay', () => {
    const l = cleanLayout({ pages: [{ id: 'g', name: 'Garten', tiles: [
        { id: 'm', type: 'robot', robotSrc: 'husqvarna-automower.0.abc-1.capabilities.position' },
        { id: 'v', type: 'robot', robotSrc: 'dreame.0.123.status.state', start: 'javascript.0.meinStart', mapMode: 'none', mapUrl: 'web:/dreame/?did=123' },
        { id: 'x', type: 'robot', status: 'roborock.0.s.state', mapUrl: 'javascript:alert(1)' },
    ] }] });
    const [m, v, x] = l.pages[0].tiles;
    assert.equal(m.status, 'husqvarna-automower.0.abc-1.mower.activity');
    assert.equal(m.areaStart, 'husqvarna-automower.0.abc-1.ACTIONS.startInWorkArea.STARTINWORKAREA');
    assert.equal(m.robotKind, 'mower');
    assert.equal(m.mapMode, 'gps');
    assert.equal(v.start, 'javascript.0.meinStart', 'own data point kept');
    assert.equal(v.home, 'dreame.0.123.remote.return-to-dock');
    assert.equal(v.mapMode, 'none', 'own choice kept');
    assert.equal(v.mapUrl, 'web:/dreame/?did=123');
    assert.equal(x.mapUrl, '', 'only http(s) / web: addresses');
    const old = cleanLayout({ pages: [{ id: 'g', name: 'G', tiles: [{ id: 'v', type: 'robot', robotSrc: 'dreame.0.123', mapMode: 'none' }] }] }).pages[0].tiles[0];
    assert.equal(old.mapMode, 'url', '"keine" saved by 0.52.0 without an address becomes the Dreame map');
    assert.equal(x.robotKind, undefined, 'not set = vacuum');
    const { write } = stateIds(l);
    assert.ok(write.includes('husqvarna-automower.0.abc-1.ACTIONS.PAUSE'));
    assert.ok(!write.includes('husqvarna-automower.0.abc-1.positions.latitude'));
    assert.equal(m.confirm, 'husqvarna-automower.0.abc-1.ACTIONS.CONFIRMERROR');
    const z = cleanLayout({ pages: [{ id: 'g', name: 'G', tiles: [{ id: 'm', type: 'robot', robotSrc: 'husqvarna-automower.0.abc-1', zones: [{ label: 'Beet', state: 'husqvarna-automower.0.abc-1.stayOutZones.z1.enable' }, { label: 'leer' }] }] }] });
    assert.equal(z.pages[0].tiles[0].zones.length, 1);
    assert.ok(stateIds(z).write.includes('husqvarna-automower.0.abc-1.stayOutZones.z1.enable'), 'zone switch writable');
});

test('robot: status texts, working, errors', () => {
    const t = { texts: R.MOWER_TEXTS, runAt: 'MOWING;LEAVING' };
    assert.equal(R.statusText(t, { val: 'PARKED_IN_CS' }), 'Geparkt');
    assert.equal(R.statusText({}, { val: 2, states: { 2: 'Standby' } }), 'Standby');
    assert.equal(R.working(t, { val: 'MOWING' }), true);
    assert.equal(R.working({ runAt: '1;5' }, { val: 15 }), false, 'numbers exact');
    assert.equal(R.working({ runAt: '1;5' }, { val: 5 }), true);
    assert.equal(R.hasError({ val: 0 }), false);
    assert.equal(R.hasError({ val: 'NO_ERROR' }), false);
    assert.equal(R.hasError({ val: 9 }), true);
});

test('robot: GPS on a calibrated picture, track', () => {
    // north up: latitude falls downwards, longitude grows to the right
    const cal = R.parseCal('10,90=46.5000,14.3000;90,10=46.5010,14.3020');
    const p = R.toXY(cal, 46.5005, 14.301);
    assert.ok(Math.abs(p.x - 50) < 1e-6 && Math.abs(p.y - 50) < 1e-6, JSON.stringify(p));
    assert.equal(R.parseCal('10,10=46.5,14.3;20,20=46.5,14.4'), null, 'same latitude cannot be calibrated');
    assert.deepEqual(R.parseTrack('[{"latitude":46.5,"longitude":14.3},{"latitude":"x"}]'), [{ lat: 46.5, lon: 14.3 }]);
    assert.deepEqual(R.parseTrack('kaputt'), []);
});

test('iRobot (roomba adapter): template from any data point of the instance, fills the tile', () => {
    const tpl = R.template('roomba.0.states.battery');
    assert.equal(tpl.prefix, 'roomba.0');
    assert.equal(tpl.fields.home, 'roomba.0.commands.dock');
    assert.equal(tpl.fields.mapImage, 'roomba.0.missions.current.mapImage');
    assert.equal(R.template('roomba.1').prefix, 'roomba.1');
    const l = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: 'roomba.0' }] }] });
    const t = l.pages[0].tiles[0];
    assert.equal(t.status, 'roomba.0.states.status');
    assert.equal(t.mapMode, 'image');
    assert.equal(R.statusText(t, { val: 'run' }), 'Saugt');
    assert.ok(R.working(t, { val: 'run' }));
    assert.ok(!R.working(t, { val: 'charge' }));
    assert.ok(R.hasError({ val: true }) && !R.hasError({ val: false }));
});

test('Roborock (roborock adapter): template per robot under Devices.<duid>, fills the tile', () => {
    const p = 'roborock.0.Devices.abc123XYZ';
    const tpl = R.template(`${p}.deviceStatus.battery`);
    assert.equal(tpl.prefix, p);
    assert.equal(tpl.adapter, 'roborock');
    assert.deepEqual([tpl.fields.start, tpl.fields.pause, tpl.fields.home, tpl.fields.stop], [`${p}.commands.app_start`, `${p}.commands.app_pause`, `${p}.commands.app_charge`, `${p}.commands.app_stop`]);
    assert.equal(R.template(p).prefix, p, 'the device folder itself');
    const t = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p }] }] }).pages[0].tiles[0];
    assert.deepEqual([t.status, t.battery, t.error, t.connected, t.mapImage, t.mapMode], [`${p}.deviceStatus.state`, `${p}.deviceStatus.battery`, `${p}.deviceStatus.error_code`, `${p}.deviceInfo.online`, `${p}.map.mapBase64`, 'rooms']);
    const info = { val: 18, states: { 18: 'Room Clean' } };
    assert.equal(R.statusText(t, info), 'Raumreinigung');
    assert.ok(R.working(t, info) && R.working(t, { val: 5 }));
    assert.ok(!R.working(t, { val: 8 }) && !R.working(t, { val: 10 }), 'charging / paused');
    assert.ok(!R.hasError({ val: 0 }) && R.hasError({ val: 3 }));
    assert.equal(t.segStart, `${p}.commands.app_segment_clean`);
    const rooms = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p, segRooms: [{ label: 'Küche', state: `${p}.floors.0.16`, floor: '' }, { label: 'x' }] }] }] });
    const rt = rooms.pages[0].tiles[0];
    assert.deepEqual(rt.segRooms, [{ label: 'Küche', state: `${p}.floors.0.16`, floor: '' }]);
    const ids = stateIds(rooms);
    assert.ok(ids.write.includes(`${p}.floors.0.16`) && ids.write.includes(`${p}.commands.app_segment_clean`), 'room switches and the start are writable');
});

test('Roborock settings + maintenance (0.94.0): filled from the template, writable unless noSettings, a hand-picked field stays', () => {
    const p = 'roborock.0.Devices.abc123XYZ';
    const t = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p, wearFilter: 'javascript.0.meinFilter' }] }] }).pages[0].tiles[0];
    assert.deepEqual([t.fan, t.fanStatus, t.water, t.waterStatus, t.mop, t.mopStatus, t.passes, t.passesStatus],
        [`${p}.commands.set_custom_mode`, `${p}.deviceStatus.fan_power`, `${p}.commands.set_water_box_custom_mode`, `${p}.deviceStatus.water_box_mode`,
            `${p}.commands.set_mop_mode`, `${p}.deviceStatus.mop_mode`, `${p}.commands.set_clean_repeat_times`, `${p}.deviceStatus.repeat`]);
    assert.deepEqual([t.wearMain, t.wearSide, t.wearFilter, t.dockDust, t.dockClean, t.dockDirty],
        [`${p}.consumables.main_brush_life`, `${p}.consumables.side_brush_life`, 'javascript.0.meinFilter', `${p}.dockingStationStatus.dustBagStatus`,
            `${p}.dockingStationStatus.clearWaterBoxStatus`, `${p}.dockingStationStatus.dirtyWaterBoxStatus`]);
    assert.equal(t.cleanMode, `${p}.commands.set_clean_motor_mode`, 'mode Saugen / Wischen (0.95.0)');
    const lbl = (v) => cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p, startLabel: v }] }] }).pages[0].tiles[0].startLabel;
    assert.equal(lbl('  Daily Clean '), 'Daily Clean', 'own start button text (0.101.1), trimmed');
    assert.equal(lbl(''), undefined, 'empty = default text');
    assert.equal(lbl('x'.repeat(60)).length, 40);
    const img = (v) => cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p, robImg: v }] }] }).pages[0].tiles[0].robImg;
    assert.equal(img('roborock-station-ab12.png'), 'roborock-station-ab12.png', 'own picture of the robot (0.106.0)');
    assert.equal(img('../users.json'), undefined, 'only a plain file name');
    assert.equal(img('.hidden.png'), undefined);
    const sets = [`${p}.commands.set_custom_mode`, `${p}.commands.set_water_box_custom_mode`, `${p}.commands.set_mop_mode`, `${p}.commands.set_clean_repeat_times`,
        `${p}.commands.set_clean_motor_mode`];
    const on = stateIds(cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p }] }] }));
    assert.ok(sets.every(id => on.write.includes(id)), 'settings writable');
    assert.ok(on.read.includes(`${p}.dockingStationStatus.dirtyWaterBoxStatus`) && !on.write.includes(`${p}.consumables.main_brush_life`));
    const offL = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: p, noSettings: true, noMaint: 1 }] }] });
    const off = stateIds(offL);
    assert.ok(sets.every(id => !off.write.includes(id)), 'noSettings: not writable from the page');
    assert.ok(off.write.includes(`${p}.commands.app_start`), 'the buttons stay');
    assert.equal(offL.pages[0].tiles[0].noSettings, true);
    assert.equal(offL.pages[0].tiles[0].noMaint, true);
    assert.ok(!require('../lib/layout').tileWriteIds(offL.pages[0].tiles[0]).includes(`${p}.commands.set_custom_mode`));
});

/** roborock map.mapData like the adapter's parser: pixel i = x + y * width, y counted from the bottom, room id << 21 */
function fakeMapData() {
    const W = 8, H = 6;
    const floor = [], obstacle = [], segments = [];
    // drawn (top row first):     row 0: wall across x 0..7
    // rows 1-4: x 0 wall, x 1-3 room 3, x 4 wall, x 5-6 room 5, x 7 wall; row 5: nothing
    for (let r = 0; r < H; r++) {
        for (let x = 0; x < W; x++) {
            const i = x + (H - 1 - r) * W;
            if (r === 0 || (r <= 4 && (x === 0 || x === 4 || x === 7))) obstacle.push(i);
            else if (r <= 4 && x >= 1 && x <= 3) { floor.push(i); segments.push(i | (3 << 21)); }
            else if (r <= 4 && x >= 5 && x <= 6) { floor.push(i); segments.push(i | (5 << 21)); }
        }
    }
    // dock at pixel x 5, y (from the bottom) 2 -> drawn row 3; left 100 / top 200 -> mm (100 + 5) * 50, (200 + 2) * 50
    return { IMAGE: { position: { top: 200, left: 100 }, dimensions: { width: W, height: H }, pixels: { floor, obstacle, segments }, segments: { count: 2, list: [] } },
        CHARGER_LOCATION: { position: [5250, 10100] }, ROBOT_POSITION: { position: { x: 5150, y: 10200 }, angle: 0 } };
}

test('robot room map: roborock map data -> cells (flipped like the adapter picture), rooms with a label point, dock', () => {
    const m = RobotMap.fromRoborock(JSON.stringify(fakeMapData()), 1);
    assert.deepEqual([m.w, m.h], [8, 5], 'cropped to what is drawn (row 5 is empty)');
    assert.equal(m.step, 1);
    assert.deepEqual(m.rows[0], [1, 8], 'wall row on top');
    assert.deepEqual(m.rows[2], [1, 1, 13, 3, 1, 1, 15, 2, 1, 1]);
    assert.deepEqual(m.rooms.map(r => [r.id, r.n]), [[3, 12], [5, 8]]);
    const r3 = m.rooms[0];
    assert.ok(r3.x > 1 && r3.x < 4 && r3.y > 1 && r3.y < 5, 'label inside room 3');
    assert.deepEqual(m.dock, { x: 5, y: 3 });
    assert.deepEqual(m.robot, { x: 3, y: 1 }, '{x, y} position too');
    const m2 = RobotMap.fromRoborock(fakeMapData(), 2);
    assert.deepEqual([m2.w, m2.h], [4, 3]);
    assert.deepEqual(m2.rows[0], [1, 4], 'a wall wins inside a 2 x 2 cell');
    assert.equal(RobotMap.fromRoborock({}), null);
    assert.equal(RobotMap.fromRoborock({ IMAGE: { dimensions: { width: 2, height: 2 }, pixels: { floor: [], obstacle: [], segments: [] } } }), null, 'nothing drawn');
});

test('robot room map: areas erased in the app (ERAZER_ZONE) are left out', () => {
    // pixel centres: x (x + 100.5) * 50 = 5025 .. 5375, y (y + 200.5) * 50; the zone covers y >= 4 = drawn rows 0 and 1
    const data = { ...fakeMapData(), ERAZER_ZONE: [[0, 5000, 10400, 5400, 10400, 5400, 10200, 5000, 10200]] };
    const m = RobotMap.fromRoborock(data, 1);
    assert.deepEqual([m.w, m.h], [8, 3], 'the top wall row and the first room row are gone, the map is cropped');
    assert.deepEqual(m.rows[0], [1, 1, 13, 3, 1, 1, 15, 2, 1, 1]);
    assert.deepEqual(m.rooms.map(r => [r.id, r.n]), [[3, 9], [5, 6]], 'room sizes without the erased pixels');
    assert.deepEqual(m.dock, { x: 5, y: 1 }, 'dock moves with the crop');
    const eight = RobotMap.fromRoborock({ ...fakeMapData(), ERAZER_ZONE: [[5000, 10400, 5400, 10400, 5400, 10200, 5000, 10200]] }, 1);
    assert.deepEqual([eight.w, eight.h], [8, 3], 'also without the type number');
    const none = RobotMap.fromRoborock({ ...fakeMapData(), ERAZER_ZONE: [[0, 'x'], []] }, 1);
    assert.deepEqual([none.w, none.h], [8, 5], 'broken entries are ignored');
});

test('robot rooms: hidden by number or name', () => {
    const P = 'roborock.0.Devices.x.floors.0.';
    const rooms = [{ label: 'Bad', state: P + '1' }, { label: 'Raum 4', state: P + '4' }, { label: 'Küche', state: P + '3' }, { label: 'Gang', state: 'dreame.0.a.remote.custom-room-cleaning.map-1.room-12' }];
    assert.deepEqual(RobotMap.hideRooms(rooms, '4').map(r => r.label), ['Bad', 'Küche', 'Gang']);
    assert.deepEqual(RobotMap.hideRooms(rooms, ' küche ; 12').map(r => r.label), ['Bad', 'Raum 4']);
    assert.equal(RobotMap.hideRooms(rooms, ''), rooms);
    assert.equal(RobotMap.roomId(P + '9'), 9);
    const t = cleanLayout({ pages: [{ id: 'p', tiles: [{ id: 'r', type: 'robot', robotSrc: 'roborock.0.Devices.x', segHide: ' 4 ', mapMode: 'rooms' }] }] }).pages[0].tiles[0];
    assert.deepEqual([t.segHide, t.mapMode], ['4', 'rooms']);
});

test('robot room map: names of rooms side by side on one line when the room has space there', () => {
    // A (id 2): narrow on top, wide below -> its best spot is low; B (id 6): wide on top, narrow below -> high
    const W = 44, H = 22;
    const floor = [], segments = [];
    const room = (x, r) => {
        if (r >= 1 && r <= 20) {
            if (x >= 1 && x <= (r <= 8 ? 4 : 10)) return 2;
            if (x >= 12 && x <= (r <= 12 ? 42 : 21)) return 6;
        }
        return 0;
    };
    for (let r = 0; r < H; r++) {
        for (let x = 0; x < W; x++) {
            const id = room(x, r);
            if (id) {
                const i = x + (H - 1 - r) * W;
                floor.push(i);
                segments.push(i | (id << 21));
            }
        }
    }
    const data = { IMAGE: { position: { top: 0, left: 0 }, dimensions: { width: W, height: H }, pixels: { floor, obstacle: [], segments } } };
    const m = RobotMap.fromRoborock(data, 1);
    const [a, b] = m.rooms;
    assert.deepEqual([a.id, b.id], [2, 6]);
    assert.equal(a.y, b.y, 'both names on one line');
    assert.ok(b.x > 12 && b.x < 22, 'B\'s name moved into its lower, narrow part');
});
