// Camera 3D (camera đo độ sâu) cho Hand Physics Lab.
//
// Nhận ảnh độ sâu từ cầu nối depth3d/bridge.py (WebSocket 127.0.0.1:8766). Với mỗi bàn tay
// MediaPipe tìm được, khoá một vùng 3D quanh bàn tay trên ảnh độ sâu (loại nền, vật xung quanh,
// cẳng tay, tay kia), chuyển vùng đó thành point cloud rồi khớp khung xương 21 khớp vào cloud:
//   1) vị trí 3D của bàn tay = tịnh tiến khớp khung xương với bề mặt cloud,
//   2) từng khớp được kéo về phía bề mặt cloud đo được (ngón cong về phía camera, v.v.).
// Ứng dụng gọi vào đây qua globalThis.__depth3d: process() khi có kết quả nhận diện,
// refine() khi giải vị trí gốc bàn tay, constrain() khi mở camera.

const STORE_KEY = 'hand-physics-lab.depth3d.v1';
const APP_SETTINGS_KEY = 'hand-physics-lab.settings.v2';
const DEFAULTS = {
  enabled: true,
  refineJoints: true,
  trust: 1, // 0 = chỉ dùng ước lượng 2D, 1 = dùng hoàn toàn độ sâu đo được
  jointStrength: 0.6,
  preferDepthCam: true,
  offX: 0,
  offY: 0,
  scale: 1,
  band: 0.12, // độ dày lớp khoá quanh bàn tay (m)
  view: 'cloud', // cloud | depth
  port: 8766,
};
const SKIN_M = 0.008; // bề mặt da nằm trước tâm khớp khoảng 8 mm
const MIN_MM = 150;
const MAX_MM = 3000;
const MAX_FRAME_AGE_MS = 200;
const LOCK_MS = 300; // giữ khoá độ sâu bàn tay khi mất dấu ngắn
const LOCK_JUMP_M = 0.12; // nhảy độ sâu lớn hơn thế này = nhiều khả năng dính vật khác
const PALM = [0, 1, 5, 9, 13, 17];
const JOINT_W = [3, 1.5, 1, 0.6, 0.4, 3, 1, 0.6, 0.4, 3, 1, 0.6, 0.4, 3, 1, 0.6, 0.4, 3, 1, 0.6, 0.4];
const DEPTH_CAM_LABEL = /\((2bc5|1d27|8086|045e|2b03|03e7):|astra|orbbec|realsense|xtion|kinect|primesense|zed|oak/i;

const S = loadSettings();
const st = {
  ws: null,
  wsState: 'off', // off | connecting | open | closed
  retryMs: 2000,
  retryTimer: 0,
  bridge: null, // last status message
  frames: [], // ring of {seq, ts, recv, w, h, flags, data, reg}
  fpsTimes: [],
  latencyMs: 0,
  cams: [], // browser video inputs
  activeLabel: '',
  activeSize: '',
  usingDepthCam: false,
  marks: new WeakMap(), // landmarks array -> {P: Float32Array(63) điểm 3D từ cloud, ok: Uint8Array(21)}
  locks: { Left: null, Right: null }, // khoá độ sâu theo thời gian của từng tay
  lastReg: null,
  lastK: null,
  lastHands: [], // cho bảng: {side, uv, n, valid, seg, cloud, joints}
  lastHandStats: { Left: null, Right: null },
  applied: false, // depth used on the most recent tracker frame
  lastProcessAt: -1e9,
  reason: '',
  appSettings: { handScale: 1, fovDeg: 60 },
  appSettingsAt: 0,
  crop: [1, 1], // phần khung độ sâu mà ảnh màu phủ (khi khác tỉ lệ khung)
  calib: null, // tự căn chỉnh: {start, last, frames}
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    // Luôn mở ở chế độ point cloud từng bàn tay; "Ảnh độ sâu" chỉ áp dụng trong phiên hiện tại.
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}), view: DEFAULTS.view };
  } catch {
    return { ...DEFAULTS };
  }
}
function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(S));
  } catch {}
}
function appSettings() {
  const now = performance.now();
  if (now - st.appSettingsAt > 1000) {
    st.appSettingsAt = now;
    try {
      const raw = localStorage.getItem(APP_SETTINGS_KEY);
      if (raw) Object.assign(st.appSettings, JSON.parse(raw));
    } catch {}
  }
  return st.appSettings;
}

// ------------------------------------------------------------------ bridge connection

