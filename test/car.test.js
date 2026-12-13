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
