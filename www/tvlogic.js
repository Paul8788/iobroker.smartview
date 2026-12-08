'use strict';

/*
 * Samsung TV tile (SmartThings adapter TA2k/ioBroker.smartthings), used by the page (window.TvLogic), the editor and the
 * tests (require). st(id) returns the state info {val, ts, missing} or null.
 */
(function (root) {
  // apps of Samsung TVs from 2019 on: app id for SmartThings custom.launchapp. Samsung uses several ids per app over the
  // years; the newest is taken (older ones in the comment). Table of rs.ltd "Samsung Custom Apps" (December 2026).
  const APPS = [
    { label: 'Netflix', app: '3201907018807' }, // 11101200001
    { label: 'Prime Video', app: '3201910019365' }, // 3201512006785
    { label: 'Disney+', app: '3201901017640' }, // 3202009021709, 3202204027038
    { label: 'YouTube', app: '111299001912' },
    { label: 'Apple TV', app: '3201807016597' },
    { label: 'Spotify', app: '3201606009684' },
    { label: 'DAZN', app: '3201806016390' },
    { label: 'Plex', app: '3201512006963' },
    { label: 'Internet', app: 'org.tizen.browser' },
  ];

  function stVal(st, id) {
    const s = id ? st(id) : null;
    return s && !s.missing ? s.val : undefined;
  }

  /** true / false / null (unknown): SmartThings reports switch "on" / "off" */
  function power(t, st) {
    const v = stVal(st, t.power);
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'boolean') return v;
    const s = String(v).toLowerCase();
    if (s === 'on' || s === 'true' || s === '1') return true;
    if (s === 'off' || s === 'false' || s === '0') return false;
    return null;
  }

  /** name of an input id of the TV (HDMI4 -> "Sky", dtv -> "TV") */
  function inputName(t, id) {
    const x = (t.tvInputs || []).find(i => i.id === id);
    return x ? x.name : id;
  }

  /** buttons of the sheet: [{label, app | input, color, img}], input buttons without own name get the TV's name */
  function entries(t) {
    return (t.tvApps || []).map(e => ({ ...e, label: e.label || (e.input ? inputName(t, e.input) : e.app) }));
  }

  /** index of the button that is on now (-1 = none): the app the TV reports, else the input */
  function active(t, st) {
    if (power(t, st) !== true) return -1;
    const list = entries(t);
    const ch = String(stVal(st, t.channel) || '');
    if (ch) {
      const i = list.findIndex(e => e.app && (String(e.app).split(',').map(x => x.trim()).includes(ch) || e.label === ch));
      if (i >= 0) return i;
    }
    const inp = String(stVal(st, t.inputNow) || '');
    return inp ? list.findIndex(e => e.input === inp) : -1;
  }

  /** text of the tile: Aus / name of what plays / Ein / – (unknown) */
  function status(t, st) {
    const p = power(t, st);
    if (p === false) return 'Aus';
    if (p === null) return '–';
    const i = active(t, st);
    if (i >= 0) return entries(t)[i].label;
    const inp = String(stVal(st, t.inputNow) || '');
    const ch = String(stVal(st, t.channel) || '');
    return (inp && inp !== 'dtv' ? inputName(t, inp) : '') || ch || (inp ? inputName(t, inp) : '') || 'Ein';
  }

  /** what a button sends: {target: 'input' | 'app', value} (the first of several app ids) */
  function command(e) {
    if (e.input) return { target: 'input', value: String(e.input) };
    return { target: 'app', value: String(e.app || '').split(',')[0].trim() };
  }

  const api = { APPS, power, inputName, entries, active, status, command };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TvLogic = api;
})(this);
