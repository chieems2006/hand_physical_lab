// Camera 3D (camera đo độ sâu) cho Hand Physics Lab.
//
// Nhận ảnh độ sâu từ cầu nối depth3d/bridge.py (WebSocket 127.0.0.1:8766), lấy độ sâu thật tại
// từng điểm khớp MediaPipe và dùng nó để:
//   1) đặt khoảng cách bàn tay tới camera (thay cho ước lượng từ kích thước tay trên ảnh 2D),
//   2) chỉnh độ sâu tương đối của từng khớp (ngón cong về phía camera, v.v.).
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
  port: 8766,
};
const SKIN_M = 0.008; // bề mặt da nằm trước tâm khớp khoảng 8 mm
const MIN_MM = 150;
const MAX_MM = 3000;
const MAX_FRAME_AGE_MS = 200;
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
  marks: new WeakMap(), // landmarks array -> {d: Float32Array(21)}
  lastHands: [], // for preview overlay & panel: {uv: [[u,v,valid]], valid, z2d, z3d}
  lastHandStats: { Left: null, Right: null },
  applied: false, // depth used on the most recent tracker frame
  lastProcessAt: -1e9,
  reason: '',
  appSettings: { handScale: 1, fovDeg: 60 },
  appSettingsAt: 0,
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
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

const toDepthUV = (x, y, w, h) => [((x - 0.5) * S.scale + 0.5 + S.offX) * w, ((y - 0.5) * S.scale + 0.5 + S.offY) * h];

