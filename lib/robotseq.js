'use strict';

/*
 * Robot "Saugen, dann Wischen" as two room cleanings one after the other, carried out in the adapter (also with no page
 * open). Needed for Roborock: the robot has its own vacuum-then-mop switch (status seq_type), but ioBroker.roborock 0.8.0
 * only reads it - no command sets it, and set_clean_motor_mode ignores it (tried on the owner's Qrevo S Pro, 11.12.2026).
 *
 *   1. mode "vacuum only" (water off), room switches, start
 *   2. when the robot's own report of that cleaning (cleaningInfo.records.0) says it finished normally:
 *      mode "mop only" (suction off), the same rooms again, start
 *   3. the mode that was set before is restored once the robot is idle
 *
 * A first cleaning stopped by hand / for another reason ends the order: no mopping (the report's finish_reason).
 * Cancelling only ends the order: a cleaning that runs goes on (the robot has its own stop button).
 */

// finish_reason of the cleaning report (python-roborock RoborockFinishReason): finished, or done except an unreachable area
const FINISHED = new Set([52, 54, 55, 56, 57, 61, 62]);
const MANUAL = new Set([21, 29, 35, 36, 37, 43, 48, 49, 50, 60, 103]);
// roborock state codes while the robot is still busy at / on its way to the station after a cleaning
const DOCK_BUSY = new Set(['6', '15', '22', '23', '26']);

/** why a cleaning ended, in words (codes of python-roborock RoborockFinishReason) */
function reasonText(n) {
    if (FINISHED.has(n)) {
        return n === 61 || n === 62 ? 'fertig, ein Bereich war nicht erreichbar' : 'fertig';
    }
    if (MANUAL.has(n)) {
        return 'von Hand abgebrochen';
    }
    if ([24, 34, 51, 64, 101, 104, 105, 106, 107, 109, 110].includes(n)) {
        return 'unterbrochen';
    }
    if ([32, 33, 102].includes(n)) {
        return 'konnte nicht weiterreinigen';
    }
    if (n === 45 || n === 65) {
        return 'Position nicht gefunden';
    }
    if (n === 67) {
        return 'Fehler beim Waschen';
    }
    if (n === 68) {
        return 'Station nicht erreicht';
    }
    return `Grund ${n}`;
}

/** {fan_power, mop_mode, water_box_mode} with whole numbers, or null */
function motorMode(v) {
    if (!v || typeof v !== 'object') {
        return null;
    }
    const out = {};
    for (const k of ['fan_power', 'mop_mode', 'water_box_mode']) {
        const n = Number(v[k]);
        if (!Number.isInteger(n) || n < 1 || n > 999) {
            return null;
        }
        out[k] = n;
    }
    return out;
}

const truthy = v => v === true || v === 1 || v === 'true' || v === '1' || v === 'on';

class RobotSequences {
    /**
     * @param {object} io {get(id) -> {val, ts} | null, set(id, val) -> Promise, working(tile) -> boolean, log, changed(status)}
     * @param {object} [opt] {minute, gap, settle, tickMs} (tests shorten them)
     */
    constructor(io, opt = {}) {
        this.io = io;
        this.minute = opt.minute || 60000;
        this.gap = opt.gap !== undefined ? opt.gap : 1500;
        this.settle = opt.settle !== undefined ? opt.settle : 20000;
        this.tickMs = opt.tickMs || 15000;
        this.runs = new Map();
        this.results = new Map();
        this.timer = null;
    }

    /** the tile has everything the order needs (Roborock template since 0.102.0) */
    static supports(t) {
        return Boolean(t && t.type === 'robot' && t.cleanMode && t.segStart && t.busy && t.lastStart && t.lastFinish && (t.segRooms || []).length);
    }

    /**
     * Start the order. `rooms` = room switch ids of the tile, `vac` / `mop` = the two modes (levels from the page:
     * the owner's last suction / water), forced to water off / suction off.
     */
    start(key, t, { rooms, vac, mop, source } = {}) {
        if (!RobotSequences.supports(t)) {
            throw new Error('Dieser Roboter kann „Saugen, dann Wischen“ nicht (Felder fehlen – Kachel einmal speichern)');
        }
        if (this.runs.has(key)) {
            throw new Error('„Saugen, dann Wischen“ läuft schon');
        }
        const known = new Set(t.segRooms.map(r => r.state));
        const list = [...new Set(Array.isArray(rooms) ? rooms : [])].filter(id => known.has(id));
        if (!list.length) {
            throw new Error('Keine Räume gewählt');
        }
        const v = motorMode(vac);
        const m = motorMode(mop);
        if (!v || !m) {
            throw new Error('Unbekannte Einstellungen für Saugen / Wischen');
        }
        v.water_box_mode = 200;
        m.fan_power = 105;
        const tile = { status: t.status, runAt: t.runAt, texts: t.texts };
        const run = {
            key,
            label: t.label || 'Roboter',
            ids: { cleanMode: t.cleanMode, segStart: t.segStart, busy: t.busy, lastStart: t.lastStart, lastFinish: t.lastFinish, status: t.status },
            tile,
            all: t.segRooms.map(r => r.state),
            rooms: list,
            vac: v,
            mop: m,
            restore: null,
            step: 1,
            phase: 'send',
            at: Date.now(),
            idle: null,
            source: source || '',
        };
        if (this._active(run)) {
            throw new Error('Der Roboter arbeitet gerade');
        }
        // the mode set now comes back at the end
        const g = id => (id && this.io.get(id) ? this.io.get(id).val : undefined);
        run.restore = motorMode({ fan_power: g(t.fanStatus), mop_mode: g(t.mopStatus), water_box_mode: g(t.waterStatus) });
        this.results.delete(key);
        this.runs.set(key, run);
        this.io.log.info(`${run.label}: Saugen, dann Wischen – ${list.length} Raum/Räume${run.source ? ` (${run.source})` : ''}`);
        this._ensureTimer();
        this._changed();
        this._send(run);
        return this.status()[key];
    }

