// Bộ Map 3D cho Hand Physics Lab:
// 1. classic-lab     : Phòng Thí Nghiệm Cổ Điển (bàn gỗ gốc)
// 2. aero-cockpit    : Khoang Lái Chiến Cơ Sci-Fi (cần lái, throttle, 3 màn hình radar/HUD sống động, bầu trời & mây chuyển động ngoài kính chắn gió)
// 3. orbital-station : Trạm Vũ Trụ Quỹ Đạo (khoang kính toàn cảnh nhìn ra hành tinh 3D đang quay, vành đai vệ tinh & bầu trời sao)
// 4. quantum-core    : Buồng Lõi Lượng Tử (bàn mạch neon cyberpunk, lõi năng lượng & 3 vòng từ trường gyroscope xoay đa trục)

import { makeCanvasTex, roundRect, hexAlpha } from './core.js';

export const MAP_CATALOG = [
  {
    id: 'classic-lab',
    name: 'Phòng Thí Nghiệm',
    badge: 'Cổ điển',
    icon: '🧪',
    sciFi: false,
    desc: 'Bàn gỗ sồi ấm áp với bộ đạo cụ vật lý quen thuộc hoặc bàn học tập trực quan.',
  },
  {
    id: 'aero-cockpit',
    name: 'Khoang Lái Chiến Cơ',
    badge: 'Sci-Fi',
    icon: '✈️',
    sciFi: true,
    desc: 'Ngồi trong buồng lái máy bay phản lực / phi thuyền với HUD kính ngắm, màn hình Radar MFD, cần lái và tầng bình lưu chuyển động.',
  },
  {
    id: 'orbital-station',
    name: 'Trạm Vũ Trụ Quỹ Đạo',
    badge: 'Sci-Fi',
    icon: '🛸',
    sciFi: true,
    desc: 'Khoang nghiên cứu không gian với cửa sổ vòm nhìn ra hành tinh 3D đang tự quay và dải ngân hà.',
  },
  {
    id: 'quantum-core',
    name: 'Buồng Lõi Lượng Tử',
    badge: 'Sci-Fi',
    icon: '⚡',
    sciFi: true,
    desc: 'Bàn điều khiển mạch lượng tử neon với lõi plasma lơ lửng và các vòng từ trường xoay đa chiều.',
  },
];

// Đồ vật Sandbox mặc định cho các Map Sci-Fi
export function getSciFiSandboxSpecs(mapId) {
  const accent =
    mapId === 'aero-cockpit' ? '#00e5ff' : mapId === 'orbital-station' ? '#38bdf8' : '#d946ef';
  const second =
    mapId === 'aero-cockpit' ? '#ffb703' : mapId === 'orbital-station' ? '#34d399' : '#00f5d4';

  const specs = [
    {
      id: 'sf-pad',
      kind: 'phone',
      name: 'Bảng điều hướng HoloPad',
      material: ' Hợp kim Titan + Kính quang học',
      size: '14.5 × 9.5 × 0.9 cm',
      mass: 0.22,
      friction: 0.55,
      restitution: 0.1,
      colliders: [{ type: 'cuboid', hx: 0.045, hy: 0.0045, hz: 0.071, border: 0.002 }],
      radius: 0.085,
      spawn: { pos: [-0.32, 0.006, -0.18], rot: [0, 0.28, 0] },
      visual: { style: 'holo-pad' },
    },
    {
      id: 'sf-cell-1',
      kind: 'bottle',
      name: 'Pin Năng Lượng Plasma A',
      material: 'Vỏ từ tính + Deuterium',
      size: 'Ø5.2 × 8.8 cm',
      mass: 0.28,
      friction: 0.6,
      restitution: 0.14,
      colliders: [{ type: 'cylinder', hh: 0.044, r: 0.025 }],
      radius: 0.055,
      spawn: { pos: [-0.34, 0.045, 0.04] },
      visual: { style: 'energy-cell', color: accent },
    },
    {
      id: 'sf-cell-2',
      kind: 'bottle',
      name: 'Pin Năng Lượng Nhiệt Hạch B',
      material: 'Vỏ từ tính + Helium-3',
      size: 'Ø5.2 × 8.8 cm',
      mass: 0.28,
      friction: 0.6,
      restitution: 0.14,
      colliders: [{ type: 'cylinder', hh: 0.044, r: 0.025 }],
      radius: 0.055,
      spawn: { pos: [-0.24, 0.045, 0.06] },
      visual: { style: 'energy-cell', color: second },
    },
    {
      id: 'sf-orb-1',
      kind: 'tennis',
      name: 'Cầu Năng Lượng Ion',
      material: ' Tinh thể quang học',
      size: 'Ø6.4 cm',
      mass: 0.11,
      friction: 0.6,
      restitution: 0.72,
      bouncy: true,
      colliders: [{ type: 'ball', r: 0.032 }],
      radius: 0.032,
      spawn: { pos: [0.24, 0.033, -0.04] },
      visual: { style: 'plasma-orb', color: accent, r: 0.032 },
    },
    {
      id: 'sf-orb-2',
      kind: 'marble',
      name: 'Hạt Photon Nhỏ',
      material: 'Plasma cô đặc',
      size: 'Ø4.0 cm',
      mass: 0.045,
      friction: 0.45,
      restitution: 0.84,
      bouncy: true,
      colliders: [{ type: 'ball', r: 0.02 }],
      radius: 0.02,
      spawn: { pos: [0.32, 0.021, 0.06] },
      visual: { style: 'plasma-orb', color: '#ff4d8d', r: 0.02 },
    },
    {
      id: 'sf-bar',
      kind: 'dumbbell',
      name: 'Thanh Ổn Định Quán Tính (2.2 kg)',
      material: 'Wolfram nén cao áp',
      size: '22 × Ø7.6 cm',
      mass: 2.2,
      friction: 0.7,
      restitution: 0.06,
      colliders: [
        { type: 'cylinder', hh: 0.09, r: 0.015, rot: [0, 0, Math.PI / 2], massShare: 0.2 },
        { type: 'cylinder', hh: 0.017, r: 0.038, pos: [0.095, 0, 0], rot: [0, 0, Math.PI / 2], massShare: 0.4 },
        { type: 'cylinder', hh: 0.017, r: 0.038, pos: [-0.095, 0, 0], rot: [0, 0, Math.PI / 2], massShare: 0.4 },
      ],
      radius: 0.11,
      spawn: { pos: [0.22, 0.039, -0.25], rot: [0, -0.2, 0] },
      visual: { style: 'gravity-bar' },
    },
  ];

  // 4 khối Module Lượng Tử xếp tháp
  const labels = ['α', 'β', 'γ', 'Ω'];
  const colors = ['#00e5ff', '#18e289', '#ffb703', '#ff3b5c'];
  const positions = [
    [-0.08, 0.026, -0.04],
    [-0.08, 0.079, -0.04],
    [-0.01, 0.026, 0.03],
    [-0.15, 0.026, 0.04],
  ];
  for (let i = 0; i < 4; i++) {
    specs.push({
      id: `sf-cube-${i}`,
      kind: 'block',
      name: `Khối Module ${labels[i]}`,
      material: 'Composit Lượng tử',
      size: '5.2 × 5.2 × 5.2 cm',
      mass: 0.095,
      colliders: [{ type: 'cuboid', hx: 0.024, hy: 0.024, hz: 0.024, border: 0.002 }],
      radius: 0.045,
      spawn: { pos: positions[i], rot: [0, i * 0.2, 0] },
      visual: {
        style: 'scifi-cube',
        size: 0.052,
        color: colors[i],
        label: labels[i],
        sublabel: 'CORE',
      },
    });
  }

  // Dàn Domino Laser
  const domColors = ['#00e5ff', '#28a8ff', '#6366f1', '#a855f7', '#ec4899', '#f43f5e'];
  for (let i = 0; i < 6; i++) {
    specs.push({
      id: `sf-dom-${i}`,
      kind: 'domino',
      name: `Thanh Rơ-le Quang #${i + 1}`,
      material: 'Sợi quang hợp kim',
      size: '5.2 × 2.6 × 0.85 cm',
      mass: 0.016,
      friction: 0.45,
      restitution: 0.12,
      colliders: [{ type: 'cuboid', hx: 0.0042, hy: 0.026, hz: 0.013 }],
      radius: 0.03,
      spawn: { pos: [0.04 + i * 0.032, 0.0265, 0.14] },
      visual: { style: 'holo-domino', color: domColors[i] },
    });
  }

  return specs;
}

