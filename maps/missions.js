// Hệ thống Nhiệm vụ (Missions) cho Hand Physics Lab:
// - sandbox       : Tự do tương tác (đạo cụ theo từng Map)
// - color-match   : Đặt hộp màu vào ô tương ứng (3 cấp độ khó)
// - math-sum      : Gắp các hộp ô tính có tổng bằng Mục tiêu (VD: Tổng = 8), hỗ trợ:
//                   + Không giới hạn số hộp (unlimited)
//                   + Giới hạn ĐÚNG K hộp (exact - đặt vào từng ô tính [Ô 1] + [Ô 2] = 8)
//                   + Giới hạn TỐI ĐA K hộp (max - tối đa K hộp trong khay tính tổng)
// - cockpit-power : Nhiệm vụ Sci-Fi Nạp Lõi Năng Lượng Khoang Lái (khớp cả Màu sắc & Công suất kW)

import { COLOR_PALETTE, makeCanvasTex, roundRect, hexAlpha } from './core.js';
import { getSciFiSandboxSpecs } from './environments.js';

export const MISSION_CATALOG = [
  {
    id: 'sandbox',
    name: 'Tự Do Khám Phá',
    short: 'Tự do',
    icon: '✋',
    desc: 'Cầm, ném, xếp chồng tự do với bộ vật thể vật lý đặc trưng của từng Map.',
  },
  {
    id: 'color-match',
    name: 'Ghép Hộp Màu Vào Ô',
    short: 'Hộp màu',
    icon: '🎨',
    desc: 'Gắp từng hộp màu đặt đúng vào ô màu tương ứng trên mặt bàn điều khiển.',
  },
  {
    id: 'math-sum',
    name: 'Gắp Hộp Ô Tính (Tổng Số)',
    short: 'Ô tính tổng',
    icon: '🔢',
    desc: 'Chọn và gắp các hộp số sao cho tổng bằng mục tiêu (VD: Tổng = 8). Hỗ trợ không giới hạn hoặc giới hạn số hộp!',
  },
  {
    id: 'cockpit-power',
    name: 'Nạp Năng Lượng Khoang Lái',
    short: 'Nạp lõi Sci-Fi',
    icon: '🚀',
    desc: 'Lắp đúng lõi năng lượng (khớp cả Màu hệ thống & Công suất kW) vào khoang lái để kích hoạt động cơ siêu thanh.',
  },
];

const NUMBER_COLORS = [
  '#38bdf8',
  '#22c55e',
  '#f59e0b',
  '#fb7185',
  '#a855f7',
  '#06b6d4',
  '#f97316',
  '#6366f1',
  '#14b8a6',
];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Sinh danh sách các con số trên hộp sao cho LUÔN có ít nhất 2 tổ hợp giải được bài toán
function generateMathNumbers(target, limitMode, boxLimit) {
  const nums = [];

  if (limitMode === 'exact') {
    const k = Math.max(2, Math.min(4, boxLimit));
    // Tổ hợp nghiệm 1 gồm đúng k hộp
    const sol1 = randomPartition(target, k);
    // Tổ hợp nghiệm 2 khác tổ hợp 1
    const sol2 = randomPartition(target, k, sol1[0]);
    nums.push(...sol1);
    for (const x of sol2) {
      if (nums.length < 7) nums.push(x);
    }
    while (nums.length < 8) {
      const n = 1 + Math.floor(Math.random() * Math.max(3, target - 1));
      nums.push(n);
    }
  } else if (limitMode === 'max') {
    const k = Math.max(2, Math.min(4, boxLimit));
    const sol2 = randomPartition(target, 2);
    const solK = randomPartition(target, Math.min(k, 3));
    nums.push(...sol2);
    for (const x of solK) {
      if (nums.length < 6) nums.push(x);
    }
    while (nums.length < 8) {
      const n = 1 + Math.floor(Math.random() * Math.max(3, target - 1));
      nums.push(n);
    }
  } else {
    // Không giới hạn số hộp: tạo nhiều cách cộng phong phú (2 hộp, 3 hộp, 4 hộp)
    if (target === 8) {
      return shuffle([1, 2, 2, 3, 4, 5, 6, 7]);
    }
    const sol2 = randomPartition(target, 2);
    const sol3 = randomPartition(target, 3);
    nums.push(...sol2, ...sol3);
    while (nums.length < 8) {
      const n = 1 + Math.floor(Math.random() * Math.max(4, target - 2));
      nums.push(n);
    }
  }
  return shuffle(nums.slice(0, 8));
}

function randomPartition(total, parts, avoidFirst = -1) {
  if (parts <= 1) return [Math.max(1, total)];
  for (let attempt = 0; attempt < 25; attempt++) {
    let rem = total;
    const out = [];
    let ok = true;
    for (let i = 0; i < parts - 1; i++) {
      const maxVal = rem - (parts - 1 - i);
      if (maxVal < 1) {
        ok = false;
        break;
      }
      const v = 1 + Math.floor(Math.random() * maxVal);
      out.push(v);
      rem -= v;
    }
    if (!ok || rem < 1) continue;
    out.push(rem);
    if (attempt < 20 && out[0] === avoidFirst) continue;
    return out;
  }
  // Dự phòng chia đều
  const base = Math.max(1, Math.floor(total / parts));
  const arr = Array(parts).fill(base);
  arr[parts - 1] = Math.max(1, total - base * (parts - 1));
  return arr;
}

