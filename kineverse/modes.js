// Kineverse MODE cho Hand Physics Lab: MOVE → ROTATE → SCALE (giống Kineverse AI Core).
//
// - Đổi mode: cử chỉ HAI NGÓN (trỏ + giữa duỗi, nhẫn + út gập) bằng tay KHÔNG cầm vật,
//   phím M, hoặc bấm nút "MODE" trên thanh trên cùng.
// - MOVE   : như ứng dụng gốc, vật bám theo tay.
// - ROTATE : đang cầm vật -> vật đứng yên tại chỗ; kéo tay ngang = xoay quanh trục dọc,
//            kéo tay lên/xuống = lật, đưa tay tới/lui = nghiêng.
// - SCALE  : đang cầm vật -> vật đứng yên; kéo tay lên = to ra, xuống = nhỏ lại (0,3×–2,6×).
//            Đổi cả hình hiển thị lẫn khối va chạm; khối lượng giữ nguyên.
// - Backspace (Đặt lại) hoặc vật rơi khỏi bàn -> vật về kích thước gốc.
//
// Không sửa bundle của ứng dụng: chỉ bọc grasp.drive() / objects.place() của window.__lab.
// Gỡ bỏ: xoá dòng <script ... kineverse/modes.js> trong index.html.

const MODES = ['MOVE', 'ROTATE', 'SCALE'];
const ROT_GAIN = 14; // rad mỗi mét tay di chuyển (10 cm ≈ 80°)
const SCALE_GAIN = 8; // hệ số mũ mỗi mét (10 cm lên ≈ ×2.2)
const SCALE_MIN = 0.3;
const SCALE_MAX = 2.6;
const SCALE_STEP = 0.01; // chỉ dựng lại collider khi tỉ lệ đổi > 1%
const TWO_HOLD_MS = 250; // giữ cử chỉ hai ngón bao lâu mới đổi mode
const TWO_COOLDOWN_MS = 900;
const INFO_MS = 300; // ô MODE hiện góc/tỉ lệ khi vật vừa được điều khiển trong khoảng này

const st = {
  mode: 0,
  ctl: new Map(), // obj -> {mode, anchorPos, anchorQuat, handRef, baseScale, seen}
  scale: new WeakMap(), // obj -> tỉ lệ hiện tại
  orig: new WeakMap(), // collider -> {fields, trans, mass}
  origRadius: new WeakMap(), // obj -> spec.radius gốc
  two: { Left: { since: -1, armed: true }, Right: { since: -1, armed: true } },
  lastSwitch: -1e9,
  lab: null,
};

// ---------- toán quaternion nhỏ (không phụ thuộc THREE) ----------
function qAxis(ax, ay, az, ang) {
  const s = Math.sin(ang / 2);
  return [ax * s, ay * s, az * s, Math.cos(ang / 2)];
}
function qMul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- đổi kích thước vật (hình + collider) ----------
const SHAPE_FIELDS = ['radius', 'halfHeight', 'borderRadius'];
function snapshotCollider(c) {
  let o = st.orig.get(c);
  if (o) return o;
  const sh = c.shape;
  o = {
    fields: {},
    he: sh.halfExtents ? { x: sh.halfExtents.x, y: sh.halfExtents.y, z: sh.halfExtents.z } : null,
    verts: sh.vertices ? Float32Array.from(sh.vertices) : null,
    trans: c.translationWrtParent?.() ?? null,
    mass: c.mass(),
  };
  for (const f of SHAPE_FIELDS) if (typeof sh[f] === 'number') o.fields[f] = sh[f];
  st.orig.set(c, o);
  return o;
}
function setObjScale(lab, obj, s) {
  const cur = st.scale.get(obj) ?? 1;
  if (Math.abs(s - cur) < 1e-6) return;
  for (const c of obj.colliders) {
    const o = snapshotCollider(c);
    c.clearShapeCache();
    const sh = c.shape; // bản mới, sửa trường rồi gán lại
    for (const f in o.fields) sh[f] = o.fields[f] * s;
    if (o.he) sh.halfExtents = { x: o.he.x * s, y: o.he.y * s, z: o.he.z * s };
    if (o.verts) {
      const v = new Float32Array(o.verts.length);
      for (let i = 0; i < v.length; i++) v[i] = o.verts[i] * s;
      sh.vertices = v;
    }
    c.setShape(sh);
    if (o.trans) c.setTranslationWrtParent({ x: o.trans.x * s, y: o.trans.y * s, z: o.trans.z * s });
    c.setMass(o.mass);
  }
  obj.body.recomputeMassPropertiesFromColliders?.();
  obj.body.wakeUp();
  if (!st.origRadius.has(obj)) st.origRadius.set(obj, obj.spec.radius);
  obj.spec.radius = st.origRadius.get(obj) * s;
  const view = lab.objectViews?.views.find((v) => v.obj === obj);
  view?.group.scale.setScalar(s);
  st.scale.set(obj, s);
}

