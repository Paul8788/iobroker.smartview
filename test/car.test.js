'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../www/carlogic');
const { install } = require('./fake-iobroker');

install();

test('car: data points found by name (VW EU Data Act, Tesla)', () => {
    const vw = 'vw-connect.0.WVWZZZE1ZPP000001.statuseudata.';
    const m = C.match([
        `${vw}battery_level_HV.value`,
        `${vw}battery_state_report.charge_power`,
        `${vw}charging_state_report.current_charge_state`,
        `${vw}mileage.value`,
        `${vw}locked`,
        `${vw}_dataset_created_on`,
        `${vw}trunk.locked`,
    ].sort((a, b) => a.length - b.length));
    assert.equal(m.soc, `${vw}battery_level_HV.value`);
    assert.equal(m.charging, `${vw}charging_state_report.current_charge_state`);
    assert.equal(m.locked, `${vw}locked`);
    assert.equal(m.mileage, `${vw}mileage.value`);
    const t = 'tesla-motors.0.5YJ3.';
    const mt = C.match([`${t}charge_state.battery_level`, `${t}charge_state.battery_range`, `${t}charge_state.charging_state`, `${t}drive_state.latitude`, `${t}drive_state.longitude`, `${t}vehicle_state.odometer`]);
    assert.equal(mt.soc, `${t}charge_state.battery_level`);
    assert.equal(mt.range, `${t}charge_state.battery_range`);
    assert.equal(mt.lat, `${t}drive_state.latitude`);
    assert.equal(C.prefixOf(`${vw}mileage.value`), 'vw-connect.0.WVWZZZE1ZPP000001');
    assert.equal(C.prefixOf('knx.0.x'), '');
});

test('car: charging texts', () => {
    assert.equal(C.chargeText({ val: 'CHARGE_STATE_CHARGING' }), 'Lädt');
    assert.equal(C.chargeText({ val: 'CHARGE_STATE_NOT_READY_FOR_CHARGING' }), 'Nicht bereit');
    assert.equal(C.chargeText({ val: 'CHARGE_STATE_READY_FOR_CHARGING' }), 'Bereit');
    assert.equal(C.chargeText({ val: 'Complete' }), 'Voll');
    assert.equal(C.plugged({ val: 'PLUG_CONNECTION_STATE_CONNECTED' }), true);
    assert.equal(C.plugged({ val: 'PLUG_CONNECTION_STATE_DISCONNECTED' }), false);
});

test('car: commands of the adapter are never readings (tesla remote.charge_port_door_open), plugged from the charge state', async () => {
    const t = 'tesla-motors.0.5YJY.';
    const ids = [`${t}remote.charge_port_door_open`, `${t}remote.charge_port_door_close`, `${t}charge_state.charge_port_door_open`,
        `${t}charge_state.charging_state`, `${t}charge_state.battery_level`].sort((a, b) => a.length - b.length);
    assert.equal(C.isCommand(`${t}remote.charge_port_door_open`), true);
    assert.equal(C.isCommand(`${t}charge_state.charge_port_door_open`), false);
    assert.equal(C.match(ids).plugged, `${t}charge_state.charge_port_door_open`);
    assert.equal(C.match(ids.filter(id => !/charge_state\.charge_port/.test(id))).plugged, undefined, 'no reading -> nothing');
    assert.equal(C.pluggedByCharge(C.chargeText({ val: 'Disconnected' })), false);
    assert.equal(C.pluggedByCharge(C.chargeText({ val: 'Stopped' })), true);
    assert.equal(C.pluggedByCharge(C.chargeText({ val: 'Charging' })), true);
    assert.equal(C.pluggedByCharge(C.chargeText({ val: 'Complete' })), true);
    assert.equal(C.pluggedByCharge(''), null);
    // a tile saved by an older version keeps nothing that is a command; own picks of this car stay
    const adapter = require('../main.js')({ config: {} });
    for (const id of ids) adapter.objects[id] = { type: 'state', common: {} };
    const tile = { carSrc: 'tesla-motors.0.5YJY', plugged: `${t}remote.charge_port_door_open`, soc: `${t}charge_state.battery_level` };
    await adapter.fillCar(tile);
    assert.equal(tile.plugged, `${t}charge_state.charge_port_door_open`);
    assert.equal(tile.charging, `${t}charge_state.charging_state`);
});