function connect() {
  clearTimeout(st.retryTimer);
  if (!S.enabled || st.ws) return;
  st.wsState = 'connecting';
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${S.port}/`);
  } catch {
    scheduleReconnect();
    return;
  }
  ws.binaryType = 'arraybuffer';
  st.ws = ws;
  ws.onopen = () => {
    st.wsState = 'open';
    st.retryMs = 2000;
    render();
  };
  ws.onmessage = (ev) => (typeof ev.data === 'string' ? onStatus(ev.data) : onFrame(ev.data));
  ws.onclose = () => {
    st.ws = null;
    st.wsState = 'closed';
    st.bridge = null;
    st.frames.length = 0;
    render();
    scheduleReconnect();
  };
  ws.onerror = () => {};
}
function scheduleReconnect() {
  if (!S.enabled) return;
  st.retryTimer = setTimeout(connect, st.retryMs);
  st.retryMs = Math.min(10000, st.retryMs * 1.5);
}
function disconnect() {
  clearTimeout(st.retryTimer);
  if (st.ws) {
    st.ws.onclose = null;
    st.ws.close();
  }
  st.ws = null;
  st.wsState = 'off';
  st.bridge = null;
  st.frames.length = 0;
}
function send(msg) {
  if (st.ws && st.ws.readyState === 1) st.ws.send(JSON.stringify(msg));
}

function onStatus(text) {
  try {
    const msg = JSON.parse(text);
    if (msg.type === 'status') st.bridge = msg;
  } catch {}
  render();
}

function onFrame(buf) {
  if (buf.byteLength < 24) return;
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46443344) return; // 'D3DF'
  const w = dv.getUint16(16, true);
  const h = dv.getUint16(18, true);
  if (buf.byteLength < 24 + w * h * 2) return;
  const now = performance.now();
  const ts = dv.getFloat64(8, true);
  st.latencyMs = st.latencyMs * 0.9 + Math.max(0, Date.now() - ts) * 0.1;
  const f = {
    seq: dv.getUint32(4, true),
    recv: now,
    w,
    h,
    flags: dv.getUint16(20, true),
    data: new Uint16Array(buf, 24, w * h),
    reg: null,
  };
  st.frames.push(f);
  if (st.frames.length > 4) st.frames.shift();
  st.fpsTimes.push(now);
  while (st.fpsTimes.length && now - st.fpsTimes[0] > 1000) st.fpsTimes.shift();
}

const device = () => (st.bridge && st.bridge.streaming ? st.bridge.device || {} : null);
const unitMm = () => device()?.depthUnitMm || 1;

// Ảnh độ sâu trong hệ toạ độ ảnh màu. Thiết bị đã căn chỉnh phần cứng (Astra/OpenNI) dùng
// thẳng; RealSense được chiếu lại bằng thông số nội/ngoại do cầu nối gửi.
function registered(f) {
  if (f.reg) return f.reg;
  const calib = device()?.calib;
  if ((f.flags & 1) || !calib || !calib.color || !calib.extrinsics) {
    f.reg = { w: f.w, h: f.h, data: f.data };
    return f.reg;
  }
  const { depth: d, color: c, extrinsics: ex } = calib;
  const R = ex.R;
  const tx = ex.t[0] * 1000, ty = ex.t[1] * 1000, tz = ex.t[2] * 1000;
  const k = unitMm();
  const out = new Uint16Array(c.w * c.h);
  const sx = d.w / f.w, sy = d.h / f.h;
  for (let j = 0; j < f.h; j++) {
    const yn = (j * sy - d.cy) / d.fy;
    for (let i = 0; i < f.w; i++) {
      const raw = f.data[j * f.w + i];
      if (!raw) continue;
      const z = raw * k;
      const x = ((i * sx - d.cx) / d.fx) * z, y = yn * z;
      // librealsense: rotation lưu theo cột
      const X = R[0] * x + R[3] * y + R[6] * z + tx;
      const Y = R[1] * x + R[4] * y + R[7] * z + ty;
      const Z = R[2] * x + R[5] * y + R[8] * z + tz;
      if (Z <= 0) continue;
      const u = Math.round((X / Z) * c.fx + c.cx), v = Math.round((Y / Z) * c.fy + c.cy);
      if (u < 0 || v < 0 || u >= c.w || v >= c.h) continue;
      const idx = v * c.w + u, mm = Math.min(65535, Math.round(Z));
      if (!out[idx] || mm < out[idx]) out[idx] = mm;
    }
  }
  f.reg = { w: c.w, h: c.h, data: out, mm: true };
  return f.reg;
}

function pickFrame(t) {
  let best = null, bestErr = Infinity;
  for (const f of st.frames) {
    const err = Math.abs(f.recv - 12 - t); // ~12 ms từ lúc chụp tới lúc nhận
    if (err < bestErr) (best = f), (bestErr = err);
  }
  if (!best || performance.now() - best.recv > MAX_FRAME_AGE_MS + 300) return null;
  return bestErr < MAX_FRAME_AGE_MS ? best : null;
}

// ------------------------------------------------------------------ point cloud per hand
//
// Với mỗi bàn tay:
//  1. Độ sâu "hạt giống" lấy ở lòng bàn tay, được khoá theo thời gian (không nhảy sang vật phía sau).
//  2. Tách vùng bàn tay trên ảnh độ sâu: lan từ các điểm khớp sang điểm ảnh lân cận, chỉ nhận điểm
//     liền mạch về độ sâu, nằm trong lớp dày quanh bàn tay, không qua cổ tay, không thuộc tay kia.
//     => vật xung quanh, nền phía sau, cẳng tay bị loại.
//  3. Chiếu ngược vùng đó thành point cloud 3D (mét, hệ camera: x phải, y xuống, z ra trước).
//  4. Mỗi khớp lấy điểm 3D từ bề mặt point cloud gần tia nhìn của khớp; khớp không nằm trên
//     cloud (bị che, lệch ra nền) thì bỏ qua.
//  5. Khớp khung xương MediaPipe (worldLandmarks) vào các điểm 3D đó: tịnh tiến 3D bền vững
//     (trung vị + loại ngoại lai), rồi kéo từng khớp về phía bề mặt đo được.

let maskBuf = new Uint32Array(0); // nhãn điểm ảnh thuộc tay nào ở khung hiện tại
let queueBuf = new Int32Array(0);
let stampBase = 4;
const win = new Float32Array(121);

function intrinsics(reg) {
  const c = device()?.calib?.color;
  if (c && reg.w === c.w) return { fx: c.fx, fy: c.fy, cx: c.cx, cy: c.cy };
  const dev = device() || {};
  const hf = ((dev.hfovDeg || appSettings().fovDeg || 60) * Math.PI) / 180;
  const fx = reg.w / 2 / Math.tan(hf / 2);
  const fy = dev.vfovDeg ? reg.h / 2 / Math.tan((dev.vfovDeg * Math.PI) / 360) : fx;
  return { fx, fy, cx: reg.w / 2, cy: reg.h / 2 };
}

const mapUV = (x, y, w, h, ox, oy, sc) => [((x - 0.5) * st.crop[0] * sc + 0.5 + ox) * w, ((y - 0.5) * st.crop[1] * sc + 0.5 + oy) * h];
const toDepthUV = (x, y, w, h) => mapUV(x, y, w, h, S.offX, S.offY, S.scale);
const depthAt = (reg, i) => reg.data[i] * (reg.mm ? 1 : unitMm());
const validMm = (mm) => mm >= MIN_MM && mm <= MAX_MM;
const median = (a) => {
  const s = Float64Array.from(a).sort();
  return s.length ? s[s.length >> 1] : NaN;
};

// Độ sâu thô (m) quanh một điểm ảnh, lấy phần gần camera (không cần mặt nạ). Chỉ dùng làm hạt giống.
function rawDepth(reg, u, v) {
  const r = Math.max(2, Math.round(reg.w / 160));
  const cu = Math.round(u), cv = Math.round(v);
  let n = 0;
  for (let y = cv - r; y <= cv + r; y++) {
    if (y < 0 || y >= reg.h) continue;
    for (let x = cu - r; x <= cu + r; x++) {
      if (x < 0 || x >= reg.w) continue;
      const mm = depthAt(reg, y * reg.w + x);
      if (validMm(mm) && n < win.length) win[n++] = mm;
    }
  }
  if (n < 4) return NaN;
  const a = win.subarray(0, n).sort();
  return a[Math.floor(n * 0.3)] / 1000;
}

// Độ sâu lòng bàn tay, có khoá theo thời gian để không "dính" sang vật phía sau khi điểm
// lòng bàn tay rơi ra mép tay. Sau vài khung liên tiếp lệch thì chấp nhận độ sâu mới (khoá lại).
function palmSeed(reg, uv, lock, now) {
  const zs = PALM.map((i) => rawDepth(reg, uv[i][0], uv[i][1])).filter(Number.isFinite);
  let z = zs.length >= 2 ? median(zs) : NaN;
  if (!lock || now - lock.t > LOCK_MS) return { z, locked: false };
  const pred = lock.z + (lock.vz * Math.min(now - lock.t, LOCK_MS)) / 1000;
  if (Number.isFinite(z) && Math.abs(z - pred) <= LOCK_JUMP_M) return { z, locked: true };
  const near = zs.filter((v) => Math.abs(v - pred) <= LOCK_JUMP_M);
  if (near.length) return { z: median(near), locked: true };
  if (Number.isFinite(z) && lock.misses >= 4) return { z, locked: false, relock: true };
  return { z: pred, locked: true, predicted: true };
}

function ensureBuffers(n) {
  if (maskBuf.length !== n) {
    maskBuf = new Uint32Array(n);
    queueBuf = new Int32Array(n);
    stampBase = 4;
  }
  stampBase += 4;
  if (stampBase > 0xfffffff0) {
    maskBuf.fill(0);
    stampBase = 4;
  }
}

const FINGER_R_M = 0.015; // bán kính "ống" quanh mỗi đốt ngón (m), đã gồm sai số nhận diện
const PALM_PAD_M = 0.018; // nới viền lòng bàn tay (m)
const PALM_RING = [0, 1, 5, 9, 13, 17];
let shapeBuf = new Uint8Array(0);

// Hình dạng bàn tay trên ảnh: các ống quanh đốt ngón + đa giác lòng bàn tay (đã nới).
// Điểm ảnh ngoài hình này (mặt bàn, cẳng tay, vật cạnh tay) không bao giờ vào cloud.
function handShape(uv, zSeed, K, bx0, by0, bw, bh, step) {
  if (shapeBuf.length < bw * bh) shapeBuf = new Uint8Array(bw * bh * 2);
  const m = shapeBuf;
  m.fill(0, 0, bw * bh);
  const pxPerM = K.fx / Math.max(0.2, zSeed);
  // toạ độ lưới: ô (gx, gy) <-> điểm ảnh (bx0 + gx*step, by0 + gy*step)
  const caps = [];
  for (const [a, b] of BONES) caps.push([a, b, FINGER_R_M * pxPerM]);
  for (let k = 0; k < PALM_RING.length; k++) caps.push([PALM_RING[k], PALM_RING[(k + 1) % PALM_RING.length], PALM_PAD_M * pxPerM]);
  for (const [a, b, r] of caps) {
    const [ax, ay] = uv[a], [qx, qy] = uv[b];
    const dx = qx - ax, dy = qy - ay, l2 = dx * dx + dy * dy || 1;
    const xs = Math.max(0, Math.floor((Math.min(ax, qx) - r - bx0) / step)), xe = Math.min(bw - 1, Math.ceil((Math.max(ax, qx) + r - bx0) / step));
    const ys = Math.max(0, Math.floor((Math.min(ay, qy) - r - by0) / step)), ye = Math.min(bh - 1, Math.ceil((Math.max(ay, qy) + r - by0) / step));
    const r2 = r * r;
    for (let y = ys; y <= ye; y++) {
      const py = y * step + by0;
      for (let x = xs; x <= xe; x++) {
        const px = x * step + bx0;
        let t = ((px - ax) * dx + (py - ay) * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - (ax + t * dx), ey = py - (ay + t * dy);
        if (ex * ex + ey * ey <= r2) m[y * bw + x] = 1;
      }
    }
  }
  // lòng bàn tay (đa giác)
  const poly = PALM_RING.map((i) => uv[i]);
  let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
  for (const [x, y] of poly) (px0 = Math.min(px0, x)), (py0 = Math.min(py0, y)), (px1 = Math.max(px1, x)), (py1 = Math.max(py1, y));
  for (let y = Math.max(0, Math.floor((py0 - by0) / step)); y <= Math.min(bh - 1, Math.ceil((py1 - by0) / step)); y++) {
    const py = y * step + by0;
    for (let x = Math.max(0, Math.floor((px0 - bx0) / step)); x <= Math.min(bw - 1, Math.ceil((px1 - bx0) / step)); x++) {
      const px = x * step + bx0;
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) m[y * bw + x] = 1;
    }
  }
  return m;
}

function segmentHand(reg, uv, zSeed, tag, K) {
  const { w, h } = reg;
  const step = w >= 480 ? 2 : 1; // tách vùng trên lưới bước 2; cloud được làm dày lại ở cloudPoints()
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [u, v] of uv) (x0 = Math.min(x0, u)), (y0 = Math.min(y0, v)), (x1 = Math.max(x1, u)), (y1 = Math.max(y1, v));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.25 + 6;
  x0 = Math.max(0, Math.floor((x0 - pad) / step) * step);
  y0 = Math.max(0, Math.floor((y0 - pad) / step) * step);
  x1 = Math.min(w - 1, Math.ceil(x1 + pad));
  y1 = Math.min(h - 1, Math.ceil(y1 + pad));
  const empty = { n: 0, step, tag, x0, y0, x1, y1, c: null };
  if (x1 <= x0 || y1 <= y0) return empty;
  const bw = Math.floor((x1 - x0) / step) + 1, bh = Math.floor((y1 - y0) / step) + 1;
  const shape = handShape(uv, zSeed, K, x0, y0, bw, bh, step);
  const inShape = (x, y) => shape[((y - y0) / step) * bw + (x - x0) / step] === 1;
  const zNear = (zSeed - S.band) * 1000, zFar = (zSeed + S.band * 0.5) * 1000;
  // Cổ tay: bỏ điểm ở phía sau cổ tay (cẳng tay) theo trục cổ tay -> khớp gốc ngón giữa.
  const ax = uv[9][0] - uv[0][0], ay = uv[9][1] - uv[0][1], al2 = ax * ax + ay * ay || 1;
  const wx = uv[0][0], wy = uv[0][1];
  const fore = (x, y) => ((x - wx) * ax + (y - wy) * ay) / al2 < -0.15;
  const free = (i) => maskBuf[i] < stampBase; // chưa tay nào nhận ở khung này
  const okAt = (x, y, i, mm) => free(i) && validMm(mm) && mm >= zNear && mm <= zFar && inShape(x, y) && !fore(x, y);
  const q = queueBuf;
  let qh = 0, qt = 0, n = 0, sx = 0, sy = 0, sz = 0;
  const take = (i, x, y, mm) => {
    maskBuf[i] = tag;
    q[qt++] = i;
    n++;
    const z = mm / 1000;
    sx += ((x - K.cx) / K.fx) * z;
    sy += ((y - K.cy) / K.fy) * z;
    sz += z;
  };
  // Hạt giống: mỗi khớp lấy điểm hợp lệ gần nhất về độ sâu với lòng bàn tay trong ô 5×5 quanh khớp
  // (khớp hay rơi đúng vào lỗ độ sâu ở mép ngón).
  for (const [u, v] of uv) {
    const cx = Math.round(u / step) * step, cy = Math.round(v / step) * step;
    let best = -1, bx = 0, by = 0, bmm = 0, bd = Infinity;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = cx + dx * step, y = cy + dy * step;
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const i = y * w + x;
        const mm = depthAt(reg, i);
        if (!okAt(x, y, i, mm)) continue;
        const d = Math.abs(mm - zSeed * 1000) + (Math.abs(dx) + Math.abs(dy)) * 2;
        if (d < bd) (bd = d), (best = i), (bx = x), (by = y), (bmm = mm);
      }
    }
    if (best >= 0 && free(best)) take(best, bx, by, bmm);
  }
  // Lan vùng: chỉ sang điểm liền mạch về độ sâu; được nhảy qua tối đa 3 điểm lỗ (độ sâu = 0).
  while (qh < qt) {
    const i = q[qh++];
    const x = i % w, y = (i - x) / w;
    const zc = depthAt(reg, i);
    for (let k = 0; k < 4; k++) {
      const ddx = k === 0 ? step : k === 1 ? -step : 0;
      const ddy = k === 2 ? step : k === 3 ? -step : 0;
      for (let hop = 1; hop <= 4; hop++) {
        const nx = x + ddx * hop, ny = y + ddy * hop;
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) break;
        const j = ny * w + nx;
        const mm = depthAt(reg, j);
        if (!mm) continue; // lỗ độ sâu: thử điểm kế tiếp
        // ngưỡng bước nhảy (mm) theo khoảng cách điểm ảnh: cho phép dốc bề mặt ngón,
        // chặn bước nhảy sang mặt bàn / vật phía sau
        const thr = 6 + zc * 0.012 * step * hop;
        if (Math.abs(mm - zc) <= thr && okAt(nx, ny, j, mm)) take(j, nx, ny, mm);
        break;
      }
    }
  }
  return { n, step, tag, x0, y0, x1, y1, c: n ? [sx / n, sy / n, sz / n] : null };
}

// Độ sâu bề mặt (m) của khớp, chỉ lấy từ point cloud của chính bàn tay đó.
function surfaceDepth(reg, seg, u, v, K, z0) {
  const s = seg.step;
  const r0 = Math.max(s, Math.round((0.012 * K.fx) / Math.max(0.2, z0) / s) * s);
  for (const r of [r0, r0 * 2]) {
    const cu = Math.round(u / s) * s, cv = Math.round(v / s) * s;
    let n = 0;
    for (let y = cv - r; y <= cv + r; y += s) {
      if (y < 0 || y >= reg.h) continue;
      for (let x = cu - r; x <= cu + r; x += s) {
        if (x < 0 || x >= reg.w) continue;
        const i = y * reg.w + x;
        if (maskBuf[i] === seg.tag && n < win.length) win[n++] = depthAt(reg, i);
      }
    }
    if (n >= 2) {
      const a = win.subarray(0, n).sort();
      return a[Math.floor(n * 0.3)] / 1000;
    }
  }
  return NaN;
}

function cloudPoints(reg, seg, K, max = 9000) {
  if (!seg.n) return new Float32Array(0);
  const s = seg.step;
  const sub = s * s; // mỗi ô lưới có tới s×s điểm ảnh
  const every = Math.max(1, Math.ceil((seg.n * sub) / max));
  const out = new Float32Array(Math.ceil((seg.n * sub) / every) * 3 + 3);
  let k = 0, c = 0;
  const push = (x, y, mm) => {
    if (c++ % every) return;
    const z = mm / 1000;
    out[k++] = ((x - K.cx) / K.fx) * z;
    out[k++] = ((y - K.cy) / K.fy) * z;
    out[k++] = z;
  };
  for (let y = seg.y0; y <= seg.y1; y += s) {
    for (let x = seg.x0; x <= seg.x1; x += s) {
      const i = y * reg.w + x;
      if (maskBuf[i] !== seg.tag) continue;
      const zc = depthAt(reg, i);
      push(x, y, zc);
      // các điểm ảnh còn lại trong ô: nhận nếu liền mạch độ sâu với điểm đại diện
      for (let dy = 0; dy < s; dy++) {
        for (let dx = 0; dx < s; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx, yy = y + dy;
          if (xx >= reg.w || yy >= reg.h) continue;
          const mm = depthAt(reg, yy * reg.w + xx);
          if (validMm(mm) && Math.abs(mm - zc) <= 6 + zc * 0.012) push(xx, yy, mm);
        }
      }
    }
  }
  return out.subarray(0, k);
}

// Tịnh tiến 3D đưa khung xương (a*W) khớp với các điểm 3D đo được: trung vị từng trục rồi
// trung bình các khớp gần trung vị (< 3 cm) để loại khớp bị che / đo sai.
function solveRoot3D(P, ok, W, a) {
  const cs = [], ws = [];
  let palm = 0;
  for (let i = 0; i < 21; i++) {
    if (!ok[i]) continue;
    cs.push([P[i * 3] - a * W[i].x, P[i * 3 + 1] - a * W[i].y, P[i * 3 + 2] - a * W[i].z]);
    ws.push(JOINT_W[i]);
    if (PALM.includes(i)) palm++;
  }
  if (cs.length < 4 || palm < 2) return null;
  const T0 = [0, 1, 2].map((k) => weightedMedian(cs.map((c) => c[k]), ws));
  let sw = 0;
  const T = [0, 0, 0];
  cs.forEach((c, j) => {
    if (Math.hypot(c[0] - T0[0], c[1] - T0[1], c[2] - T0[2]) > 0.03) return;
    sw += ws[j];
    for (let k = 0; k < 3; k++) T[k] += ws[j] * c[k];
  });
  if (sw > 0) for (let k = 0; k < 3; k++) T[k] /= sw;
  else T.splice(0, 3, ...T0);
  return { x: T[0], y: T[1], z: T[2], inliers: sw };
}

function weightedMedian(vals, ws) {
  const idx = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
  const total = ws.reduce((s, w) => s + w, 0);
  let acc = 0;
  for (const i of idx) {
    acc += ws[i];
    if (acc >= total / 2) return vals[i];
  }
  return vals[idx[idx.length >> 1]];
}

// ------------------------------------------------------------------ hooks called by the app

function activeTrack(video) {
  const tr = video?.srcObject?.getVideoTracks?.()[0];
  if (!tr) return null;
  if (tr.label !== st.activeLabel) {
    st.activeLabel = tr.label;
    const s = tr.getSettings?.() || {};
    st.activeSize = s.width ? `${s.width}×${s.height}` : '';
  }
  return tr;
}

function process(result, video) {
  const now = performance.now();
  st.lastProcessAt = now;
  st.applied = false;
  st.lastHands = [];
  if (!S.enabled) return void (st.reason = 'disabled');
  const dev = device();
  if (!dev) return void (st.reason = st.wsState === 'open' ? 'no_stream' : 'no_bridge');
  const tr = activeTrack(video);
  st.usingDepthCam = !!tr && DEPTH_CAM_LABEL.test(tr.label);
  if (!tr) return void (st.reason = 'no_camera');
  if (!st.usingDepthCam && dev.backend !== 'mock') return void (st.reason = 'camera_mismatch');
  const f = pickFrame(result.timestamp);
  if (!f) return void (st.reason = 'stale');
  const reg = registered(f);
  const K = intrinsics(reg);
  const a = appSettings().handScale || 1;
  updateCrop(video, reg);
  if (st.calib) collectCalib(result, reg, now);
  st.reason = 'ok';
  st.lastReg = reg;
  st.lastK = K;
  ensureBuffers(reg.w * reg.h);

  const hands = [];
  result.landmarks.forEach((L, h) => {
    if (!L || L.length < 21 || h > 3) return;
    const side = result.handedness?.[h]?.name === 'Left' ? 'Left' : 'Right';
    const uv = L.map((p) => toDepthUV(p.x, p.y, reg.w, reg.h));
    const seed = palmSeed(reg, uv, st.locks[side], now);
    hands.push({ L, h, side, uv, seed, W: result.worldLandmarks?.[h] });
  });
  // Tay gần camera nhận điểm trước, tay kia không lấy lại được các điểm đó.
  hands.sort((p, q) => (Number.isFinite(p.seed.z) ? p.seed.z : 9) - (Number.isFinite(q.seed.z) ? q.seed.z : 9));

  for (const H of hands) {
    const { L, uv, side, seed, W } = H;
    const viz = { side, uv: uv.map(([u, v]) => [u / reg.w, v / reg.h, false]), n: 0, valid: 0, cloud: null, joints: null, seg: null };
    st.lastHands.push(viz);
    const lock = st.locks[side];
    if (!Number.isFinite(seed.z)) {
      if (lock) lock.misses++;
      continue;
    }
    const seg = segmentHand(reg, uv, seed.z, stampBase + H.h, K);
    viz.seg = seg;
    viz.n = seg.n;
    if (seg.n < 30) continue;
    const P = new Float32Array(63);
    const ok = new Uint8Array(21);
    for (let i = 0; i < 21; i++) {
      const z = surfaceDepth(reg, seg, uv[i][0], uv[i][1], K, seed.z);
      if (!Number.isFinite(z)) continue;
      const zj = z + SKIN_M;
      P[i * 3] = ((uv[i][0] - K.cx) / K.fx) * zj;
      P[i * 3 + 1] = ((uv[i][1] - K.cy) / K.fy) * zj;
      P[i * 3 + 2] = zj;
      ok[i] = 1;
      viz.valid++;
      viz.uv[i][2] = true;
    }
    let T = W && W.length >= 21 ? solveRoot3D(P, ok, W, a) : null;
    if (T && S.refineJoints) {
      for (let i = 1; i < 21; i++) {
        if (!ok[i]) continue;
        const rx = P[i * 3] - (a * W[i].x + T.x), ry = P[i * 3 + 1] - (a * W[i].y + T.y), rz = P[i * 3 + 2] - (a * W[i].z + T.z);
        if (Math.hypot(rx, ry, rz) > 0.035) continue; // khớp bị che / lệch sang bề mặt khác
        W[i].x += (S.jointStrength * rx) / a;
        W[i].y += (S.jointStrength * ry) / a;
        W[i].z += (S.jointStrength * rz) / a;
      }
      T = solveRoot3D(P, ok, W, a) || T;
    }
    st.marks.set(L, { P, ok });
    // Cập nhật khoá độ sâu
    const zc = seg.c[2];
    if (!lock || seed.relock || now - lock.t > LOCK_MS) st.locks[side] = { z: zc, vz: 0, t: now, misses: 0 };
    else {
      const dt = Math.max(1, now - lock.t) / 1000;
      lock.vz = lock.vz * 0.6 + ((zc - lock.z) / dt) * 0.4;
      lock.z = zc;
      lock.t = now;
      lock.misses = seed.predicted ? lock.misses + 1 : 0;
    }
    viz.locked = !!seed.locked;
    viz.cloud = cloudPoints(reg, seg, K);
    if (T && W) viz.joints = W.map((p) => [a * p.x + T.x, a * p.y + T.y, a * p.z + T.z]);
    st.lastHandStats[side] = { valid: viz.valid, n: seg.n, z3d: T ? T.z : NaN, z2d: NaN, at: now, locked: viz.locked, L };
    if (T) st.applied = true;
  }
}

// ------------------------------------------------------------------ tỉ lệ khung & tự căn chỉnh

// Ảnh màu khác tỉ lệ với ảnh độ sâu (vd 1280×720 so với 640×480): ảnh màu là phần giữa của cảm biến,
// cùng bề ngang, bị cắt bớt chiều dọc (hoặc ngược lại).
function updateCrop(video, reg) {
  const vw = video?.videoWidth, vh = video?.videoHeight;
  if (!vw || !vh) return;
  const ca = vw / vh, da = reg.w / reg.h;
  st.crop = Math.abs(ca - da) < 0.02 ? [1, 1] : ca > da ? [1, da / ca] : [ca / da, 1];
}

// Điểm mẫu của một bàn tay (toạ độ chuẩn hoá ảnh màu): 21 khớp + trung điểm các đốt.
function calibSamples(L) {
  const out = [];
  for (const p of L) out.push(p.x, p.y);
  for (const [a, b] of BONES) out.push((L[a].x + L[b].x) / 2, (L[a].y + L[b].y) / 2);
  return Float32Array.from(out);
}

function startCalib() {
  if (['disabled', 'no_bridge', 'no_stream', 'no_camera', 'camera_mismatch'].includes(st.reason) || !st.reason) {
    const why = (REASON[st.reason]?.[1] || 'camera 3D chưa sẵn sàng').toLowerCase();
    return toast(`Chưa tự căn chỉnh được: ${why}.`);
  }
  st.calib = { start: performance.now(), last: 0, frames: [] };
  toast('Tự căn chỉnh: xoè 1–2 bàn tay trước camera (cách 50–80 cm), cử động nhẹ khoảng 3 giây…');
  render();
}

function collectCalib(result, reg, now) {
  const c = st.calib;
  if (now - c.start > 12000) {
    st.calib = null;
    toast(c.frames.length ? 'Tự căn chỉnh: thấy tay quá ít, chưa đổi gì. Thử lại khi tay ở giữa khung hình.' : 'Tự căn chỉnh: không thấy bàn tay nào, chưa đổi gì.');
    return;
  }
  if (now - c.last < 220 || !result.landmarks?.length) return;
  const hands = result.landmarks.filter((L) => L && L.length >= 21).map(calibSamples);
  if (!hands.length) return;
  c.last = now;
  c.frames.push({ reg, hands });
  if (c.frames.length >= 12) {
    st.calib = null;
    toast('Đã thu đủ mẫu, đang tính căn chỉnh…');
    setTimeout(() => finishCalib(c.frames), 60);
  }
}

// Điểm khớp của một bộ tham số: tỉ lệ điểm mẫu nằm trên cùng một bề mặt (bàn tay) mà bề mặt đó
// phải ở trước nền xung quanh ít nhất 4 cm. Lệch ra nền thì điểm rơi vào nền -> không có tương phản.
const calibZ = new Float32Array(64);
const calibB = new Float32Array(64);
function sampleMm(reg, u, v) {
  const x = Math.round(u), y = Math.round(v);
  if (x < 1 || y < 1 || x >= reg.w - 1 || y >= reg.h - 1) return 0;
  const c = depthAt(reg, y * reg.w + x);
  if (validMm(c)) return c;
  let best = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const mm = depthAt(reg, (y + dy) * reg.w + x + dx);
      if (validMm(mm) && (!best || mm < best)) best = mm;
    }
  }
  return best;
}
function calibScore(frames, ox, oy, sc) {
  let score = 0, cnt = 0;
  for (const { reg, hands } of frames) {
    for (const P of hands) {
      const n = P.length / 2;
      cnt++;
      let cx = 0, cy = 0;
      for (let i = 0; i < 21; i++) (cx += P[i * 2]), (cy += P[i * 2 + 1]);
      cx /= 21;
      cy /= 21;
      let nz = 0, nb = 0;
      for (let i = 0; i < n; i++) {
        const [u, v] = mapUV(P[i * 2], P[i * 2 + 1], reg.w, reg.h, ox, oy, sc);
        const mm = sampleMm(reg, u, v);
        if (mm) calibZ[nz++] = mm;
        if (i < 21) {
          // điểm phía ngoài bàn tay (đẩy ra xa tâm tay gấp đôi)
          const [ub, vb] = mapUV(2 * P[i * 2] - cx, 2 * P[i * 2 + 1] - cy, reg.w, reg.h, ox, oy, sc);
          const mb = sampleMm(reg, ub, vb);
          calibB[nb++] = mb || MAX_MM;
        }
      }
      if (nz < n * 0.3) continue;
      const zs = calibZ.slice(0, nz).sort();
      const zf = zs[nz >> 2]; // phần trước (gần camera) của các điểm = bề mặt bàn tay
      const bs = calibB.subarray(0, nb).sort();
      const zb = bs[Math.floor(nb * 0.6)];
      if (zb - zf < 40) continue;
      const tol = 30 + zf * 0.02;
      let inl = 0;
      for (let i = 0; i < nz; i++) if (Math.abs(calibZ[i] - zf) < tol) inl++;
      // mẫu mép ngón: lệch khỏi trục đốt 0.6 × nửa bề rộng ngón (~5 mm) về hai phía
      const off = (0.0055 * (reg.w / 2 / Math.tan(((device()?.hfovDeg || 60) * Math.PI) / 360))) / (zf / 1000);
      let edge = 0, ne = 0;
      for (let k = 4; k < BONES.length; k++) {
        const [a, b] = BONES[k];
        if (a === 0 || (a === 5 && b === 9) || (a === 9 && b === 13) || (a === 13 && b === 17)) continue; // bỏ cạnh lòng bàn tay
        const [ua, va] = mapUV(P[a * 2], P[a * 2 + 1], reg.w, reg.h, ox, oy, sc);
        const [ub, vb] = mapUV(P[b * 2], P[b * 2 + 1], reg.w, reg.h, ox, oy, sc);
        const dx = ub - ua, dy = vb - va, l = Math.hypot(dx, dy) || 1;
        const nx = (-dy / l) * off, ny = (dx / l) * off, mx = (ua + ub) / 2, my = (va + vb) / 2;
        for (const sgn of [1, -1]) {
          const mm = sampleMm(reg, mx + sgn * nx, my + sgn * ny);
          ne++;
          if (mm && Math.abs(mm - zf) < tol) edge++;
        }
      }
      // mẫu ngoài đầu ngón: đi tiếp theo hướng đốt cuối ~14 mm phải ra khỏi bàn tay
      let tipOut = 0, nt = 0;
      for (const [a, b] of [[3, 4], [7, 8], [11, 12], [15, 16], [19, 20]]) {
        const [ua, va] = mapUV(P[a * 2], P[a * 2 + 1], reg.w, reg.h, ox, oy, sc);
        const [ub, vb] = mapUV(P[b * 2], P[b * 2 + 1], reg.w, reg.h, ox, oy, sc);
        const dx = ub - ua, dy = vb - va, l = Math.hypot(dx, dy) || 1;
        const mm = sampleMm(reg, ub + (dx / l) * off * 2.6, vb + (dy / l) * off * 2.6);
        nt++;
        if (!mm || mm - zf > tol) tipOut++;
      }
      score += (inl / n) * 0.4 + (ne ? edge / ne : 0) * 0.35 + (tipOut / nt) * 0.25;
    }
  }
  return cnt ? score / cnt : 0;
}

function finishCalib(frames) {
  const t0 = performance.now();
  const before = calibScore(frames, S.offX, S.offY, S.scale);
  // Lưới thô rồi lưới mịn; kết quả = tâm của vùng có điểm cao nhất (điểm số thường bằng nhau trên
  // một dải vài điểm ảnh, lấy tâm dải thì chấm khớp nằm giữa ngón chứ không sát mép).
  const scoreOf = (ox, oy, sc) => calibScore(frames, ox, oy, sc) - Math.abs(sc - S.scale) * 0.4;
  let best = { s: before, ox: S.offX, oy: S.offY, sc: S.scale };
  const inRange = (ox, oy, sc) => ox >= -0.1 && ox <= 0.1 && oy >= -0.1 && oy <= 0.1 && sc >= 0.85 && sc <= 1.15;
  for (let sc = 0.88; sc <= 1.121; sc += 0.03)
    for (let ox = -0.1; ox <= 0.1001; ox += 0.01)
      for (let oy = -0.1; oy <= 0.1001; oy += 0.01) {
        const s = scoreOf(ox, oy, sc);
        if (s > best.s + 1e-9) best = { s, ox, oy, sc };
      }
  const fine = [];
  const c = { ...best };
  for (let sc = c.sc - 0.03; sc <= c.sc + 0.0301; sc += 0.005)
    for (let ox = c.ox - 0.014; ox <= c.ox + 0.0141; ox += 0.002)
      for (let oy = c.oy - 0.014; oy <= c.oy + 0.0141; oy += 0.002) {
        if (!inRange(ox, oy, sc)) continue;
        const s = scoreOf(ox, oy, sc);
        fine.push([s, ox, oy, sc]);
        if (s > best.s) best = { s, ox, oy, sc };
      }
  const top = fine.filter((f) => f[0] >= best.s - 0.005);
  if (top.length) {
    // tỉ lệ: trong vùng điểm cao, giữ gần giá trị hiện tại nhất; lệch ngang/dọc: tâm vùng ở tỉ lệ đó
    const sc0 = top.reduce((b, f) => (Math.abs(f[3] - S.scale) < Math.abs(b - S.scale) ? f[3] : b), top[0][3]);
    const row = top.filter((f) => Math.abs(f[3] - sc0) < 1e-6);
    const m = (k) => row.reduce((t, f) => t + f[k], 0) / row.length;
    const cen = { ox: m(1), oy: m(2), sc: sc0 };
    const sCen = scoreOf(cen.ox, cen.oy, cen.sc);
    if (sCen >= best.s - 0.02) best = { s: Math.max(sCen, best.s), ...cen };
  }
  best.s = calibScore(frames, best.ox, best.oy, best.sc);
  const r3 = (x) => Math.round(x * 1000) / 1000;
  console.info('[depth3d] tự căn chỉnh', { before, after: best.s, ms: Math.round(performance.now() - t0), frames: frames.length, ...best });
  if (best.s < 0.35) return toast(`Tự căn chỉnh: chưa đủ chắc chắn (khớp ${(best.s * 100) | 0}%), giữ nguyên căn chỉnh cũ. Thử lại với tay xoè, cách xa nền phía sau.`);
  if (best.s <= before + 0.01) return toast(`Căn chỉnh hiện tại đã tốt (khớp ${(before * 100) | 0}%).`);
  Object.assign(S, { offX: r3(best.ox), offY: r3(best.oy), scale: r3(best.sc) });
  saveSettings();
  syncInputs();
  render();
  toast(`Đã tự căn chỉnh: khớp ${(before * 100) | 0}% → ${(best.s * 100) | 0}% (lệch ngang ${S.offX}, dọc ${S.offY}, tỉ lệ ${S.scale}).`);
}

// Thay vị trí gốc bàn tay (hệ camera) bằng tịnh tiến 3D khớp với point cloud.
// Tham số giống hàm gốc: (landmarks 2D, worldLandmarks, rộng, cao, FOV, handScale, out, sai số gốc).
function refine(L, W, n, r, fovDeg, a, o, err) {
  try {
    if (!S.enabled || !Number.isFinite(err)) return err;
    const m = st.marks.get(L);
    if (!m) return err;
    const T = solveRoot3D(m.P, m.ok, W, a);
    if (!T || T.z < 0.15 || T.z > 3) return err;
    const z2 = o.z, t = S.trust;
    o.set(o.x + (T.x - o.x) * t, o.y + (T.y - o.y) * t, z2 + (T.z - z2) * t);
    for (const s of Object.values(st.lastHandStats)) if (s && s.L === L) s.z2d = z2;
    const fpx = n / 2 / Math.tan((fovDeg * Math.PI) / 360);
    const N = Math.min(L.length, W.length);
    let e2 = 0;
    for (let i = 0; i < N; i++) {
      const Z = Math.max(0.001, a * W[i].z + o.z);
      const du = ((a * W[i].x + o.x) / Z) * fpx + n / 2 - L[i].x * n;
      const dv = ((a * W[i].y + o.y) / Z) * fpx + r / 2 - L[i].y * r;
      e2 += du * du + dv * dv;
    }
    return Math.sqrt(e2 / Math.max(1, N));
  } catch (e) {
    console.warn('[depth3d] refine failed', e);
    return err;
  }
}

// Khi có camera 3D: chọn camera màu của nó và dùng 640×480 (khớp khung độ sâu đã căn chỉnh).
function constrain(c) {
  try {
    if (!S.enabled) return c;
    let id = c.deviceId?.exact;
    const depthCams = st.cams.filter((d) => DEPTH_CAM_LABEL.test(d.label));
    if (!id && S.preferDepthCam && device() && depthCams[0]) {
      id = depthCams[0].deviceId;
      c = { ...c, deviceId: { exact: id }, facingMode: undefined };
    }
    const cam = st.cams.find((d) => d.deviceId === id);
    if (cam && DEPTH_CAM_LABEL.test(cam.label)) {
      const dv = device();
      const w = dv?.calib?.color?.w || 640, h = dv?.calib?.color?.h || 480;
      c = { ...c, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } };
    }
  } catch (e) {
    console.warn('[depth3d] constrain failed', e);
  }
  return c;
}

async function refreshCams() {
  try {
    st.cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch {
    st.cams = [];
  }
  render();
}

function switchToDepthCam() {
  const cam = st.cams.find((d) => DEPTH_CAM_LABEL.test(d.label));
  const sel = document.getElementById('camera-select');
  if (!cam || !sel) return toast('Trình duyệt không thấy camera màu của camera 3D. Hãy bật camera một lần để cấp quyền rồi thử lại.');
  if (![...sel.options].some((o) => o.value === cam.deviceId)) sel.add(new Option(cam.label, cam.deviceId));
  sel.value = cam.deviceId;
  sel.dispatchEvent(new Event('change'));
  toast(`Đã chuyển sang ${cam.label}`);
}

function applyFov(deg) {
  const input = document.querySelector('[data-setting="fovDeg"]');
  if (!input) return;
  input.value = String(Math.round(deg));
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('change'));
  toast(`FOV = ${Math.round(deg)}°`);
}

function toast(text) {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  box.append(el);
  setTimeout(() => el.remove(), 3500);
}

// ------------------------------------------------------------------ UI

const VERDICT = {
  ok: ['ok', 'Cảm biến độ sâu đã có driver và sẵn sàng.'],
  driver_missing: ['err', 'Cảm biến độ sâu chưa có driver — Windows mới chỉ nhận phần camera màu.'],
  device_error: ['err', 'Cảm biến độ sâu đang báo lỗi. Rút ra cắm lại, đổi cổng USB hoặc cài lại driver.'],
  depth_not_found: ['warn', 'Thấy camera của hãng camera 3D nhưng không thấy phần cảm biến độ sâu. Thử rút ra cắm lại.'],
  no_device: ['warn', 'Không thấy camera 3D nào cắm vào máy.'],
};
const ROLE = { depth: 'Độ sâu', color: 'Màu', audio: 'Âm thanh', usb: 'USB', other: 'Khác' };

function bridgeErrorText(err) {
  if (!err) return '';
  if (err === 'no_sdk') return 'Không tìm thấy thư viện đọc độ sâu: Orbbec/Xtion cần OpenNI2.dll trong depth3d\\OpenNI2, RealSense cần pyrealsense2 (CHAY-CAMERA-3D.bat tự cài).';
  if (err.includes('openni_dll_missing')) return 'Không tìm thấy OpenNI2.dll. Giải nén gói OpenNI SDK của Orbbec vào thư mục depth3d\\OpenNI2.';
  if (err.includes('openni_no_device')) return 'OpenNI không mở được camera — thường do chưa cài driver Orbbec, hoặc camera đang bị chương trình khác (Orbbec Viewer…) giữ.';
  if (err.includes('depth_timeout')) return 'Camera không gửi khung hình độ sâu. Rút ra cắm lại hoặc đổi cổng USB.';
  if (err.includes('module_missing')) return 'Thiếu thư viện Python. Chạy lại CHAY-CAMERA-3D.bat để tự cài.';
  return err;
}

const REASON = {
  disabled: ['', 'Đang tắt'],
  no_bridge: ['warn', 'Chưa chạy cầu nối'],
  no_stream: ['err', 'Không có độ sâu'],
  no_camera: ['warn', 'Chờ bật camera'],
  camera_mismatch: ['warn', 'Sai camera màu'],
  stale: ['warn', 'Độ sâu bị trễ'],
  ready: ['ok', 'Sẵn sàng'],
  no_hand: ['ok', 'Chờ thấy tay'],
  ok: ['ok', 'Đang đo'],
};
const CODE_TEXT = {
  1: 'thiết bị chưa được cấu hình đúng', 10: 'thiết bị không khởi động được', 18: 'cần cài lại driver',
  22: 'thiết bị đang bị tắt (Disabled)', 24: 'thiết bị chưa sẵn sàng / thiếu driver', 28: 'chưa cài driver',
  31: 'Windows không tải được driver', 39: 'driver bị hỏng hoặc thiếu', 43: 'Windows đã dừng thiết bị vì nó báo lỗi',
  45: 'thiết bị đã bị rút ra', 52: 'driver chưa được ký số',
};

let ui = null;

function css() {
  const s = document.createElement('style');
  s.textContent = `
#depth3d{z-index:7;width:340px;padding:12px 14px;position:absolute;top:84px;bottom:12px;right:12px;overflow-y:auto;font-size:12.5px}
#depth3d[hidden]{display:none}
#depth3d header{display:flex;justify-content:space-between;align-items:center}
#depth3d h2{margin:0;font-size:16px}
#depth3d .group{border-top:1px solid var(--line);margin-top:12px;padding-top:10px}
#depth3d h3{text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:0 0 8px;font-size:12px;font-weight:600}
#depth3d .chk{display:grid;grid-template-columns:10px 1fr;gap:4px 8px;align-items:start;margin:0 0 6px}
#depth3d .chk i{width:8px;height:8px;border-radius:50%;background:#5b6575;margin-top:5px}
#depth3d .chk.ok i{background:var(--green);box-shadow:0 0 8px var(--green)}
#depth3d .chk.warn i{background:var(--gold)}
#depth3d .chk.err i{background:var(--danger)}
#depth3d .chk small{display:block;color:var(--muted);font-size:11.5px;line-height:1.4}
#depth3d .verdict{border-radius:10px;padding:8px 10px;margin:8px 0;background:#ffffff0d;border:1px solid var(--line);line-height:1.45}
#depth3d .verdict.err{border-color:#ff6b6b66;background:#ff6b6b14}
#depth3d .verdict.ok{border-color:#46ff9a55;background:#46ff9a10}
#depth3d .verdict.warn{border-color:#ffd34a55;background:#ffd34a10}
#depth3d .verdict ol{margin:6px 0 0;padding-left:18px}
#depth3d .btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
#depth3d canvas{width:100%;aspect-ratio:4/3;background:#000;border-radius:9px;display:block;touch-action:none;cursor:grab}
#depth3d .seg{display:flex;gap:4px;margin-bottom:6px}
#depth3d .seg button{flex:1;padding:5px 8px;font-size:12px}
#depth3d label.toggle{display:flex;gap:8px;align-items:center;margin:6px 0}
#depth3d label.range{display:block;margin:8px 0}
#depth3d label.range input{width:100%}
#depth3d output{float:right;font-family:var(--mono);color:var(--muted)}
#depth3d .mono{font-family:var(--mono);font-size:11.5px}
#depth3d code{font-family:var(--mono);font-size:11px;background:#ffffff12;border-radius:4px;padding:0 4px}
@media (max-width:720px){#depth3d{width:auto;inset:64px 8px 8px}}`;
  document.head.append(s);
}

function buildUi() {
  css();
  const pills = document.querySelector('#topbar .pills');
  const pill = document.createElement('span');
  pill.className = 'pill';
  pill.id = 'st-depth';
  pill.title = 'Camera 3D (độ sâu)';
  pill.innerHTML = '<i></i><b>3D</b>';
  pill.style.cursor = 'pointer';
  pills?.append(pill);

  const btn = document.createElement('button');
  btn.id = 'btn-depth3d';
  btn.textContent = '🧊 Camera 3D';
  btn.title = 'Camera 3D: kiểm tra kết nối, căn chỉnh độ sâu';
  const settingsBtn = document.getElementById('btn-settings');
  settingsBtn?.parentElement?.insertBefore(btn, settingsBtn);

  const panel = document.createElement('aside');
  panel.id = 'depth3d';
  panel.className = 'glass';
  panel.hidden = true;
  panel.innerHTML = `
<header><h2>Camera 3D</h2><button class="icon close" data-close="depth3d">✕</button></header>
<div class="group">
  <h3>Kết nối thiết bị</h3>
  <div id="d3-checks"></div>
  <div id="d3-verdict"></div>
  <div class="btns">
    <button id="d3-recheck">🔍 Kiểm tra lại kết nối</button>
    <button id="d3-usecam">📷 Dùng camera màu của camera 3D</button>
    <button id="d3-fov" hidden></button>
  </div>
</div>
<div class="group">
  <h3>Bàn tay trong không gian 3D</h3>
  <div class="seg"><button data-view="cloud">Point cloud 3D</button><button data-view="depth">Ảnh độ sâu</button></div>
  <canvas id="d3-canvas" width="320" height="240"></canvas>
  <p class="mono" id="d3-hands" style="margin:6px 0 0"></p>
</div>
<div class="group">
  <h3>Dùng độ sâu</h3>
  <label class="toggle"><input type="checkbox" data-d3="enabled"> Bật camera 3D</label>
  <label class="toggle"><input type="checkbox" data-d3="refineJoints"> Chỉnh độ sâu từng khớp ngón</label>
  <label class="toggle"><input type="checkbox" data-d3="preferDepthCam"> Tự chọn camera màu của camera 3D khi bật camera</label>
  <label class="range">Mức tin độ sâu đo được <output></output><input type="range" data-d3="trust" min="0" max="1" step="0.05"></label>
  <label class="range">Độ mạnh chỉnh từng khớp <output></output><input type="range" data-d3="jointStrength" min="0" max="1" step="0.05"></label>
  <label class="range">Độ dày vùng khoá quanh tay (m) <output></output><input type="range" data-d3="band" min="0.06" max="0.25" step="0.01"></label>
</div>
<div class="group">
  <h3>Căn chỉnh ảnh màu ↔ độ sâu</h3>
  <small style="color:var(--muted)">Chỉ cần khi chấm khớp không nằm trên bàn tay trong ảnh độ sâu.</small>
  <label class="range">Lệch ngang <output></output><input type="range" data-d3="offX" min="-0.1" max="0.1" step="0.002"></label>
  <label class="range">Lệch dọc <output></output><input type="range" data-d3="offY" min="-0.1" max="0.1" step="0.002"></label>
  <label class="range">Tỉ lệ <output></output><input type="range" data-d3="scale" min="0.85" max="1.15" step="0.005"></label>
  <div class="btns"><button id="d3-autoalign">🎯 Tự căn chỉnh</button><button id="d3-resetalign">Đặt lại căn chỉnh</button></div>
</div>`;
  document.getElementById('app')?.append(panel);

  const open = () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      document.getElementById('settings')?.setAttribute('hidden', '');
      refreshCams();
      if (st.wsState === 'open') send({ type: 'check' });
    }
    render();
  };
  btn.addEventListener('click', open);
  pill.addEventListener('click', open);
  panel.querySelector('[data-close]').addEventListener('click', () => (panel.hidden = true));
  panel.querySelector('#d3-recheck').addEventListener('click', () => {
    refreshCams();
    if (st.wsState === 'open') {
      send({ type: 'check' });
      toast('Đang kiểm tra lại thiết bị…');
    } else {
      st.retryMs = 500;
      disconnect();
      connect();
      toast('Đang thử kết nối lại cầu nối camera 3D…');
    }
  });
  panel.querySelector('#d3-usecam').addEventListener('click', switchToDepthCam);
  const viewBtns = panel.querySelectorAll('[data-view]');
  const syncView = () => viewBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === S.view));
  viewBtns.forEach((b) => b.addEventListener('click', () => {
    S.view = b.dataset.view;
    saveSettings();
    syncView();
  }));
  syncView();
  bindViewControls(panel.querySelector('#d3-canvas'));
  panel.querySelector('#d3-fov').addEventListener('click', (e) => applyFov(Number(e.currentTarget.dataset.fov)));
  panel.querySelector('#d3-autoalign').addEventListener('click', startCalib);
  panel.querySelector('#d3-resetalign').addEventListener('click', () => {
    Object.assign(S, { offX: 0, offY: 0, scale: 1 });
    saveSettings();
    syncInputs();
  });
  panel.querySelectorAll('[data-d3]').forEach((el) => {
    el.addEventListener('input', () => {
      const k = el.dataset.d3;
      S[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
      saveSettings();
      if (k === 'enabled') S.enabled ? connect() : disconnect();
      syncInputs();
      render();
    });
  });
  syncInputs();
  ui = {
    panel,
    pill,
    checks: panel.querySelector('#d3-checks'),
    verdict: panel.querySelector('#d3-verdict'),
    fov: panel.querySelector('#d3-fov'),
    usecam: panel.querySelector('#d3-usecam'),
    canvas: panel.querySelector('#d3-canvas'),
    hands: panel.querySelector('#d3-hands'),
  };
  setInterval(render, 500);
  requestAnimationFrame(drawLoop);
}

