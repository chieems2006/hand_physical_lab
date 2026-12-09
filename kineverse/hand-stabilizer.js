// Engine Ổn định Chuyển động, Ràng buộc Giải phẫu Khớp & Chống xoắn Lưới Da 3D cho Hand Physics Lab.
//
// Khắc phục triệt để 2 vấn đề cốt lõi:
// 1. "Hình ảnh bàn tay bị giật liên tục":
//    - Loại bỏ hiện tượng giật răng cưa 30Hz (sawtooth snap) do hàm solver.sample() gốc ngoại suy tuyến tính
//      trên 21 vận tốc khớp thô rồi giật lùi lại mỗi khi có khung camera mới.
//    - Thay bằng Bộ lọc 1-Euro thích nghi có vùng chết khử nhiễu (Noise-Deadband Adaptive 1-Euro),
//      chống nhảy chiều sâu Z khi nắm tay/xoay cổ tay, loại bỏ khung nhiễu đột biến (Spike Rejection),
//      làm mượt vùng cắt ROI Auto-Zoom và nội suy khung hình mượt theo tần số màn hình (60–144Hz).
// 2. "Các khớp bàn tay bị lỗi / xoắn / gập ngược":
//    - Ràng buộc giải phẫu bàn tay người thật (Anatomical Kinematics): ổn định vòm lòng bàn tay,
//      ép các khớp PIP & DIP làm việc đúng khớp bản lề 1-DOF (chống gập ngược ngón và chống vẹo chữ Z),
//      giới hạn góc dạng MCP và quỹ đạo đối chiếu tự nhiên của ngón cái.
//    - Sửa bộ điều khiển SkinnedMesh (left.glb / right.glb): thay phép chiếu Gram-Schmidt dễ lật 180°
//      bằng thuật toán Sequential Swing-Twist Parallel Transport dọc theo chuỗi xương từ bind-pose gốc,
//      kết hợp tỉ lệ đốt xương khớp đúng bindMatrixInverse để da và móng tay không bao giờ bị xoắn hay nhăn.

const PARENTS = [-1, 0, 1, 2, 3, 0, 5, 6, 7, 0, 9, 10, 11, 0, 13, 14, 15, 0, 17, 18, 19];
const SIDES = ['Left', 'Right'];

// Tỉ lệ chiều dài chuẩn của 20 đốt xương bàn tay người (quy chuẩn theo đoạn cổ tay -> khớp gốc ngón giữa 0->9 = 1.0)
// Giúp bàn tay đúng tỉ lệ giải phẫu ngay từ khung hình đầu tiên trước khi hiệu chuẩn xong.
const ANATOMICAL_BONE_RATIOS = [
  0,
  0.36, 0.33, 0.26, 0.21, // Ngón cái: 0->1, 1->2, 2->3, 3->4
  0.96, 0.43, 0.26, 0.20, // Ngón trỏ: 0->5, 5->6, 6->7, 7->8
  1.00, 0.48, 0.30, 0.21, // Ngón giữa: 0->9, 9->10, 10->11, 11->12
  0.94, 0.44, 0.28, 0.20, // Ngón áp út: 0->13, 13->14, 14->15, 15->16
  0.86, 0.35, 0.22, 0.18, // Ngón út: 0->17, 17->18, 18->19, 19->20
];

const FINGER_NAMES = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Kẹp góc mượt để ngón tay không bị khựng cứng ở biên giới hạn
function softClampAngle(ang, minA, maxA, margin = 0.08) {
  if (ang < minA + margin) {
    const d = (minA + margin - ang) / margin;
    return minA + margin - margin * Math.tanh(d);
  }
  if (ang > maxA - margin) {
    const d = (ang - (maxA - margin)) / margin;
    return maxA - margin + margin * Math.tanh(d);
  }
  return ang;
}

// ============================================================================
// 1. BỘ LỌC 1-EURO ĐỒNG PHA HƯỚNG (COHERENCE-GATED ADAPTIVE 1-EURO FILTER)
//    Phân biệt chính xác "rung nhiễu đổi dấu liên tục tại chỗ" (coherence -> 0, khoá đứng im)
//    với "chuyển động chủ đích của tay cùng chiều" (coherence -> 1, bám tức thì không trễ).
// ============================================================================
class DeadbandEuro1D {
  constructor(minCutoff = 0.85, beta = 3.6, dCutoff = 0.9, deadband = 0.035, stillCutoff = 0.22) {
    this.minCutoff = minCutoff;
    this.stillCutoff = stillCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.deadband = deadband;
    this.x = 0;
    this.dx = 0;
    this.absDx = 0;
    this.hist = [];
    this.t = -1;
  }

  reset() {
    this.t = -1;
    this.dx = 0;
    this.absDx = 0;
    this.hist.length = 0;
  }

  alpha(dt, cutoff) {
    const tau = 1 / (2 * Math.PI * Math.max(0.04, cutoff));
    return dt / (dt + tau);
  }

  filter(rawVal, tSec) {
    if (this.t < 0 || tSec <= this.t) {
      if (this.t < 0) {
        this.x = rawVal;
        this.dx = 0;
        this.absDx = 0;
        this.hist = [rawVal, rawVal, rawVal];
        this.t = tSec;
      }
      return this.x;
    }
    const dt = clamp(tSec - this.t, 0.002, 0.2);
    this.t = tSec;

    // Lọc trung vị mềm 3 mẫu để triệt tiêu gai nhiễu 1 khung hình (single-frame spike) mà không gây trễ khi di chuyển đều
    this.hist.push(rawVal);
    if (this.hist.length > 3) this.hist.shift();
    const [a, b, c] = this.hist;
    const med = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    // Khi dịch chuyển lớn đơn điệu (a < b < c hoặc a > b > c), med = b; pha nhẹ với rawVal theo tính đơn điệu
    const monotonic = (c - b) * (b - a) > 0;
    const val = monotonic ? rawVal * 0.72 + med * 0.28 : med * 0.75 + rawVal * 0.25;

    const rawVel = (val - this.x) / dt;
    const aD = this.alpha(dt, this.dCutoff);
    this.dx = aD * rawVel + (1 - aD) * this.dx;
    this.absDx = aD * Math.abs(rawVel) + (1 - aD) * this.absDx;

    // Hệ số đồng pha hướng (Directional Coherence):
    // Nhiễu ngẫu nhiên đổi chiều (+/-/+/-) => |dx| << absDx => coherence ~ 0 => khoá cực êm (stillCutoff).
    // Tay di chuyển thật cùng chiều => |dx| ~ absDx => coherence ~ 1 => mở full beta bám sát tay!
    const coherence = clamp(Math.abs(this.dx) / (this.absDx + 0.012), 0, 1);
    const coh2 = coherence * coherence;

    const speed = Math.abs(this.dx) * coh2;
    const effSpeed = Math.max(0, speed - this.deadband);
    const baseCut = this.stillCutoff + (this.minCutoff - this.stillCutoff) * coherence;
    const cutoff = baseCut + this.beta * effSpeed;
    const aX = this.alpha(dt, cutoff);
    this.x = aX * val + (1 - aX) * this.x;
    return this.x;
  }
}