export class MissionEngine {
  constructor(lab, T, objMgr, envMgr, sfx) {
    this.lab = lab;
    this.T = T;
    this.objMgr = objMgr;
    this.envMgr = envMgr;
    this.sfx = sfx;

    this.missionId = 'sandbox';
    this.round = 1;
    this.score = 0;
    this.completed = false;
    this.holdWinTimer = 0;
    this.startedAt = performance.now();
    this.elapsedSec = 0;

    // Tuỳ chọn các chế độ nhiệm vụ
    this.options = {
      colorLevel: 1, // 1 = 4 màu, 2 = 5 màu + hộp nhiễu, 3 = 6 màu
      targetSum: 8, // Mặc định Tổng = 8 theo đúng yêu cầu
      limitMode: 'unlimited', // 'unlimited' | 'exact' | 'max'
      boxLimit: 2, // Số hộp khi ở chế độ exact / max (2, 3, 4)
      gravityMult: 1, // 1 = 1g, 0.38 = Sao Hoả, 0.16 = Mặt Trăng
    };

    // Các thành phần 3D của nhiệm vụ (ô đích, khay tính tổng, biển hologram, pháo sáng)
    this.zoneGroup = new T.Group();
    this.zoneGroup.name = 'MissionZones';
    lab.renderer.scene.add(this.zoneGroup);

    this.slots = []; // Danh sách các ô đích đơn lẻ
    this.tray = null; // Khay tính tổng đa hộp
    this.holoBoard = null; // Bảng hiển thị phép tính 3D trên bàn
    this.fxRings = []; // Hiệu ứng vòng sáng khi khớp / chiến thắng
    this.lastSlotStates = new Map();
    this.lastHoloSignature = '';

    this.liveState = {
      title: 'Tự Do Khám Phá',
      subtitle: 'Tương tác tự do với các vật thể 3D trên bàn',
      progressText: '',
      equationText: '',
      statusKind: 'idle', // 'idle' | 'progress' | 'warn' | 'win'
      completed: false,
    };

    this.onStateChange = null;
  }

  setGravity(mult) {
    this.options.gravityMult = mult;
    this.lab.physics.world.gravity.y = -9.81 * mult;
    for (const o of this.lab.objects.objects) {
      o.body.wakeUp();
    }
  }

  clearZones() {
    this.lab.renderer.scene.remove(this.zoneGroup);
    this.objMgr.disposeGroup(this.zoneGroup);
    this.zoneGroup = new this.T.Group();
    this.zoneGroup.name = 'MissionZones';
    this.lab.renderer.scene.add(this.zoneGroup);
    this.slots = [];
    this.tray = null;
    this.holoBoard = null;
    this.fxRings = [];
    this.lastSlotStates.clear();
    this.lastHoloSignature = '';
  }

  startMission(missionId = this.missionId, customOpts = {}) {
    Object.assign(this.options, customOpts);
    this.missionId = missionId;
    this.completed = false;
    this.holdWinTimer = 0;
    this.startedAt = performance.now();
    this.elapsedSec = 0;

    this.clearZones();
    const isSciFi = this.envMgr.currentMapId !== 'classic-lab';

    if (missionId === 'sandbox') {
      if (this.envMgr.currentMapId === 'classic-lab') {
        this.objMgr.restoreClassicObjects();
      } else {
        this.objMgr.spawnCustomSpecs(getSciFiSandboxSpecs(this.envMgr.currentMapId));
      }
      this.liveState = {
        title: 'Tự Do Khám Phá',
        subtitle: isSciFi
          ? 'Thử nghiệm các lõi năng lượng, cầu plasma và bảng HoloPad trong không gian Sci-Fi.'
          : 'Cầm, ném, xếp chồng 24 vật thể vật lý cổ điển.',
        progressText: 'Chế độ tự do',
        equationText: '',
        statusKind: 'idle',
        completed: false,
      };
    } else if (missionId === 'color-match') {
      this.setupColorMatch(isSciFi);
    } else if (missionId === 'math-sum') {
      this.setupMathSum(isSciFi);
    } else if (missionId === 'cockpit-power') {
      this.setupCockpitPower(isSciFi);
    }

    this.setGravity(this.options.gravityMult);
    this.emitState();
  }

  nextRound() {
    this.round++;
    if (this.missionId === 'color-match') {
      this.options.colorLevel = ((this.options.colorLevel) % 3) + 1;
    } else if (this.missionId === 'math-sum') {
      const pool = [8, 9, 10, 11, 12, 14, 15];
      const candidates = pool.filter((x) => x !== this.options.targetSum);
      this.options.targetSum = candidates[Math.floor(Math.random() * candidates.length)];
    }
    this.startMission(this.missionId);
  }