// ---------- điều khiển vật đang cầm theo mode ----------
function driveHook(lab, origDrive) {
  return function (obj, tPos, tQuat, vel, mult, dt) {
    const mode = MODES[st.mode];
    const now = performance.now();
    let c = st.ctl.get(obj);
    if (!c || c.mode !== mode) {
      if (c && mode === 'MOVE') this.pendingRebase?.add(obj); // về MOVE: neo lại để vật không giật
      c = {
        mode,
        anchorPos: [obj.pos.x, obj.pos.y, obj.pos.z],
        anchorQuat: [obj.quat.x, obj.quat.y, obj.quat.z, obj.quat.w],
        handRef: [tPos.x, tPos.y, tPos.z],
        baseScale: st.scale.get(obj) ?? 1,
        seen: now,
      };
      st.ctl.set(obj, c);
    }
    c.seen = now;
    if (mode === 'MOVE') return origDrive.call(this, obj, tPos, tQuat, vel, mult, dt);

    const dx = tPos.x - c.handRef[0], dy = tPos.y - c.handRef[1], dz = tPos.z - c.handRef[2];
    if (mode === 'ROTATE') {
      const q = qMul(qMul(qAxis(0, 1, 0, dx * ROT_GAIN), qMul(qAxis(1, 0, 0, -dy * ROT_GAIN), qAxis(0, 0, 1, -dz * ROT_GAIN))), c.anchorQuat);
      const n = Math.hypot(...q);
      tQuat.set(q[0] / n, q[1] / n, q[2] / n, q[3] / n);
      c.info = `${Math.round((dx * ROT_GAIN * 180) / Math.PI)}° / ${Math.round((-dy * ROT_GAIN * 180) / Math.PI)}°`;
    } else {
      const s = clamp(c.baseScale * Math.exp(dy * SCALE_GAIN), SCALE_MIN, SCALE_MAX);
      const cur = st.scale.get(obj) ?? 1;
      if (Math.abs(s - cur) / cur > SCALE_STEP) setObjScale(lab, obj, s);
      tQuat.set(...c.anchorQuat);
      c.info = `×${(st.scale.get(obj) ?? 1).toFixed(2)}`;
    }
    // Giữ vật tại điểm neo. Ghi đè vào targetPos của grasp để kiểm tra "tuột tay" không thả vật.
    tPos.set(c.anchorPos[0], c.anchorPos[1], c.anchorPos[2]);
    vel.set(0, 0, 0);
    return origDrive.call(this, obj, tPos, tQuat, vel, mult, dt);
  };
}