test('car: position can be switched off (not shown, not filled again); a tile can be on no page', async () => {
    const { cleanLayout } = require('../lib/layout');
    const t = 'tesla-motors.0.5YJY.';
    const l = cleanLayout({ pages: [{ id: 'p', name: 'P', tiles: [{ id: 'c', type: 'car', carSrc: 'tesla-motors.0.5YJY', noGps: true, device: 'none',
        soc: `${t}charge_state.battery_level`, lat: `${t}drive_state.latitude`, lon: `${t}drive_state.longitude` }] }] });
    const c = l.pages[0].tiles[0];
    assert.deepEqual([c.noGps, c.device, c.soc, c.lat, c.lon], [true, 'none', `${t}charge_state.battery_level`, undefined, undefined]);
    assert.equal(cleanLayout({ pages: [{ id: 'p', name: 'P', tiles: [{ id: 'c', type: 'car', device: 'nowhere' }] }] }).pages[0].tiles[0].device, 'all');
    const adapter = require('../main.js')({ config: {} });
    for (const id of [`${t}charge_state.battery_level`, `${t}drive_state.latitude`, `${t}drive_state.longitude`]) adapter.objects[id] = { type: 'state', common: {} };
    const tile = { carSrc: 'tesla-motors.0.5YJY', noGps: true, lat: `${t}drive_state.latitude` };
    await adapter.fillCar(tile);
    assert.deepEqual([tile.soc, tile.lat, tile.lon], [`${t}charge_state.battery_level`, undefined, undefined]);
});

test('car: Tesla range and mileage come in miles and are shown in km', () => {
    assert.equal(Math.round(C.km(64314.548609, 'tesla-motors.0.5YJY.vehicle_state.odometer', '')), 103504);
    assert.equal(Math.round(C.km(206.83, 'tesla-motors.0.5YJY.charge_state.battery_range')), 333);
    assert.equal(C.km(241, 'vw-connect.0.WVW.statuseudata.cruising_range_combined', 'km'), 241);
    assert.equal(C.km(241, 'tesla-motors.0.5YJY.charge_state.battery_range', 'km'), 241, 'a data point that says km stays');
    assert.equal(Math.round(C.km(100, 'bmw.0.X.range', 'mi')), 161);
    assert.equal(C.km(null, 'tesla-motors.0.5YJY.x'), null);
});

test('car widget: temperatures, awake / asleep, driving, lock + unlock buttons are found; own picture kept', async () => {
    const t = 'tesla-motors.0.5YJY.';
    const ids = ['state', 'climate_state.inside_temp', 'climate_state.outside_temp', 'climate_state.is_climate_on', 'drive_state.shift_state',
        'charge_state.minutes_to_full_charge', 'vehicle_state.locked', 'remote.door_lock', 'remote.door_unlock', 'remote.auto_conditioning_start', 'remote.flash_lights']
        .map(x => t + x).sort((a, b) => a.length - b.length);
    const m = C.match(ids);
    assert.deepEqual([m.inside, m.outside, m.carState, m.climateOn, m.drive, m.toFull, m.locked],
        ['climate_state.inside_temp', 'climate_state.outside_temp', 'state', 'climate_state.is_climate_on', 'drive_state.shift_state',
            'charge_state.minutes_to_full_charge', 'vehicle_state.locked'].map(x => t + x));
    assert.equal(m.lock, undefined, 'commands are no readings');
    assert.deepEqual(C.commands(ids), { lock: `${t}remote.door_lock`, unlock: `${t}remote.door_unlock`, climOn: `${t}remote.auto_conditioning_start` });
    assert.deepEqual(C.commands([`${t}remote.door_unlock`]), { unlock: `${t}remote.door_unlock` }, 'unlock is never taken for lock');
    assert.deepEqual([C.stateText('asleep'), C.stateText('online'), C.stateText('offline'), C.stateText(''), C.stateText(true)], ['schläft', 'wach', 'offline', '', 'wach']);
    assert.deepEqual([C.driving('D'), C.driving('R'), C.driving('P'), C.driving(''), C.driving(null)], [true, true, false, false, false]);
    assert.deepEqual([C.isLocked(true), C.isLocked(false), C.isLocked('LOCKED'), C.isLocked('UNLOCKED'), C.isLocked('')], [true, false, true, false, null]);

    const adapter = require('../main.js')({ config: {} });
    for (const id of ids) adapter.objects[id] = { type: 'state', common: {} };
    const tile = { carSrc: 'tesla-motors.0.5YJY' };
    await adapter.fillCar(tile);
    assert.equal(tile.lock, `${t}remote.door_lock`);
    assert.equal(tile.unlock, `${t}remote.door_unlock`);
    assert.equal(tile.inside, `${t}climate_state.inside_temp`);

    const { cleanLayout, stateIds } = require('../lib/layout');
    const l = cleanLayout({ pages: [{ id: 'p', name: 'P', tiles: [{ id: 'c', type: 'car', ...tile, carImg: 'tesla_widget-ab12.webp', carFlip: true, carNoAsk: true, sw: 2, sh: 2 }] }] });
    const c = l.pages[0].tiles[0];
    assert.deepEqual([c.carImg, c.carFlip, c.carNoAsk, c.lock, c.unlock], ['tesla_widget-ab12.webp', true, true, `${t}remote.door_lock`, `${t}remote.door_unlock`]);
    assert.equal(cleanLayout({ pages: [{ id: 'p', name: 'P', tiles: [{ id: 'c', type: 'car', carImg: '../users.json' }] }] }).pages[0].tiles[0].carImg, undefined, 'only a plain file name');
    const ws = new Set(stateIds(l).write);
    assert.ok(ws.has(`${t}remote.door_lock`) && ws.has(`${t}remote.door_unlock`), 'lock / unlock writable');
    assert.ok(!ws.has(`${t}vehicle_state.locked`) && !ws.has(`${t}climate_state.inside_temp`), 'readings stay read-only');
    assert.ok(!ws.has(`${t}remote.flash_lights`), 'other commands of the car are not writable');
});