function syncInputs() {
  document.querySelectorAll('#depth3d [data-d3]').forEach((el) => {
    const v = S[el.dataset.d3];
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = String(v);
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = Number(v).toFixed(Number(el.step) < 0.01 ? 3 : 2);
  });
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const row = (cls, title, detail = '') => `<div class="chk ${cls}"><i></i><div>${title}${detail ? `<small>${detail}</small>` : ''}</div></div>`;

function render() {
  if (!ui) return;
  const b = st.bridge;
  const dev = device();
  const fps = st.fpsTimes.length;

  // Pill trên thanh trên cùng
  const tracking = performance.now() - st.lastProcessAt < 1000;
  const [pcls, ptext] = !S.enabled ? REASON.disabled
    : st.wsState !== 'open' ? REASON.no_bridge
      : !dev ? REASON.no_stream
        : !tracking ? REASON.ready
          : st.reason === 'ok' && !st.applied ? REASON.no_hand : REASON[st.reason] || REASON.no_bridge;
  ui.pill.className = `pill ${pcls}`;
  ui.pill.querySelector('b').textContent = `3D · ${ptext}${pcls === 'ok' ? ` ${fps}fps` : ''}`;
  if (ui.panel.hidden) return;

  const out = [];
  // 1. Thiết bị USB (từ cầu nối)
  const check = b?.check;
  if (check?.devices?.length) {
    for (const d of check.devices.filter((d) => d.role !== 'usb')) {
      out.push(row(d.ok ? 'ok' : 'err', `${esc(d.name)} <span class="mono">(${ROLE[d.role] || d.role})</span>`,
        `${esc(d.vendor)} · VID ${d.vid} PID ${d.pid} · ${d.ok ? 'hoạt động bình thường' : `lỗi ${d.code}: ${esc(CODE_TEXT[d.code] || d.problem)}`}`));
    }
  } else if (check) {
    out.push(row('warn', 'Không thấy camera 3D nào cắm qua USB'));
  } else {
    out.push(row('', 'Thiết bị USB: chưa kiểm tra', 'Cần chạy cầu nối (CHAY-CAMERA-3D.bat) hoặc KIEM-TRA-CAMERA-3D.bat.'));
  }
  // 2. Camera trong trình duyệt
  const depthCams = st.cams.filter((d) => DEPTH_CAM_LABEL.test(d.label));
  const labelsHidden = st.cams.length && st.cams.every((d) => !d.label);
  out.push(row(depthCams.length ? 'ok' : labelsHidden ? 'warn' : 'err', 'Camera màu trong trình duyệt',
    depthCams.length ? esc(depthCams.map((d) => d.label).join(', '))
      : labelsHidden ? 'Bật camera một lần và cho phép quyền để xem tên camera.'
        : `Không thấy. Có: ${esc(st.cams.map((d) => d.label || 'camera').join(', ') || 'không có camera')}`));
  if (st.activeLabel) {
    out.push(row(st.usingDepthCam ? 'ok' : 'warn', `Đang dùng: ${esc(st.activeLabel)} ${st.activeSize ? `<span class="mono">${st.activeSize}</span>` : ''}`,
      st.usingDepthCam ? '' : 'Độ sâu chỉ khớp với camera màu của chính camera 3D. Bấm “Dùng camera màu của camera 3D”.'));
  }
  // 3. Cầu nối
  out.push(row(st.wsState === 'open' ? 'ok' : 'warn', `Cầu nối camera 3D: ${st.wsState === 'open' ? 'đã kết nối' : st.wsState === 'off' ? 'đang tắt' : 'chưa kết nối'}`,
    st.wsState === 'open' ? `ws://127.0.0.1:${S.port}` : 'Mở <code>CHAY-CAMERA-3D.bat</code> và để cửa sổ đó chạy.'));
  // 4. Luồng độ sâu
  if (b) {
    if (dev) {
      const f = st.frames[st.frames.length - 1];
      out.push(row(fps > 5 ? 'ok' : 'warn', `Luồng độ sâu: ${esc(dev.name)} <span class="mono">${dev.backend}</span>`,
        `${f ? `${f.w}×${f.h}` : '—'} · ${fps} fps · trễ ${Math.round(st.latencyMs)} ms · căn chỉnh ${dev.registered ? 'phần cứng' : dev.calib?.color ? 'theo thông số camera' : 'thủ công'}${dev.registrationNote ? ` (${esc(dev.registrationNote)})` : ''}`));
    } else {
      out.push(row('err', 'Luồng độ sâu: chưa có', esc(bridgeErrorText(b.error)) || 'Đang mở thiết bị…'));
    }
  }
  ui.checks.innerHTML = out.join('');

  // Kết luận + hướng dẫn sửa
  let v = '';
  if (dev && st.usingDepthCam && st.applied) v = `<div class="verdict ok">Camera 3D đang hoạt động: vị trí và độ sâu bàn tay được đo trực tiếp.</div>`;
  else if (check && check.verdict && check.verdict !== 'ok') {
    const [cls, text] = VERDICT[check.verdict] || ['warn', check.verdict];
    const orbbec = check.devices?.some((d) => d.vid === '2BC5');
    const steps = check.verdict === 'driver_missing' && orbbec
      ? `<ol><li>Tải <b>OpenNI SDK</b> (OpenNI2) cho Windows từ trang Orbbec Developers.</li><li>Giải nén, chạy file cài driver <code>SensorDriver_*.exe</code> trong thư mục Driver (quyền Admin).</li><li>Rút camera ra cắm lại, bấm “Kiểm tra lại kết nối”.</li><li>Giải nén thư mục SDK (có <code>OpenNI2.dll</code>) vào <code>depth3d\\OpenNI2</code> rồi chạy lại <code>CHAY-CAMERA-3D.bat</code>.</li></ol>`
      : check.verdict === 'driver_missing' && check.devices?.some((d) => d.vid === '8086')
        ? '<ol><li>Cài Intel RealSense SDK 2.0.</li><li>Rút camera ra cắm lại.</li></ol>' : '';
    v = `<div class="verdict ${cls}">${text}${steps}</div>`;
  } else if (dev && !st.usingDepthCam && st.activeLabel) v = `<div class="verdict warn">Đang nhận độ sâu nhưng camera màu đang dùng không phải của camera 3D.</div>`;
  else if (st.wsState !== 'open' && S.enabled) v = `<div class="verdict warn">Chưa kết nối cầu nối. Mở <code>CHAY-CAMERA-3D.bat</code> trong thư mục ứng dụng (cần Python). Nếu chưa cắm camera 3D, ứng dụng vẫn chạy bằng webcam như cũ.</div>`;
  ui.verdict.innerHTML = v;

  ui.usecam.hidden = !depthCams.length || st.usingDepthCam;
  const hf = dev?.hfovDeg;
  const appFov = appSettings().fovDeg;
  if (hf && Math.abs(hf - appFov) > 2) {
    ui.fov.hidden = false;
    ui.fov.dataset.fov = String(hf);
    ui.fov.textContent = `📐 Dùng FOV ${hf.toFixed(1)}° của camera 3D (đang ${Math.round(appFov)}°)`;
  } else ui.fov.hidden = true;

  const hs = ['Left', 'Right'].map((side) => {
    const s = st.lastHandStats[side];
    const name = side === 'Left' ? 'Tay trái' : 'Tay phải';
    if (!s || performance.now() - s.at > 600) return `${name}: —`;
    const z3 = Number.isFinite(s.z3d) ? `${s.z3d.toFixed(2)} m` : '—';
    const z2 = Number.isFinite(s.z2d) ? ` (2D: ${s.z2d.toFixed(2)})` : '';
    return `${name}: ${s.locked ? '🔒' : '○'} ${s.n} điểm cloud · ${s.valid}/21 khớp · ${z3}${z2}`;
  });
  ui.hands.innerHTML = hs.join('<br>');
}

// Bảng màu: gần = ấm, xa = lạnh
const LUT = (() => {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    lut[i * 3] = 255 * Math.min(1, Math.max(0, 1.6 - 2.2 * t));
    lut[i * 3 + 1] = 255 * Math.min(1, Math.max(0, 1 - 2.4 * Math.abs(t - 0.45)));
    lut[i * 3 + 2] = 255 * Math.min(1, Math.max(0, 2.2 * t - 0.6));
  }
  return lut;
})();
const HAND_RGB = { Left: [124, 200, 255], Right: [255, 180, 138] };
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