class DeadbandEuro3D {
  constructor(xyCfg, zCfg = xyCfg) {
    this.fx = new DeadbandEuro1D(xyCfg.minCutoff, xyCfg.beta, xyCfg.dCutoff, xyCfg.deadband, xyCfg.stillCutoff);
    this.fy = new DeadbandEuro1D(xyCfg.minCutoff, xyCfg.beta, xyCfg.dCutoff, xyCfg.deadband, xyCfg.stillCutoff);
    this.fz = new DeadbandEuro1D(zCfg.minCutoff, zCfg.beta, zCfg.dCutoff, zCfg.deadband, zCfg.stillCutoff);
    this.vel = { x: 0, y: 0, z: 0 };
  }

  setParams(xyCfg, zCfg = xyCfg) {
    for (const f of [this.fx, this.fy]) {
      f.minCutoff = xyCfg.minCutoff;
      f.stillCutoff = xyCfg.stillCutoff;
      f.beta = xyCfg.beta;
      f.deadband = xyCfg.deadband;
    }
    this.fz.minCutoff = zCfg.minCutoff;
    this.fz.stillCutoff = zCfg.stillCutoff;
    this.fz.beta = zCfg.beta;
    this.fz.deadband = zCfg.deadband;
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
    this.vel.x = this.vel.y = this.vel.z = 0;
  }

  filter(v, tSec, out) {
    out.x = this.fx.filter(v.x, tSec);
    out.y = this.fy.filter(v.y, tSec);
    out.z = this.fz.filter(v.z, tSec);
    this.vel.x = this.fx.dx;
    this.vel.y = this.fy.dx;
    this.vel.z = this.fz.dx;
    return out;
  }
}

function filterConfigFor(smoothing) {
  // smoothing = 0..1 (mặc định 0.45 trong Cài đặt)
  const s = clamp(Number.isFinite(smoothing) ? smoothing : 0.45, 0, 1);
  return {
    rootXY: {
      stillCutoff: 0.36 - 0.24 * s,
      minCutoff: 1.35 - 0.9 * s,
      beta: 5.2 - 2.2 * s,
      dCutoff: 0.95,
      deadband: 0.02 + 0.025 * s,
    },
    rootZ: {
      stillCutoff: 0.18 - 0.12 * s, // Trục Z cực kỳ đầm khi tay giữ nguyên tại chỗ
      minCutoff: 0.85 - 0.55 * s,
      beta: 3.8 - 1.5 * s,
      dCutoff: 0.8,
      deadband: 0.035 + 0.035 * s,
    },
    jointXY: {
      stillCutoff: 0.38 - 0.25 * s,
      minCutoff: 1.4 - 0.95 * s,
      beta: 5.4 - 2.2 * s,
      dCutoff: 1.0,
      deadband: 0.022 + 0.025 * s,
    },
    jointZ: {
      stillCutoff: 0.20 - 0.13 * s,
      minCutoff: 0.9 - 0.6 * s,
      beta: 3.8 - 1.5 * s,
      dCutoff: 0.85,
      deadband: 0.038 + 0.035 * s,
    },
  };
}

