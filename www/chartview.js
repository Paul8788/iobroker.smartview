'use strict';

/*
 * Charts of recorded values (GET /api/history): `ChartView.draw(box, data, opts)`.
 * - numbers: one panel per unit (never two scales in one panel), lines 2 px, gaps where nothing was recorded
 * - true/false: a strip per data point (bar = on)
 * - legend with the newest value when there are 2+ data points, crosshair + tooltip on hover / touch
 * Colours: --c1 … --c8 (app.css, fixed order by row, light and dark steps).
 */
const ChartView = (() => {
  const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const NS = 'http://www.w3.org/2000/svg';

  function fmtNum(v, s) {
    if (v === null || v === undefined) return '–';
    const d = s.decimals !== undefined ? s.decimals : Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
    return Number(v).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: d });
  }

  function fmtVal(v, s) {
    if (v === null || v === undefined) return '–';
    if (s.bool || s.states) {
      const st = s.states || {};
      const key = s.bool ? (v ? 'true' : 'false') : String(Math.round(v));
      if (st[key] !== undefined) return String(st[key]);
      if (s.bool) return v ? 'ein' : 'aus';
    }
    return fmtNum(v, s) + (s.unit ? ' ' + s.unit : '');
  }

  /** nice axis steps: 1, 2, 2.5, 5 x 10^n */
  function ticks(lo, hi, n) {
    if (!(hi > lo)) {
      const d = Math.abs(lo) > 1 ? Math.abs(lo) * 0.1 : 1;
      lo -= d;
      hi += d;
    }
    const raw = (hi - lo) / n;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(x => x >= raw) || 10 * p;
    const a = Math.floor(lo / step) * step;
    const b = Math.ceil(hi / step) * step;
    const out = [];
    for (let v = a; v <= b + step / 2; v += step) out.push(Math.round(v / step) * step);
    return { lo: a, hi: b, list: out, step };
  }

  const H = 3600000;
  const DAY = 24 * H;
  function timeTicks(from, to, maxN) {
    const span = to - from;
    const steps = [H, 2 * H, 3 * H, 6 * H, 12 * H, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 61 * DAY];
    const step = steps.find(s => span / s <= maxN) || 91 * DAY;
    const out = [];
    if (step < DAY) {
      const d = new Date(from);
      d.setMinutes(0, 0, 0);
      let t = d.getTime();
      while (t < from || new Date(t).getHours() % (step / H)) t += H;
      for (; t <= to; t += step) out.push(t);
    } else if (step < 30 * DAY) {
      const d = new Date(from);
      d.setHours(0, 0, 0, 0);
      let t = d.getTime() + (d.getTime() < from ? DAY : 0);
      // weeks start on Monday
      if (step >= 7 * DAY) while (new Date(t).getDay() !== 1) t += DAY;
      for (; t <= to; t += step) out.push(t);
    } else {
      const d = new Date(from);
      d.setHours(0, 0, 0, 0);
      d.setDate(1);
      if (d.getTime() < from) d.setMonth(d.getMonth() + 1);
      const months = Math.round(step / (30 * DAY));
      for (; d.getTime() <= to; d.setMonth(d.getMonth() + months)) out.push(d.getTime());
    }
    return { list: out, step };
  }

  function timeText(t, step) {
    const d = new Date(t);
    if (step < DAY) return d.getHours() === 0 ? d.toLocaleDateString('de-DE', { weekday: 'short' }) : String(d.getHours()).padStart(2, '0') + ':00';
    if (step < 30 * DAY) return d.toLocaleDateString('de-DE', step >= 7 * DAY ? { day: 'numeric', month: 'numeric' } : { weekday: 'short', day: 'numeric' });
    return d.toLocaleDateString('de-DE', { month: 'short' });
  }

  function longTime(t, hours) {
    const d = new Date(t);
    return hours > 48
      ? d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }) + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + (new Date().toDateString() === d.toDateString() ? '' : ' · ' + d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }));
  }

  /** usual distance between two points of a series (median) */
  function stepOf(pts) {
    const d = [];
    for (let i = 1; i < pts.length; i++) d.push(pts[i][0] - pts[i - 1][0]);
    d.sort((a, b) => a - b);
    return d.length ? d[Math.floor(d.length / 2)] : 0;
  }

  /** value of a series at time t: numbers = nearest point (if close enough), true/false = last change before t */
  function valueAt(s, t) {
    const p = s.points;
    if (!p.length) return null;
    if (s.bool) {
      let v = null;
      for (const x of p) {
        if (x[0] > t) break;
        v = x[1];
      }
      return v;
    }
    let best = null;
    for (const x of p) if (!best || Math.abs(x[0] - t) < Math.abs(best[0] - t)) best = x;
    const limit = Math.max(stepOf(p) * 1.5, 15 * 60000);
    return best && Math.abs(best[0] - t) <= limit ? best[1] : null;
  }

  function el(name, attrs) {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  /**
   * @param {HTMLElement} box
   * @param {object} data answer of /api/history
   * @param {object} [opts] {compact: true on tiles (lower, fewer labels), yMin, yMax, height (px for all panels),
   *   noLast: legend without the newest value (forecasts: the last point is the end of the range, not "now")}
   */
  function draw(box, data, opts) {
    opts = opts || {};
    box._chart = { data, opts };
    box.classList.add('chartv');
    const series = (data.series || []).map((s, i) => ({ ...s, color: s.color || 'var(--c' + ((i % 8) + 1) + ')' }));
    if (!series.length) {
      box.innerHTML = '<p class="muted">Kein Datenpunkt gewählt.</p>';
      return;
    }
    if (!data.instance) {
      box.innerHTML = '<p class="muted">Für Verläufe braucht der ioBroker einen Verlaufs-Adapter (history, sql oder influxdb).</p>';
      return;
    }
    const W = Math.max(200, Math.round(box.clientWidth || 300));
    const from = data.from;
    const to = data.to;
    const nums = series.filter(s => !s.bool);
    const bools = series.filter(s => s.bool);
    const groups = [];
    for (const s of nums) {
      let g = groups.find(x => x.unit === s.unit);
      if (!g) groups.push((g = { unit: s.unit, list: [] }));
      g.list.push(s);
    }
    const compact = Boolean(opts.compact);
    const left = 44;
    const right = 10;
    const pw = W - left - right;
    const x = t => left + ((t - from) / (to - from)) * pw;
    const stripH = 16;
    const axisH = compact && opts.height && opts.height < 110 ? 0 : 18;
    const boolH = bools.length ? bools.length * (stripH + 6) + 4 : 0;
    // multiple panels: room above each for its names and unit
    const head = groups.length > 1 ? 14 : 0;
    const avail = opts.height ? Math.max(40, opts.height - boolH - axisH - 12) : 0;
    const panelH = groups.length ? (avail ? Math.max(40, Math.floor(avail / groups.length) - 8 - head) : compact ? 90 : groups.length > 1 ? 130 : 180) : 0;
    const H = groups.length * (panelH + 8 + head) + boolH + axisH + 4;
    const svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, class: 'chsvg', role: 'img' });
    svg.setAttribute('aria-label', 'Verlauf: ' + series.map(s => s.label).join(', '));
    const tt = timeTicks(from, to, Math.max(2, Math.floor(pw / (compact ? 90 : 70))));
    let y0 = 8;
    const panels = [];
    for (const g of groups) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of g.list) for (const p of s.points) {
        if (p[1] < lo) lo = p[1];
        if (p[1] > hi) hi = p[1];
      }
      if (lo === Infinity) {
        lo = 0;
        hi = 1;
      }
      if (Number.isFinite(opts.yMin)) lo = Math.min(lo, opts.yMin);
      if (Number.isFinite(opts.yMax)) hi = Math.max(hi, opts.yMax);
      const tk = ticks(lo, hi, compact ? 3 : 4);
      const top = y0 + head;
      const y = v => top + panelH - ((v - tk.lo) / (tk.hi - tk.lo)) * panelH;
      // grid + y labels (recessive)
      for (const v of tk.list) {
        svg.appendChild(el('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'chgrid' }));
        const lab = el('text', { x: left - 6, y: y(v) + 4, class: 'chlab', 'text-anchor': 'end' });
        lab.textContent = fmtNum(v, { decimals: tk.step >= 1 ? 0 : tk.step >= 0.1 ? 1 : 2 });
        svg.appendChild(lab);
      }
      if (head && g.unit) {
        const u = el('text', { x: left, y: top - 8, class: 'chlab chunit' });
        u.textContent = g.list.map(s => s.label).join(', ') + ' (' + g.unit + ')';
        svg.appendChild(u);
      }
      for (const s of g.list) {
        const gap = Math.max(stepOf(s.points) * 3, 20 * 60000);
        let d = '';
        let prev = null;
        for (const p of s.points) {
          d += (prev && p[0] - prev[0] <= gap ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1);
          prev = p;
        }
        if (d) svg.appendChild(el('path', { d, class: 'chline', stroke: s.color }));
        // single points (after a gap) would be invisible as a line
        if (s.points.length === 1) svg.appendChild(el('circle', { cx: x(s.points[0][0]), cy: y(s.points[0][1]), r: 4, fill: s.color }));
      }
      panels.push({ top, h: panelH, y, list: g.list });
      y0 += panelH + 8 + head;
    }
    // true/false strips
    for (const s of bools) {
      const top = y0 + 2;
      svg.appendChild(el('rect', { x: left, y: top, width: pw, height: stripH, rx: 4, class: 'chstrip' }));
      const p = s.points;
      for (let i = 0; i < p.length; i++) {
        if (!p[i][1]) continue;
        const a = x(Math.max(from, p[i][0]));
        const b = x(i + 1 < p.length ? p[i + 1][0] : to);
        if (b - a > 0.2) svg.appendChild(el('rect', { x: a, y: top, width: Math.max(1.5, b - a), height: stripH, rx: 3, fill: s.color }));
      }
      const lab = el('text', { x: left - 6, y: top + 12, class: 'chlab', 'text-anchor': 'end' });
      lab.textContent = s.label.length > 6 ? s.label.slice(0, 5) + '…' : s.label;
      svg.appendChild(lab);
      panels.push({ top, h: stripH, list: [s], strip: true });
      y0 += stripH + 6;
    }
    // time axis
    if (axisH) {
      for (const t of tt.list) {
        const lab = el('text', { x: x(t), y: H - 4, class: 'chlab', 'text-anchor': 'middle' });
        lab.textContent = timeText(t, tt.step);
        if (x(t) > left + 12 && x(t) < W - right - 12) svg.appendChild(lab);
      }
    }
    const cross = el('line', { x1: 0, x2: 0, y1: 2, y2: H - axisH, class: 'chcross' });
    cross.style.display = 'none';
    svg.appendChild(cross);
    const dots = series.filter(s => !s.bool).map(s => {
      const c = el('circle', { r: 4, fill: s.color, class: 'chdot' });
      c.style.display = 'none';
      svg.appendChild(c);
      return c;
    });

    // legend for 2+ data points: colour + name + newest value (identity never by colour alone)
    const last = s => (s.points.length ? s.points[s.points.length - 1][1] : null);
    const legend = series.length > 1
      ? '<div class="chlegend">' + series.map(s => '<span><i style="background:' + s.color + '"></i>' + esc(s.label) + (opts.noLast ? '' : ' <b>' + esc(fmtVal(last(s), s)) + '</b>') + '</span>').join('') + '</div>'
      : '';
    // hints: not recorded / nothing in the time range / errors
    const notes = [];
    const unrec = series.filter(s => !s.recorded && !s.points.length);
    if (unrec.length) notes.push('Keine Aufzeichnung in ' + esc(data.instance) + ' für: ' + unrec.map(s => esc(s.label)).join(', ') + ' – im Kachel-Dialog „Aufzeichnung einschalten“ anhaken (oder im Admin bei den Objekten das Zahnrad).');
    else if (series.every(s => !s.points.length)) notes.push('In diesem Zeitraum wurde nichts aufgezeichnet.');
    const errs = series.filter(s => s.error);
    if (errs.length) notes.push(esc(data.instance) + ': ' + esc(errs[0].error));
    box.innerHTML = (compact ? '' : legend) + '<div class="chplot"></div>' + (compact && legend ? legend : '') + (notes.length ? '<p class="muted chnote">' + notes.join('<br>') + '</p>' : '');
    const plot = box.querySelector('.chplot');
    plot.appendChild(svg);
    const tip = document.createElement('div');
    tip.className = 'chtip';
    tip.hidden = true;
    plot.appendChild(tip);

    const move = ev => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      if (px < left || px > W - right) return hide();
      const t = from + ((px - left) / pw) * (to - from);
      cross.setAttribute('x1', px);
      cross.setAttribute('x2', px);
      cross.style.display = '';
      let i = 0;
      for (const pn of panels) {
        if (pn.strip) continue;
        for (const s of pn.list) {
          const v = valueAt(s, t);
          const c = dots[i++];
          if (v === null) c.style.display = 'none';
          else {
            c.setAttribute('cx', px);
            c.setAttribute('cy', pn.y(v));
            c.style.display = '';
          }
        }
      }
      tip.innerHTML = '<div class="chtime">' + esc(longTime(t, data.hours)) + '</div>' + series.map(s => '<div><i style="background:' + s.color + '"></i>' + (series.length > 1 ? esc(s.label) + ' ' : '') + '<b>' + esc(fmtVal(valueAt(s, t), s)) + '</b></div>').join('');
      tip.hidden = false;
      const tw = tip.offsetWidth;
      const sx = (px / W) * r.width;
      tip.style.left = Math.max(0, Math.min(r.width - tw, sx + (sx + 14 + tw > r.width ? -tw - 14 : 14))) + 'px';
    };
    const hide = () => {
      cross.style.display = 'none';
      dots.forEach(c => (c.style.display = 'none'));
      tip.hidden = true;
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('pointercancel', hide);
    // redraw with the new width (rotating the tablet, side panel)
    if (!box._chartRo && window.ResizeObserver) {
      let w = box.clientWidth;
      box._chartRo = new ResizeObserver(() => {
        if (Math.abs(box.clientWidth - w) > 8 && box._chart) {
          w = box.clientWidth;
          draw(box, box._chart.data, box._chart.opts);
        }
      });
      box._chartRo.observe(box);
    }
  }

  /** text for the range buttons */
  function rangeText(h) {
    return h < 24 ? h + ' h' : h === 24 ? '24 h' : h === 48 ? '2 Tage' : h === 168 ? '7 Tage' : h === 720 ? '30 Tage' : h === 2160 ? '3 Monate' : h === 8760 ? '1 Jahr' : h + ' h';
  }

  return { draw, rangeText, valueAt, ticks, timeTicks, fmtVal };
})();

if (typeof module !== 'undefined') module.exports = ChartView;