let lastDraw = 0;
let img = null;
const view = { yaw: 0.65, pitch: 0.3, zoom: 1, drag: null };

function bindViewControls(cv) {
  cv.addEventListener('pointerdown', (e) => {
    view.drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, pitch: view.pitch };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!view.drag) return;
    view.yaw = view.drag.yaw + (e.clientX - view.drag.x) * 0.01;
    view.pitch = Math.max(-1.4, Math.min(1.4, view.drag.pitch + (e.clientY - view.drag.y) * 0.01));
  });
  cv.addEventListener('pointerup', () => (view.drag = null));
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.zoom = Math.max(0.4, Math.min(4, view.zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
  }, { passive: false });
  cv.addEventListener('dblclick', () => Object.assign(view, { yaw: 0.65, pitch: 0.3, zoom: 1 }));
}

function placeholder(ctx, W, H, text) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#95a1b2';
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, W / 2, H / 2);
}

function drawLoop(t) {
  requestAnimationFrame(drawLoop);
  if (!ui || ui.panel.hidden || t - lastDraw < 66) return;
  lastDraw = t;
  const cv = ui.canvas, ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const f = st.frames[st.frames.length - 1];
  if (!f) return placeholder(ctx, W, H, 'Chưa có ảnh độ sâu');
  const reg = registered(f);
  const fresh = performance.now() - st.lastProcessAt < 500;
  if (S.view === 'cloud') drawCloud(ctx, W, H, reg, fresh);
  else drawDepth(ctx, W, H, reg, fresh);
}