  // =========================================================================
  // NHIỆM VỤ 1: ĐẶT HỘP MÀU VÀO Ô TƯƠNG ỨNG
  // =========================================================================
  setupColorMatch(isSciFi) {
    const lvl = this.options.colorLevel || 1;
    const count = lvl === 1 ? 4 : lvl === 2 ? 5 : 6;
    const chosen = COLOR_PALETTE.slice(0, count);

    // Tạo các ô màu ở hàng trên (z = -0.17)
    const span = count <= 4 ? 0.54 : count === 5 ? 0.64 : 0.72;
    const step = count > 1 ? span / (count - 1) : 0;
    const slotSize = count >= 6 ? 0.084 : 0.092;

    chosen.forEach((col, i) => {
      const x = -span / 2 + i * step;
      const z = -0.17;
      this.createTargetSlot({
        id: `cslot-${col.key}`,
        x,
        z,
        size: slotSize,
        colorHex: col.hex,
        title: `Ô ${col.name}`,
        icon: col.icon,
        expectColor: col.key,
      });
    });

    // Tạo hộp màu xáo trộn ở hàng trước (z = +0.05..+0.11)
    const boxColors = shuffle(chosen);
    // Ở màn 2, thêm 1 hộp màu "mồi" để thử thách khả năng phân loại
    if (lvl === 2 && COLOR_PALETTE[5]) {
      boxColors.push(COLOR_PALETTE[5]);
    }

    const bCount = boxColors.length;
    const bSpan = Math.min(0.68, (bCount - 1) * 0.115);
    const bStep = bCount > 1 ? bSpan / (bCount - 1) : 0;

    const specs = boxColors.map((col, idx) => {
      const bx = -bSpan / 2 + idx * bStep;
      const bz = 0.055 + (idx % 2) * 0.045;
      return {
        id: `cbox-${col.key}-${idx}`,
        kind: 'block',
        name: `Hộp màu ${col.name}`,
        material: isSciFi ? ' Tinh thể năng lượng' : 'Gỗ sơn màu',
        size: '5.2 × 5.2 × 5.2 cm',
        mass: 0.09,
        colorKey: col.key,
        colliders: [{ type: 'cuboid', hx: 0.024, hy: 0.024, hz: 0.024, border: 0.002 }],
        radius: 0.045,
        spawn: { pos: [bx, 0.027, bz], rot: [0, (idx - 2) * 0.14, 0] },
        visual: {
          style: isSciFi ? 'scifi-cube' : 'cube',
          size: 0.052,
          color: col.hex,
          label: col.icon,
          sublabel: col.name,
        },
      };
    });

    this.objMgr.spawnCustomSpecs(specs);
    this.liveState = {
      title: `Ghép Hộp Màu · Màn ${lvl}`,
      subtitle: `Đặt từng hộp màu vào đúng ô cùng màu trên mặt bàn (${count} ô màu).`,
      progressText: `0 / ${count} ô đúng`,
      equationText: '',
      statusKind: 'progress',
      completed: false,
    };
  }

  // =========================================================================
  // NHIỆM VỤ 2: GẮP HỘP Ô TÍNH (TỔNG BẰNG MỤC TIÊU - CÓ GIỚI HẠN / KHÔNG GIỚI HẠN HỘP)
  // =========================================================================
  setupMathSum(isSciFi) {
    const target = Math.max(3, Number(this.options.targetSum) || 8);
    const limitMode = this.options.limitMode || 'unlimited';
    const boxLimit = Math.max(2, Math.min(4, Number(this.options.boxLimit) || 2));

    const numbers = generateMathNumbers(target, limitMode, boxLimit);

    if (limitMode === 'exact') {
      // Tạo đúng K ô tính riêng biệt: [ Ô 1 ] + [ Ô 2 ] (+ [ Ô 3 ]) = [ MỤC TIÊU ]
      const spacing = boxLimit === 2 ? 0.17 : boxLimit === 3 ? 0.145 : 0.125;
      const totalW = (boxLimit - 1) * spacing;
      const startX = -totalW / 2 - 0.065;
      const z = -0.155;

      for (let i = 0; i < boxLimit; i++) {
        const sx = startX + i * spacing;
        this.createTargetSlot({
          id: `mslot-${i}`,
          x: sx,
          z,
          size: 0.09,
          colorHex: '#38bdf8',
          title: `Ô TÍNH ${i + 1}`,
          icon: '?',
          expectNumberSlot: true,
        });
        if (i < boxLimit - 1) {
          this.createOperatorGlyph('+', sx + spacing / 2, z, '#38bdf8');
        }
      }
      const eqX = startX + (boxLimit - 1) * spacing + spacing * 0.52;
      this.createOperatorGlyph('=', eqX, z, '#ffd34a');
      this.createTargetBadge(String(target), eqX + 0.082, z);

      // Bảng Hologram hiển thị phép cộng phía sau
      this.createHoloBoard(0, 0.082, -0.285, 0.48, 0.115);
    } else {
      // Khay tính tổng lớn (dùng cho Không giới hạn số hộp hoặc Giới hạn tối đa K hộp)
      this.createSumTray({
        x: 0,
        z: -0.155,
        w: 0.4,
        d: 0.165,
        target,
        limitMode,
        boxLimit,
      });
      this.createHoloBoard(0, 0.085, -0.285, 0.5, 0.12);
    }

    // Xếp 8 hộp số thành 2 hàng gọn gàng phía trước để dễ gắp bằng cả 2 tay
    const specs = numbers.map((num, idx) => {
      const row = idx < 4 ? 0 : 1;
      const col = idx % 4;
      const bx = -0.255 + col * 0.17;
      const bz = 0.025 + row * 0.095;
      const hex = NUMBER_COLORS[(num - 1) % NUMBER_COLORS.length];
      return {
        id: `num-${idx}-${num}`,
        kind: 'block',
        name: `Hộp số ${num}`,
        material: isSciFi ? 'Khối dữ liệu lượng tử' : 'Khối toán học',
        size: '5.0 × 5.0 × 5.0 cm',
        mass: 0.09,
        numValue: num,
        colliders: [{ type: 'cuboid', hx: 0.023, hy: 0.023, hz: 0.023, border: 0.002 }],
        radius: 0.044,
        spawn: { pos: [bx, 0.026, bz], rot: [0, ((idx % 3) - 1) * 0.08, 0] },
        visual: {
          style: isSciFi ? 'scifi-cube' : 'cube',
          size: 0.05,
          color: hex,
          label: String(num),
          sublabel: isSciFi ? 'DATA' : `SỐ ${num}`,
        },
      };
    });

    this.objMgr.spawnCustomSpecs(specs);

    const ruleDesc =
      limitMode === 'unlimited'
        ? 'Không giới hạn số hộp'
        : limitMode === 'exact'
          ? `Giới hạn đúng ${boxLimit} hộp`
          : `Tối đa ${boxLimit} hộp`;

    this.liveState = {
      title: `Ô Tính Tổng = ${target}`,
      subtitle: `Gắp các hộp số đặt vào ô tính sao cho Tổng = ${target} (${ruleDesc}).`,
      progressText: `Tổng: 0 / ${target}`,
      equationText: `Chưa có hộp nào · Mục tiêu = ${target}`,
      statusKind: 'progress',
      completed: false,
    };
  }

