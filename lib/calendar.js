'use strict';

/*
 * Family calendars for the overview tile: iCal / ICS links (Google "Privatadresse im iCal-Format", iCloud "Öffentlicher
 * Kalender", Outlook "ICS-Link", any other .ics). Parsed with ical.js (Mozilla, RFC 5545): repeating events with
 * exceptions and moved single dates, all-day and multi-day events, time zones from the file's VTIMEZONE (also Outlook's
 * Windows names), IANA names without VTIMEZONE via Intl, cancelled events left out.
 *
 * parse(text, from, to) -> occurrences overlapping [from, to) (ms), sorted:
 *   timed:   {t: title, l: location, u: uid, s: start ms, e: end ms}
 *   all-day: {t, l, u, a: true, d: first day 'YYYY-MM-DD', de: last day (inclusive)}
 */
const ICAL = require('ical.js');

const pad = n => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' of an ICAL.Time (its own wall clock date) */
function dateKey(time) {
    return `${time.year}-${pad(time.month)}-${pad(time.day)}`;
}

/** 'YYYY-MM-DD' of a JS date in local time */
function localKey(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function keyAddDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    return localKey(new Date(y, m - 1, d + n));
}

const formatters = new Map();
/** Intl formatter of an IANA time zone, null if the zone is unknown */
function zoneFormat(tz) {
    if (!formatters.has(tz)) {
        let f = null;
        try {
            f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        } catch {
            // not an IANA name (e.g. a Windows name without VTIMEZONE in the file)
        }
        formatters.set(tz, f);
    }
    return formatters.get(tz);
}

/** wall clock time in an IANA zone -> ms (two rounds settle the offset also around the DST change) */
function zonedMs(time, f) {
    const wall = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
    let ms = wall;
    for (let i = 0; i < 2; i++) {
        const p = {};
        for (const x of f.formatToParts(new Date(ms))) {
            p[x.type] = x.value;
        }
        const shown = Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
        ms = wall - (shown - Math.floor(ms / 1000) * 1000);
    }
    return ms;
}

/** ms of a date-time: with its zone; a TZID ical.js did not know (no VTIMEZONE) by Intl; floating = local time */
function toMs(time, tzid) {
    if (time.zone === ICAL.Timezone.localTimezone && tzid) {
        const f = zoneFormat(tzid);
        if (f) {
            return zonedMs(time, f);
        }
    }
    return time.toJSDate().getTime();
}

function text(v, max) {
    return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cancelled(item) {
    return String(item.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED';
}

function tzidOf(item, prop) {
    const p = item.component.getFirstProperty(prop) || item.component.getFirstProperty('dtstart');
    return p ? p.getParameter('tzid') || '' : '';
}

/** one occurrence -> entry, or null when it does not touch [from, to) */
function entry(item, start, end, from, to) {
    const base = { t: text(item.summary, 200) || '(ohne Titel)', u: text(item.uid, 300) };
    const loc = text(item.location, 200);
    if (loc) {
        base.l = loc;
    }
    if (start.isDate) {
        const d = dateKey(start);
        // DTEND of an all-day event is the day after; missing / same day = one day
        const de = end && end.compare(start) > 0 ? keyAddDays(dateKey(end), -1) : d;
        if (de < localKey(new Date(from)) || d >= localKey(new Date(to))) {
            return null;
        }
        return { ...base, a: true, d, de };
    }
    const s = toMs(start, tzidOf(item, 'dtstart'));
    let e = end ? toMs(end, tzidOf(item, 'dtend')) : s;
    if (!(e >= s)) {
        e = s;
    }
    // an event without length still counts on its start time
    if ((e > s ? e <= from : s < from) || s >= to) {
        return null;
    }
    return { ...base, s, e };
}

/** sort key in ms (all-day: local midnight of the first day) */
function startOf(x) {
    if (x.a) {
        const [y, m, d] = x.d.split('-').map(Number);
        return new Date(y, m - 1, d).getTime();
    }
    return x.s;
}

/**
 * ICS text -> occurrences in [from, to). `max` caps the result (a huge calendar must not fill the memory);
 * `budgetMs` caps the time for repeating events (malformed rules).
 */
function parse(ics, from, to, { max = 3000, budgetMs = 5000 } = {}) {
    let root;
    try {
        root = new ICAL.Component(ICAL.parse(String(ics || '')));
    } catch (err) {
        throw new Error(`Kalender kann nicht gelesen werden (${err.message})`);
    }
    // time zones of this file - registered only while this file is read (another calendar may define them differently)
    const added = [];
    for (const vtz of root.getAllSubcomponents('vtimezone')) {
        const tzid = vtz.getFirstPropertyValue('tzid');
        if (tzid && !ICAL.TimezoneService.has(tzid)) {
            ICAL.TimezoneService.register(vtz);
            added.push(tzid);
        }
    }
    const out = [];
    try {
        const masters = new Map();
        const singles = [];
        const exceptions = [];
        for (const v of root.getAllSubcomponents('vevent')) {
            let ev;
            try {
                ev = new ICAL.Event(v);
                if (!ev.startDate) {
                    continue;
                }
            } catch {
                continue; // one broken event must not cost the whole calendar
            }
            if (ev.isRecurrenceException()) {
                exceptions.push(ev);
            } else if (ev.isRecurring() && ev.uid && !masters.has(ev.uid)) {
                masters.set(ev.uid, ev);
            } else {
                singles.push(ev);
            }
        }
        // moved / changed single dates of a series replace their occurrence
        for (const ex of exceptions) {
            const m = masters.get(ex.uid);
            if (m) {
                m.relateException(ex);
            } else {
                singles.push(ex);
            }
        }
        for (const ev of singles) {
            if (cancelled(ev)) {
                continue;
            }
            const x = entry(ev, ev.startDate, ev.endDate, from, to);
            if (x) {
                out.push(x);
            }
        }
        const until = to + 7 * 86400000; // a later occurrence may have been moved into the range
        const stopAt = Date.now() + budgetMs;
        for (const ev of masters.values()) {
            const it = ev.iterator();
            const tzid = tzidOf(ev, 'dtstart');
            let next;
            let n = 0;
            while ((next = it.next())) {
                if (++n > 50000 || Date.now() > stopAt) {
                    break;
                }
                if ((next.isDate ? startOf({ a: true, d: dateKey(next) }) : toMs(next, tzid)) >= until) {
                    break;
                }
                const det = ev.getOccurrenceDetails(next);
                if (cancelled(det.item)) {
                    continue;
                }
                const x = entry(det.item, det.startDate, det.endDate, from, to);
                if (x) {
                    out.push(x);
                }
            }
        }
    } finally {
        for (const tzid of added) {
            ICAL.TimezoneService.remove(tzid);
        }
    }
    out.sort((a, b) => startOf(a) - startOf(b) || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    return out.slice(0, max);
}

module.exports = { parse, localKey, keyAddDays };
