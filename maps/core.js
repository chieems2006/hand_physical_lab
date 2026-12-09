// Hệ thống Core 3D, Vật lý (Rapier) & Âm thanh Sci-Fi cho Map & Nhiệm vụ Hand Physics Lab.
// Khai thác trực tiếp các lớp Three.js và Rapier từ window.__lab để tương thích 100% không cần nạp trùng bundle.

export function extractThree(lab) {
  const views = lab.objectViews.views;
  const byKind = (k) => views.find((v) => v.obj.spec.kind === k);
  const blockV = byKind('block');
  const pencilV = byKind('pencil');
  const tennisV = byKind('tennis');
  const mugV = byKind('mug');
  const marbleV = byKind('marble');
  const phoneV = byKind('phone');
  const cue = lab.cues.markers.Left[0];
  const dbg = lab.renderer.debugLines;

  const RoundedBoxGeometry = blockV.group.children[0].geometry.constructor;
  const BoxGeometry = Object.getPrototypeOf(RoundedBoxGeometry);
  const texSample = blockV.group.children[0].material.map;

  // Tìm bàn gỗ gốc để lấy hằng số RepeatWrapping
  let RepeatWrapping = 1000;
  lab.renderer.scene.traverse((o) => {
    if (o.isMesh && o.material?.map && o.material.map.wrapS !== texSample.wrapS) {
      RepeatWrapping = o.material.map.wrapS;
    }
  });

  return {
    Group: blockV.group.constructor,
    Mesh: blockV.group.children[0].constructor,
    BoxGeometry,
    RoundedBoxGeometry,
    CylinderGeometry: pencilV.group.children[0].geometry.constructor,
    ConeGeometry: pencilV.group.children[2].geometry.constructor,
    SphereGeometry: tennisV.group.children[0].geometry.constructor,
    LatheGeometry: mugV.group.children[0].geometry.constructor,
    TorusGeometry: mugV.group.children[2].geometry.constructor,
    PlaneGeometry: phoneV.group.children[1].geometry.constructor,
    CircleGeometry: cue.disc.geometry.constructor,
    BufferGeometry: dbg.geometry.constructor,
    BufferAttribute: cue.linePos.constructor,
    Line: cue.line.constructor,
    LineSegments: dbg.constructor,
    LineBasicMaterial: dbg.material.constructor,
    MeshStandardMaterial: blockV.group.children[0].material.constructor,
    MeshPhysicalMaterial: marbleV.group.children[0].material.constructor,
    MeshBasicMaterial: cue.disc.material.constructor,
    CanvasTexture: texSample.constructor,
    SRGBColorSpace: texSample.colorSpace,
    RepeatWrapping,
    Color: lab.renderer.scene.background.constructor,
    Fog: lab.renderer.scene.fog.constructor,
    Vector3: lab.tmp.constructor,
    Vector2: lab.mouse.ndc.constructor,
    Quaternion: lab.objects.objects[0].quat.constructor,
    Euler: lab.renderer.scene.rotation.constructor,
    HemisphereLight: lab.renderer.scene.children.find((c) => c.isHemisphereLight).constructor,
    DirectionalLight: lab.renderer.scene.children.find((c) => c.isDirectionalLight).constructor,
  };
}

export function findSceneDefaults(lab) {
  const scene = lab.renderer.scene;
  const hemi = scene.children.find((c) => c.isHemisphereLight);
  const dirs = scene.children.filter((c) => c.isDirectionalLight);
  const mainDir = dirs.find((d) => d.castShadow) || dirs[0];
  const fillDir = dirs.find((d) => d !== mainDir) || dirs[1];
  const defaultRoom = scene.children.find(
    (c) =>
      c.type === 'Group' &&
      c.children.some((m) => m.isMesh && Math.abs(m.position.y - -0.74) < 0.02)
  );
  return {
    defaultRoom,
    hemi,
    mainDir,
    fillDir,
    origLighting: {
      bg: scene.background.getHex(),
      fogColor: scene.fog.color.getHex(),
      fogNear: scene.fog.near,
      fogFar: scene.fog.far,
      envIntensity: scene.environmentIntensity,
      hemiColor: hemi.color.getHex(),
      hemiGround: hemi.groundColor.getHex(),
      hemiIntensity: hemi.intensity,
      mainColor: mainDir.color.getHex(),
      mainIntensity: mainDir.intensity,
      mainPos: mainDir.position.clone(),
      fillColor: fillDir ? fillDir.color.getHex() : 0x9ec5ff,
      fillIntensity: fillDir ? fillDir.intensity : 0.7,
    },
  };
}

