'use strict';

/**
 * Room map of a Roborock robot for the robot tile ("Raumkarte zum Antippen"), made from the roborock adapter's
 * map.mapData (JSON of its map parser): IMAGE {position {top, left}, dimensions {width, height}, pixels {floor,
 * obstacle, segments}}, CHARGER_LOCATION, ROBOT_POSITION.
 *
 * Pixel index i: x = i % width, y = floor(i / width) counted from the bottom - the adapter draws it in row
 * height - 1 - y, so the room map looks like the adapter's map image. Segment pixels carry the room id in bits 21+.
 * One pixel = 50 mm; positions are in mm: pixel x = mm / 50 - left, y = mm / 50 - top.
 *
 * Result (small enough for the browser): cells of `step` x `step` pixels, cropped to the map; rows run-length coded
 * [value, count, value, count, ...] with 0 = nothing, 1 = wall / obstacle, 2 = floor without a room, 10 + id = room;
 * rooms [{id, x, y (cell farthest from the room's edge, for the name), n (pixels)}]; dock / robot {x, y} in cells.
 */

const MM_PER_PIXEL = 50;

/** {x, y} in mm from {position: [x, y]}, {position: {x, y}}, [x, y] or {x, y} */
function mmPoint(p) {
    if (!p) {
        return null;
    }
    const q = p.position !== undefined ? p.position : p;
    if (Array.isArray(q) && q.length >= 2 && Number.isFinite(Number(q[0])) && Number.isFinite(Number(q[1]))) {
        return { x: Number(q[0]), y: Number(q[1]) };
    }
    if (q && typeof q === 'object' && Number.isFinite(Number(q.x)) && Number.isFinite(Number(q.y))) {
        return { x: Number(q.x), y: Number(q.y) };
    }
    return null;
}

function fromRoborock(data, step = 2) {
    if (typeof data === 'string') {
        data = JSON.parse(data);
    }
    const img = data && data.IMAGE;
    const W = Math.round(Number(img && img.dimensions && img.dimensions.width));
    const H = Math.round(Number(img && img.dimensions && img.dimensions.height));
    if (!img || !img.pixels || !(W > 0) || !(H > 0) || W * H > 4e6) {
        return null;
    }
    step = Math.max(1, Math.min(8, Math.round(step) || 1));
    const total = W * H;
    // grid in drawing order (row 0 = top)
    const grid = new Uint8Array(total);
    const counts = {};
    const put = (i, v) => {
        if (Number.isInteger(i) && i >= 0 && i < total) {
            const x = i % W;
            const r = H - 1 - Math.floor(i / W);
            grid[r * W + x] = v;
            return true;
        }
        return false;
    };
    for (const i of img.pixels.floor || []) {
        put(i, 2);
    }
    for (const v of img.pixels.segments || []) {
        const id = v >>> 21;
        if (id > 0 && id < 246 && put(v & 0x1fffff, 10 + id)) {
            counts[id] = (counts[id] || 0) + 1;
        }
    }
    for (const i of img.pixels.obstacle || []) {
        put(i, 1);
    }
    // crop to what is drawn
    let minX = W, maxX = -1, minR = H, maxR = -1;
    for (let r = 0; r < H; r++) {
        for (let x = 0; x < W; x++) {
            if (grid[r * W + x]) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (r < minR) minR = r;
                if (r > maxR) maxR = r;
            }
        }
    }
    if (maxX < 0) {
        return null;
    }
    const w = Math.ceil((maxX - minX + 1) / step);
    const h = Math.ceil((maxR - minR + 1) / step);
    // cells: a wall wins (thin walls stay visible), else the most frequent room / floor
    const cells = new Uint8Array(w * h);
    for (let cy = 0; cy < h; cy++) {
        for (let cx = 0; cx < w; cx++) {
            const seen = new Map();
            let wall = false;
            for (let dy = 0; dy < step; dy++) {
                const r = minR + cy * step + dy;
                if (r > maxR) break;
                for (let dx = 0; dx < step; dx++) {
                    const x = minX + cx * step + dx;
                    if (x > maxX) break;
                    const v = grid[r * W + x];
                    if (v === 1) wall = true;
                    else if (v) seen.set(v, (seen.get(v) || 0) + 1);
                }
            }
            let best = 0, bestN = 0;
            for (const [v, n] of seen) {
                if (n > bestN) {
                    best = v;
                    bestN = n;
                }
            }
            cells[cy * w + cx] = wall ? 1 : best;
        }
    }
    const rows = [];
    for (let cy = 0; cy < h; cy++) {
        const row = [];
        let last = -1, n = 0;
        for (let cx = 0; cx < w; cx++) {
            const v = cells[cy * w + cx];
            if (v === last) {
                n++;
            } else {
                if (n) row.push(last, n);
                last = v;
                n = 1;
            }
        }
        row.push(last, n);
        rows.push(row);
    }
    // label point: the room's cell farthest from its edge (two-pass chamfer distance inside equal cells)
    const dist = new Float32Array(w * h);
    const same = (i, x, y) => x >= 0 && y >= 0 && x < w && y < h && cells[y * w + x] === cells[i];
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (cells[i] < 10) continue;
            const edge = !same(i, x - 1, y) || !same(i, x + 1, y) || !same(i, x, y - 1) || !same(i, x, y + 1);
            dist[i] = edge ? 1 : Infinity;
        }
    }
    const relax = (i, x, y, cost) => {
        if (same(i, x, y)) {
            const d = dist[y * w + x] + cost;
            if (d < dist[i]) dist[i] = d;
        }
    };
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (cells[i] < 10) continue;
            relax(i, x - 1, y, 1);
            relax(i, x, y - 1, 1);
            relax(i, x - 1, y - 1, Math.SQRT2);
            relax(i, x + 1, y - 1, Math.SQRT2);
        }
    }
    for (let y = h - 1; y >= 0; y--) {
        for (let x = w - 1; x >= 0; x--) {
            const i = y * w + x;
            if (cells[i] < 10) continue;
            relax(i, x + 1, y, 1);
            relax(i, x, y + 1, 1);
            relax(i, x + 1, y + 1, Math.SQRT2);
            relax(i, x - 1, y + 1, Math.SQRT2);
        }
    }
    const inner = {};
    const box = {};
    const rowBest = {};
    for (let i = 0; i < w * h; i++) {
        const v = cells[i];
        if (v < 10) continue;
        const x = i % w, y = Math.floor(i / w);
        if (!inner[v] || dist[i] > inner[v].d) {
            inner[v] = { d: dist[i], x, y };
        }
        const b = box[v] || (box[v] = { x0: x, x1: x, y0: y, y1: y });
        b.x0 = Math.min(b.x0, x);
        b.x1 = Math.max(b.x1, x);
        b.y0 = Math.min(b.y0, y);
        b.y1 = Math.max(b.y1, y);
        const rb = rowBest[v] || (rowBest[v] = {});
        if (!rb[y] || dist[i] > rb[y].d) {
            rb[y] = { x, d: dist[i] };
        }
    }
    alignLabels(inner, box, rowBest, v => counts[v - 10] || 0);
    const rooms = Object.keys(counts)
        .map(Number)
        .filter(id => inner[10 + id])
        .sort((a, b) => a - b)
        .map(id => ({ id, x: inner[10 + id].x + 0.5, y: inner[10 + id].y + 0.5, n: counts[id] }));
    const left = Number(img.position && img.position.left) || 0;
    const top = Number(img.position && img.position.top) || 0;
    const toCell = p => {
        const mm = mmPoint(p);
        if (!mm) return null;
        const x = (mm.x / MM_PER_PIXEL - left - minX) / step;
        const y = (H - 1 - (mm.y / MM_PER_PIXEL - top) - minR) / step;
        return x >= -2 && y >= -2 && x <= w + 2 && y <= h + 2 ? { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } : null;
    };
    return { w, h, step, rows, rooms, dock: toCell(data.CHARGER_LOCATION), robot: toCell(data.ROBOT_POSITION) };
}