    /** end the order: no further cleaning; a running one goes on, the mode comes back when the robot is idle */
    cancel(key, source) {
        const run = this.runs.get(key);
        if (!run) {
            throw new Error('Es läuft kein „Saugen, dann Wischen“');
        }
        if (run.phase !== 'restore') {
            const going = this._active(run);
            this._end(run, false, `Abgebrochen${going ? ' – der laufende Durchgang läuft zu Ende' : ''}`, 'Abgebrochen');
            this.io.log.info(`${run.label}: Saugen, dann Wischen abgebrochen${source ? ` (${source})` : ''}`);
        }
        return this.status()[key];
    }

    /** data points that move an order on (subscribed by the layout anyway) */
    watches(id) {
        for (const run of this.runs.values()) {
            if (Object.values(run.ids).includes(id)) {
                return true;
            }
        }
        return false;
    }

    /** what the pages show: {key: {step, phase, text, rooms, since} | {done, ok, text, at}} */
    status() {
        const out = {};
        const now = Date.now();
        for (const [key, r] of this.results) {
            if (now - r.at < 15 * 60000) {
                out[key] = { done: true, ok: r.ok, text: r.text, at: r.at };
            } else {
                this.results.delete(key);
            }
        }
        for (const run of this.runs.values()) {
            out[run.key] = { step: run.step, phase: run.phase, text: this._text(run), rooms: run.rooms.length, since: run.at };
        }
        return out;
    }

    /** move every order on (state changes + timer) */
    check(now = Date.now()) {
        for (const run of [...this.runs.values()]) {
            if (run.sending) {
                continue;
            }
            const active = this._active(run);
            if (run.phase === 'starting') {
                if (active) {
                    this._phase(run, 'running', now);
                } else if (now - run.at > 3 * this.minute) {
                    this._end(run, false, run.step === 1 ? 'Der Roboter ist nicht losgefahren' : 'Der Roboter ist zum Wischen nicht losgefahren');
                }
            } else if (run.phase === 'running') {
                const rec = this._record(run, now);
                if (rec && !active) {
                    this._finished(run, rec.finish, now);
                } else if (!active) {
                    run.idle = run.idle || now;
                    // stopped without a report: do not go on blindly
                    if (now - run.idle > 10 * this.minute) {
                        this._end(run, run.step === 2, run.step === 1 ? 'Kein Reinigungsbericht vom Roboter – Wischen wird nicht gestartet' : 'Wischen beendet (ohne Reinigungsbericht)');
                    }
                } else {
                    run.idle = null;
                }
                if (run.phase === 'running' && now - run.at > 360 * this.minute) {
                    this._end(run, false, 'Keine Rückmeldung vom Roboter');
                }
            } else if (run.phase === 'pause') {
                // after vacuuming: back in the station and done with emptying the dust bin (at most 15 minutes)
                const st = this.io.get(run.ids.status);
                const dockBusy = st && DOCK_BUSY.has(String(st.val));
                if (!active && now - run.at >= this.minute && (!dockBusy || now - run.at > 15 * this.minute)) {
                    run.step = 2;
                    this._phase(run, 'send', now);
                    this._send(run);
                }
            } else if (run.phase === 'restore') {
                if (active) {
                    run.idle = null;
                } else {
                    run.idle = run.idle || now;
                    if (now - run.idle >= this.minute) {
                        this._restore(run);
                    }
                }
                if (this.runs.has(run.key) && now - run.at > 360 * this.minute) {
                    this._drop(run);
                }
            }
        }
    }

    /** adapter stops: timers off (orders are not kept over a restart) */
    stop() {
        clearInterval(this.timer);
        this.timer = null;
        for (const run of this.runs.values()) {
            this.io.log.warn(`${run.label}: Saugen, dann Wischen endet mit dem Neustart von SmartView (Schritt ${run.step})`);
        }
        this.runs.clear();
    }

    // ---- internals ----