// Ảnh độ sâu (xám) + vùng bàn tay đã khoá (màu theo tay) + điểm khớp.
function drawDepth(ctx, W, H, reg, fresh) {
  img ??= ctx.createImageData(W, H);
  const px = img.data;
  const sameFrame = fresh && st.lastReg === reg;
  const tags = new Map(sameFrame ? st.lastHands.filter((h) => h.seg).map((h) => [h.seg.tag, HAND_RGB[h.side]]) : []);
  for (let y = 0; y < H; y++) {
    const sy = Math.floor((y * reg.h) / H);
    for (let x = 0; x < W; x++) {
      const sx = Math.floor((x * reg.w) / W);
      const i = sy * reg.w + sx;
      const mm = depthAt(reg, i);
      const o = (y * W + x) * 4;
      let col = null;
      if (tags.size) {
        // mặt nạ chỉ có ở lưới bước 2: dò điểm lưới gần nhất
        const gi = (sy - (sy & 1)) * reg.w + (sx - (sx & 1));
        col = tags.get(maskBuf[i]) || tags.get(maskBuf[gi]);
      }
      if (col) {
        px[o] = col[0];
        px[o + 1] = col[1];
        px[o + 2] = col[2];
      } else if (!validMm(mm)) {
        px[o] = px[o + 1] = px[o + 2] = 0;
      } else if (tags.size) {
        const g = 150 - Math.min(110, ((mm - 300) / 2500) * 110); // nền: xám
        px[o] = px[o + 1] = px[o + 2] = g;
      } else {
        const li = Math.min(255, Math.max(0, Math.round(((mm - 300) / 1300) * 255))) * 3;
        px[o] = LUT[li];
        px[o + 1] = LUT[li + 1];
        px[o + 2] = LUT[li + 2];
      }
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (!fresh) return;
  for (const hnd of st.lastHands) {
    for (const [u, v, ok] of hnd.uv) {
      ctx.beginPath();
      ctx.arc(u * W, v * H, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = ok ? '#46ff9a' : '#ff6b6b';
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
  }
}

// Point cloud 3D: cloud của từng bàn tay + khung xương đã khớp; nền/vật khác hiện mờ.
function drawCloud(ctx, W, H, reg, fresh) {
  ctx.fillStyle = '#05070a';
  ctx.fillRect(0, 0, W, H);
  const K = st.lastK || intrinsics(reg);
  const hands = fresh ? st.lastHands.filter((h) => h.cloud && h.cloud.length) : [];
  let C = [0, 0, 0.7];
  if (hands.length) {
    C = [0, 0, 0];
    for (const h of hands) for (let k = 0; k < 3; k++) C[k] += h.seg.c[k] / hands.length;
  }
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const scale = (H / 0.45) * view.zoom; // ~45 cm vừa khung
  const proj = (x, y, z) => {
    const dx = x - C[0], dy = y - C[1], dz = z - C[2];
    const x1 = cy * dx - sy * dz, z1 = sy * dx + cy * dz;
    const y2 = cp * dy - sp * z1, z2 = sp * dy + cp * z1;
    const p = 1 / (1 + z2 * 0.8);
    return [W / 2 + x1 * scale * p, H / 2 + y2 * scale * p, z2];
  };
  // Bối cảnh: nền và vật xung quanh (đã bị loại) – chấm mờ
  const step = 6;
  const sameFrame = fresh && st.lastReg === reg;
  ctx.fillStyle = 'rgba(149,161,178,0.28)';
  for (let y = 0; y < reg.h; y += step) {
    for (let x = 0; x < reg.w; x += step) {
      const i = y * reg.w + x;
      const mm = depthAt(reg, i);
      if (!validMm(mm) || (sameFrame && maskBuf[i] >= stampBase)) continue;
      const z = mm / 1000;
      if (Math.abs(z - C[2]) > 0.6) continue;
      const [u, v] = proj(((x - K.cx) / K.fx) * z, ((y - K.cy) / K.fy) * z, z);
      ctx.fillRect(u, v, 1.2, 1.2);
    }
  }
  // Cloud của từng bàn tay
  for (const h of hands) {
    const [r, g, b] = HAND_RGB[h.side];
    const pts = h.cloud;
    for (let k = 0; k < pts.length; k += 3) {
      const [u, v, d] = proj(pts[k], pts[k + 1], pts[k + 2]);
      const shade = Math.max(0.45, Math.min(1, 0.8 - d * 2.5));
      ctx.fillStyle = `rgb(${(r * shade) | 0},${(g * shade) | 0},${(b * shade) | 0})`;
      ctx.fillRect(u - 0.8, v - 0.8, 1.7, 1.7);
    }
    if (!h.joints) continue;
    const J = h.joints.map((p) => proj(p[0], p[1], p[2]));
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const [p, q] of BONES) {
      ctx.moveTo(J[p][0], J[p][1]);
      ctx.lineTo(J[q][0], J[q][1]);
    }
    ctx.stroke();
    J.forEach(([u, v], i) => {
      ctx.beginPath();
      ctx.arc(u, v, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = h.uv[i][2] ? '#46ff9a' : '#ff6b6b';
      ctx.fill();
    });
  }
  ctx.fillStyle = '#95a1b2';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(hands.length ? 'Kéo để xoay · lăn để phóng to · nhấp đúp để đặt lại' : 'Đưa tay vào khung hình', 8, H - 8);
}

// ------------------------------------------------------------------ start

globalThis.__depth3d = { process, refine, constrain, settings: S, state: st, check: () => send({ type: 'check' }) };

function start() {
  buildUi();
  refreshCams();
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshCams);
  connect();
  // Cập nhật danh sách camera sau khi người dùng cấp quyền (nhãn camera mới hiện ra).
  document.getElementById('start-camera')?.addEventListener('click', () => setTimeout(refreshCams, 2500));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
