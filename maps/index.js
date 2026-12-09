// Điểm khởi chạy hệ thống Map 3D & Nhiệm vụ cho Hand Physics Lab.
// Gắn tự động vào window.__lab mà không cần sửa bundle gốc.

import { extractThree, findSceneDefaults, SceneObjectManager, MissionAudio } from './core.js';
import { MAP_CATALOG, EnvironmentManager } from './environments.js';
import { MISSION_CATALOG, MissionEngine } from './missions.js';

function installMapsAndMissions(lab) {
  const T = extractThree(lab);
  const defaults = findSceneDefaults(lab);
  const objMgr = new SceneObjectManager(lab, T);
  const sfx = new MissionAudio(lab);
  const envMgr = new EnvironmentManager(lab, T, defaults);
  const engine = new MissionEngine(lab, T, objMgr, envMgr, sfx);

  // Chặn lỗi âm thanh nếu có spec.kind lạ
  const origImpact = lab.audio.impact.bind(lab.audio);
  const validAudioKinds = new Set([
    'mug', 'pencil', 'tennis', 'pingpong', 'block', 'book',
    'bottle', 'dumbbell', 'phone', 'marble', 'apple', 'domino',
  ]);
  lab.audio.impact = (idx, kind, force, mass) => {
    origImpact(idx, validAudioKinds.has(kind) ? kind : 'block', force, mass);
  };

  // Tích hợp nút "↺ Đặt lại" (Backspace) với nhiệm vụ hiện tại
  const origReset = lab.resetScene.bind(lab);
  lab.resetScene = () => {
    if (engine.missionId !== 'sandbox') {
      engine.startMission(engine.missionId);
      lab.hud.toast('Đã đặt lại màn nhiệm vụ hiện tại');
    } else {
      origReset();
    }
  };

  // Đảm bảo nút "▶ Demo" luôn có đủ khối gỗ & domino của bàn cổ điển để không lỗi
  const origRunDemo = lab.runDemo.bind(lab);
  lab.runDemo = () => {
    if (lab.mode !== 'demo' && (envMgr.currentMapId !== 'classic-lab' || engine.missionId !== 'sandbox')) {
      applySelection('classic-lab', 'sandbox', {}, false);
    }
    origRunDemo();
  };

  // Chạy hoạt ảnh 3D của Map & kiểm tra logic Nhiệm vụ đồng bộ mỗi khung hình
  let lastTick = performance.now();
  const origRender = lab.renderer.render.bind(lab.renderer);
  lab.renderer.render = () => {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
    lastTick = now;
    try {
      envMgr.tick(now, dt);
      engine.tick(now, dt);
      syncSettingsOffset();
    } catch (err) {
      console.warn('[maps-missions]', err);
    }
    origRender();
  };

  // ---------------- XÂY DỰNG GIAO DIỆN ----------------
  let pendingMapId = 'classic-lab';
  let pendingMissionId = 'sandbox';

  // 1. Nút trên thanh công cụ & Pill trạng thái
  const actionsNav = document.querySelector('#topbar .actions');
  const demoBtn = document.getElementById('btn-demo');
  const mapBtn = document.createElement('button');
  mapBtn.id = 'btn-maps';
  mapBtn.title = 'Chọn Map Sci-Fi & Nhiệm vụ tương tác (Phím N)';
  mapBtn.textContent = '🗺 Map & Nhiệm vụ';
  if (actionsNav) {
    actionsNav.insertBefore(mapBtn, demoBtn || actionsNav.firstChild);
  }

  const pillsBar = document.querySelector('#topbar .pills');
  const mapPill = document.createElement('span');
  mapPill.className = 'pill';
  mapPill.id = 'pill-map-status';
  mapPill.title = 'Bấm để đổi Map hoặc Nhiệm vụ (Phím N)';
  mapPill.innerHTML = '<i></i><b>🧪 Phòng Thí Nghiệm · Tự do</b>';
  if (pillsBar) {
    pillsBar.appendChild(mapPill);
  }

  // 2. Bảng HUD Nhiệm vụ trực tiếp ở góc trên bên phải
  const hudEl = document.createElement('aside');
  hudEl.id = 'mission-hud';
  hudEl.className = 'glass';
  hudEl.innerHTML = `
    <div class="mh-top">
      <span class="mh-map-tag" id="mh-map-btn" title="Bấm để đổi Map 3D">🧪 Phòng Thí Nghiệm ▾</span>
      <div class="mh-right-meta">
        <span class="mh-score" id="mh-score">🏆 0 đ</span>
        <button class="mh-min-btn" id="mh-min" title="Thu gọn / Mở rộng bảng nhiệm vụ">−</button>
      </div>
    </div>
    <div class="mh-body">
      <div class="mh-title">
        <span id="mh-title-txt">Tự Do Khám Phá</span>
      </div>
      <p class="mh-sub" id="mh-sub-txt">Cầm, ném, xếp chồng các vật thể 3D trên bàn.</p>
      <div class="mh-progress-box" id="mh-prog-wrap">
        <div class="mh-eq" id="mh-eq-txt" hidden></div>
        <div class="mh-prog-row">
          <span>Trạng thái</span>
          <b id="mh-prog-txt">Chế độ tự do</b>
        </div>
      </div>
      <div class="mh-controls" id="mh-controls"></div>
      <div class="mh-actions">
        <button id="mh-restart" title="Xếp lại hộp / Đổi đề mới">↺ Đặt lại màn</button>
        <button id="mh-open-modal">🗺 Đổi Map / NV</button>
        <button id="mh-next" class="mh-btn-win" hidden>▶ Màn tiếp</button>
      </div>
    </div>
  `;
  document.getElementById('app').appendChild(hudEl);

  // 3. Hộp thoại chọn Map & Nhiệm vụ
  const modalEl = document.createElement('div');
  modalEl.id = 'map-modal';
  modalEl.className = 'modal';
  modalEl.hidden = true;
  modalEl.innerHTML = `
    <div class="modal-card glass">
      <header>
        <h2>🗺 Không Gian 3D (Map) &amp; Nhiệm Vụ</h2>
        <button class="icon close" id="mm-close">✕</button>
      </header>
      <p class="mm-subtitle">Chọn bối cảnh phòng thí nghiệm hoặc khoang lái khoa học viễn tưởng và thử sức với các nhiệm vụ gắp hộp màu, giải toán hộp số!</p>

      <div class="mm-section-title">⚡ Tổ hợp gợi ý vào nhanh (1 chạm)</div>
      <div class="mm-presets">
        <button class="mm-preset-btn" data-preset="cockpit-sum8">✈️ Khoang Lái + Ô Tính Tổng = 8 (Tự do hộp)</button>
        <button class="mm-preset-btn" data-preset="cockpit-sum8-2">✈️ Khoang Lái + Tổng = 8 (Giới hạn đúng 2 hộp)</button>
        <button class="mm-preset-btn" data-preset="orbital-color">🛸 Trạm Vũ Trụ + Đặt Hộp Màu Vào Ô</button>
        <button class="mm-preset-btn" data-preset="quantum-power">⚡ Lõi Lượng Tử + Nạp Năng Lượng Khoang Lái</button>
        <button class="mm-preset-btn" data-preset="cockpit-free">✈️ Khoang Lái Chiến Cơ (Tự do)</button>
      </div>

      <div class="mm-section-title">1. Chọn Map 3D</div>
      <div class="mm-grid" id="mm-map-grid"></div>

      <div class="mm-section-title">2. Chọn Nhiệm Vụ Trên Map</div>
      <div class="mm-grid" id="mm-mission-grid"></div>

      <div class="mm-footer">
        <span class="mm-hint">Mẹo: Nhấn phím <kbd>N</kbd> bất cứ lúc nào để mở bảng này · <kbd>Backspace</kbd> để đặt lại hộp.</span>
        <button class="primary" id="mm-apply">🚀 Vào Map &amp; Bắt đầu</button>
      </div>
    </div>
  `;
  document.getElementById('app').appendChild(modalEl);

  const mapGrid = modalEl.querySelector('#mm-map-grid');
  const missionGrid = modalEl.querySelector('#mm-mission-grid');

  function renderModalCards() {
    mapGrid.innerHTML = MAP_CATALOG.map(
      (m) => `
      <div class="mm-card ${m.id === pendingMapId ? 'selected' : ''}" data-map="${m.id}">
        <div class="mm-card-head">
          <span class="mm-icon">${m.icon}</span>
          <span class="mm-badge ${m.sciFi ? '' : 'classic'}">${m.badge}</span>
        </div>
        <h4>${m.name}</h4>
        <p>${m.desc}</p>
      </div>`
    ).join('');

    missionGrid.innerHTML = MISSION_CATALOG.map(
      (ms) => `
      <div class="mm-card ${ms.id === pendingMissionId ? 'selected' : ''}" data-mission="${ms.id}">
        <div class="mm-card-head">
          <span class="mm-icon">${ms.icon}</span>
        </div>
        <h4>${ms.name}</h4>
        <p>${ms.desc}</p>
      </div>`
    ).join('');

    mapGrid.querySelectorAll('[data-map]').forEach((card) => {
      card.addEventListener('click', () => {
        pendingMapId = card.dataset.map;
        renderModalCards();
      });
      card.addEventListener('dblclick', () => {
        pendingMapId = card.dataset.map;
        applySelection(pendingMapId, pendingMissionId);
        closeModal();
      });
    });

    missionGrid.querySelectorAll('[data-mission]').forEach((card) => {
      card.addEventListener('click', () => {
        pendingMissionId = card.dataset.mission;
        renderModalCards();
      });
      card.addEventListener('dblclick', () => {
        pendingMissionId = card.dataset.mission;
        applySelection(pendingMapId, pendingMissionId);
        closeModal();
      });
    });
  }

  function openModal() {
    pendingMapId = envMgr.currentMapId;
    pendingMissionId = engine.missionId;
    renderModalCards();
    modalEl.hidden = false;
  }

  function closeModal() {
    modalEl.hidden = true;
  }

  function applySelection(mapId, missionId, extraOpts = {}, playSfx = true) {
    const mapChanged = envMgr.currentMapId !== mapId;
    if (mapChanged) {
      envMgr.setMap(mapId);
    }
    engine.startMission(missionId, extraOpts);
    if (playSfx) sfx.mapSwitch();
    refreshHudHeader();
    renderInlineControls();
    const mapInfo = MAP_CATALOG.find((m) => m.id === mapId);
    const msInfo = MISSION_CATALOG.find((m) => m.id === missionId);
    if (playSfx && mapInfo && msInfo) {
      lab.hud.toast(`${mapInfo.icon} ${mapInfo.name} · ${msInfo.icon} ${msInfo.name}`);
    }
  }

  function refreshHudHeader() {
    const mapInfo = MAP_CATALOG.find((m) => m.id === envMgr.currentMapId) || MAP_CATALOG[0];
    const msInfo = MISSION_CATALOG.find((m) => m.id === engine.missionId) || MISSION_CATALOG[0];
    document.getElementById('mh-map-btn').textContent = `${mapInfo.icon} ${mapInfo.name} ▾`;
    mapPill.querySelector('b').textContent = `${mapInfo.icon} ${mapInfo.name} · ${msInfo.short}`;
  }

  // Render bộ nút tuỳ chỉnh nhanh theo từng loại nhiệm vụ ngay trên bảng HUD
  function renderInlineControls() {
    const box = document.getElementById('mh-controls');
    const ms = engine.missionId;
    const opt = engine.options;

    if (ms === 'math-sum') {
      const targets = [6, 8, 10, 12, 15];
      const modes = [
        { k: 'unlimited:2', label: '∞ Không giới hạn hộp', mode: 'unlimited', lim: 2 },
        { k: 'exact:2', label: 'Đúng 2 hộp', mode: 'exact', lim: 2 },
        { k: 'exact:3', label: 'Đúng 3 hộp', mode: 'exact', lim: 3 },
        { k: 'max:2', label: 'Tối đa 2 hộp', mode: 'max', lim: 2 },
        { k: 'max:3', label: 'Tối đa 3 hộp', mode: 'max', lim: 3 },
      ];
      const curKey = opt.limitMode === 'unlimited' ? 'unlimited:2' : `${opt.limitMode}:${opt.boxLimit}`;

      box.innerHTML = `
        <div class="mh-ctl-row">
          <span class="mh-ctl-label">Tổng mục tiêu</span>
          <div class="mh-chips">
            ${targets
              .map(
                (t) =>
                  `<button class="mh-chip ${opt.targetSum === t ? 'active' : ''}" data-target="${t}">Tổng = ${t}</button>`
              )
              .join('')}
            <button class="mh-chip" data-target="random" title="Đổi tổng ngẫu nhiên">🎲 Ngẫu nhiên</button>
          </div>
        </div>
        <div class="mh-ctl-row">
          <span class="mh-ctl-label">Giới hạn số hộp</span>
          <div class="mh-chips">
            ${modes
              .map(
                (m) =>
                  `<button class="mh-chip ${curKey === m.k ? 'active' : ''}" data-lmode="${m.mode}" data-llim="${m.lim}">${m.label}</button>`
              )
              .join('')}
          </div>
        </div>
      `;

      box.querySelectorAll('[data-target]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const raw = btn.dataset.target;
          const nextT =
            raw === 'random'
              ? [7, 8, 9, 10, 11, 12, 13, 14, 15][Math.floor(Math.random() * 9)]
              : Number(raw);
          engine.startMission('math-sum', { targetSum: nextT });
          renderInlineControls();
        });
      });

      box.querySelectorAll('[data-lmode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          engine.startMission('math-sum', {
            limitMode: btn.dataset.lmode,
            boxLimit: Number(btn.dataset.llim),
          });
          renderInlineControls();
        });
      });
    } else if (ms === 'color-match') {
      const lvls = [
        { l: 1, txt: 'Màn 1 (4 màu)' },
        { l: 2, txt: 'Màn 2 (5 màu + hộp nhiễu)' },
        { l: 3, txt: 'Màn 3 (6 màu)' },
      ];
      box.innerHTML = `
        <div class="mh-ctl-row">
          <span class="mh-ctl-label">Độ khó phân loại màu</span>
          <div class="mh-chips">
            ${lvls
              .map(
                (x) =>
                  `<button class="mh-chip ${opt.colorLevel === x.l ? 'active' : ''}" data-clvl="${x.l}">${x.txt}</button>`
              )
              .join('')}
          </div>
        </div>
      `;
      box.querySelectorAll('[data-clvl]').forEach((btn) => {
        btn.addEventListener('click', () => {
          engine.startMission('color-match', { colorLevel: Number(btn.dataset.clvl) });
          renderInlineControls();
        });
      });
    } else {
      // Sandbox & Cockpit-Power: cho phép thử nghiệm trọng lực vũ trụ!
      const gravs = [
        { g: 1, txt: '🌍 1.0g Chuẩn' },
        { g: 0.38, txt: '🔴 0.38g Sao Hoả' },
        { g: 0.16, txt: '🌙 0.16g Mặt Trăng' },
      ];
      box.innerHTML = `
        <div class="mh-ctl-row">
          <span class="mh-ctl-label">Môi trường trọng lực</span>
          <div class="mh-chips">
            ${gravs
              .map(
                (x) =>
                  `<button class="mh-chip ${Math.abs(opt.gravityMult - x.g) < 0.02 ? 'active' : ''}" data-grav="${x.g}">${x.txt}</button>`
              )
              .join('')}
          </div>
        </div>
      `;
      box.querySelectorAll('[data-grav]').forEach((btn) => {
        btn.addEventListener('click', () => {
          engine.setGravity(Number(btn.dataset.grav));
          renderInlineControls();
        });
      });
    }
  }

  // Lắng nghe cập nhật trạng thái thời gian thực từ MissionEngine
  engine.onStateChange = (st) => {
    hudEl.classList.toggle('status-win', st.statusKind === 'win');
    hudEl.classList.toggle('status-warn', st.statusKind === 'warn');

    document.getElementById('mh-score').textContent = `🏆 ${st.score} đ`;
    document.getElementById('mh-title-txt').textContent = st.title;
    document.getElementById('mh-sub-txt').textContent = st.subtitle;
    document.getElementById('mh-prog-txt').textContent = st.progressText;

    const eqEl = document.getElementById('mh-eq-txt');
    if (st.equationText) {
      eqEl.hidden = false;
      eqEl.textContent = st.equationText;
    } else {
      eqEl.hidden = true;
    }

    const nextBtn = document.getElementById('mh-next');
    nextBtn.hidden = !st.completed;
    refreshHudHeader();
  };

  // Tránh đè lên bảng Cài đặt (#settings) khi người dùng mở ⚙
  const settingsEl = document.getElementById('settings');
  function syncSettingsOffset() {
    if (!settingsEl) return;
    const settingsOpen = !settingsEl.hidden;
    hudEl.style.right = settingsOpen && window.innerWidth > 720 ? '324px' : '';
  }

  // ---------------- SỰ KIỆN NÚT BẤM & PHÍM TẮT ----------------
  mapBtn.addEventListener('click', openModal);
  mapPill.addEventListener('click', openModal);
  document.getElementById('mh-map-btn').addEventListener('click', openModal);
  document.getElementById('mh-open-modal').addEventListener('click', openModal);
  document.getElementById('mm-close').addEventListener('click', closeModal);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) closeModal();
  });

  document.getElementById('mm-apply').addEventListener('click', () => {
    applySelection(pendingMapId, pendingMissionId);
    closeModal();
  });

  // Các nút Preset 1-chạm
  modalEl.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      if (p === 'cockpit-sum8') {
        applySelection('aero-cockpit', 'math-sum', { targetSum: 8, limitMode: 'unlimited' });
      } else if (p === 'cockpit-sum8-2') {
        applySelection('aero-cockpit', 'math-sum', { targetSum: 8, limitMode: 'exact', boxLimit: 2 });
      } else if (p === 'orbital-color') {
        applySelection('orbital-station', 'color-match', { colorLevel: 1 });
      } else if (p === 'quantum-power') {
        applySelection('quantum-core', 'cockpit-power');
      } else if (p === 'cockpit-free') {
        applySelection('aero-cockpit', 'sandbox');
      }
      closeModal();
    });
  });

  document.getElementById('mh-restart').addEventListener('click', () => {
    engine.startMission(engine.missionId);
    sfx.mapSwitch();
  });

  document.getElementById('mh-next').addEventListener('click', () => {
    engine.nextRound();
    renderInlineControls();
    sfx.mapSwitch();
  });

  const minBtn = document.getElementById('mh-min');
  minBtn.addEventListener('click', () => {
    const isMin = hudEl.classList.toggle('minimized');
    minBtn.textContent = isMin ? '+' : '−';
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'n' || e.key === 'N') {
      modalEl.hidden ? openModal() : closeModal();
    } else if (e.key === 'Escape' && !modalEl.hidden) {
      closeModal();
    }
  });

  renderInlineControls();
  refreshHudHeader();

  // Xuất API public để kiểm thử hoặc mở rộng thêm
  globalThis.__mapsLab = {
    envMgr,
    engine,
    objMgr,
    applySelection,
    openModal,
    closeModal,
    maps: MAP_CATALOG,
    missions: MISSION_CATALOG,
  };

  console.info('[maps-missions] Đã kích hoạt hệ thống Map Sci-Fi & Nhiệm vụ cho Hand Physics Lab');
}

(function waitForLab() {
  const lab = window.__lab;
  if (lab?.renderer?.scene && lab?.objects && lab?.objectViews?.views?.length && lab?.grasp) {
    installMapsAndMissions(lab);
  } else {
    setTimeout(waitForLab, 80);
  }
})();