export class EnvironmentManager {
  constructor(lab, T, defaults) {
    this.lab = lab;
    this.T = T;
    this.defaults = defaults;
    this.currentMapId = 'classic-lab';
    this.activeGroup = null;
    this.animators = [];
    this.boostLevel = 0; // Tăng tốc hiệu ứng khi hoàn thành nhiệm vụ khoang lái
  }

  triggerBoost() {
    this.boostLevel = 1;
  }

  setMap(mapId) {
    const { lab, T, defaults } = this;
    const scene = lab.renderer.scene;

    // Dọn map custom cũ nếu có
    if (this.activeGroup) {
      scene.remove(this.activeGroup);
      this.disposeMapGroup(this.activeGroup);
      this.activeGroup = null;
    }
    this.animators = [];
    this.boostLevel = 0;
    this.currentMapId = mapId;

    if (mapId === 'classic-lab') {
      if (defaults.defaultRoom) defaults.defaultRoom.visible = true;
      const L = defaults.origLighting;
      scene.background.setHex(L.bg);
      scene.fog.color.setHex(L.fogColor);
      scene.fog.near = L.fogNear;
      scene.fog.far = L.fogFar;
      scene.environmentIntensity = L.envIntensity;
      defaults.hemi.color.setHex(L.hemiColor);
      defaults.hemi.groundColor.setHex(L.hemiGround);
      defaults.hemi.intensity = L.hemiIntensity;
      defaults.mainDir.color.setHex(L.mainColor);
      defaults.mainDir.intensity = L.mainIntensity;
      defaults.mainDir.position.copy(L.mainPos);
      if (defaults.fillDir) {
        defaults.fillDir.color.setHex(L.fillColor);
        defaults.fillDir.intensity = L.fillIntensity;
      }
      return;
    }

    if (defaults.defaultRoom) defaults.defaultRoom.visible = false;

    if (mapId === 'aero-cockpit') {
      this.activeGroup = this.buildAeroCockpit();
    } else if (mapId === 'orbital-station') {
      this.activeGroup = this.buildOrbitalStation();
    } else if (mapId === 'quantum-core') {
      this.activeGroup = this.buildQuantumCore();
    }

    if (this.activeGroup) {
      scene.add(this.activeGroup);
    }
  }