// ============================================================================
// 2. GIẢI PHẪU KHỚP BÀN TAY NGƯỜI THẬT (ANATOMICAL KINEMATICS SOLVER)
// ============================================================================
function createAnatomicalSolver(T) {
  const { Vector3, Quaternion, Matrix4 } = T;
  const uForward = new Vector3();
  const uRadial = new Vector3();
  const uPalmar = new Vector3();
  const uSide = new Vector3();
  const ray = new Vector3();
  const dir = new Vector3();
  const prevDir = new Vector3();
  const hingeAxis = new Vector3();
  const perp = new Vector3();
  const thumbFlexDir = new Vector3();
  const tmpA = new Vector3();
  const tmpB = new Vector3();
  const initCentroid = new Vector3();
  const fingerFwd = new Vector3();
  const centroidShift = new Vector3();

  // Tính hệ trục lòng bàn tay chuẩn hoá cho cả tay Trái và tay Phải:
  // - uForward: cổ tay (0) -> khớp gốc ngón giữa (9)
  // - uPalmar : pháp tuyến hướng từ lòng bàn tay ra phía các ngón gập vào
  // - uRadial : từ phía ngón út (17) sang phía ngón trỏ/ngón cái (5)
  function computePalmAxes(pts, side) {
    uForward.subVectors(pts[9], pts[0]);
    if (uForward.lengthSq() < 1e-10) uForward.set(0, 1, 0);
    else uForward.normalize();

    tmpA.subVectors(pts[5], pts[17]);
    if (tmpA.lengthSq() < 1e-10) tmpA.set(side === 'Right' ? -1 : 1, 0, 0);
    else tmpA.normalize();

    if (side === 'Right') uPalmar.crossVectors(tmpA, uForward);
    else uPalmar.crossVectors(uForward, tmpA);

    if (uPalmar.lengthSq() < 1e-10) uPalmar.set(0, 0, -1);
    else uPalmar.normalize();

    // Trục uRadial luôn hướng về phía ngón trỏ / ngón cái ở cả 2 tay
    if (side === 'Right') uRadial.crossVectors(uForward, uPalmar).normalize();
    else uRadial.crossVectors(uPalmar, uForward).normalize();
  }

  return function enforceAnatomy(localPts, boneLen, side, workPts) {
    // Lưu trọng tâm ban đầu để sau khi chỉnh góc khớp, bàn tay không bị trôi tịnh tiến
    initCentroid.set(0, 0, 0);
    for (let i = 0; i < 21; i++) initCentroid.add(localPts[i]);
    initCentroid.multiplyScalar(1 / 21);

    for (let i = 0; i < 21; i++) workPts[i].copy(localPts[i]);

    // Bước 1: Tính khung lòng bàn tay ban đầu & ổn định vòm xương bàn tay (0, 5, 9, 13, 17)
    computePalmAxes(workPts, side);

    // Các góc vòm lòng bàn tay tự nhiên của các khớp gốc MCP (rad): trỏ ~0°, giữa ~0°, nhẫn ~3°, út ~7°
    const archTargets = { 5: 0.0, 9: 0.0, 13: 0.05, 17: 0.12 };
    const splayTargets = { 5: 0.24, 9: 0.02, 13: -0.14, 17: -0.31 };

    for (const mcp of [5, 9, 13, 17]) {
      dir.subVectors(workPts[mcp], workPts[0]);
      const L = boneLen[mcp] || dir.length() || 0.08;
      if (dir.lengthSq() < 1e-10) dir.copy(uForward);
      else dir.normalize();

      const fProj = dir.dot(uForward);
      const rProj = dir.dot(uRadial);
      const pProj = dir.dot(uPalmar);

      // Kẹp độ nhô ra khỏi mặt phẳng lòng bàn tay để lưng bàn tay luôn phẳng mượt, không lồi lõm
      const splayAng = softClampAngle(
        Math.atan2(rProj, Math.max(0.15, fProj)),
        splayTargets[mcp] - 0.16,
        splayTargets[mcp] + 0.16,
        0.04
      );
      const archAng = softClampAngle(
        Math.asin(clamp(pProj, -1, 1)),
        -0.10,
        archTargets[mcp] + 0.22,
        0.05
      );

      const cosA = Math.cos(archAng);
      dir
        .set(0, 0, 0)
        .addScaledVector(uForward, cosA * Math.cos(splayAng))
        .addScaledVector(uRadial, cosA * Math.sin(splayAng))
        .addScaledVector(uPalmar, Math.sin(archAng))
        .normalize();

      workPts[mcp].copy(workPts[0]).addScaledVector(dir, L);
    }

    // Cập nhật lại hệ trục lòng bàn tay sau khi vòm xương bàn tay đã phẳng chuẩn
    computePalmAxes(workPts, side);

    // Bước 2: Ràng buộc 4 ngón dài (Trỏ, Giữa, Nhẫn, Út): MCP 2-DOF + PIP/DIP khớp bản lề 1-DOF
    for (let f = 1; f <= 4; f++) {
      const mcp = 1 + f * 4;
      const pip = mcp + 1;
      const dip = mcp + 2;
      const tip = mcp + 3;

      // Tia gốc xương bàn tay của ngón f
      ray.subVectors(workPts[mcp], workPts[0]).normalize();
      // uSide = ray × uPalmar: trục bản lề ngang của khớp gốc ngón (luôn vuông góc với cả ray và uPalmar cho cả 2 tay)
      uSide.crossVectors(ray, uPalmar);
      if (uSide.lengthSq() < 1e-8) uSide.copy(uRadial);
      else uSide.normalize();

      // --- Đốt 1 (MCP -> PIP): Giới hạn xoè ngang (splay) & góc gập MCP ---
      dir.subVectors(localPts[pip], localPts[mcp]);
      if (dir.lengthSq() < 1e-10) dir.copy(ray);
      else dir.normalize();

      const dRay = dir.dot(ray);
      const dPalm = dir.dot(uPalmar);
      const dSide = dir.dot(uSide);

      let flex1 = Math.atan2(dPalm, dRay);
      flex1 = softClampAngle(flex1, -0.22, 1.66, 0.08); // -12.5° duỗi .. +95° nắm

      // Khi ngón tay gập sâu, dây chằng bên tự thu hẹp góc xoè ngang để các ngón không đâm chéo nhau
      const curlFactor = clamp(flex1 / 1.4, 0, 1);
      const maxSplay = 0.34 * (1 - 0.58 * curlFactor);
      let splay1 = Math.atan2(dSide, Math.hypot(dRay, dPalm) || 1);
      splay1 = softClampAngle(splay1, -maxSplay, maxSplay, 0.06);

      // Hệ trực chuẩn xoay theo góc xoè splay1: fingerFwd (tiến) & hingeAxis (trục bản lề cố định của ngón, không suy biến ở 90°!)
      const cosSp = Math.cos(splay1);
      const sinSp = Math.sin(splay1);
      // fingerFwd = ray * cosSp + uSide * sinSp
      fingerFwd.set(0, 0, 0).addScaledVector(ray, cosSp).addScaledVector(uSide, sinSp).normalize();
      // hingeAxis = uSide * cosSp - ray * sinSp (luôn vuông góc tuyệt đối với cả fingerFwd và uPalmar!)
      hingeAxis.set(0, 0, 0).addScaledVector(uSide, cosSp).addScaledVector(ray, -sinSp).normalize();

      prevDir
        .set(0, 0, 0)
        .addScaledVector(fingerFwd, Math.cos(flex1))
        .addScaledVector(uPalmar, Math.sin(flex1))
        .normalize();

      workPts[pip].copy(workPts[mcp]).addScaledVector(prevDir, boneLen[pip]);

      // --- Đốt 2 (PIP -> DIP): Khớp bản lề 1-DOF (perp = hingeAxis × prevDir luôn hướng đúng chiều cuộn nắm tay!) ---
      dir.subVectors(localPts[dip], localPts[pip]);
      if (dir.lengthSq() < 1e-10) dir.copy(prevDir);
      else dir.normalize();

      // Khử 90% thành phần vẹo ngang ra ngoài mặt phẳng bản lề
      const outPlane2 = clamp(dir.dot(hingeAxis) * 0.1, -0.05, 0.05);
      dir.addScaledVector(hingeAxis, -dir.dot(hingeAxis));
      if (dir.lengthSq() < 1e-8) dir.copy(prevDir);
      else dir.normalize();

      perp.crossVectors(hingeAxis, prevDir).normalize();
      let flex2 = Math.atan2(dir.dot(perp), dir.dot(prevDir));
      flex2 = softClampAngle(flex2, -0.05, 1.92, 0.06); // -3° .. +110°

      tmpA
        .set(0, 0, 0)
        .addScaledVector(prevDir, Math.cos(flex2))
        .addScaledVector(perp, Math.sin(flex2))
        .addScaledVector(hingeAxis, outPlane2)
        .normalize();

      workPts[dip].copy(workPts[pip]).addScaledVector(tmpA, boneLen[dip]);
      prevDir.copy(tmpA);

      // --- Đốt 3 (DIP -> TIP): Khớp bản lề 1-DOF + liên kết gân gấp sâu với PIP ---
      dir.subVectors(localPts[tip], localPts[dip]);
      if (dir.lengthSq() < 1e-10) dir.copy(prevDir);
      else dir.normalize();

      const outPlane3 = clamp(dir.dot(hingeAxis) * 0.08, -0.04, 0.04);
      dir.addScaledVector(hingeAxis, -dir.dot(hingeAxis));
      if (dir.lengthSq() < 1e-8) dir.copy(prevDir);
      else dir.normalize();

      perp.crossVectors(hingeAxis, prevDir).normalize();
      let flex3 = Math.atan2(dir.dot(perp), dir.dot(prevDir));
      // Liên kết sinh học: khi PIP gập mạnh (> 45°), đầu ngón DIP không thể bẻ cong ngược ra sau
      const minDip = flex2 > 0.78 ? Math.min(0.22, (flex2 - 0.78) * 0.22) : -0.07;
      flex3 = softClampAngle(flex3, minDip, 1.52, 0.06); // tới +87°

      tmpA
        .set(0, 0, 0)
        .addScaledVector(prevDir, Math.cos(flex3))
        .addScaledVector(perp, Math.sin(flex3))
        .addScaledVector(hingeAxis, outPlane3)
        .normalize();

      workPts[tip].copy(workPts[dip]).addScaledVector(tmpA, boneLen[tip]);
    }

    // Bước 3: Ràng buộc Ngón cái (0 -> 1 -> 2 -> 3 -> 4) tự nhiên, không gập xuyên qua mu bàn tay
    {
      // 0 -> 1 (gốc CMC ngón cái)
      dir.subVectors(localPts[1], localPts[0]);
      if (dir.lengthSq() < 1e-10) {
        dir.copy(uRadial).multiplyScalar(0.75).addScaledVector(uForward, 0.55).addScaledVector(uPalmar, 0.25).normalize();
      } else {
        dir.normalize();
      }
      const f1 = clamp(dir.dot(uForward), 0.15, 0.88);
      const r1 = clamp(dir.dot(uRadial), 0.25, 0.92);
      const p1 = clamp(dir.dot(uPalmar), -0.18, 0.68);
      dir.set(0, 0, 0).addScaledVector(uForward, f1).addScaledVector(uRadial, r1).addScaledVector(uPalmar, p1).normalize();
      workPts[1].copy(workPts[0]).addScaledVector(dir, boneLen[1]);
      prevDir.copy(dir);

      // 1 -> 2 (xương bàn ngón cái Metacarpal)
      dir.subVectors(localPts[2], localPts[1]);
      if (dir.lengthSq() < 1e-10) dir.copy(prevDir);
      else dir.normalize();
      // Không cho xương bàn ngón cái quặt ngược ra sau cổ tay quá 55°
      if (dir.dot(uForward) < -0.1) dir.addScaledVector(uForward, -dir.dot(uForward) - 0.1).normalize();
      if (dir.dot(uPalmar) < -0.35) dir.addScaledVector(uPalmar, -dir.dot(uPalmar) - 0.35).normalize();
      workPts[2].copy(workPts[1]).addScaledVector(dir, boneLen[2]);
      prevDir.copy(dir);

      // Mặt phẳng gập đối chiếu của ngón cái (hướng vào trong lòng bàn tay & về phía gốc ngón út)
      thumbFlexDir
        .set(0, 0, 0)
        .addScaledVector(uRadial, -0.68)
        .addScaledVector(uPalmar, 0.73)
        .normalize();

      hingeAxis.crossVectors(thumbFlexDir, prevDir);
      if (hingeAxis.lengthSq() < 1e-6) hingeAxis.copy(uForward);
      else hingeAxis.normalize();

      // 2 -> 3 (khớp MCP ngón cái)
      dir.subVectors(localPts[3], localPts[2]);
      if (dir.lengthSq() < 1e-10) dir.copy(prevDir);
      else dir.normalize();
      const outT2 = clamp(dir.dot(hingeAxis) * 0.22, -0.14, 0.14);
      dir.addScaledVector(hingeAxis, -dir.dot(hingeAxis));
      if (dir.lengthSq() < 1e-8) dir.copy(prevDir);
      else dir.normalize();
      perp.crossVectors(hingeAxis, prevDir).normalize();
      if (perp.dot(thumbFlexDir) < 0) {
        hingeAxis.negate();
        perp.negate();
      }
      const flexT2 = softClampAngle(Math.atan2(dir.dot(perp), dir.dot(prevDir)), -0.22, 1.28, 0.06);
      tmpA
        .set(0, 0, 0)
        .addScaledVector(prevDir, Math.cos(flexT2))
        .addScaledVector(perp, Math.sin(flexT2))
        .addScaledVector(hingeAxis, outT2)
        .normalize();
      workPts[3].copy(workPts[2]).addScaledVector(tmpA, boneLen[3]);
      prevDir.copy(tmpA);

      // 3 -> 4 (khớp IP đầu ngón cái - khớp bản lề 1-DOF)
      dir.subVectors(localPts[4], localPts[3]);
      if (dir.lengthSq() < 1e-10) dir.copy(prevDir);
      else dir.normalize();
      const outT3 = clamp(dir.dot(hingeAxis) * 0.1, -0.05, 0.05);
      dir.addScaledVector(hingeAxis, -dir.dot(hingeAxis));
      if (dir.lengthSq() < 1e-8) dir.copy(prevDir);
      else dir.normalize();
      perp.crossVectors(hingeAxis, prevDir).normalize();
      const flexT3 = softClampAngle(Math.atan2(dir.dot(perp), dir.dot(prevDir)), -0.24, 1.52, 0.06);
      tmpA
        .set(0, 0, 0)
        .addScaledVector(prevDir, Math.cos(flexT3))
        .addScaledVector(perp, Math.sin(flexT3))
        .addScaledVector(hingeAxis, outT3)
        .normalize();
      workPts[4].copy(workPts[3]).addScaledVector(tmpA, boneLen[4]);
    }

    // Khôi phục trọng tâm cục bộ để gốc bàn tay không bị xê dịch
    centroidShift.set(0, 0, 0);
    for (let i = 0; i < 21; i++) centroidShift.add(workPts[i]);
    centroidShift.multiplyScalar(-1 / 21).add(initCentroid);
    for (let i = 0; i < 21; i++) localPts[i].copy(workPts[i]).add(centroidShift);
  };
}