// Tạo canvas 2D và bọc thành CanvasTexture sắc nét
export function makeCanvasTex(T, w, h, drawFn, srgb = true) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, w, h, canvas);
  const tex = new T.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return { tex, canvas, ctx };
}

// Bảng màu chuẩn dùng cho Hộp màu & Ô đích
export const COLOR_PALETTE = [
  { key: 'red', name: 'ĐỎ', hex: '#ff3b5c', glow: '#ff6b81', dark: '#4a0e1c', icon: '◆' },
  { key: 'green', name: 'LỤC', hex: '#18e289', glow: '#5dffa8', dark: '#083b24', icon: '●' },
  { key: 'blue', name: 'LAM', hex: '#28a8ff', glow: '#70c8ff', dark: '#092b4c', icon: '▲' },
  { key: 'yellow', name: 'VÀNG', hex: '#ffc928', glow: '#ffe175', dark: '#4a3605', icon: '★' },
  { key: 'purple', name: 'TÍM', hex: '#b55cff', glow: '#d49bff', dark: '#2f104d', icon: '⬢' },
  { key: 'orange', name: 'CAM', hex: '#ff7b24', glow: '#ffa663', dark: '#4d1f05', icon: '◈' },
];

// Texture cho hộp màu / hộp số / lõi năng lượng Sci-Fi
export function createBoxTexture(T, opts) {
  const {
    label = '1',
    sublabel = '',
    bg = '#28a8ff',
    accent = '#ffffff',
    sciFi = false,
    badge = '',
  } = opts;

  return makeCanvasTex(T, 256, 256, (ctx, w, h) => {
    // Nền chuyển sắc
    const g = ctx.createLinearGradient(0, 0, w, h);
    if (sciFi) {
      g.addColorStop(0, '#131b2b');
      g.addColorStop(0.5, '#1b273d');
      g.addColorStop(1, '#0d1320');
    } else {
      g.addColorStop(0, bg);
      g.addColorStop(1, shadeHex(bg, -24));
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    if (sciFi) {
      // Lưới công nghệ mờ + viền neon màu bg
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1.5;
      for (let i = 32; i < w; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(w, i);
        ctx.stroke();
      }
      // Hào quang tâm
      const rg = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 118);
      rg.addColorStop(0, hexAlpha(bg, 0.52));
      rg.addColorStop(0.65, hexAlpha(bg, 0.16));
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);

      // Viền góc công nghệ
      ctx.strokeStyle = bg;
      ctx.lineWidth = 10;
      ctx.strokeRect(16, 16, w - 32, h - 32);

      ctx.fillStyle = bg;
      const c = 28;
      for (const [cx, cy, sx, sy] of [
        [14, 14, 1, 1],
        [w - 14, 14, -1, 1],
        [14, h - 14, 1, -1],
        [w - 14, h - 14, -1, -1],
      ]) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + sx * c, cy);
        ctx.lineTo(cx, cy + sy * c);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      // Khung hộp cổ điển nổi khối rõ nét
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(14, 14, w - 28, 18);
      ctx.strokeStyle = 'rgba(255,255,255,0.52)';
      ctx.lineWidth = 10;
      ctx.strokeRect(16, 16, w - 32, h - 32);
    }

    if (badge) {
      ctx.fillStyle = sciFi ? bg : 'rgba(0,0,0,0.28)';
      roundRect(ctx, w - 82, 24, 54, 30, 8);
      ctx.fill();
      ctx.fillStyle = sciFi ? '#071019' : '#ffffff';
      ctx.font = '700 18px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, w - 55, 40);
    }

    // Chữ / Số chính ở tâm
    ctx.save();
    ctx.shadowColor = sciFi ? bg : 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = sciFi ? 16 : 6;
    ctx.fillStyle = sciFi ? '#f3f9ff' : accent;
    const fontSize = label.length <= 2 ? (sublabel ? 120 : 138) : label.length <= 4 ? 76 : 54;
    ctx.font = `800 ${fontSize}px "Be Vietnam Pro", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, sublabel ? h / 2 - 14 : h / 2 + 4);
    ctx.restore();

    if (sublabel) {
      ctx.fillStyle = sciFi ? bg : 'rgba(255,255,255,0.92)';
      ctx.font = '700 26px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sublabel, w / 2, h - 46);
    }
  }).tex;
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function shadeHex(hex, percent) {
  const num = parseInt(hex.replace('#', ''), 16);
  const amt = Math.round(2.55 * percent);
  const R = Math.max(0, Math.min(255, (num >> 16) + amt));
  const G = Math.max(0, Math.min(255, ((num >> 8) & 0x00ff) + amt));
  const B = Math.max(0, Math.min(255, (num & 0x0000ff) + amt));
  return `#${((1 << 24) + (R << 16) + (G << 8) + B).toString(16).slice(1)}`;
}