  disposeMapGroup(group) {
    group.traverse((o) => {
      if (o.isMesh || o.isLine) {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) {
          m.map?.dispose?.();
          if (m.emissiveMap && m.emissiveMap !== m.map) m.emissiveMap.dispose?.();
          m.dispose?.();
        }
      }
    });
  }

  tick(nowMs, dt) {
    if (this.boostLevel > 0) {
      this.boostLevel = Math.max(0, this.boostLevel - dt * 0.28);
    }
    const t = nowMs * 0.001;
    for (const fn of this.animators) {
      fn(t, dt, this.boostLevel);
    }
  }

  // =========================================================================
  // MAP 1: KHOANG LÁI CHIẾN CƠ / PHI THUYỀN (AERO-COCKPIT)
  // =========================================================================
  buildAeroCockpit() {
    const { T, lab, defaults } = this;
    const scene = lab.renderer.scene;
    const root = new T.Group();
    root.name = 'Map_AeroCockpit';

    // Ánh sáng buồng lái tầng bình lưu ban đêm
    scene.background.set('#060d1a');
    scene.fog.color.set('#071224');
    scene.fog.near = 2.8;
    scene.fog.far = 9.5;
    scene.environmentIntensity = 0.42;

    defaults.hemi.color.set('#5ec8ff');
    defaults.hemi.groundColor.set('#1a1423');
    defaults.hemi.intensity = 0.65;
    defaults.mainDir.color.set('#d8f0ff');
    defaults.mainDir.intensity = 2.05;
    defaults.mainDir.position.set(0.35, 1.35, 0.55);
    if (defaults.fillDir) {
      defaults.fillDir.color.set('#00d4ff');
      defaults.fillDir.intensity = 0.85;
    }

    // 1. Mặt bàn điều khiển buồng lái (khớp đúng kích thước vật lý bàn 1.24 × 0.04 × 0.72 tại (0, -0.02, -0.1))
    const deckTex = makeCanvasTex(T, 2048, 1024, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#0f1724');
      g.addColorStop(0.5, '#152033');
      g.addColorStop(1, '#0d1420');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Vân sợi carbon siêu mịn
      ctx.fillStyle = 'rgba(255,255,255,0.018)';
      for (let y = 0; y < h; y += 8) {
        for (let x = (y % 16 === 0 ? 0 : 8); x < w; x += 16) {
          ctx.fillRect(x, y, 6, 6);
        }
      }

      // Đường viền kỹ thuật hàng không
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.32)';
      ctx.lineWidth = 4;
      roundRect(ctx, 36, 32, w - 72, h - 64, 28);
      ctx.stroke();

      // Vạch cảnh báo vàng-đen hàng không hai cạnh bên
      ctx.save();
      for (const x0 of [52, w - 96]) {
        ctx.beginPath();
        ctx.rect(x0, 90, 44, h - 180);
        ctx.clip();
      }
      ctx.restore();
      for (const x0 of [54, w - 98]) {
        ctx.fillStyle = '#101826';
        ctx.fillRect(x0, 90, 44, h - 180);
        ctx.strokeStyle = 'rgba(255, 183, 3, 0.48)';
        ctx.lineWidth = 10;
        for (let y = 100; y < h - 100; y += 34) {
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(x0 + 44, y - 22);
          ctx.stroke();
        }
      }

      // Lưới toạ độ trung tâm bàn làm việc
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.11)';
      ctx.lineWidth = 2;
      for (let x = 220; x <= w - 220; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x, 80);
        ctx.lineTo(x, h - 80);
        ctx.stroke();
      }
      for (let y = 128; y <= h - 128; y += 128) {
        ctx.beginPath();
        ctx.moveTo(160, y);
        ctx.lineTo(w - 160, y);
        ctx.stroke();
      }

      // Nhãn kỹ thuật buồng lái
      ctx.fillStyle = 'rgba(0, 229, 255, 0.55)';
      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillText('AERO-X9 // FLIGHT COMMAND DECK', 135, 84);
      ctx.fillStyle = 'rgba(255, 183, 3, 0.65)';
      ctx.fillText('AVIONICS BAY · ACTIVE', w - 485, 84);

      // Dãy nút đèn LED trang trí dọc mép dưới
      const ledColors = ['#00e5ff', '#00e5ff', '#18e289', '#ffb703', '#00e5ff', '#ff3b5c'];
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = ledColors[i % ledColors.length];
        roundRect(ctx, 220 + i * 90, h - 74, 48, 16, 4);
        ctx.fill();
      }
    }).tex;

    const deckMat = new T.MeshStandardMaterial({
      map: deckTex,
      roughness: 0.36,
      metalness: 0.55,
    });
    const deck = new T.Mesh(new T.BoxGeometry(1.24, 0.04, 0.72), deckMat);
    deck.position.set(0, -0.02, -0.1);
    deck.receiveShadow = true;
    deck.castShadow = true;
    root.add(deck);

    // Gờ kim loại vát 2 bên và phía trước bảng lái
    const trimMat = new T.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.32,
      metalness: 0.85,
    });
    const glowCyanMat = new T.MeshBasicMaterial({ color: '#00e5ff' });
    const glowAmberMat = new T.MeshBasicMaterial({ color: '#ffb703' });

    // Bệ nghiêng Glareshield phía trước bàn (z = -0.48) chứa 3 màn hình buồng lái
    const hood = new T.Mesh(new T.BoxGeometry(1.28, 0.045, 0.16), trimMat);
    hood.position.set(0, 0.24, -0.5);
    hood.rotation.x = 0.12;
    root.add(hood);

    const hoodStrip = new T.Mesh(new T.BoxGeometry(1.22, 0.005, 0.01), glowCyanMat);
    hoodStrip.position.set(0, 0.222, -0.422);
    root.add(hoodStrip);

    const dashBack = new T.Mesh(new T.BoxGeometry(1.26, 0.25, 0.06), trimMat);
    dashBack.position.set(0, 0.11, -0.53);
    root.add(dashBack);

    // 2. Màn hình Radar MFD bên trái & Màn hình Động cơ MFD bên phải (hoạt ảnh sống)
    const leftMfd = makeCanvasTex(T, 320, 220, () => {});
    const rightMfd = makeCanvasTex(T, 320, 220, () => {});
    const hudGlass = makeCanvasTex(T, 512, 340, () => {});

    const makeMfdPanel = (texObj, x, yaw) => {
      const frame = new T.Group();
      frame.position.set(x, 0.115, -0.485);
      frame.rotation.y = yaw;
      frame.rotation.x = -0.14;
      const bezel = new T.Mesh(new T.RoundedBoxGeometry(0.31, 0.21, 0.022, 2, 0.006), trimMat);
      const scr = new T.Mesh(
        new T.PlaneGeometry(0.28, 0.18),
        new T.MeshBasicMaterial({ map: texObj.tex })
      );
      scr.position.z = 0.012;
      frame.add(bezel, scr);
      root.add(frame);
    };
    makeMfdPanel(leftMfd, -0.39, 0.22);
    makeMfdPanel(rightMfd, 0.39, -0.22);

    // Kính ngắm HUD trong suốt ở chính giữa buồng lái
    const hudGroup = new T.Group();
    hudGroup.position.set(0, 0.16, -0.465);
    hudGroup.rotation.x = -0.18;
    const hudPane = new T.Mesh(
      new T.PlaneGeometry(0.38, 0.24),
      new T.MeshBasicMaterial({
        map: hudGlass.tex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      })
    );
    const hudBase = new T.Mesh(new T.BoxGeometry(0.36, 0.022, 0.07), trimMat);
    hudBase.position.set(0, -0.125, 0.01);
    hudGroup.add(hudPane, hudBase);
    root.add(hudGroup);

    // 3. Cần gạt công suất (Throttle) bên trái & Cần lái (Flight Stick) bên phải (ngoài vùng vướng tay)
    const throttleGroup = new T.Group();
    throttleGroup.position.set(-0.55, 0.0, -0.08);
    const tBase = new T.Mesh(new T.RoundedBoxGeometry(0.09, 0.03, 0.19, 2, 0.005), trimMat);
    tBase.position.y = 0.015;
    const throttleArm = new T.Group();
    throttleArm.position.set(0, 0.02, 0.02);
    const armL = new T.Mesh(new T.CylinderGeometry(0.007, 0.007, 0.085, 12), trimMat);
    armL.position.set(-0.018, 0.04, 0);
    armL.rotation.x = -0.35;
    const armR = armL.clone();
    armR.position.x = 0.018;
    const handle = new T.Mesh(
      new T.CylinderGeometry(0.016, 0.016, 0.076, 16),
      new T.MeshStandardMaterial({ color: '#0f172a', roughness: 0.4, metalness: 0.6 })
    );
    handle.rotation.z = Math.PI / 2;
    handle.position.set(0, 0.078, -0.028);
    const handleGlow = new T.Mesh(new T.BoxGeometry(0.06, 0.006, 0.008), glowAmberMat);
    handleGlow.position.set(0, 0.088, -0.028);
    throttleArm.add(armL, armR, handle, handleGlow);
    throttleGroup.add(tBase, throttleArm);
    root.add(throttleGroup);

    const stickGroup = new T.Group();
    stickGroup.position.set(0.55, 0.0, -0.08);
    const sBase = new T.Mesh(new T.CylinderGeometry(0.048, 0.056, 0.024, 20), trimMat);
    sBase.position.y = 0.012;
    const sRing = new T.Mesh(new T.TorusGeometry(0.046, 0.003, 10, 24), glowCyanMat);
    sRing.rotation.x = Math.PI / 2;
    sRing.position.y = 0.024;
    const stickPivot = new T.Group();
    stickPivot.position.y = 0.022;
    const grip = new T.Mesh(
      new T.CylinderGeometry(0.015, 0.019, 0.125, 16),
      new T.MeshStandardMaterial({ color: '#172030', roughness: 0.42, metalness: 0.55 })
    );
    grip.position.y = 0.062;
    grip.rotation.x = -0.12;
    const stickHead = new T.Mesh(new T.RoundedBoxGeometry(0.036, 0.034, 0.044, 2, 0.006), trimMat);
    stickHead.position.set(0, 0.125, -0.01);
    const fireBtn = new T.Mesh(
      new T.CylinderGeometry(0.007, 0.007, 0.008, 12),
      new T.MeshBasicMaterial({ color: '#ff3b5c' })
    );
    fireBtn.position.set(0, 0.144, -0.006);
    stickPivot.add(grip, stickHead, fireBtn);
    stickGroup.add(sBase, sRing, stickPivot);
    root.add(stickGroup);

    // 4. Khung vòm kính buồng lái (Canopy Struts) + Sàn khoang lái
    const strutMat = new T.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.35,
      metalness: 0.82,
    });
    for (const s of [-1, 1]) {
      // Trụ A-pillar vòm kính trước
      const pillar = new T.Mesh(new T.BoxGeometry(0.055, 1.35, 0.065), strutMat);
      pillar.position.set(s * 0.78, 0.52, -0.68);
      pillar.rotation.z = s * 0.26;
      pillar.rotation.x = 0.32;
      root.add(pillar);

      const led = new T.Mesh(new T.BoxGeometry(0.008, 1.15, 0.008), glowCyanMat);
      led.position.set(s * 0.75, 0.52, -0.64);
      led.rotation.z = s * 0.26;
      led.rotation.x = 0.32;
      root.add(led);

      // Thanh sườn thành khoang lái 2 bên
      const sideWall = new T.Mesh(new T.BoxGeometry(0.08, 0.65, 1.25), strutMat);
      sideWall.position.set(s * 0.68, -0.22, -0.1);
      root.add(sideWall);
    }
    // Thanh vòm trên nóc kính lái
    const topArch = new T.Mesh(new T.BoxGeometry(1.36, 0.06, 0.08), strutMat);
    topArch.position.set(0, 1.06, -0.9);
    root.add(topArch);

    const floor = new T.Mesh(
      new T.PlaneGeometry(6, 6),
      new T.MeshStandardMaterial({ color: '#090e17', roughness: 0.85, metalness: 0.4 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.74;
    root.add(floor);

    // 5. Bầu trời tầng bình lưu, đường chân trời phát sáng & các vệt mây/sao tốc độ ngoài kính chắn gió
    const vistaGroup = new T.Group();
    vistaGroup.position.set(0, 0.25, -2.5);
    root.add(vistaGroup);

    const skyTex = makeCanvasTex(T, 1024, 512, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#020612');
      g.addColorStop(0.42, '#071936');
      g.addColorStop(0.56, '#0f396b');
      g.addColorStop(0.62, '#ff9e44');
      g.addColorStop(0.66, '#1c3d6e');
      g.addColorStop(1, '#06101f');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Sao tầng bình lưu phía trên
      for (let i = 0; i < 180; i++) {
        const sx = (Math.sin(i * 127.1) * 0.5 + 0.5) * w;
        const sy = (Math.sin(i * 311.7) * 0.5 + 0.5) * (h * 0.48);
        const r = 0.6 + (i % 3) * 0.6;
        ctx.fillStyle = `rgba(255,255,255,${0.35 + (i % 5) * 0.13})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Lưới mây tầng thấp phát sáng ánh hoàng hôn
      for (let i = 0; i < 45; i++) {
        const cx = ((i * 97) % w);
        const cy = h * 0.65 + ((i * 53) % (h * 0.3));
        const rw = 80 + (i % 5) * 45;
        const rh = 10 + (i % 4) * 6;
        const cg = ctx.createRadialGradient(cx, cy, 2, cx, cy, rw);
        cg.addColorStop(0, 'rgba(120, 195, 255, 0.22)');
        cg.addColorStop(1, 'rgba(10, 25, 50, 0)');
        ctx.fillStyle = cg;
        ctx.fillRect(cx - rw, cy - rh, rw * 2, rh * 2);
      }
    }).tex;

    const skyPlane = new T.Mesh(
      new T.PlaneGeometry(7.2, 3.8),
      new T.MeshBasicMaterial({ map: skyTex })
    );
    vistaGroup.add(skyPlane);

    // Hai cánh mũi phi thuyền nhô nhẹ phía xa ngoài kính lái + đèn hiệu đầu cánh
    const noseGroup = new T.Group();
    noseGroup.position.set(0, -0.28, -1.15);
    for (const s of [-1, 1]) {
      const wing = new T.Mesh(
        new T.BoxGeometry(0.62, 0.025, 0.48),
        new T.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.82 })
      );
      wing.position.set(s * 0.72, -0.06, -0.25);
      wing.rotation.y = s * -0.35;
      wing.rotation.z = s * -0.08;
      const strobe = new T.Mesh(
        new T.SphereGeometry(0.016, 12, 10),
        new T.MeshBasicMaterial({ color: s < 0 ? '#ff3b5c' : '#18e289' })
      );
      strobe.position.set(s * 1.0, -0.08, -0.32);
      noseGroup.add(wing, strobe);
    }
    root.add(noseGroup);

    // Các vệt gió / sao băng bay lướt qua buồng lái tạo cảm giác đang bay thật
    const streakMat = new T.MeshBasicMaterial({
      color: '#aee8ff',
      transparent: true,
      opacity: 0.55,
    });
    const streaks = [];
    const streakGeo = new T.BoxGeometry(0.006, 0.006, 0.28);
    for (let i = 0; i < 26; i++) {
      const m = new T.Mesh(streakGeo, streakMat);
      m.position.set(
        (Math.random() - 0.5) * 2.8,
        0.15 + Math.random() * 1.15,
        -2.4 + Math.random() * 1.8
      );
      root.add(m);
      streaks.push({ mesh: m, speed: 1.6 + Math.random() * 1.8 });
    }

    // Hoạt ảnh thời gian thực cho buồng lái (60fps, cập nhật MFD ~15fps để siêu mượt)
    let lastUiDraw = -10;
    this.animators.push((t, dt, boost) => {
      const bank = Math.sin(t * 0.55) * 0.065 + Math.sin(t * 1.3) * 0.018;
      const pitch = Math.cos(t * 0.42) * 0.04;

      // Nghiêng nhẹ bầu trời ngoài kính + cần lái phản hồi đồng bộ
      vistaGroup.rotation.z = -bank;
      vistaGroup.position.y = 0.25 + pitch * 1.8;
      stickPivot.rotation.z = -bank * 1.8;
      stickPivot.rotation.x = pitch * 1.6;
      throttleArm.rotation.x = boost > 0.05 ? -0.35 : Math.sin(t * 0.7) * 0.06;

      // Vệt mây / sao lướt qua kính chắn gió
      const mult = 1 + boost * 4.5;
      for (const s of streaks) {
        s.mesh.position.z += s.speed * mult * dt;
        s.mesh.scale.z = 1 + boost * 3.2;
        if (s.mesh.position.z > -0.55) {
          s.mesh.position.z = -2.5;
          s.mesh.position.x = (Math.random() - 0.5) * 2.8;
          s.mesh.position.y = 0.12 + Math.random() * 1.15;
        }
      }

      if (t - lastUiDraw < 0.065) return;
      lastUiDraw = t;

      // Vẽ MFD Trái: Radar quét 360°
      {
        const { ctx, canvas, tex } = leftMfd;
        const w = canvas.width, h = canvas.height;
        ctx.fillStyle = '#04101d';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 3;
        ctx.strokeRect(6, 6, w - 12, h - 12);

        const cx = 112, cy = 116, r = 76;
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.3)';
        ctx.lineWidth = 1.5;
        for (const rr of [r, r * 0.65, r * 0.32]) {
          ctx.beginPath();
          ctx.arc(cx, cy, rr, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx + r, cy);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.stroke();

        // Tia quét radar
        const ang = (t * 2.1) % (Math.PI * 2);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        const rg = ctx.createLinearGradient(0, 0, r, 0);
        rg.addColorStop(0, 'rgba(24, 226, 137, 0.65)');
        rg.addColorStop(1, 'rgba(24, 226, 137, 0.05)');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, r, -0.45, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Điểm mục tiêu trên radar
        const blips = [
          [cx + Math.cos(t * 0.4) * 42, cy + Math.sin(t * 0.4) * 32, '#5dffa8'],
          [cx - 28, cy - 36 + Math.sin(t * 0.8) * 10, '#ffb703'],
          [cx + 46, cy - 22, '#00e5ff'],
        ];
        for (const [bx, by, col] of blips) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(bx, by, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#00e5ff';
        ctx.font = '700 16px "JetBrains Mono", monospace';
        ctx.fillText('TAC-RADAR', 16, 26);
        ctx.fillStyle = '#93c5fd';
        ctx.font = '500 14px "JetBrains Mono", monospace';
        ctx.fillText('RNG: 120 KM', 202, 54);
        ctx.fillText('TGT: 03 LOCK', 202, 82);
        ctx.fillText(`HDG: ${Math.round(280 + bank * 90)}°`, 202, 110);
        ctx.fillStyle = boost > 0.05 ? '#5dffa8' : '#ffb703';
        ctx.fillText(boost > 0.05 ? 'WARP BOOST!' : 'AUTO-SCAN', 202, 148);
        tex.needsUpdate = true;
      }

      // Vẽ MFD Phải: Động cơ phản lực & thông số bay
      {
        const { ctx, canvas, tex } = rightMfd;
        const w = canvas.width, h = canvas.height;
        ctx.fillStyle = '#04101d';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 3;
        ctx.strokeRect(6, 6, w - 12, h - 12);

        ctx.fillStyle = '#ffb703';
        ctx.font = '700 16px "JetBrains Mono", monospace';
        ctx.fillText('TURBINE // PWR', 16, 28);

        const bars = [
          ['ENG-L', boost > 0.05 ? 0.98 : 0.76 + Math.sin(t * 2.3) * 0.05, '#00e5ff'],
          ['ENG-R', boost > 0.05 ? 0.99 : 0.77 + Math.cos(t * 2.1) * 0.05, '#00e5ff'],
          ['SHLD', 0.92, '#18e289'],
          ['TEMP', 0.58 + boost * 0.3, '#ffb703'],
        ];
        bars.forEach(([lbl, val, col], idx) => {
          const y = 52 + idx * 38;
          ctx.fillStyle = '#cbd5e1';
          ctx.font = '600 15px "JetBrains Mono", monospace';
          ctx.fillText(lbl, 18, y + 15);
          ctx.fillStyle = 'rgba(255,255,255,0.1)';
          ctx.fillRect(82, y, 168, 18);
          ctx.fillStyle = col;
          ctx.fillRect(82, y, Math.min(1, val) * 168, 18);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(`${Math.round(val * 100)}%`, 258, y + 15);
        });
        tex.needsUpdate = true;
      }

      // Vẽ HUD Kính ngắm trung tâm (Đường chân trời nhân tạo)
      {
        const { ctx, canvas, tex } = hudGlass;
        const w = canvas.width, h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        const hudCol = boost > 0.05 ? '#5dffa8' : '#00f5d4';
        ctx.strokeStyle = hudCol;
        ctx.fillStyle = hudCol;
        ctx.lineWidth = 2.5;

        // Khung viền HUD mảnh
        ctx.strokeRect(18, 18, w - 36, h - 36);

        // Thang góc nghiêng đường chân trời ở tâm
        ctx.save();
        ctx.translate(w / 2, h / 2 + pitch * 180);
        ctx.rotate(-bank);
        for (const dy of [-55, 0, 55]) {
          const len = dy === 0 ? 95 : 48;
          ctx.beginPath();
          ctx.moveTo(-len, dy);
          ctx.lineTo(-22, dy);
          ctx.moveTo(22, dy);
          ctx.lineTo(len, dy);
          ctx.stroke();
        }
        ctx.restore();

        // Tâm máy bay cố định
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(w / 2 - 26, h / 2);
        ctx.lineTo(w / 2 - 10, h / 2);
        ctx.moveTo(w / 2 + 10, h / 2);
        ctx.lineTo(w / 2 + 26, h / 2);
        ctx.moveTo(w / 2, h / 2 - 18);
        ctx.lineTo(w / 2, h / 2 - 10);
        ctx.stroke();

        // Cột tốc độ (trái) & độ cao (phải)
        ctx.font = '700 20px "JetBrains Mono", monospace';
        const mach = (2.42 + boost * 2.5 + Math.sin(t) * 0.03).toFixed(2);
        const alt = Math.round(38500 + Math.sin(t * 0.4) * 120);
        ctx.fillText(`M ${mach}`, 34, 54);
        ctx.fillText(`ALT ${alt}`, w - 154, 54);
        ctx.font = '600 16px "JetBrains Mono", monospace';
        ctx.fillText(
          boost > 0.05 ? '>>> HYPER-THRUST ENGAGED <<<' : 'AUTOPILOT · STRATOSPHERE',
          w / 2 - (boost > 0.05 ? 142 : 124),
          h - 32
        );
        tex.needsUpdate = true;
      }
    });

    return root;
  }

  // =========================================================================
  // MAP 2: TRẠM VŨ TRỤ QUỸ ĐẠO (ORBITAL STATION)
  // =========================================================================
  buildOrbitalStation() {
    const { T, lab, defaults } = this;
    const scene = lab.renderer.scene;
    const root = new T.Group();
    root.name = 'Map_OrbitalStation';

    scene.background.set('#030712');
    scene.fog.color.set('#050b1a');
    scene.fog.near = 3.2;
    scene.fog.far = 11;
    scene.environmentIntensity = 0.55;

    defaults.hemi.color.set('#bce3ff');
    defaults.hemi.groundColor.set('#1e293b');
    defaults.hemi.intensity = 0.72;
    defaults.mainDir.color.set('#ffffff');
    defaults.mainDir.intensity = 2.35;
    defaults.mainDir.position.set(0.6, 1.4, 0.5);
    if (defaults.fillDir) {
      defaults.fillDir.color.set('#38bdf8');
      defaults.fillDir.intensity = 0.9;
    }

    // 1. Bàn hợp kim trắng-lam phong cách Trạm ISS / Sci-Fi Lab
    const tableTex = makeCanvasTex(T, 2048, 1024, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#dbeafe');
      g.addColorStop(0.12, '#e2e8f0');
      g.addColorStop(0.88, '#cbd5e1');
      g.addColorStop(1, '#94a3b8');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Hoạ tiết tổ ong khoa học mờ
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.09)';
      ctx.lineWidth = 2;
      const r = 44;
      for (let y = 40; y < h; y += r * 1.5) {
        for (let x = 40; x < w; x += r * 1.732) {
          const ox = (Math.round(y / (r * 1.5)) % 2) * (r * 0.866);
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k * Math.PI) / 3;
            const px = x + ox + Math.cos(a) * (r * 0.88);
            const py = y + Math.sin(a) * (r * 0.88);
            k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        }
      }

      // Khung rãnh đèn năng lượng xanh băng
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 8;
      roundRect(ctx, 44, 40, w - 88, h - 80, 36);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '800 28px "JetBrains Mono", monospace';
      ctx.fillText('ORBITAL LAB // MODULE HORIZON-04', 96, 94);
      ctx.fillStyle = '#0284c7';
      ctx.fillText('ZERO-G CONTAINMENT BENCH', w - 520, 94);
    }).tex;

    const bench = new T.Mesh(
      new T.BoxGeometry(1.24, 0.04, 0.72),
      new T.MeshStandardMaterial({ map: tableTex, roughness: 0.32, metalness: 0.25 })
    );
    bench.position.set(0, -0.02, -0.1);
    bench.receiveShadow = true;
    bench.castShadow = true;
    root.add(bench);

    // Chân đỡ bàn công nghệ cao + sàn khoang tàu
    const alloyMat = new T.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.8 });
    const whiteMat = new T.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.4, metalness: 0.2 });
    const blueGlow = new T.MeshBasicMaterial({ color: '#38bdf8' });

    for (const s of [-1, 1]) {
      const leg = new T.Mesh(new T.BoxGeometry(0.08, 0.7, 0.48), alloyMat);
      leg.position.set(s * 0.48, -0.39, -0.1);
      root.add(leg);

      // Sườn vòm trạm vũ trụ hai bên
      const rib = new T.Mesh(new T.BoxGeometry(0.14, 1.85, 0.18), whiteMat);
      rib.position.set(s * 1.18, 0.25, -1.05);
      rib.rotation.z = s * 0.18;
      const ribLight = new T.Mesh(new T.BoxGeometry(0.02, 1.55, 0.02), blueGlow);
      ribLight.position.set(s * 1.09, 0.25, -0.96);
      ribLight.rotation.z = s * 0.18;
      root.add(rib, ribLight);
    }

    const deckFloor = new T.Mesh(
      new T.PlaneGeometry(7, 5),
      new T.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7, metalness: 0.5 })
    );
    deckFloor.rotation.x = -Math.PI / 2;
    deckFloor.position.y = -0.74;
    root.add(deckFloor);

    // 2. Bầu trời sao sâu thẳm + Hành tinh 3D đang tự quay ngoài cửa sổ trạm vũ trụ
    const starTex = makeCanvasTex(T, 1024, 512, (ctx, w, h) => {
      ctx.fillStyle = '#02050e';
      ctx.fillRect(0, 0, w, h);
      // Tinh vân mờ
      const ng = ctx.createRadialGradient(w * 0.7, h * 0.35, 20, w * 0.7, h * 0.35, 380);
      ng.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
      ng.addColorStop(0.5, 'rgba(99, 102, 241, 0.1)');
      ng.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ng;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 340; i++) {
        const x = ((Math.sin(i * 91.7) * 0.5 + 0.5) * w);
        const y = ((Math.cos(i * 213.3) * 0.5 + 0.5) * h);
        const r = 0.5 + (i % 4) * 0.45;
        ctx.fillStyle = i % 9 === 0 ? '#93c5fd' : i % 13 === 0 ? '#fde68a' : '#ffffff';
        ctx.globalAlpha = 0.35 + (i % 6) * 0.11;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }).tex;

    const starBackdrop = new T.Mesh(
      new T.PlaneGeometry(8.5, 4.5),
      new T.MeshBasicMaterial({ map: starTex })
    );
    starBackdrop.position.set(0, 0.4, -3.2);
    root.add(starBackdrop);

    // Hành tinh Trái Đất / Ngoại hành tinh xanh ngọc
    const planetTex = makeCanvasTex(T, 1024, 512, (ctx, w, h) => {
      const ocean = ctx.createLinearGradient(0, 0, 0, h);
      ocean.addColorStop(0, '#bae6fd');
      ocean.addColorStop(0.15, '#0369a1');
      ocean.addColorStop(0.5, '#075985');
      ocean.addColorStop(0.85, '#0c4a6e');
      ocean.addColorStop(1, '#e0f2fe');
      ctx.fillStyle = ocean;
      ctx.fillRect(0, 0, w, h);

      // Lục địa tự nhiên
      ctx.fillStyle = '#15803d';
      for (let i = 0; i < 36; i++) {
        const cx = ((i * 137) % w);
        const cy = 85 + ((i * 79) % (h - 170));
        const rx = 35 + (i % 5) * 26;
        const ry = 20 + (i % 4) * 16;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, (i % 6) * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      // Dải mây xoáy khí quyển
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      for (let i = 0; i < 48; i++) {
        const cx = ((i * 97) % w);
        const cy = 40 + ((i * 61) % (h - 80));
        ctx.beginPath();
        ctx.ellipse(cx, cy, 55 + (i % 4) * 25, 7 + (i % 3) * 4, 0.12, 0, Math.PI * 2);
        ctx.fill();
      }
    }).tex;

    const planetGroup = new T.Group();
    planetGroup.position.set(-0.25, 0.12, -2.35);
    const planet = new T.Mesh(
      new T.SphereGeometry(0.78, 48, 36),
      new T.MeshStandardMaterial({
        map: planetTex,
        roughness: 0.65,
        metalness: 0.08,
      })
    );
    // Vành khí quyển & vành đai vệ tinh quanh hành tinh
    const atmo = new T.Mesh(
      new T.SphereGeometry(0.815, 40, 30),
      new T.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.16,
      })
    );
    const orbitRing = new T.Mesh(
      new T.TorusGeometry(1.12, 0.008, 12, 72),
      new T.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.55 })
    );
    orbitRing.rotation.x = 1.22;
    orbitRing.rotation.y = 0.28;

    // Vệ tinh nhỏ bay trên quỹ đạo
    const sat = new T.Group();
    const satBody = new T.Mesh(new T.BoxGeometry(0.05, 0.05, 0.08), alloyMat);
    const satWing = new T.Mesh(
      new T.BoxGeometry(0.24, 0.006, 0.05),
      new T.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.25, metalness: 0.7 })
    );
    sat.add(satBody, satWing);

    planetGroup.add(planet, atmo, orbitRing, sat);
    root.add(planetGroup);

    this.animators.push((t) => {
      planet.rotation.y = t * 0.09;
      sat.position.set(Math.cos(t * 0.55) * 1.15, Math.sin(t * 0.55) * 0.32, Math.sin(t * 0.55) * 0.65);
      sat.rotation.y = -t * 0.55;
    });

    return root;
  }

  // =========================================================================
  // MAP 3: BUỒNG LÕI LƯỢNG TỬ (QUANTUM CYBER CORE)
  // =========================================================================
  buildQuantumCore() {
    const { T, lab, defaults } = this;
    const scene = lab.renderer.scene;
    const root = new T.Group();
    root.name = 'Map_QuantumCore';

    scene.background.set('#080414');
    scene.fog.color.set('#0b051d');
    scene.fog.near = 2.4;
    scene.fog.far = 8.5;
    scene.environmentIntensity = 0.45;

    defaults.hemi.color.set('#e879f9');
    defaults.hemi.groundColor.set('#091526');
    defaults.hemi.intensity = 0.65;
    defaults.mainDir.color.set('#f0abfc');
    defaults.mainDir.intensity = 2.1;
    defaults.mainDir.position.set(0.4, 1.3, 0.55);
    if (defaults.fillDir) {
      defaults.fillDir.color.set('#00f5d4');
      defaults.fillDir.intensity = 1.05;
    }

    // 1. Mặt bàn mạch điện tử lượng tử Neon
    const cyberTex = makeCanvasTex(T, 2048, 1024, (ctx, w, h) => {
      ctx.fillStyle = '#090616';
      ctx.fillRect(0, 0, w, h);

      // Lưới perspective cyber
      ctx.strokeStyle = 'rgba(217, 70, 239, 0.16)';
      ctx.lineWidth = 2;
      for (let x = 0; x <= w; x += 96) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y <= h; y += 96) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Đường mạch in phát sáng cyan & hồng tím
      const traces = [
        ['#00f5d4', [[120, 180], [420, 180], [500, 260], [880, 260]]],
        ['#d946ef', [[w - 120, 200], [w - 460, 200], [w - 560, 300], [w - 920, 300]]],
        ['#00f5d4', [[160, h - 180], [520, h - 180], [610, h - 260], [980, h - 260]]],
        ['#d946ef', [[w - 160, h - 180], [w - 500, h - 180], [w - 600, h - 260], [w - 960, h - 260]]],
      ];
      for (const [col, pts] of traces) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 4;
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.stroke();
        const last = pts[pts.length - 1];
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(last[0], last[1], 9, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = '#00f5d4';
      ctx.lineWidth = 6;
      roundRect(ctx, 36, 36, w - 72, h - 72, 24);
      ctx.stroke();

      ctx.fillStyle = '#f0abfc';
      ctx.font = '800 26px "JetBrains Mono", monospace';
      ctx.fillText('QUANTUM SYNTHESIS MATRIX // CORE-7', 90, 88);
    }).tex;

    const table = new T.Mesh(
      new T.BoxGeometry(1.24, 0.04, 0.72),
      new T.MeshStandardMaterial({ map: cyberTex, roughness: 0.25, metalness: 0.65 })
    );
    table.position.set(0, -0.02, -0.1);
    table.receiveShadow = true;
    table.castShadow = true;
    root.add(table);

    // 2. Lõi năng lượng Gyroscope 3 vòng xoay đa trục phía sau bàn
    const coreGroup = new T.Group();
    coreGroup.position.set(0, 0.28, -1.55);
    root.add(coreGroup);

    const singularity = new T.Mesh(
      new T.SphereGeometry(0.16, 32, 24),
      new T.MeshBasicMaterial({ color: '#00f5d4' })
    );
    const halo = new T.Mesh(
      new T.SphereGeometry(0.24, 32, 24),
      new T.MeshBasicMaterial({ color: '#d946ef', transparent: true, opacity: 0.28 })
    );
    coreGroup.add(singularity, halo);

    const ringColors = ['#00f5d4', '#d946ef', '#38bdf8'];
    const rings = ringColors.map((col, idx) => {
      const r = new T.Mesh(
        new T.TorusGeometry(0.36 + idx * 0.13, 0.014, 14, 64),
        new T.MeshStandardMaterial({
          color: '#1e1b4b',
          emissive: new T.Color(col),
          emissiveIntensity: 0.85,
          roughness: 0.2,
          metalness: 0.8,
        })
      );
      coreGroup.add(r);
      return r;
    });

    // 4 Cột Plasma đối xứng
    const pillarMat = new T.MeshStandardMaterial({ color: '#141026', roughness: 0.3, metalness: 0.85 });
    for (const [px, pz, col] of [
      [-1.05, -1.35, '#00f5d4'],
      [1.05, -1.35, '#00f5d4'],
      [-1.45, -2.1, '#d946ef'],
      [1.45, -2.1, '#d946ef'],
    ]) {
      const beam = new T.Mesh(
        new T.CylinderGeometry(0.055, 0.055, 2.4, 16),
        new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.72 })
      );
      beam.position.set(px, 0.4, pz);
      const base = new T.Mesh(new T.CylinderGeometry(0.12, 0.14, 0.18, 12), pillarMat);
      base.position.set(px, -0.68, pz);
      root.add(beam, base);
    }

    const floor = new T.Mesh(
      new T.PlaneGeometry(8, 8),
      new T.MeshStandardMaterial({ color: '#070412', roughness: 0.6, metalness: 0.7 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.74;
    root.add(floor);

    this.animators.push((t, _dt, boost) => {
      const spd = 1 + boost * 3;
      rings[0].rotation.x = t * 0.9 * spd;
      rings[0].rotation.y = t * 0.5 * spd;
      rings[1].rotation.y = -t * 0.75 * spd;
      rings[1].rotation.z = t * 0.6 * spd;
      rings[2].rotation.x = -t * 0.45 * spd;
      rings[2].rotation.z = -t * 0.8 * spd;
      const pulse = 1 + Math.sin(t * 4) * 0.1;
      halo.scale.setScalar(pulse);
      coreGroup.position.y = 0.28 + Math.sin(t * 1.4) * 0.04;
    });

    return root;
  }
}