// ============================================================================
// 3. SỬA BỘ ĐIỀU KHIỂN LƯỚI DA TAY 3D GLB (CHỐNG XOẮN 180° & KHỚP TỈ LỆ XƯƠNG)
// ============================================================================
function upgradeRealisticHandMesh(handMesh, T, computePalmFrame) {
  const { Vector3, Quaternion, Matrix4 } = T;
  const negZ = new Vector3(0, 0, -1);
  const segDir = new Vector3();
  const refDir = new Vector3();
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const swingQ = new Quaternion();
  const targetQ = new Quaternion();
  const palmDeltaQ = new Quaternion();
  const mcPos = new Vector3();

  function buildBindCache() {
    const mesh = handMesh.mesh;
    if (!mesh?.skeleton) return null;

    const bonesByName = new Map();
    const bindPos = new Map();
    const bindQuat = new Map();
    const skeleton = mesh.skeleton;

    for (let i = 0; i < skeleton.bones.length; i++) {
      const bone = skeleton.bones[i];
      const inv = skeleton.boneInverses[i];
      if (!bone || !inv) continue;
      // Ma trận thế giới gốc (Bind Pose) của từng xương trong tệp GLB
      const mBind = mesh.bindMatrixInverse
        ? mesh.bindMatrixInverse.clone().multiply(inv.clone().invert())
        : inv.clone().invert();
      const p = new Vector3();
      const q = new Quaternion();
      const s = new Vector3();
      mBind.decompose(p, q, s);
      q.normalize();
      bonesByName.set(bone.name, bone);
      bindPos.set(bone.name, p);
      bindQuat.set(bone.name, q);
    }

    if (!bindPos.has('wrist')) return null;

    // Dựng khung palmQuat ở đúng tư thế Bind Pose của GLB
    const bindJoints = Array.from({ length: 21 }, () => new Vector3());
    bindJoints[0].copy(bindPos.get('wrist'));
    for (let f = 0; f < 5; f++) {
      const segs =
        f === 0
          ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip']
          : ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
      segs.forEach((seg, k) => {
        const bp = bindPos.get(`${FINGER_NAMES[f]}-${seg}`);
        if (bp) bindJoints[1 + f * 4 + k].copy(bp);
      });
    }
    const bindPalmFrame = {
      side: handMesh.side,
      joints: bindJoints,
      palmCenter: new Vector3(),
      palmQuat: new Quaternion(),
      palmNormal: new Vector3(),
      curl: [0, 0, 0, 0, 0],
    };
    computePalmFrame(bindPalmFrame);
    const bindPalmQuatInv = bindPalmFrame.palmQuat.clone().invert();
    const bindSpan = bindJoints[0].distanceTo(bindJoints[9]) || 0.092;

    // Tỉ lệ vị trí chính xác của xương metacarpal dọc theo tia wrist -> proximal trong GLB
    const mcRatios = [0, 0.38, 0.33, 0.34, 0.5];
    for (let f = 1; f <= 4; f++) {
      const wP = bindPos.get('wrist');
      const mP = bindPos.get(`${FINGER_NAMES[f]}-metacarpal`);
      const pP = bindPos.get(`${FINGER_NAMES[f]}-phalanx-proximal`);
      if (wP && mP && pP) {
        const dTot = wP.distanceTo(pP) || 0.09;
        mcRatios[f] = clamp(wP.distanceTo(mP) / dTot, 0.22, 0.62);
      }
    }

    // Chuỗi 5 ngón tay: truyền song song góc xoay từ gốc ngón ra đầu ngón để KHÔNG BAO GIỜ bị xoắn 180°
    const chains = [];
    for (let f = 0; f < 5; f++) {
      const fn = FINGER_NAMES[f];
      const names =
        f === 0
          ? [`${fn}-metacarpal`, `${fn}-phalanx-proximal`, `${fn}-phalanx-distal`, `${fn}-tip`]
          : [
              `${fn}-metacarpal`,
              `${fn}-phalanx-proximal`,
              `${fn}-phalanx-intermediate`,
              `${fn}-phalanx-distal`,
              `${fn}-tip`,
            ];

      const nodes = [];
      for (let k = 0; k < names.length; k++) {
        const name = names[k];
        const bone = bonesByName.get(name);
        if (!bone) continue;
        const qBind = bindQuat.get(name);
        const pBind = bindPos.get(name);
        const nextBind = k + 1 < names.length ? bindPos.get(names[k + 1]) : null;
        const bindLen = nextBind ? Math.max(0.006, pBind.distanceTo(nextBind)) : 0.015;

        const prevQBind = k > 0 ? bindQuat.get(names[k - 1]) : null;
        nodes.push({
          bone,
          name,
          k,
          isTip: k === names.length - 1,
          bindLen,
          // Góc nghỉ tương đối so với lòng bàn tay (cho đốt gốc k=0)
          palmRelQuat: bindPalmQuatInv.clone().multiply(qBind).normalize(),
          // Góc nghỉ tương đối so với đốt cha liền trước (cho k > 0)
          parentRelQuat: prevQBind ? prevQBind.clone().invert().multiply(qBind).normalize() : null,
          smoothQuat: qBind.clone(),
          smoothPos: pBind.clone(),
          initialized: false,
        });
      }
      chains.push({ f, nodes });
    }

    const wristBone = bonesByName.get('wrist');
    const wristPalmRel = wristBone
      ? bindPalmQuatInv.clone().multiply(bindQuat.get('wrist')).normalize()
      : null;

    return {
      bindPalmQuatInv,
      bindSpan,
      mcRatios,
      chains,
      wristBone,
      wristPalmRel,
      wristSmoothQuat: new Quaternion(),
      wristInit: false,
      smoothPalmQuat: new Quaternion(),
      palmInit: false,
      smoothScale: 1,
    };
  }

  // Ghi đè hàm update của sb (Realistic Hand Mesh)
  handMesh.update = function (frame, graspHand, dt) {
    if (!this.mesh || !frame || !this.visible) {
      this.root.visible = false;
      this.opacity = 0;
      if (this._rigCache) {
        this._rigCache.palmInit = false;
        this._rigCache.wristInit = false;
        for (const ch of this._rigCache.chains) {
          for (const nd of ch.nodes) nd.initialized = false;
        }
      }
      return;
    }

    const cache = (this._rigCache ||= buildBindCache());
    if (!cache) return;

    this.root.visible = true;
    const targetOp = frame.tracked ? 1 : 0.42;
    this.opacity += (targetOp - this.opacity) * Math.min(1, dt * 12);
    this.skin.opacity = this.opacity;
    this.skin.depthWrite = this.opacity > 0.9;
    this.nailMat.opacity = this.opacity;

    const J = frame.joints;
    const rotBlend = 1 - Math.exp(-Math.max(0.001, dt) * 42);
    const posBlend = 1 - Math.exp(-Math.max(0.001, dt) * 55);

    // Làm mượt xoay lòng bàn tay & tỉ lệ kích thước tổng thể của bàn tay
    if (!cache.palmInit) {
      cache.smoothPalmQuat.copy(frame.palmQuat);
      cache.palmInit = true;
    } else {
      cache.smoothPalmQuat.slerp(frame.palmQuat, rotBlend);
    }

    const curSpan = J[0].distanceTo(J[9]) || cache.bindSpan;
    const rawScale = clamp(curSpan / cache.bindSpan, 0.72, 1.32);
    cache.smoothScale += (rawScale - cache.smoothScale) * Math.min(1, dt * 10);
    const sRad = cache.smoothScale;

    // 1. Xương cổ tay (wrist) bám chặt theo hệ trục lòng bàn tay, không lắc ngang
    if (cache.wristBone && cache.wristPalmRel) {
      targetQ.copy(cache.smoothPalmQuat).multiply(cache.wristPalmRel).normalize();
      if (!cache.wristInit) {
        cache.wristSmoothQuat.copy(targetQ);
        cache.wristInit = true;
      } else {
        cache.wristSmoothQuat.slerp(targetQ, rotBlend);
      }
      cache.wristBone.position.copy(J[0]);
      cache.wristBone.quaternion.copy(cache.wristSmoothQuat);
      cache.wristBone.scale.set(sRad, sRad, sRad);
    }

    // 2. Cập nhật từng chuỗi ngón tay bằng truyền song song Swing-Twist (không bao giờ lật trục 180°)
    const prevChainQuat = new Quaternion();
    for (const ch of cache.chains) {
      const f = ch.f;
      // Tạo danh sách các mốc khớp dọc theo chuỗi ngón f
      let pts;
      if (f === 0) {
        // Ngón cái: J[1] -> J[2] -> J[3] -> J[4]
        pts = [J[1], J[2], J[3], J[4]];
      } else {
        // Các ngón 1..4: metacarpal nội suy đúng tỉ lệ bind-pose trên đoạn J[0] -> J[1+4f]
        const baseIdx = 1 + f * 4;
        mcPos.lerpVectors(J[0], J[baseIdx], cache.mcRatios[f]);
        pts = [mcPos, J[baseIdx], J[baseIdx + 1], J[baseIdx + 2], J[baseIdx + 3]];
      }

      for (let k = 0; k < ch.nodes.length; k++) {
        const nd = ch.nodes[k];
        const pSrc = pts[k];

        if (!nd.isTip) {
          const pTo = pts[k + 1];
          segDir.subVectors(pTo, pSrc);
          const segLen = segDir.length();
          if (segLen < 1e-6) segDir.set(0, 1, 0);
          else segDir.multiplyScalar(1 / segLen);

          // Khung xoay tham chiếu chưa xoắn từ lòng bàn tay (k=0) hoặc từ đốt cha (k>0)
          if (k === 0) {
            targetQ.copy(cache.smoothPalmQuat).multiply(nd.palmRelQuat);
          } else {
            targetQ.copy(prevChainQuat).multiply(nd.parentRelQuat);
          }
          targetQ.normalize();

          // Trục dọc xương trong GLB là -Z (negZ)
          refDir.copy(negZ).applyQuaternion(targetQ).normalize();

          // Phép quay cung ngắn nhất đưa refDir -> segDir (góc luôn < 110°, miễn nhiễm hoàn toàn điểm kỳ dị 180°)
          const dot = clamp(refDir.dot(segDir), -1, 1);
          if (dot > -0.999) {
            swingQ.setFromUnitVectors(refDir, segDir);
            targetQ.premultiply(swingQ).normalize();
          }

          prevChainQuat.copy(targetQ);

          if (!nd.initialized) {
            nd.smoothQuat.copy(targetQ);
            nd.smoothPos.copy(pSrc);
            nd.initialized = true;
          } else {
            nd.smoothQuat.slerp(targetQ, rotBlend);
            nd.smoothPos.lerp(pSrc, posBlend);
          }

          nd.bone.position.copy(nd.smoothPos);
          nd.bone.quaternion.copy(nd.smoothQuat);
          // Co giãn dọc trục Z của xương khớp đúng chiều dài thực tế để da khớp nối liền mạch tuyệt đối
          const sLen = clamp(segLen / nd.bindLen, 0.72, 1.35);
          nd.bone.scale.set(sRad, sRad, sLen);
        } else {
          // Đốt tip cuối ngón kế thừa hướng của đốt phalanx-distal
          if (!nd.initialized) {
            nd.smoothQuat.copy(prevChainQuat);
            nd.smoothPos.copy(pSrc);
            nd.initialized = true;
          } else {
            nd.smoothQuat.slerp(prevChainQuat, rotBlend);
            nd.smoothPos.lerp(pSrc, posBlend);
          }
          nd.bone.position.copy(nd.smoothPos);
          nd.bone.quaternion.copy(nd.smoothQuat);
          nd.bone.scale.set(sRad, sRad, sRad);
        }
      }
    }

    // 3. Đèn báo tiếp xúc đầu ngón (xanh khi chạm, vàng khi đang cầm)
    const held = !!graspHand?.held;
    for (const g of this.glows) {
      const on = held || !!graspHand?.tipContact[g.finger];
      g.mesh.visible = on && this.opacity > 0.5;
      if (g.mesh.visible) {
        g.mesh.material.color.set(held ? '#ffd34a' : '#46ff9a');
      }
    }
  };
}