  // =========================================================================
  // NHIỆM VỤ 3: KHỞI ĐỘNG KHOANG LÁI SCI-FI (KHỚP MÀU + CÔNG SUẤT kW)
  // =========================================================================
  setupCockpitPower() {
    const systems = [
      { sys: 'ĐỘNG CƠ', color: COLOR_PALETTE[0], kw: 3 + ((this.round * 2) % 5) },
      { sys: 'KHIÊN CHẮN', color: COLOR_PALETTE[2], kw: 4 + ((this.round * 3) % 5) },
      { sys: 'RADAR', color: COLOR_PALETTE[1], kw: 2 + ((this.round * 4) % 6) },
    ];

    const xs = [-0.24, 0, 0.24];
    systems.forEach((s, idx) => {
      this.createTargetSlot({
        id: `pslot-${idx}`,
        x: xs[idx],
        z: -0.17,
        size: 0.1,
        colorHex: s.color.hex,
        title: s.sys,
        icon: `${s.kw}kW`,
        expectColor: s.color.key,
        expectKw: s.kw,
      });
    });

    // Tạo 3 lõi đúng + 3 lõi nhiễu (sai công suất hoặc sai màu)
    const modules = systems.map((s) => ({ color: s.color, kw: s.kw }));
    modules.push(
      { color: systems[0].color, kw: systems[0].kw + 2 },
      { color: systems[1].color, kw: Math.max(1, systems[1].kw - 2) },
      { color: COLOR_PALETTE[3], kw: systems[2].kw }
    );

    const shuffled = shuffle(modules);
    const specs = shuffled.map((m, idx) => {
      const bx = -0.3 + idx * 0.12;
      const bz = 0.05 + (idx % 2) * 0.055;
      return {
        id: `pcore-${idx}`,
        kind: 'block',
        name: `Lõi ${m.color.name} · ${m.kw} kW`,
        material: 'Lõi phản ứng hợp kim',
        size: '5.2 × 5.2 × 5.2 cm',
        mass: 0.11,
        colorKey: m.color.key,
        kwValue: m.kw,
        colliders: [{ type: 'cuboid', hx: 0.024, hy: 0.024, hz: 0.024, border: 0.002 }],
        radius: 0.045,
        spawn: { pos: [bx, 0.027, bz], rot: [0, (idx - 2.5) * 0.1, 0] },
        visual: {
          style: 'scifi-cube',
          size: 0.052,
          color: m.color.hex,
          label: `${m.kw}`,
          sublabel: `${m.color.name}·kW`,
          badge: 'PWR',
        },
      };
    });

    this.objMgr.spawnCustomSpecs(specs);
    this.liveState = {
      title: 'Khởi Động Khoang Lái',
      subtitle: 'Lắp đúng lõi năng lượng (khớp cả Màu sắc và chỉ số kW) cho 3 khoang hệ thống.',
      progressText: '0 / 3 hệ thống sẵn sàng',
      equationText: '',
      statusKind: 'progress',
      completed: false,
    };
  }

