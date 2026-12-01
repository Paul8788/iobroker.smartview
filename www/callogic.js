'use strict';

/*
 * Family calendar of the overview tile: occurrences from the adapter (lib/calendar.js) as a day list.
 * UMD like winlogic.js / wastelogic.js: the page shows, the tests check. Event:
 *   timed {t, l, s, e, c: [source indexes]}, all-day {t, l, a: true, d, de, c}
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.CalLogic = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const WEEKDAYS_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
    const MONTHS = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

    function pad(n) {
        return String(n).padStart(2, '0');
    }

    /** 'YYYY-MM-DD' of a Date (or ms) in local time */
    function dayKey(d) {
        d = d instanceof Date ? d : new Date(d);
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }

    function keyDate(key) {
        const [y, m, d] = key.split('-').map(Number);
        return new Date(y, m - 1, d);
    }

    function addDays(key, n) {
        const d = keyDate(key);
        d.setDate(d.getDate() + n);
        return dayKey(d);
    }

    function hm(ms) {
        const d = new Date(ms);
        return pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    /** "Do 3.12." */
    function shortDay(key) {
        const d = keyDate(key);
        return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.';
    }

    /** "Heute" / "Morgen" / "Do 3.12." */
    function dayText(key, today) {
        if (key === today) return 'Heute';
        if (key === addDays(today, 1)) return 'Morgen';
        return shortDay(key);
    }

    /** "Dienstag, 1. Dezember" */
    function longDate(now) {
        const d = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
        return WEEKDAYS_LONG[d.getDay()] + ', ' + d.getDate() + '. ' + MONTHS[d.getMonth()];
    }

    /** first and last day an event touches (timed: the end is exclusive) */
    function span(ev) {
        if (ev.a) return { first: ev.d, last: ev.de || ev.d };
        return { first: dayKey(ev.s), last: dayKey(Math.max(ev.s, (ev.e || ev.s) - 1)) };
    }

    /** words of the "hide" option ("Feiertag; Schulfrei") */
    function hidden(title, hide) {
        const words = String(hide || '').split(/[;,]/).map(w => w.trim().toLowerCase()).filter(Boolean);
        const t = String(title || '').toLowerCase();
        return words.some(w => t.includes(w));
    }

    /** the day after `show` is "morgen", else the short day */
    function until(key, show) {
        return key === addDays(show, 1) ? 'morgen' : shortDay(key);
    }

    /**
     * time of an event shown on day `show` (short, for the time column) and a note for multi-day ones (after the title):
     * {time: '16:00–17:30'} · {time: 'ganztägig', note: 'bis Mi 23.12.'} · {time: 'ab 22:00', note: 'bis morgen 06:00'}
     */
    function timeParts(ev, show) {
        const { first, last } = span(ev);
        if (ev.a) {
            if (first === last) return { time: 'ganztägig', note: '' };
            return { time: 'ganztägig', note: show === last ? 'letzter Tag' : 'bis ' + until(last, show) };
        }
        if (first === last) return { time: ev.e > ev.s ? hm(ev.s) + '–' + hm(ev.e) : hm(ev.s), note: '' };
        if (show === first) return { time: 'ab ' + hm(ev.s), note: 'bis ' + until(last, show) + ' ' + hm(ev.e) };
        if (show === last) return { time: 'bis ' + hm(ev.e), note: '' };
        return { time: 'ganztägig', note: 'bis ' + until(last, show) + ' ' + hm(ev.e) };
    }

    /** both in one text: "ganztägig · bis Mi 23.12." */
    function timeText(ev, show) {
        const p = timeParts(ev, show);
        return p.time + (p.note ? ' · ' + p.note : '');
    }

    /**
     * Day list from today on: [{date, items: [{ev, time, past, allDay}]}]. An event that began earlier and still runs
     * is listed under today; later days of a multi-day event are not repeated. `past` (timed, already over) only with
     * opts.past, else such events are left out. nDays = days including today.
     */
    function days(events, now, nDays, hide, opts) {
        opts = opts || {};
        const nowMs = now instanceof Date ? now.getTime() : now;
        const today = dayKey(nowMs);
        const lastDay = addDays(today, Math.max(1, nDays || 7) - 1);
        const map = new Map();
        for (const ev of events || []) {
            if (!ev || hidden(ev.t, hide)) continue;
            const { first, last } = span(ev);
            if (last < today) continue;
            const show = first < today ? today : first;
            if (show > lastDay) continue;
            const past = !ev.a && show === today && (ev.e > ev.s ? ev.e <= nowMs : ev.s < nowMs);
            if (past && !opts.past) continue;
            if (!map.has(show)) map.set(show, []);
            // multi-day timed events that started before count like all-day ones (top of the day)
            const p = timeParts(ev, show);
            map.get(show).push({ ev, time: p.time, note: p.note, past, allDay: Boolean(ev.a) || (first < show && last > show) });
        }
        const start = it => (it.allDay ? -Infinity : it.ev.s);
        return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, items]) => ({
            date,
            items: items.sort((x, y) => start(x) - start(y) || String(x.ev.t).localeCompare(String(y.ev.t))),
        }));
    }

    /** the next event that has not ended yet (for floor plan markers): {ev, date, time} or null */
    function next(events, now, hide) {
        const list = days(events, now, 60, hide);
        if (!list.length) return null;
        const it = list[0].items.find(x => !x.allDay) || list[0].items[0];
        return { ev: it.ev, date: list[0].date, time: it.time };
    }

    return { WEEKDAYS, MONTHS, dayKey, addDays, keyDate, shortDay, dayText, longDate, span, hidden, timeParts, timeText, days, next };
});