// ---------- giao diện ----------
let pill, banner, bannerTimer = 0;
function buildUi() {
  const css = document.createElement('style');
  css.textContent = `
    #kv-mode{cursor:pointer;font-weight:600;letter-spacing:.04em;user-select:none}
    #kv-mode[data-mode=MOVE] i{background:#33d6ff} #kv-mode[data-mode=ROTATE] i{background:#ffcf4a}
    #kv-mode[data-mode=SCALE] i{background:#5dffa8}
    #kv-banner{position:fixed;left:50%;top:22%;transform:translate(-50%,-50%) scale(.9);padding:14px 30px;
      border-radius:14px;font:700 28px/1.2 'JetBrains Mono',monospace;letter-spacing:.12em;color:#fff;
      background:rgba(15,20,28,.72);border:1px solid rgba(255,255,255,.18);backdrop-filter:blur(8px);
      opacity:0;pointer-events:none;transition:opacity .18s,transform .18s;z-index:50;text-align:center}
    #kv-banner small{display:block;font:500 13px 'Be Vietnam Pro',sans-serif;letter-spacing:0;opacity:.75;margin-top:4px}
    #kv-banner.on{opacity:1;transform:translate(-50%,-50%) scale(1)}`;
  document.head.appendChild(css);
  pill = document.createElement('span');
  pill.className = 'pill';
  pill.id = 'kv-mode';
  pill.title = 'Kineverse MODE: bấm, phím M, hoặc giơ HAI NGÓN (tay không cầm vật) để đổi MOVE → ROTATE → SCALE';
  pill.innerHTML = '<i></i><b></b>';
  pill.addEventListener('click', () => cycle('nút'));
  (document.querySelector('#topbar .pills') ?? document.body).appendChild(pill);
  banner = document.createElement('div');
  banner.id = 'kv-banner';
  document.body.appendChild(banner);
  refreshPill();
}
const HINT = {
  MOVE: 'Cầm vật: vật đi theo tay',
  ROTATE: 'Cầm vật rồi kéo tay: ngang = xoay, lên/xuống = lật',
  SCALE: 'Cầm vật rồi kéo tay lên = to, xuống = nhỏ',
};
function refreshPill() {
  if (!pill) return;
  const m = MODES[st.mode];
  pill.dataset.mode = m;
  let extra = '';
  for (const c of st.ctl.values()) if (c.info && performance.now() - c.seen < INFO_MS) extra = ' · ' + c.info;
  pill.querySelector('b').textContent = `MODE · ${m}${extra}`;
}
function cycle(src) {
  st.mode = (st.mode + 1) % MODES.length;
  st.lastSwitch = performance.now();
  const m = MODES[st.mode];
  banner.innerHTML = `MODE · ${m}<small>${HINT[m]}${src ? ` (${src})` : ''}</small>`;
  banner.classList.add('on');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => banner.classList.remove('on'), 1300);
  refreshPill();
}

// ---------- cử chỉ hai ngón ----------
function isTwoFingers(f) {
  const c = f.curl;
  return c[1] < 0.35 && c[2] < 0.35 && c[3] > 0.55 && c[4] > 0.55 && f.pinch < 0.4;
}
function watchGestures(lab) {
  const tick = () => {
    requestAnimationFrame(tick);
    try {
      refreshPill();
      if (lab.mode === 'mouse') return;
      const now = performance.now();
      for (const side of ['Left', 'Right']) {
        const f = lab.frames?.[side];
        const g = st.two[side];
        const free = !lab.grasp.hands[side]?.held;
        if (!f || !free || !isTwoFingers(f)) {
          g.since = -1;
          g.armed = true;
          continue;
        }
        if (g.since < 0) g.since = now;
        if (g.armed && now - g.since > TWO_HOLD_MS && now - st.lastSwitch > TWO_COOLDOWN_MS) {
          g.armed = false; // phải bỏ cử chỉ rồi giơ lại mới đổi tiếp
          cycle(side === 'Left' ? 'tay trái ✌' : 'tay phải ✌');
        }
      }
    } catch (e) {
      console.warn('[kineverse-modes]', e);
    }
  };
  requestAnimationFrame(tick);
}

// ---------- khởi động ----------
function install(lab) {
  st.lab = lab;
  const g = lab.grasp;
  g.drive = driveHook(lab, g.drive);
  const origRelease = g.release;
  g.release = function (hand, t, reason) {
    const obj = hand.held?.obj;
    const r = origRelease.call(this, hand, t, reason);
    if (obj && !this.isHeld(obj)) st.ctl.delete(obj); // thả hẳn -> lần cầm sau neo lại từ đầu
    return r;
  };
  const origPlace = lab.objects.place.bind(lab.objects);
  lab.objects.place = (obj) => {
    st.ctl.delete(obj);
    if ((st.scale.get(obj) ?? 1) !== 1) setObjScale(lab, obj, 1);
    return origPlace(obj);
  };
  buildUi();
  watchGestures(lab);
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'm' || e.key === 'M') cycle('phím M');
  });
  globalThis.__kvModes = {
    get mode() {
      return MODES[st.mode];
    },
    setMode(m) {
      const i = MODES.indexOf(String(m).toUpperCase());
      if (i >= 0) {
        st.mode = (i + MODES.length - 1) % MODES.length;
        cycle('');
      }
    },
    scaleOf: (obj) => st.scale.get(obj) ?? 1,
    setScale: (obj, s) => setObjScale(lab, obj, clamp(s, SCALE_MIN, SCALE_MAX)),
  };
  console.info('[kineverse-modes] đã gắn vào Hand Physics Lab');
}

(function waitLab() {
  const lab = window.__lab;
  if (lab?.grasp && lab.objects && lab.objectViews) install(lab);
  else setTimeout(waitLab, 100);
})();