  // =========================================================================
  // DỰNG CÁC Ô ĐÍCH 3D, KHAY TÍNH TỔNG & MÀN HÌNH HOLOGRAM TRÊN BÀN
  // =========================================================================
  createTargetSlot(cfg) {
    const { T } = this;
    const g = new T.Group();
    g.position.set(cfg.x, 0.0015, cfg.z);

    const padTexObj = makeCanvasTex(T, 256, 256, () => {});
    const padMat = new T.MeshBasicMaterial({
      map: padTexObj.tex,
      transparent: true,
      depthWrite: false,
    });
    const pad = new T.Mesh(new T.PlaneGeometry(cfg.size, cfg.size), padMat);
    pad.rotation.x = -Math.PI / 2;
    g.add(pad);

    // 4 thanh góc phát sáng nổi nhẹ 3mm
    const cornerMat = new T.MeshBasicMaterial({ color: cfg.colorHex });
    const half = cfg.size * 0.48;
    const barLen = cfg.size * 0.22;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const b1 = new T.Mesh(new T.BoxGeometry(barLen, 0.0035, 0.004), cornerMat);
        b1.position.set(sx * (half - barLen / 2), 0.002, sz * half);
        const b2 = new T.Mesh(new T.BoxGeometry(0.004, 0.0035, barLen), cornerMat);
        b2.position.set(sx * half, 0.002, sz * (half - barLen / 2));
        g.add(b1, b2);
      }
    }

    // Biển nhãn nghiêng phía sau mỗi ô (luôn nhìn thấy kể cả khi hộp đã đặt lên ô)
    const signTexObj = makeCanvasTex(T, 256, 88, () => {});
    const sign = new T.Mesh(
      new T.PlaneGeometry(cfg.size * 1.04, cfg.size * 0.36),
      new T.MeshBasicMaterial({ map: signTexObj.tex, transparent: true })
    );
    sign.position.set(0, 0.026, -cfg.size * 0.64);
    sign.rotation.x = -0.52;
    g.add(sign);

    this.zoneGroup.add(g);

    const slot = {
      ...cfg,
      group: g,
      padTexObj,
      signTexObj,
      cornerMat,
      occupant: null,
      state: 'empty', // 'empty' | 'ok' | 'wrong'
    };
    this.drawSlotVisual(slot, 'empty', null);
    this.slots.push(slot);
    return slot;
  }

  drawSlotVisual(slot, state, occupantLabel) {
    const key = `${state}:${occupantLabel || ''}`;
    if (this.lastSlotStates.get(slot.id) === key) return;
    this.lastSlotStates.set(slot.id, key);

    const col =
      state === 'ok' ? '#18e289' : state === 'wrong' ? '#ff3b5c' : slot.colorHex;
    slot.cornerMat.color.set(col);

    // Mặt ô dưới bàn
    {
      const { ctx, canvas, tex } = slot.padTexObj;
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = hexAlpha(col, state === 'ok' ? 0.28 : state === 'wrong' ? 0.3 : 0.16);
      roundRect(ctx, 10, 10, w - 20, h - 20, 24);
      ctx.fill();

      ctx.strokeStyle = col;
      ctx.lineWidth = state === 'empty' ? 7 : 11;
      roundRect(ctx, 12, 12, w - 24, h - 24, 24);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 68px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const centerTxt =
        state === 'ok'
          ? '✓'
          : state === 'wrong'
            ? '✕'
            : occupantLabel
              ? occupantLabel
              : slot.icon;
      ctx.fillText(centerTxt, w / 2, h / 2 - 8);

      ctx.fillStyle = col;
      ctx.font = '700 26px "Be Vietnam Pro", sans-serif';
      ctx.fillText(slot.title, w / 2, h - 40);
      tex.needsUpdate = true;
    }

    // Biển hologram nhỏ phía sau ô
    {
      const { ctx, canvas, tex } = slot.signTexObj;
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(8, 15, 28, 0.86)';
      roundRect(ctx, 4, 4, w - 8, h - 8, 16);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 5;
      roundRect(ctx, 4, 4, w - 8, h - 8, 16);
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 28px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const statusTxt =
        state === 'ok'
          ? `${slot.title} ✓`
          : state === 'wrong'
            ? 'SAI HỘP!'
            : slot.expectKw
              ? `${slot.title} · ${slot.expectKw}kW`
              : slot.expectNumberSlot
                ? occupantLabel
                  ? `${slot.title}: ${occupantLabel}`
                  : slot.title
                : `${slot.icon} ${slot.title}`;
      ctx.fillText(statusTxt, w / 2, h / 2 + 2);
      tex.needsUpdate = true;
    }
  }

  createOperatorGlyph(symbol, x, z, color) {
    const { T } = this;
    const tObj = makeCanvasTex(T, 96, 96, (ctx, w, h) => {
      ctx.fillStyle = color;
      ctx.font = '800 66px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(symbol, w / 2, h / 2);
    });
    const m = new T.Mesh(
      new T.PlaneGeometry(0.048, 0.048),
      new T.MeshBasicMaterial({ map: tObj.tex, transparent: true, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.002, z);
    this.zoneGroup.add(m);
  }

  createTargetBadge(text, x, z) {
    const { T } = this;
    const tObj = makeCanvasTex(T, 160, 160, (ctx, w, h) => {
      ctx.fillStyle = 'rgba(255, 211, 74, 0.22)';
      roundRect(ctx, 10, 10, w - 20, h - 20, 26);
      ctx.fill();
      ctx.strokeStyle = '#ffd34a';
      ctx.lineWidth = 9;
      roundRect(ctx, 10, 10, w - 20, h - 20, 26);
      ctx.stroke();
      ctx.fillStyle = '#fffbeb';
      ctx.font = '800 72px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 - 8);
      ctx.fillStyle = '#ffd34a';
      ctx.font = '700 20px "Be Vietnam Pro", sans-serif';
      ctx.fillText('MỤC TIÊU', w / 2, h - 30);
    });
    const m = new T.Mesh(
      new T.PlaneGeometry(0.086, 0.086),
      new T.MeshBasicMaterial({ map: tObj.tex, transparent: true, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.002, z);
    this.zoneGroup.add(m);
  }

  createSumTray(cfg) {
    const { T } = this;
    const g = new T.Group();
    g.position.set(cfg.x, 0.0015, cfg.z);

    const padTexObj = makeCanvasTex(T, 512, 220, () => {});
    const pad = new T.Mesh(
      new T.PlaneGeometry(cfg.w, cfg.d),
      new T.MeshBasicMaterial({ map: padTexObj.tex, transparent: true, depthWrite: false })
    );
    pad.rotation.x = -Math.PI / 2;
    g.add(pad);

    // Thành gờ thấp bao quanh khay tính tổng (cả hình ảnh 3D lẫn khối va chạm vật lý tĩnh để hộp không lăn ra ngoài)
    const rimH = 0.013;
    const rimT = 0.008;
    const rimMat = new T.MeshStandardMaterial({
      color: '#1e293b',
      emissive: new T.Color('#38bdf8'),
      emissiveIntensity: 0.45,
      roughness: 0.3,
      metalness: 0.7,
    });

    const walls = [
      [cfg.w / 2, rimH / 2, rimT / 2, [0, rimH / 2, -cfg.d / 2]],
      [cfg.w / 2, rimH / 2, rimT / 2, [0, rimH / 2, cfg.d / 2]],
      [rimT / 2, rimH / 2, cfg.d / 2, [-cfg.w / 2, rimH / 2, 0]],
      [rimT / 2, rimH / 2, cfg.d / 2, [cfg.w / 2, rimH / 2, 0]],
    ];
    for (const [hx, hy, hz, [ox, oy, oz]] of walls) {
      const m = new T.Mesh(new T.BoxGeometry(hx * 2, hy * 2, hz * 2), rimMat);
      m.position.set(ox, oy, oz);
      g.add(m);
      this.objMgr.addStaticBoxCollider(hx, hy, hz, [cfg.x + ox, oy, cfg.z + oz]);
    }

    this.zoneGroup.add(g);
    this.tray = { ...cfg, group: g, padTexObj, rimMat };
    this.drawTrayPad('#38bdf8', `KHAY Ô TÍNH · MỤC TIÊU TỔNG = ${cfg.target}`, 'Gắp các hộp số thả vào đây');
  }

  drawTrayPad(color, line1, line2) {
    if (!this.tray) return;
    const { ctx, canvas, tex } = this.tray.padTexObj;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = hexAlpha(color, 0.16);
    roundRect(ctx, 8, 8, w - 16, h - 16, 20);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.setLineDash([16, 10]);
    ctx.lineWidth = 5;
    roundRect(ctx, 14, 14, w - 28, h - 28, 18);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 28px "Be Vietnam Pro", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(line1, w / 2, h / 2 - 10);

    ctx.fillStyle = color;
    ctx.font = '600 22px "Be Vietnam Pro", sans-serif';
    ctx.fillText(line2, w / 2, h / 2 + 28);
    tex.needsUpdate = true;
    this.tray.rimMat.emissive.set(color);
  }

  createHoloBoard(x, y, z, w, h) {
    const { T } = this;
    const texObj = makeCanvasTex(T, 640, 160, () => {});
    const mesh = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map: texObj.tex, transparent: true })
    );
    mesh.position.set(x, y, z);
    mesh.rotation.x = -0.26;
    this.zoneGroup.add(mesh);
    this.holoBoard = { mesh, texObj };
  }

  updateHoloBoard(eqText, subText, color = '#38bdf8') {
    if (!this.holoBoard) return;
    const sig = `${eqText}|${subText}|${color}`;
    if (sig === this.lastHoloSignature) return;
    this.lastHoloSignature = sig;

    const { ctx, canvas, tex } = this.holoBoard.texObj;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(7, 14, 28, 0.88)';
    roundRect(ctx, 6, 6, w - 12, h - 12, 22);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    roundRect(ctx, 6, 6, w - 12, h - 12, 22);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 44px "JetBrains Mono", "Be Vietnam Pro", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(eqText, w / 2, h / 2 - 18);

    ctx.fillStyle = color;
    ctx.font = '600 24px "Be Vietnam Pro", sans-serif';
    ctx.fillText(subText, w / 2, h - 34);
    tex.needsUpdate = true;
  }

  spawnPulseRing(x, z, colorHex, maxScale = 3.2) {
    const { T } = this;
    const ring = new T.Mesh(
      new T.TorusGeometry(0.045, 0.0035, 10, 32),
      new T.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, 0.006, z);
    this.zoneGroup.add(ring);
    this.fxRings.push({ mesh: ring, age: 0, maxScale });
  }

  // =========================================================================
  // VÒNG LẶP KIỂM TRA LOGIC NHIỆM VỤ & HÚT TÂM MỀM MẠI MỖI KHUNG HÌNH
  // =========================================================================
  tick(nowMs, dt) {
    // Cập nhật hiệu ứng pháo sáng vòng tròn
    for (let i = this.fxRings.length - 1; i >= 0; i--) {
      const r = this.fxRings[i];
      r.age += dt;
      const p = r.age / 0.75;
      if (p >= 1) {
        this.zoneGroup.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this.fxRings.splice(i, 1);
      } else {
        r.mesh.scale.setScalar(1 + p * r.maxScale);
        r.mesh.material.opacity = (1 - p) * 0.9;
        r.mesh.position.y = 0.006 + p * 0.04;
      }
    }

    if (this.missionId === 'sandbox') return;
    if (!this.completed) {
      this.elapsedSec = (nowMs - this.startedAt) / 1000;
    }

    if (this.missionId === 'color-match' || this.missionId === 'cockpit-power') {
      this.evaluateSlotMission(dt);
    } else if (this.missionId === 'math-sum') {
      this.evaluateMathMission(dt);
    }
  }

  // Kiểm tra các nhiệm vụ dạng Ô Đích (Ghép hộp màu & Khởi động khoang lái)
  evaluateSlotMission(dt) {
    const objs = this.lab.objects.objects;
    let okCount = 0;
    let wrongCount = 0;

    for (const slot of this.slots) {
      let bestObj = null;
      let bestDist = slot.size * 0.56;

      for (const o of objs) {
        if (o.pos.y < -0.02 || o.pos.y > 0.085) continue;
        const d = Math.hypot(o.pos.x - slot.x, o.pos.z - slot.z);
        if (d < bestDist) {
          bestDist = d;
          bestObj = o;
        }
      }

      const prevState = slot.state;
      if (!bestObj) {
        slot.occupant = null;
        slot.state = 'empty';
        this.drawSlotVisual(slot, 'empty', null);
        continue;
      }

      const held = this.lab.grasp.isHeld(bestObj);
      // Hút nam châm nhẹ đưa hộp vào chính tâm ô khi người chơi vừa thả tay
      if (!held && bestDist > 0.003 && bestDist < slot.size * 0.52) {
        this.gentleCenterPull(bestObj, slot.x, slot.z, dt);
      }

      const colorOk = !slot.expectColor || bestObj.spec.colorKey === slot.expectColor;
      const kwOk = !slot.expectKw || bestObj.spec.kwValue === slot.expectKw;
      const isMatch = colorOk && kwOk;

      slot.occupant = bestObj;
      slot.state = isMatch ? 'ok' : 'wrong';

      if (isMatch) okCount++;
      else wrongCount++;

      this.drawSlotVisual(slot, slot.state, null);

      if (!held && slot.state !== prevState) {
        if (slot.state === 'ok') {
          this.sfx.slotMatch();
          this.spawnPulseRing(slot.x, slot.z, '#18e289', 2.2);
        } else if (slot.state === 'wrong') {
          this.sfx.slotWrong();
        }
      }
    }

    const total = this.slots.length;
    const unit = this.missionId === 'cockpit-power' ? 'hệ thống sẵn sàng' : 'ô đúng';
    const nextProgress = `${okCount} / ${total} ${unit}${wrongCount ? ` · ${wrongCount} ô sai!` : ''}`;
    const nextKind = this.completed ? 'win' : wrongCount > 0 ? 'warn' : 'progress';

    // Yêu cầu tất cả các hộp đúng đều đã được thả khỏi tay và ổn định trong 0.45 giây
    const anyHeld = this.slots.some((s) => s.occupant && this.lab.grasp.isHeld(s.occupant));
    if (!this.completed && okCount === total && !anyHeld) {
      this.holdWinTimer += dt;
      if (this.holdWinTimer >= 0.42) {
        this.completeCurrentMission();
      }
    } else {
      this.holdWinTimer = 0;
    }

    if (
      this.liveState.progressText !== nextProgress ||
      this.liveState.statusKind !== nextKind
    ) {
      this.liveState.progressText = nextProgress;
      this.liveState.statusKind = nextKind;
      this.emitState();
    }
  }

  // Kiểm tra nhiệm vụ Gắp Hộp Ô Tính (Không giới hạn hộp / Đúng K hộp / Tối đa K hộp)
  evaluateMathMission(dt) {
    const target = Number(this.options.targetSum) || 8;
    const limitMode = this.options.limitMode || 'unlimited';
    const boxLimit = Number(this.options.boxLimit) || 2;
    const objs = this.lab.objects.objects;

    let pickedObjs = [];

    if (limitMode === 'exact') {
      // Mỗi ô tính nhận tối đa 1 hộp số
      const used = new Set();
      for (const slot of this.slots) {
        let bestObj = null;
        let bestDist = slot.size * 0.56;
        for (const o of objs) {
          if (used.has(o) || o.pos.y < -0.02 || o.pos.y > 0.085) continue;
          const d = Math.hypot(o.pos.x - slot.x, o.pos.z - slot.z);
          if (d < bestDist) {
            bestDist = d;
            bestObj = o;
          }
        }
        const prevOcc = slot.occupant;
        slot.occupant = bestObj;
        if (bestObj) {
          used.add(bestObj);
          pickedObjs.push(bestObj);
          if (!this.lab.grasp.isHeld(bestObj) && bestDist > 0.003) {
            this.gentleCenterPull(bestObj, slot.x, slot.z, dt);
          }
          if (!prevOcc && !this.lab.grasp.isHeld(bestObj)) {
            this.sfx.slotMatch();
            this.spawnPulseRing(slot.x, slot.z, '#38bdf8', 1.8);
          }
        }
      }
    } else if (this.tray) {
      // Khay tính tổng nhận mọi hộp nằm trong biên chữ nhật của khay (kể cả xếp chồng 2-3 tầng)
      const hx = this.tray.w * 0.48;
      const hz = this.tray.d * 0.48;
      for (const o of objs) {
        if (o.pos.y < -0.02 || o.pos.y > 0.22) continue;
        if (
          Math.abs(o.pos.x - this.tray.x) <= hx &&
          Math.abs(o.pos.z - this.tray.z) <= hz
        ) {
          pickedObjs.push(o);
        }
      }
      // Sắp xếp theo trục X từ trái qua phải để hiển thị phép cộng tự nhiên
      pickedObjs.sort((a, b) => a.pos.x - b.pos.x);
    }

    const values = pickedObjs.map((o) => Number(o.spec.numValue) || 0);
    const sum = values.reduce((a, b) => a + b, 0);
    const count = values.length;

    const countOk =
      limitMode === 'unlimited'
        ? count >= 1
        : limitMode === 'exact'
          ? count === boxLimit
          : count >= 1 && count <= boxLimit;

    const overLimit =
      (limitMode === 'max' && count > boxLimit) ||
      (limitMode === 'exact' && count > boxLimit);
    const overSum = sum > target;
    const isExactMatch = sum === target && countOk;

    // Cập nhật màu sắc từng ô trong chế độ exact
    if (limitMode === 'exact') {
      for (const slot of this.slots) {
        if (!slot.occupant) {
          this.drawSlotVisual(slot, 'empty', null);
        } else {
          const st = isExactMatch ? 'ok' : overSum ? 'wrong' : 'empty';
          this.drawSlotVisual(slot, st, String(slot.occupant.spec.numValue));
        }
      }
    }

    // Dựng chuỗi phép tính trực quan
    let eqStr = '';
    if (count === 0) {
      eqStr =
        limitMode === 'exact'
          ? `${Array(boxLimit).fill('?').join(' + ')} = ${target}`
          : `0 / ${target}`;
    } else if (limitMode === 'exact' && count < boxLimit) {
      const parts = this.slots.map((s) => (s.occupant ? s.occupant.spec.numValue : '?'));
      eqStr = `${parts.join(' + ')} = ${sum} (Mục tiêu ${target})`;
    } else {
      eqStr = `${values.join(' + ')} = ${sum}`;
    }

    let subStr = '';
    let boardColor = '#38bdf8';
    let statusKind = 'progress';

    if (this.completed || isExactMatch) {
      subStr = `✓ CHÍNH XÁC! TỔNG = ${target} (${count} hộp)`;
      boardColor = '#18e289';
      statusKind = 'win';
    } else if (overLimit) {
      subStr = `⚠ Quá giới hạn số hộp (${count}/${boxLimit} hộp)! Hãy gắp bớt ra`;
      boardColor = '#ff3b5c';
      statusKind = 'warn';
    } else if (overSum) {
      subStr = `⚠ Vượt quá mục tiêu (${sum} > ${target})! Hãy gắp bớt hộp ra`;
      boardColor = '#ff3b5c';
      statusKind = 'warn';
    } else if (sum === target && limitMode === 'exact' && count < boxLimit) {
      subStr = `⚠ Tổng đã bằng ${target} nhưng yêu cầu ĐÚNG ${boxLimit} hộp (${count}/${boxLimit})`;
      boardColor = '#ffb703';
      statusKind = 'warn';
    } else if (count === 0) {
      subStr =
        limitMode === 'unlimited'
          ? `Gắp các hộp số sao cho Tổng = ${target} (Không giới hạn hộp)`
          : limitMode === 'exact'
            ? `Đặt đúng ${boxLimit} hộp vào ${boxLimit} ô để Tổng = ${target}`
            : `Gắp tối đa ${boxLimit} hộp vào khay để Tổng = ${target}`;
    } else {
      const need = target - sum;
      const remBoxes =
        limitMode === 'unlimited'
          ? ''
          : ` · Còn ${Math.max(0, boxLimit - count)} hộp`;
      subStr = `Cần thêm +${need} nữa để đạt ${target}${remBoxes}`;
      boardColor = '#ffd34a';
    }

    this.updateHoloBoard(eqStr, subStr, boardColor);
    if (this.tray) {
      this.drawTrayPad(
        boardColor,
        `TỔNG HIỆN TẠI: ${sum} / ${target} (${count}${limitMode === 'unlimited' ? '' : `/${boxLimit}`} hộp)`,
        subStr
      );
    }

    // Kiểm tra hoàn thành nhiệm vụ (các hộp trong khay đã được thả khỏi tay trong 0.5s)
    const anyHeld = pickedObjs.some((o) => this.lab.grasp.isHeld(o));
    if (!this.completed && isExactMatch && !anyHeld) {
      this.holdWinTimer += dt;
      if (this.holdWinTimer >= 0.48) {
        this.completeCurrentMission();
      }
    } else {
      this.holdWinTimer = 0;
    }

    const limitTag =
      limitMode === 'unlimited'
        ? `${count} hộp`
        : `${count}/${boxLimit} hộp`;
    const nextProgress = `Tổng: ${sum} / ${target} · ${limitTag}`;

    if (
      this.liveState.progressText !== nextProgress ||
      this.liveState.equationText !== `${eqStr} — ${subStr}` ||
      this.liveState.statusKind !== (this.completed ? 'win' : statusKind)
    ) {
      this.liveState.progressText = nextProgress;
      this.liveState.equationText = eqStr;
      this.liveState.subtitle = subStr;
      this.liveState.statusKind = this.completed ? 'win' : statusKind;
      this.emitState();
    }
  }

  gentleCenterPull(obj, tx, tz, dt) {
    const dx = tx - obj.pos.x;
    const dz = tz - obj.pos.z;
    const lv = obj.body.linvel();
    const speed = Math.hypot(lv.x, lv.y, lv.z);
    if (speed > 0.6) return;
    const gain = Math.min(1, dt * 8);
    obj.body.setLinvel(
      {
        x: lv.x + (dx * 5.5 - lv.x) * gain,
        y: lv.y,
        z: lv.z + (dz * 5.5 - lv.z) * gain,
      },
      true
    );
  }

  completeCurrentMission() {
    this.completed = true;
    this.score += 100;
    this.liveState.completed = true;
    this.liveState.statusKind = 'win';
    this.sfx.missionWin();
    this.envMgr.triggerBoost();

    // Pháo sáng ăn mừng trên mặt bàn
    for (const [ox, oz, col] of [
      [-0.2, -0.15, '#18e289'],
      [0, -0.15, '#00e5ff'],
      [0.2, -0.15, '#ffd34a'],
    ]) {
      this.spawnPulseRing(ox, oz, col, 4.2);
    }

    this.lab.hud.toast(
      `🎉 Hoàn thành xuất sắc trong ${this.elapsedSec.toFixed(1)}s! (+100 điểm)`
    );
    this.emitState();
  }

  emitState() {
    this.onStateChange?.({
      ...this.liveState,
      missionId: this.missionId,
      round: this.round,
      score: this.score,
      elapsedSec: this.elapsedSec,
      options: { ...this.options },
    });
  }
}