// Lấy độ sâu (m) tại điểm ảnh; ưu tiên phần gần camera trong cửa sổ nhỏ để không lẫn nền
// khi điểm khớp nằm sát mép ngón tay.
const win = new Float32Array(49);
function sampleDepth(reg, u, v) {
  const k = reg.mm ? 1 : unitMm();
  const r = Math.max(1, Math.round(reg.w / 320));
  const cu = Math.round(u), cv = Math.round(v);
  let n = 0;
  for (let dy = -r; dy <= r; dy++) {
    const y = cv + dy;
    if (y < 0 || y >= reg.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const x = cu + dx;
      if (x < 0 || x >= reg.w) continue;
      const mm = reg.data[y * reg.w + x] * k;
      if (mm >= MIN_MM && mm <= MAX_MM && n < win.length) win[n++] = mm;
    }
  }
  if (n < 3) return NaN;
  const a = win.subarray(0, n).sort();
  return a[Math.floor(n * 0.3)] / 1000;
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

// Ước lượng độ sâu của gốc toạ độ worldLandmarks (m) từ các mẫu độ sâu.
function solveRootZ(d, W, a) {
  const pick = (ids) => {
    const v = [], w = [];
    for (const i of ids) if (Number.isFinite(d[i])) v.push(d[i] + SKIN_M - a * W[i].z), w.push(JOINT_W[i]);
    return { v, w };
  };
  let { v, w } = pick(PALM);
  if (v.length < 3) ({ v, w } = pick(JOINT_W.map((_, i) => i)));
  if (v.length < 4) return NaN;
  return weightedMedian(v, w);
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
  st.lastProcessAt = performance.now();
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
  const a = appSettings().handScale || 1;
  st.reason = 'ok';
  result.landmarks.forEach((L, h) => {
    if (!L || L.length < 21) return;
    const d = new Float32Array(21);
    const uv = [];
    let valid = 0;
    for (let i = 0; i < 21; i++) {
      const [u, v] = toDepthUV(L[i].x, L[i].y, reg.w, reg.h);
      d[i] = sampleDepth(reg, u, v);
      const ok = Number.isFinite(d[i]);
      valid += ok;
      uv.push([u / reg.w, v / reg.h, ok]);
    }
    const W = result.worldLandmarks?.[h];
    let rootZ = NaN;
    if (W && W.length >= 21) {
      rootZ = solveRootZ(d, W, a);
      if (S.refineJoints && Number.isFinite(rootZ)) {
        for (let i = 1; i < 21; i++) {
          if (!Number.isFinite(d[i])) continue;
          const r = d[i] + SKIN_M - a * W[i].z - rootZ;
          if (Math.abs(r) < 0.035) W[i].z += (S.jointStrength * r) / a; // bỏ qua điểm bị ngón khác che
        }
      }
    }
    st.marks.set(L, { d, rootZ });
    const side = result.handedness?.[h]?.name === 'Left' ? 'Left' : 'Right';
    st.lastHands.push({ uv, valid, side });
    st.lastHandStats[side] = { valid, z3d: rootZ, z2d: NaN, at: performance.now() };
    if (valid >= 4) st.applied = true;
  });
}

// Thay độ sâu gốc bàn tay bằng độ sâu đo được, rồi giải lại x/y với độ sâu đó.
// Tham số giống hàm gốc: (landmarks 2D, worldLandmarks, rộng, cao, FOV, handScale, out, sai số gốc).
function refine(L, W, n, r, fovDeg, a, o, err) {
  try {
    if (!S.enabled || !Number.isFinite(err)) return err;
    const m = st.marks.get(L);
    if (!m) return err;
    const z3 = solveRootZ(m.d, W, a);
    if (!Number.isFinite(z3) || z3 < 0.15 || z3 > 2.8) return err;
    const z2 = o.z;
    const z = z2 + (z3 - z2) * S.trust;
    const fpx = n / 2 / Math.tan((fovDeg * Math.PI) / 360);
    let sw = 0, sx = 0, sy = 0;
    const N = Math.min(L.length, W.length);
    for (let i = 0; i < N; i++) {
      const Z = a * W[i].z + z;
      if (Z < 0.05) continue;
      const w = JOINT_W[i] ?? 1;
      sx += w * (((L[i].x * n - n / 2) * Z) / fpx - a * W[i].x);
      sy += w * (((L[i].y * r - r / 2) * Z) / fpx - a * W[i].y);
      sw += w;
    }
    if (!sw) return err;
    o.set(sx / sw, sy / sw, z);
    let e2 = 0;
    for (let i = 0; i < N; i++) {
      const Z = Math.max(0.001, a * W[i].z + o.z);
      const du = ((a * W[i].x + o.x) / Z) * fpx + n / 2 - L[i].x * n;
      const dv = ((a * W[i].y + o.y) / Z) * fpx + r / 2 - L[i].y * r;
      e2 += du * du + dv * dv;
    }
    for (const s of Object.values(st.lastHandStats)) if (s && s.z3d === m.rootZ) s.z2d = z2;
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
#depth3d canvas{width:100%;aspect-ratio:4/3;background:#000;border-radius:9px;display:block}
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
  <h3>Ảnh độ sâu · điểm khớp</h3>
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
</div>
<div class="group">
  <h3>Căn chỉnh ảnh màu ↔ độ sâu</h3>
  <small style="color:var(--muted)">Chỉ cần khi chấm khớp không nằm trên bàn tay trong ảnh độ sâu.</small>
  <label class="range">Lệch ngang <output></output><input type="range" data-d3="offX" min="-0.1" max="0.1" step="0.002"></label>
  <label class="range">Lệch dọc <output></output><input type="range" data-d3="offY" min="-0.1" max="0.1" step="0.002"></label>
  <label class="range">Tỉ lệ <output></output><input type="range" data-d3="scale" min="0.85" max="1.15" step="0.005"></label>
  <div class="btns"><button id="d3-resetalign">Đặt lại căn chỉnh</button></div>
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
  panel.querySelector('#d3-fov').addEventListener('click', (e) => applyFov(Number(e.currentTarget.dataset.fov)));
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
    const z2 = Number.isFinite(s.z2d) ? ` (ước lượng 2D ${s.z2d.toFixed(2)} m)` : '';
    return `${name}: ${s.valid}/21 điểm có độ sâu · ${z3}${z2}`;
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

let lastDraw = 0;
let img = null;
function drawLoop(t) {
  requestAnimationFrame(drawLoop);
  if (!ui || ui.panel.hidden || t - lastDraw < 100) return;
  lastDraw = t;
  const cv = ui.canvas, ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const f = st.frames[st.frames.length - 1];
  if (!f) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#95a1b2';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Chưa có ảnh độ sâu', W / 2, H / 2);
    return;
  }
  const reg = registered(f);
  const k = reg.mm ? 1 : unitMm();
  img ??= ctx.createImageData(W, H);
  const px = img.data;
  for (let y = 0; y < H; y++) {
    const sy = Math.floor((y * reg.h) / H) * reg.w;
    for (let x = 0; x < W; x++) {
      const mm = reg.data[sy + Math.floor((x * reg.w) / W)] * k;
      const o = (y * W + x) * 4;
      if (mm < MIN_MM || mm > MAX_MM) {
        px[o] = px[o + 1] = px[o + 2] = 0;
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
  for (const hnd of st.lastHands) {
    for (const [u, v, ok] of hnd.uv) {
      ctx.beginPath();
      ctx.arc(u * W, v * H, 3, 0, Math.PI * 2);
      ctx.fillStyle = ok ? '#46ff9a' : '#ff6b6b';
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
  }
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