export function hexAlpha(hex, alpha) {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

// Tạo các Mesh 3D đa dạng cho vật thể nhiệm vụ & đồ chơi Sci-Fi
export function buildCustomObjectGroup(T, spec) {
  const g = new T.Group();
  const v = spec.visual || {};
  const style = v.style || 'cube';

  if (style === 'cube' || style === 'scifi-cube') {
    const size = v.size || 0.052;
    const tex = createBoxTexture(T, {
      label: v.label ?? 'A',
      sublabel: v.sublabel ?? '',
      bg: v.color ?? '#28a8ff',
      sciFi: style === 'scifi-cube',
      badge: v.badge ?? '',
    });
    const mat = new T.MeshStandardMaterial({
      map: tex,
      roughness: style === 'scifi-cube' ? 0.28 : 0.48,
      metalness: style === 'scifi-cube' ? 0.35 : 0.06,
      emissive: new T.Color(style === 'scifi-cube' ? v.color ?? '#28a8ff' : '#000000'),
      emissiveIntensity: style === 'scifi-cube' ? 0.14 : 0,
    });
    const mesh = new T.Mesh(new T.RoundedBoxGeometry(size, size, size, 3, 0.0042), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  } else if (style === 'energy-cell') {
    // Pin năng lượng hình trụ lục giác phát sáng cho Map Sci-Fi
    const color = v.color || '#00e5ff';
    const capMat = new T.MeshStandardMaterial({
      color: '#222b38',
      roughness: 0.3,
      metalness: 0.85,
    });
    const coreMat = new T.MeshPhysicalMaterial({
      color,
      emissive: new T.Color(color),
      emissiveIntensity: 0.38,
      roughness: 0.15,
      metalness: 0.1,
      clearcoat: 1,
    });
    const core = new T.Mesh(new T.CylinderGeometry(0.023, 0.023, 0.072, 16), coreMat);
    core.castShadow = true;
    g.add(core);
    for (const s of [-1, 1]) {
      const cap = new T.Mesh(new T.CylinderGeometry(0.026, 0.026, 0.012, 8), capMat);
      cap.position.y = s * 0.038;
      cap.castShadow = true;
      g.add(cap);
    }
    const ring = new T.Mesh(new T.TorusGeometry(0.0245, 0.0022, 10, 24), capMat);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
  } else if (style === 'plasma-orb') {
    const color = v.color || '#39f0ff';
    const outer = new T.Mesh(
      new T.SphereGeometry(v.r || 0.032, 32, 24),
      new T.MeshPhysicalMaterial({
        color,
        roughness: 0.06,
        transmission: 0.65,
        thickness: 0.03,
        ior: 1.45,
        clearcoat: 1,
        emissive: new T.Color(color),
        emissiveIntensity: 0.22,
      })
    );
    outer.castShadow = true;
    const inner = new T.Mesh(
      new T.SphereGeometry((v.r || 0.032) * 0.45, 20, 16),
      new T.MeshStandardMaterial({
        color: '#ffffff',
        emissive: new T.Color(color),
        emissiveIntensity: 0.9,
        roughness: 0.2,
      })
    );
    g.add(outer, inner);
  } else if (style === 'holo-pad') {
    // Máy tính bảng phi hành gia
    const body = new T.Mesh(
      new T.RoundedBoxGeometry(0.095, 0.009, 0.145, 3, 0.003),
      new T.MeshStandardMaterial({ color: '#1b2432', roughness: 0.28, metalness: 0.85 })
    );
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const screenTex = makeCanvasTex(T, 320, 480, (ctx, w, h) => {
      ctx.fillStyle = '#071526';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 4;
      ctx.strokeRect(12, 12, w - 24, h - 24);
      ctx.fillStyle = '#00e5ff';
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.fillText('NAV-PAD // AERO-9', 28, 52);
      ctx.fillStyle = '#5dffa8';
      ctx.font = '500 18px "JetBrains Mono", monospace';
      ctx.fillText('ALT : 38,400 FT', 28, 92);
      ctx.fillText('MACH: 2.41 CRUISE', 28, 122);
      ctx.fillText('CORE: 98.6% NOMINAL', 28, 152);
      // Đồ thị sóng radar nhỏ
      ctx.strokeStyle = '#38c8ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 28; x < w - 28; x += 6) {
        const y = 260 + Math.sin(x * 0.05) * 34 + Math.cos(x * 0.11) * 14;
        x === 28 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,229,255,0.35)';
      ctx.beginPath();
      ctx.arc(w / 2, 380, 56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(w / 2, 380, 26, 0, Math.PI * 2);
      ctx.stroke();
    }).tex;

    const scrMat = new T.MeshStandardMaterial({
      map: screenTex,
      emissive: new T.Color('#ffffff'),
      emissiveMap: screenTex,
      emissiveIntensity: 0.65,
      roughness: 0.1,
    });
    const scr = new T.Mesh(new T.PlaneGeometry(0.084, 0.132), scrMat);
    scr.rotation.x = -Math.PI / 2;
    scr.position.y = 0.0048;
    g.add(scr);
  } else if (style === 'holo-domino') {
    const color = v.color || '#00e5ff';
    const body = new T.Mesh(
      new T.RoundedBoxGeometry(0.0085, 0.052, 0.026, 2, 0.0018),
      new T.MeshStandardMaterial({
        color: '#162030',
        roughness: 0.25,
        metalness: 0.7,
        emissive: new T.Color(color),
        emissiveIntensity: 0.22,
      })
    );
    body.castShadow = true;
    body.receiveShadow = true;
    const stripe = new T.Mesh(
      new T.BoxGeometry(0.0092, 0.004, 0.022),
      new T.MeshBasicMaterial({ color })
    );
    g.add(body, stripe);
  } else if (style === 'gravity-bar') {
    // Thanh hợp kim nặng 2 tay cầm trong khoang vũ trụ
    const bar = new T.Mesh(
      new T.CylinderGeometry(0.015, 0.015, 0.18, 20),
      new T.MeshStandardMaterial({ color: '#8fa3bf', roughness: 0.28, metalness: 0.92 })
    );
    bar.rotation.z = Math.PI / 2;
    bar.castShadow = true;
    g.add(bar);
    for (const s of [-1, 1]) {
      const pod = new T.Mesh(
        new T.CylinderGeometry(0.038, 0.038, 0.034, 8),
        new T.MeshStandardMaterial({
          color: '#1e293b',
          roughness: 0.38,
          metalness: 0.75,
          emissive: new T.Color('#ff9f1c'),
          emissiveIntensity: 0.18,
        })
      );
      pod.rotation.z = Math.PI / 2;
      pod.position.x = s * 0.095;
      pod.castShadow = true;
      g.add(pod);
    }
  }

  g.name = spec.id;
  return g;
}

// Quản lý việc xoá / nạp lại vật thể động và khối va chạm tĩnh trên bàn
export class SceneObjectManager {
  constructor(lab, T) {
    this.lab = lab;
    this.T = T;
    this.staticBodies = [];
    this.customDisposables = [];

    // Lưu nguyên bản 24 vật thể gốc của Phòng thí nghiệm cổ điển
    this.classicEntries = lab.objectViews.views.map((v) => ({
      spec: structuredClone(v.obj.spec),
      group: v.group,
    }));
  }

  clearAll() {
    const { lab } = this;
    lab.grasp.releaseAll(performance.now());

    // Xoá vật thể động khỏi Rapier world
    for (const obj of lab.objects.objects) {
      for (const c of obj.colliders) {
        lab.objects.byColliderHandle.delete(c.handle);
      }
      try {
        lab.physics.world.removeRigidBody(obj.body);
      } catch {}
    }
    lab.objects.objects.length = 0;

    // Xoá mesh khỏi scene (không dispose mesh gốc của classicEntries)
    const classicSet = new Set(this.classicEntries.map((e) => e.group));
    for (const v of lab.objectViews.views) {
      lab.renderer.scene.remove(v.group);
      if (!classicSet.has(v.group)) {
        this.disposeGroup(v.group);
      } else {
        v.group.scale.setScalar(1);
      }
    }
    lab.objectViews.views.length = 0;

    // Xoá các khối tĩnh (thành khay, gờ ô tính...)
    this.clearStaticColliders();
  }

  clearStaticColliders() {
    for (const body of this.staticBodies) {
      try {
        this.lab.physics.world.removeRigidBody(body);
      } catch {}
    }
    this.staticBodies.length = 0;
  }

  disposeGroup(group) {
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

  restoreClassicObjects() {
    this.clearAll();
    const { lab } = this;
    this.classicEntries.forEach((entry, idx) => {
      const spec = structuredClone(entry.spec);
      const obj = lab.objects.spawn(spec, idx);
      lab.objects.objects.push(obj);
      const group = entry.group;
      group.scale.setScalar(1);
      lab.renderer.scene.add(group);
      this.registerView(obj, group);
    });
  }

  spawnCustomSpecs(specs) {
    this.clearAll();
    const { lab, T } = this;
    specs.forEach((spec, idx) => {
      // Đảm bảo spec.kind hợp lệ với bảng âm thanh gốc CN của ứng dụng
      const safeSpec = {
        friction: 0.72,
        restitution: 0.12,
        mass: 0.095,
        angularDamping: 0.35,
        linearDamping: 0.08,
        ccd: true,
        ...spec,
        kind: spec.audioKind || spec.kind || 'block',
      };
      const obj = lab.objects.spawn(safeSpec, idx);
      lab.objects.objects.push(obj);
      const group = buildCustomObjectGroup(T, safeSpec);
      lab.renderer.scene.add(group);
      this.registerView(obj, group);
    });
  }

  registerView(obj, group) {
    const mats = [];
    group.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m.isMeshStandardMaterial && !m.emissiveMap) mats.push(m);
      }
    });
    this.lab.objectViews.views.push({
      obj,
      group,
      mats,
      baseEmissive: mats.map((m) => m.emissive.clone()),
      baseIntensity: mats.map((m) => m.emissiveIntensity),
      level: 0,
      glow: 0,
    });
  }

  // Tạo thanh chắn / khay vật lý cố định (Fixed RigidBody thuộc nhóm va chạm môi trường 1 để tay không bị kẹt)
  addStaticBoxCollider(hx, hy, hz, pos, rot = [0, 0, 0]) {
    const dummySpec = {
      id: `static-${this.staticBodies.length}`,
      kind: 'block',
      name: 'Static',
      mass: 1,
      friction: 0.65,
      restitution: 0.15,
      colliders: [{ type: 'cuboid', hx, hy, hz }],
      radius: Math.max(hx, hy, hz),
      spawn: { pos, rot },
    };
    const spawned = this.lab.objects.spawn(dummySpec, -1);
    // Chuyển sang Fixed bodyType = 1 và gán nhóm va chạm môi trường (1 << 16 | 0xffff)
    spawned.body.setBodyType(1, true);
    const envGroup = (((1 & 0xffff) << 16) | 0xffff) >>> 0;
    for (const c of spawned.colliders) {
      this.lab.objects.byColliderHandle.delete(c.handle);
      c.setCollisionGroups(envGroup);
      c.setActiveEvents(0);
    }
    this.staticBodies.push(spawned.body);
    return spawned.body;
  }
}

// Bộ phát hiệu ứng âm thanh nhiệm vụ bằng WebAudio có sẵn của lab.audio
export class MissionAudio {
  constructor(lab) {
    this.lab = lab;
  }

  playTone(freqs, dur = 0.12, type = 'sine', vol = 0.11) {
    const a = this.lab.audio;
    if (!a.enabled) return;
    a.resume?.();
    const ctx = a.ctx;
    const master = a.master;
    if (!ctx || !master || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      const t0 = now + idx * (dur * 0.72);
      osc.frequency.setValueAtTime(f, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
      osc.connect(gain).connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    });
  }

  slotMatch() {
    this.playTone([587.33, 880], 0.13, 'triangle', 0.12);
  }

  slotWrong() {
    this.playTone([240, 185], 0.16, 'sawtooth', 0.07);
  }

  missionWin() {
    this.playTone([523.25, 659.25, 783.99, 1046.5], 0.18, 'triangle', 0.14);
  }

  mapSwitch() {
    this.playTone([330, 495, 660], 0.1, 'sine', 0.08);
  }
}