    _text(run) {
        if (run.phase === 'restore') {
            return run.result ? run.result.text : 'Beendet';
        }
        if (run.phase === 'pause') {
            return 'Saugen fertig – Wischen startet gleich';
        }
        const what = run.step === 1 ? 'Saugen' : 'Wischen';
        return `Schritt ${run.step} von 2: ${what}${run.phase === 'running' ? '' : ' startet …'}`;
    }

    _active(run) {
        const b = this.io.get(run.ids.busy);
        const busy = b && b.val !== null && b.val !== undefined && Number(b.val) !== 0 && b.val !== false;
        return Boolean(busy || this.io.working(run.tile));
    }

    /** the robot's report of the cleaning started by this step (start time not before the command), else null */
    _record(run, now = Date.now()) {
        const s = this.io.get(run.ids.lastStart);
        const f = this.io.get(run.ids.lastFinish);
        let start = s ? Number(s.val) : NaN;
        if (!Number.isFinite(start) && s && typeof s.val === 'string') {
            start = Date.parse(s.val) / 1000;
        }
        // seconds (roborock startTime) or milliseconds; a new report (not the one there before the start) of this cleaning
        const ms = start > 1e12 ? start : start * 1000;
        if (!Number.isFinite(ms) || String(s.val) === String(run.prevStart) || ms < run.startedAt - 120000 || !f || f.val === null || f.val === undefined) {
            return null;
        }
        // ioBroker.roborock writes the new report's start time first and its details (finish_reason) a moment later, both
        // only when changed: until then records.0.finish_reason still holds the previous report's reason -> wait a little
        if (s.ts && now - s.ts < this.settle) {
            return null;
        }
        return { start: ms, finish: Number(f.val) };
    }

    _finished(run, finish, now) {
        const ok = FINISHED.has(finish);
        if (run.step === 1) {
            if (ok) {
                this.io.log.info(`${run.label}: Saugen ${reasonText(finish)} – Wischen folgt`);
                this._phase(run, 'pause', now);
            } else {
                this._end(run, false, `Saugen wurde nicht normal beendet (${reasonText(finish)}) – Wischen wird nicht gestartet`);
            }
            return;
        }
        this._end(run, ok, ok ? `Saugen, dann Wischen fertig${finish === 61 || finish === 62 ? ' (ein Bereich war nicht erreichbar)' : ''}` : `Wischen wurde nicht normal beendet (${reasonText(finish)})`);
    }

    _phase(run, phase, now = Date.now()) {
        run.phase = phase;
        run.at = now;
        run.idle = null;
        this._changed();
    }

    /** `final` = text once the order is gone (shown 15 minutes), default `text` */
    _end(run, ok, text, final) {
        run.result = { ok, text, final, at: Date.now() };
        this.io.log[ok ? 'info' : 'warn'](`${run.label}: ${text}`);
        this._phase(run, 'restore');
    }

    async _restore(run) {
        if (run.sending) {
            return;
        }
        run.sending = true;
        try {
            if (run.restore) {
                await this.io.set(run.ids.cleanMode, JSON.stringify(run.restore));
                this.io.log.info(`${run.label}: Modus wieder wie vorher (${JSON.stringify(run.restore)})`);
            }
        } catch (err) {
            this.io.log.warn(`${run.label}: Modus zurückstellen: ${err.message}`);
        }
        run.sending = false;
        this._drop(run);
    }

    _drop(run) {
        this.runs.delete(run.key);
        const r = run.result || { ok: false, text: 'Beendet' };
        this.results.set(run.key, { ok: r.ok, text: r.final || r.text, at: Date.now() });
        if (!this.runs.size) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this._changed();
    }

    /** mode, room switches (chosen on, the others off), start - one after the other */
    async _send(run) {
        run.sending = true;
        const wait = ms => new Promise(r => setTimeout(r, ms));
        try {
            const mode = run.step === 1 ? run.vac : run.mop;
            await this.io.set(run.ids.cleanMode, JSON.stringify(mode));
            await wait(this.gap);
            for (const id of run.all) {
                const want = run.rooms.includes(id);
                const cur = this.io.get(id);
                if (!cur || truthy(cur.val) !== want) {
                    await this.io.set(id, want);
                }
            }
            await wait(this.gap);
            const prev = this.io.get(run.ids.lastStart);
            run.prevStart = prev ? prev.val : null;
            run.startedAt = Date.now();
            await this.io.set(run.ids.segStart, true);
            this.io.log.info(`${run.label}: Schritt ${run.step} von 2 (${run.step === 1 ? 'Saugen' : 'Wischen'}) gestartet`);
            run.sending = false;
            this._phase(run, 'starting');
        } catch (err) {
            run.sending = false;
            this._end(run, false, `${run.step === 1 ? 'Saugen' : 'Wischen'} ließ sich nicht starten: ${err.message}`);
        }
    }

    _ensureTimer() {
        if (!this.timer) {
            this.timer = setInterval(() => this.check(), this.tickMs);
            if (this.timer.unref) {
                this.timer.unref();
            }
        }
    }

    _changed() {
        if (this.io.changed) {
            this.io.changed(this.status());
        }
    }
}

module.exports = { RobotSequences, reasonText, FINISHED };