test('car widget: front and rear flap - state and buttons found, open values, writable', async () => {
    const t = 'tesla-motors.0.5YJY.';
    const ids = ['vehicle_state.ft', 'vehicle_state.rt', 'remote.actuate_trunk-front', 'remote.actuate_trunk-rear', 'charge_state.charge_port_door_open']
        .map(x => t + x).sort((a, b) => a.length - b.length);
    const m = C.match(ids);
    assert.equal(m.frunkOpen, `${t}vehicle_state.ft`);
    assert.equal(m.trunkOpen, `${t}vehicle_state.rt`);
    assert.equal(m.frunk, undefined, 'buttons are no readings');
    assert.deepEqual(C.commands(ids), { frunk: `${t}remote.actuate_trunk-front`, trunk: `${t}remote.actuate_trunk-rear` });
    assert.deepEqual([0, 1, 2, '0', 'open', 'closed', true, false, null, ''].map(C.isOpen), [false, true, true, false, true, false, true, false, null, null]);
    const adapter = require('../main.js')({ config: {} });
    for (const id of ids) adapter.objects[id] = { type: 'state', common: {} };
    const tile = { carSrc: 'tesla-motors.0.5YJY' };
    await adapter.fillCar(tile);
    assert.deepEqual([tile.frunk, tile.trunk, tile.frunkOpen, tile.trunkOpen], [`${t}remote.actuate_trunk-front`, `${t}remote.actuate_trunk-rear`, `${t}vehicle_state.ft`, `${t}vehicle_state.rt`]);
    const { cleanLayout, stateIds } = require('../lib/layout');
    const ws = new Set(stateIds(cleanLayout({ pages: [{ id: 'p', name: 'P', tiles: [{ id: 'c', type: 'car', ...tile }] }] })).write);
    assert.ok(ws.has(tile.frunk) && ws.has(tile.trunk));
    assert.ok(!ws.has(tile.frunkOpen) && !ws.has(tile.trunkOpen) && !ws.has(`${t}remote.charge_port_door_open`));
});

test('car widget: climate on / off buttons found, isOn, writable; the climate reading stays read-only', async () => {
    const t = 'tesla-motors.0.5YJY.';
    const ids = ['climate_state.is_climate_on', 'remote.auto_conditioning_start', 'remote.auto_conditioning_stop', 'remote.set_temps-driver_temp']
        .map(x => t + x).sort((a, b) => a.length - b.length);
    assert.deepEqual(C.commands(ids), { climOn: `${t}remote.auto_conditioning_start`, climOff: `${t}remote.auto_conditioning_stop` });
    assert.equal(C.match(ids).climateOn, `${t}climate_state.is_climate_on`);
    assert.deepEqual([true, false, 0, 2, 'on', 'off', 'heating', 'invalid', '', null].map(C.isOn), [true, false, false, true, true, false, true, false, null, null]);
    const adapter = require('../main.js')({ config: {} });
    for (const id of ids) adapter.objects[id] = { type: 'state', common: {} };
    const tile = { carSrc: 'tesla-motors.0.5YJY' };
    await adapter.fillCar(tile);
    assert.deepEqual([tile.climOn, tile.climOff, tile.climate], [`${t}remote.auto_conditioning_start`, `${t}remote.auto_conditioning_stop`, undefined], 'the old toggle field stays empty');
    const { cleanLayout, stateIds } = require('../lib/layout');
    const ws = new Set(stateIds(cleanLayout({ pages: [{ id: 'p', name: 'P', tiles: [{ id: 'c', type: 'car', ...tile }] }] })).write);
    assert.ok(ws.has(tile.climOn) && ws.has(tile.climOff));
    assert.ok(!ws.has(`${t}climate_state.is_climate_on`) && !ws.has(`${t}remote.set_temps-driver_temp`));
});