// ============================================================================
// 4. NÂNG CẤP SOLVER CHÍNH (CHỐNG GIẬT RĂNG CƯA & LÀM MƯỢT 60–144HZ)
// ============================================================================
function installStabilizer(lab) {
  const sampleJoint = lab.solver.slots.Left.frame.joints[0];
  const sampleQuat = lab.solver.slots.Left.frame.palmQuat;
  const sampleMat = lab.renderer.scene.matrixWorld;
  const T = {
    Vector3: sampleJoint.constructor,
    Quaternion: sampleQuat.constructor,
    Matrix4: sampleMat.constructor,
  };

  // Hàm tính lại palmCenter, palmQuat, palmNormal, pinch, curl, grab tương thích 100% chuẩn cf() của ứng dụng
  const tf = new T.Vector3();
  const nf = new T.Vector3();
  const rf = new T.Vector3();
  const af = new T.Vector3();
  const sf = new T.Vector3();
  const basisMat = new T.Matrix4();

  function computePalmFrame(frame) {
    const t = frame.joints;
    frame.palmCenter.copy(t[0]).add(t[5]).add(t[9]).add(t[13]).add(t[17]).multiplyScalar(0.2);
    tf.subVectors(t[9], t[0]).normalize();
    nf.subVectors(t[5], t[17]).normalize();
    if (frame.side === 'Right') rf.crossVectors(nf, tf);
    else rf.crossVectors(tf, nf);
    if (rf.lengthSq() < 1e-10) rf.set(0, 0, 1);
    rf.normalize();
    af.crossVectors(tf, rf).normalize();
    tf.crossVectors(rf, af).normalize();
    basisMat.makeBasis(af, tf, rf);
    frame.palmQuat.setFromRotationMatrix(basisMat);
    frame.palmNormal.copy(rf);
    frame.pinch = clamp((0.065 - t[4].distanceTo(t[8])) / (0.065 - 0.022), 0, 1);
    let sum = 0;
    for (let r = 1; r <= 4; r++) {
      const i = 4 * r + 1;
      const len =
        t[i].distanceTo(t[i + 1]) +
        t[i + 1].distanceTo(t[i + 2]) +
        t[i + 2].distanceTo(t[i + 3]) +
        sf.subVectors(t[i], frame.palmCenter).length();
      const d = t[i + 3].distanceTo(frame.palmCenter);
      const c = clamp((len * 0.92 - d) / (len * 0.5), 0, 1);
      frame.curl[r] = c;
      sum += c;
    }
    frame.grab = sum / 4;
  }

  const enforceAnatomy = createAnatomicalSolver(T);

  // 1. Làm mượt chuyển khung cắt ROI Auto-Zoom để tránh bước nhảy toạ độ khi zoom camera
  if (lab.tracker?.roi && typeof lab.tracker.roi.current === 'function') {
    const origCurrent = lab.tracker.roi.current.bind(lab.tracker.roi);
    let smoothRoi = null;
    const origReset = lab.tracker.roi.reset?.bind(lab.tracker.roi);
    if (origReset) {
      lab.tracker.roi.reset = () => {
        smoothRoi = null;
        return origReset();
      };
    }
    lab.tracker.roi.current = () => {
      const target = origCurrent();
      if (!target || target.s >= 0.998) {
        smoothRoi = null;
        return target;
      }
      if (!smoothRoi) {
        smoothRoi = { x: target.x, y: target.y, s: target.s };
      } else {
        const k = 0.18;
        smoothRoi.s += (target.s - smoothRoi.s) * k;
        smoothRoi.x = clamp(smoothRoi.x + (target.x - smoothRoi.x) * k, 0, Math.max(0, 1 - smoothRoi.s));
        smoothRoi.y = clamp(smoothRoi.y + (target.y - smoothRoi.y) * k, 0, Math.max(0, 1 - smoothRoi.s));
      }
      return { x: smoothRoi.x, y: smoothRoi.y, s: smoothRoi.s };
    };
  }

  // 2. Bộ trạng thái lọc chống giật & nội suy tốc độ cao cho từng bàn tay
  const cfg0 = filterConfigFor(lab.settings.smoothing);
  const slotExt = {};
  for (const side of SIDES) {
    slotExt[side] = {
      rootEuro: new DeadbandEuro3D(cfg0.rootXY, cfg0.rootZ),
      jointEuros: Array.from({ length: 21 }, () => new DeadbandEuro3D(cfg0.jointXY, cfg0.jointZ)),
      smoothRootVel: new T.Vector3(),
      prevRootRaw: new T.Vector3(),
      hasPrevRaw: false,
      lastTrackerTs: -1e9,
      lastWallArrive: -1e9,
      workPts: Array.from({ length: 21 }, () => new T.Vector3()),
      targetJoints: Array.from({ length: 21 }, () => new T.Vector3()),
      prevRenderJoints: Array.from({ length: 21 }, () => new T.Vector3()),
      currRenderJoints: Array.from({ length: 21 }, () => new T.Vector3()),
      smoothVelocities: Array.from({ length: 21 }, () => new T.Vector3()),
      prevRenderT: -1e9,
      currRenderT: -1e9,
      renderReady: false,
    };
  }

  const solver = lab.solver;
  const origSetSmoothing = solver.setSmoothing.bind(solver);
  solver.setSmoothing = (val) => {
    origSetSmoothing(val);
    const c = filterConfigFor(val);
    for (const side of SIDES) {
      slotExt[side].rootEuro.setParams(c.rootXY, c.rootZ);
      for (const jf of slotExt[side].jointEuros) jf.setParams(c.jointXY, c.jointZ);
    }
  };

  const origRecenter = solver.recenter.bind(solver);
  solver.recenter = () => {
    const ok = origRecenter();
    if (ok) {
      for (const side of SIDES) {
        slotExt[side].rootEuro.reset();
        for (const jf of slotExt[side].jointEuros) jf.reset();
        slotExt[side].hasPrevRaw = false;
        slotExt[side].renderReady = false;
      }
    }
    return ok;
  };

  // Bọc updateSlot: thay thế bộ lọc 1-Euro nhiễu cao bằng DeadbandEuro3D + Khởi tạo xương sớm + Giải phẫu bàn tay
  const tmpMappedRoot = new T.Vector3();
  const tmpLocalRaw = new T.Vector3();

  solver.updateSlot = function (slot, cand, ts, rawBatch) {
    const ext = slotExt[slot.side];
    const params = this.params;
    const tSec = ts / 1000;
    const gapMs = ts - slot.lastSeen;

    if (!slot.active || gapMs > 380) {
      slot.resetFilters();
      ext.rootEuro.reset();
      for (const jf of ext.jointEuros) jf.reset();
      ext.smoothRootVel.set(0, 0, 0);
      ext.hasPrevRaw = false;
      ext.renderReady = false;
      if (gapMs > 6000) slot.resetCalibration();
      slot.firstSeen = ts;
    }

    slot.active = true;
    slot.lastSeen = ts;
    ext.lastTrackerTs = ts;
    ext.lastWallArrive = performance.now();
    slot.confidence = cand.hand.score;
    slot.reprojError = cand.err;
    slot.lastRaw = cand.hand;

    // Chống đột biến (Spike / Outlier Rejection) khi MediaPipe bắt nhầm bóng/nền trong 1–2 khung hình
    const rawRoot = cand.rootUser;
    if (ext.hasPrevRaw && gapMs > 0 && gapMs < 180) {
      const dt = Math.max(0.008, gapMs / 1000);
      const jumpXY = Math.hypot(rawRoot.x - ext.prevRootRaw.x, rawRoot.y - ext.prevRootRaw.y);
      const jumpZ = Math.abs(rawRoot.z - ext.prevRootRaw.z);

      // Kẹp tốc độ nhảy phi vật lý trên trục sâu Z (camera 2D hay bị giật Z khi nắm/xoè ngón tay)
      const depthActive = !!globalThis.__depth3d?.state?.applied;
      const maxZStep = (depthActive ? 2.2 : 1.15) * dt;
      if (jumpZ > maxZStep) {
        const damp = cand.hand.score < 0.75 ? 0.25 : 0.45;
        rawRoot.z = ext.prevRootRaw.z + Math.sign(rawRoot.z - ext.prevRootRaw.z) * (maxZStep + (jumpZ - maxZStep) * damp);
      }
      const maxXYStep = 2.6 * dt;
      if (jumpXY > maxXYStep && cand.hand.score < 0.8) {
        const s = (maxXYStep + (jumpXY - maxXYStep) * 0.35) / jumpXY;
        rawRoot.x = ext.prevRootRaw.x + (rawRoot.x - ext.prevRootRaw.x) * s;
        rawRoot.y = ext.prevRootRaw.y + (rawRoot.y - ext.prevRootRaw.y) * s;
      }
    }
    ext.prevRootRaw.copy(rawRoot);
    ext.hasPrevRaw = true;

    slot.matchRoot.copy(rawRoot);
    slot.rootUser.copy(rawRoot);

    // Ánh xạ sang không gian bàn làm việc 3D và lọc gốc bằng Deadband 1-Euro
    tmpMappedRoot.set(
      params.anchor[0] + params.motionGain * (slot.rootUser.x - params.rest[0]),
      params.anchor[1] + params.motionGain * (slot.rootUser.y - params.rest[1]),
      params.anchor[2] + params.depthGain * (slot.rootUser.z - params.rest[2])
    );
    ext.rootEuro.filter(tmpMappedRoot, tSec, slot.rootWorld);

    // Lọc vận tốc gốc bàn tay thật êm (chỉ dùng cho quán tính ném vật & bù trễ vi mô < 16ms)
    ext.smoothRootVel.x += (ext.rootEuro.vel.x - ext.smoothRootVel.x) * 0.32;
    ext.smoothRootVel.y += (ext.rootEuro.vel.y - ext.smoothRootVel.y) * 0.32;
    ext.smoothRootVel.z += (ext.rootEuro.vel.z - ext.smoothRootVel.z) * 0.24;

    // Lọc 21 khớp cục bộ bằng Deadband 1-Euro
    const W = cand.hand.worldLandmarks;
    const hScale = params.handScale;
    for (let i = 0; i < 21; i++) {
      tmpLocalRaw.set(-W[i].x * hScale, -W[i].y * hScale, W[i].z * hScale);
      ext.jointEuros[i].filter(tmpLocalRaw, tSec, slot.local[i]);
    }

    // Khởi tạo & hiệu chuẩn độ dài xương giải phẫu ngay từ khung đầu tiên (không chờ 24 khung mới khoá xương)
    const palmRef = slot.local[9].distanceTo(slot.local[0]);
    if (!slot.calibrated) {
      const baseSpan = clamp(palmRef || 0.088 * hScale, 0.055, 0.14);
      for (let i = 1; i < 21; i++) {
        if (!slot.boneLen[i] || slot.boneLen[i] < 0.005) {
          slot.boneLen[i] = ANATOMICAL_BONE_RATIOS[i] * baseSpan;
        }
      }
      if (cand.hand.score > 0.68 && palmRef > 0.045) {
        for (let i = 1; i < 21; i++) {
          slot.boneSamples[i].push(slot.local[i].distanceTo(slot.local[PARENTS[i]]));
        }
        if (slot.boneSamples[1].length >= 20) {
          for (let i = 1; i < 21; i++) {
            const sorted = slot.boneSamples[i].slice().sort((a, b) => a - b);
            const med = sorted[sorted.length >> 1];
            const anat = ANATOMICAL_BONE_RATIOS[i] * baseSpan;
            // Pha trộn với tỉ lệ giải phẫu để tránh khoá nhầm xương bị ngắn khi người dùng đang nắm tay lúc mở máy
            slot.boneLen[i] = clamp(med * 0.72 + anat * 0.28, anat * 0.68, anat * 1.35);
          }
          slot.calibrated = true;
        }
      }
    }

    // Thực thi bộ giải giải phẫu bàn tay (vòm lòng bàn tay + khớp bản lề 1-DOF chống xoắn/gập ngược + bảo toàn chiều dài xương)
    enforceAnatomy(slot.local, slot.boneLen, slot.side, ext.workPts);

    const frame = slot.frame;
    frame.side = slot.side;
    for (let i = 0; i < 21; i++) {
      frame.joints[i].copy(slot.rootWorld).add(slot.local[i]);
      ext.targetJoints[i].copy(frame.joints[i]);
      // Vận tốc truyền cho vật lý mượt mà, không văng gai nhiễu
      frame.velocities[i].set(
        ext.smoothRootVel.x + ext.jointEuros[i].vel.x * 0.45,
        ext.smoothRootVel.y + ext.jointEuros[i].vel.y * 0.45,
        ext.smoothRootVel.z + ext.jointEuros[i].vel.z * 0.35
      );
    }
    frame.confidence = slot.confidence;
    frame.tracked = true;
    computePalmFrame(frame);
  };

  // Thay thế hoàn toàn solver.sample():
  // KHÔNG ngoại suy 21 khớp độc lập gây giật răng cưa 30Hz nữa!
  // Thay bằng nội suy mượt theo tần số quét màn hình (60–144Hz) + nội suy tuyến tính êm cho các bước con vật lý 120Hz.
  solver.sample = function (side, tNow, out) {
    const slot = this.slots[side];
    if (!slot.active) return false;
    const ext = slotExt[side];
    const age = tNow - slot.lastSeen;
    if (age > 380) {
      slot.active = false;
      ext.renderReady = false;
      return false;
    }

    const tracked = age < 160;
    // Bù trễ vi mô CHỈ trên tịnh tiến gốc bàn tay khi tay thực sự di chuyển nhanh (> 6 cm/s), giới hạn tối đa 16ms
    const rootSpeed = ext.smoothRootVel.length();
    const leadSec =
      tracked && rootSpeed > 0.06
        ? clamp(this.params.predictionMs * 0.45, 0, 16) / 1000 * clamp((rootSpeed - 0.06) / 0.25, 0, 1)
        : 0;

    if (!ext.renderReady) {
      for (let i = 0; i < 21; i++) {
        const p = slot.frame.joints[i];
        ext.currRenderJoints[i].copy(p);
        ext.prevRenderJoints[i].copy(p);
        ext.smoothVelocities[i].copy(slot.frame.velocities[i]);
      }
      ext.prevRenderT = tNow - 16;
      ext.currRenderT = tNow;
      ext.renderReady = true;
    } else if (tNow > ext.currRenderT + 0.2) {
      // Khung render mới (tăng đơn điệu): hội tụ mũ êm ái tới vị trí mục tiêu theo dt thực của màn hình
      const dtRender = clamp((tNow - ext.currRenderT) / 1000, 0.001, 0.05);
      ext.prevRenderT = ext.currRenderT;
      ext.currRenderT = tNow;

      // Tốc độ bám thích nghi theo cài đặt Làm mượt (mặc định ~36/s: triệt tiêu bậc thang 30fps, trễ < 1 khung hình)
      const s = clamp(this.params.smoothing ?? 0.45, 0, 1);
      const followRate = 54 - 28 * s + clamp(rootSpeed * 18, 0, 22);
      const blend = 1 - Math.exp(-dtRender * followRate);

      for (let i = 0; i < 21; i++) {
        ext.prevRenderJoints[i].copy(ext.currRenderJoints[i]);
        const tx = slot.frame.joints[i].x + ext.smoothRootVel.x * leadSec;
        const ty = slot.frame.joints[i].y + ext.smoothRootVel.y * leadSec;
        const tz = slot.frame.joints[i].z + ext.smoothRootVel.z * leadSec;

        ext.currRenderJoints[i].x += (tx - ext.currRenderJoints[i].x) * blend;
        ext.currRenderJoints[i].y += (ty - ext.currRenderJoints[i].y) * blend;
        ext.currRenderJoints[i].z += (tz - ext.currRenderJoints[i].z) * blend;

        // Vận tốc thực tế nhất quán với quỹ đạo đã làm mượt (giúp va chạm vật lý Rapier êm, không đá văng vật)
        const vx = (ext.currRenderJoints[i].x - ext.prevRenderJoints[i].x) / dtRender;
        const vy = (ext.currRenderJoints[i].y - ext.prevRenderJoints[i].y) / dtRender;
        const vz = (ext.currRenderJoints[i].z - ext.prevRenderJoints[i].z) / dtRender;
        ext.smoothVelocities[i].x += (vx - ext.smoothVelocities[i].x) * 0.45;
        ext.smoothVelocities[i].y += (vy - ext.smoothVelocities[i].y) * 0.45;
        ext.smoothVelocities[i].z += (vz - ext.smoothVelocities[i].z) * 0.45;
      }
    }

    // Nếu tNow nằm giữa [prevRenderT, currRenderT] (các bước con vật lý 120Hz), nội suy mượt giữa 2 trạng thái render!
    const span = Math.max(0.001, ext.currRenderT - ext.prevRenderT);
    const alpha = clamp((tNow - ext.prevRenderT) / span, 0, 1);

    out.side = side;
    for (let i = 0; i < 21; i++) {
      out.joints[i].lerpVectors(ext.prevRenderJoints[i], ext.currRenderJoints[i], alpha);
      out.velocities[i].copy(ext.smoothVelocities[i]);
    }
    out.confidence = slot.frame.confidence;
    out.tracked = tracked;
    out.intent = slot.frame.intent;
    computePalmFrame(out);
    return true;
  };

  // 3. Nâng cấp cả 2 bàn tay Realistic GLB Mesh (Left & Right) chống xoắn xương & biến dạng da
  for (const side of SIDES) {
    if (lab.handMeshes?.[side]) {
      upgradeRealisticHandMesh(lab.handMeshes[side], T, computePalmFrame);
    }
  }

  globalThis.__handStabilizer = {
    slotExt,
    filterConfigFor,
    enforceAnatomy,
  };

  console.info('[hand-stabilizer] Đã kích hoạt bộ khử giật 60–144Hz, giải phẫu khớp 1-DOF & chống xoắn lưới da 3D');
}

(function waitLab() {
  const lab = window.__lab;
  if (lab?.solver && lab?.handMeshes && lab?.renderer?.scene) {
    installStabilizer(lab);
  } else {
    setTimeout(waitLab, 40);
  }
})();
