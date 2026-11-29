'use strict';

/*
 * Charts from the ioBroker history adapters (history, sql, influxdb - all answer sendTo 'getHistory' the same way):
 *   sendTo('<inst>', 'getHistory', {id, options: {start, end, aggregate, count, ignoreNull}}) -> {result: [{val, ts}], error}
 * A data point is recorded only when the adapter is switched on for it (object common.custom['<inst>'].enabled).
 * Numbers: aggregate 'average' in about `count` steps; true/false: every change ('none') plus the value before the start.
 */

const ADAPTERS = ['history', 'sql', 'influxdb'];
const INSTANCE = /^(history|sql|influxdb)\.\d+$/;

/** hours a chart may show (6 h … 1 year) */
const RANGES = [1, 3, 6, 12, 24, 48, 168, 720, 2160, 8760];

/** chosen instance, else the system's default history (system.config common.defaultHistory), else the first one */
function pickInstance(wanted, defaultHistory, instances) {
    if (INSTANCE.test(String(wanted || '')) && instances.includes(wanted)) {
        return wanted;
    }
    if (INSTANCE.test(String(defaultHistory || '')) && instances.includes(defaultHistory)) {
        return defaultHistory;
    }
    return instances[0] || '';
}

/** "true"/"on"/1 … -> 1, else 0; numbers as numbers; anything else null */
function toNumber(v, bool) {
    if (v === null || v === undefined || v === '') {
        return null;
    }
    if (bool) {
        if (typeof v === 'boolean') {
            return v ? 1 : 0;
        }
        const s = String(v).toLowerCase();
        return ['true', 'on', 'ein', '1'].includes(s) ? 1 : ['false', 'off', 'aus', '0'].includes(s) ? 0 : Number(v) ? 1 : 0;
    }
    const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
}

/** history result -> [[ts, value]] sorted, inside [from, to], without null values */
function points(result, bool, from, to) {
    const out = [];
    for (const r of Array.isArray(result) ? result : []) {
        const ts = Number(r && r.ts);
        const v = toNumber(r && r.val, bool);
        if (Number.isFinite(ts) && v !== null && ts >= from && ts <= to) {
            out.push([ts, bool ? v : Math.round(v * 1000) / 1000]);
        }
    }
    out.sort((a, b) => a[0] - b[0]);
    return out;
}

/** data points of a tile that a chart can show: [{label, state, unit, decimals}] */
function chartSeries(t) {
    if (!t) {
        return [];
    }
    if (t.type === 'chart') {
        return (t.rows || []).filter(r => r && r.state).slice(0, 8);
    }
    if (t.type === 'value' && t.state) {
        return [{ label: t.label || '', state: t.state, unit: t.unit || '', decimals: t.decimals }];
    }
    if (t.type === 'multi') {
        return (t.rows || []).filter(r => r && r.state).slice(0, 8);
    }
    return [];
}

module.exports = { ADAPTERS, INSTANCE, RANGES, pickInstance, toNumber, points, chartSeries };