/**
 * Names of rooms side by side on one line (owner: "Esszimmer auf die gleiche Höhe wie Wohnzimmer"): for neighbours that
 * share most of their height and hardly any width, one name moves to the other's row if its room still has at least 60 %
 * of its best clearance there (and 3 cells). Biggest pairs first; the larger room moves first; a room is placed once.
 * inner {value: {x, y, d}} is changed in place.
 */
function alignLabels(inner, box, rowBest, size) {
    const ids = Object.keys(inner).map(Number);
    const pairs = [];
    for (const a of ids) {
        for (const b of ids) {
            if (a >= b) continue;
            const A = box[a], B = box[b];
            const yOver = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0) + 1;
            const xOver = Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0) + 1;
            const hMin = Math.min(A.y1 - A.y0, B.y1 - B.y0) + 1;
            const wMin = Math.min(A.x1 - A.x0, B.x1 - B.x0) + 1;
            if (yOver >= 0.5 * hMin && xOver <= 0.3 * wMin) {
                pairs.push([a, b]);
            }
        }
    }
    pairs.sort((p, q) => size(q[0]) + size(q[1]) - (size(p[0]) + size(p[1])));
    const placed = new Set();
    for (const [a, b] of pairs) {
        if (Math.abs(inner[a].y - inner[b].y) > 1) {
            for (const [m, to] of size(a) >= size(b) ? [[a, b], [b, a]] : [[b, a], [a, b]]) {
                const spot = !placed.has(m) && rowBest[m][inner[to].y];
                if (spot && spot.d >= Math.max(3, 0.6 * inner[m].d)) {
                    inner[m] = { d: spot.d, x: spot.x, y: inner[to].y };
                    break;
                }
            }
        }
        placed.add(a);
        placed.add(b);
    }
}

/** room id of a room switch: roborock floors.<map>.<id> */
function roomId(state) {
    const m = /\.(\d+)$/.exec(String(state || ''));
    return m ? Number(m[1]) : null;
}

/**
 * Rooms without the hidden ones: `spec` = numbers or names separated by ; or , (e.g. "4" for a tiny leftover room the app
 * cannot delete). A number matches the last part of the room switch (roborock room id, dreame room-<n>), a name the label.
 */
function hideRooms(rooms, spec) {
    const words = String(spec || '').split(/[;,]/).map(w => w.trim().toLowerCase()).filter(Boolean);
    if (!words.length) {
        return rooms;
    }
    return (rooms || []).filter(r => {
        const last = String(r.state || '').split('.').pop().toLowerCase();
        const num = (/(\d+)$/.exec(last) || [])[1];
        return !words.some(w => w === String(r.label || '').toLowerCase() || w === last || (num !== undefined && w === num));
    });
}

module.exports = { fromRoborock, roomId, mmPoint, hideRooms };
