// LivingTwinOS: giao diện "Sân bóng" cho Văn phòng ảo (thay cho văn phòng cũ).
// Mọi hàm ở đây chỉ dựng hình, không đụng tới logic bot/đi lại/kéo thả.
import * as THREE from "three";

import type { OfficeBotInput, OfficePlan, OfficePoint2D } from "@/lib/virtual-office";

type Floor = OfficePlan<OfficeBotInput>["floor"];

export function pitchPalette(isNight: boolean) {
  return {
    sky: isNight ? 0x060d1f : 0xbfe0f5,
    grassA: isNight ? 0x1b5a2d : 0x2f8f46,
    grassB: isNight ? 0x216b35 : 0x39a352,
    trim: isNight ? 0x0b1f12 : 0x14532d,
    concrete: isNight ? 0x334155 : 0x94a3b8,
  };
}

const LINE_Y = 0.034;
const LINE_INSET = 0.45;
const HOARDING_COLORS = [0xc8102e, 0xf8fafc, 0x15803d, 0x0f172a];
const CROWD_COLORS = [0xc8102e, 0xc8102e, 0xf1f5f9, 0x16a34a, 0x16a34a, 0x1e3a8a, 0xfbbf24];
const SKIN_COLORS = [0xf1c9a5, 0xd9a577, 0x8d5a3b];

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Quả bóng: khối 20 mặt chia nhiều mảnh, mảnh đen xen mảnh trắng. */
export function createFootball(radius: number): THREE.Mesh {
  const base = new THREE.IcosahedronGeometry(radius, 1);
  const geo = base.index ? base.toNonIndexed() : base;
  const vertexCount = geo.attributes.position.count;
  const colors = new Float32Array(vertexCount * 3);
  for (let face = 0; face < vertexCount / 3; face++) {
    const v = face % 5 === 0 ? 0.08 : 0.97;
    for (let k = 0; k < 3; k++) {
      const o = (face * 3 + k) * 3;
      colors[o] = v;
      colors[o + 1] = v;
      colors[o + 2] = v;
    }
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const ball = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, flatShading: true }),
  );
  ball.castShadow = true;
  return ball;
}

function flatBox(width: number, depth: number, x: number, z: number, mat: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 0.012, depth), mat);
  mesh.position.set(x, LINE_Y, z);
  return mesh;
}

function buildGoal(x: number, lineZ: number): THREE.Group {
  const goal = new THREE.Group();
  goal.position.set(x, 0, lineZ);
  const width = 3.2;
  const height = 1.3;
  const depth = 0.5;
  const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  const postGeo = new THREE.CylinderGeometry(0.045, 0.045, height, 8);
  for (const sx of [-width / 2, width / 2]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(sx, height / 2, 0);
    post.castShadow = true;
    goal.add(post);
    const back = new THREE.Mesh(postGeo, postMat);
    back.position.set(sx, height / 2, depth);
    goal.add(back);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, width, 8), postMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, height, 0);
  goal.add(bar);
  const netMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const netBack = new THREE.Mesh(new THREE.PlaneGeometry(width, height), netMat);
  netBack.position.set(0, height / 2, depth);
  goal.add(netBack);
  const netTop = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), netMat);
  netTop.rotation.x = Math.PI / 2;
  netTop.position.set(0, height, depth / 2);
  goal.add(netTop);
  for (const sx of [-width / 2, width / 2]) {
    const side = new THREE.Mesh(new THREE.PlaneGeometry(depth, height), netMat);
    side.rotation.y = Math.PI / 2;
    side.position.set(sx, height / 2, depth / 2);
    goal.add(side);
  }
  return goal;
}

/** Mặt sân: cỏ sọc, vạch trắng, vòng tròn giữa sân, vùng cầu môn. */
export function buildPitch(floor: Floor, meeting: OfficePoint2D, isNight: boolean): THREE.Group {
  const group = new THREE.Group();
  const pal = pitchPalette(isNight);

  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(floor.width, 0.46, floor.depth),
    new THREE.MeshStandardMaterial({ color: pal.grassA, roughness: 0.95 }),
  );
  slab.position.set(floor.centerX, -0.23, floor.centerZ);
  slab.receiveShadow = true;
  group.add(slab);

  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(floor.width + 0.16, 0.14, floor.depth + 0.16),
    new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.8 }),
  );
  trim.position.set(floor.centerX, -0.4, floor.centerZ);
  group.add(trim);

  const stripeMat = new THREE.MeshStandardMaterial({ color: pal.grassB, roughness: 0.95 });
  const stripeDepth = 1.7;
  const stripeCount = Math.ceil(floor.depth / stripeDepth);
  for (let i = 1; i < stripeCount; i += 2) {
    const z0 = floor.minZ + i * stripeDepth;
    const d = Math.min(stripeDepth, floor.maxZ - z0);
    if (d <= 0.05) continue;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(floor.width, 0.006, d), stripeMat);
    stripe.position.set(floor.centerX, 0.003, z0 + d / 2);
    stripe.receiveShadow = true;
    group.add(stripe);
  }

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const innerW = floor.width - LINE_INSET * 2;
  const innerD = floor.depth - LINE_INSET * 2;
  const lineW = 0.09;
  group.add(flatBox(innerW, lineW, floor.centerX, floor.minZ + LINE_INSET, lineMat));
  group.add(flatBox(innerW, lineW, floor.centerX, floor.maxZ - LINE_INSET, lineMat));
  group.add(flatBox(lineW, innerD, floor.minX + LINE_INSET, floor.centerZ, lineMat));
  group.add(flatBox(lineW, innerD, floor.maxX - LINE_INSET, floor.centerZ, lineMat));
  group.add(flatBox(innerW, lineW, floor.centerX, meeting.z, lineMat));

  const circleRadius = 1.75;
  const circle = new THREE.Mesh(new THREE.RingGeometry(circleRadius - 0.045, circleRadius + 0.045, 56), lineMat);
  circle.rotation.x = -Math.PI / 2;
  circle.position.set(meeting.x, LINE_Y, meeting.z);
  group.add(circle);
  const spot = new THREE.Mesh(new THREE.CircleGeometry(0.1, 16), lineMat);
  spot.rotation.x = -Math.PI / 2;
  spot.position.set(meeting.x, LINE_Y, meeting.z);
  group.add(spot);

  const goalLineZ = floor.maxZ - LINE_INSET;
  const space = goalLineZ - (meeting.z + circleRadius);
  if (space >= 0.3) {
    group.add(buildGoal(floor.centerX, goalLineZ));
    if (space >= 0.8) {
      const areaDepth = Math.min(1.4, space);
      const areaWidth = 4.4;
      group.add(flatBox(areaWidth, lineW, floor.centerX, goalLineZ - areaDepth, lineMat));
      group.add(flatBox(lineW, areaDepth, floor.centerX - areaWidth / 2, goalLineZ - areaDepth / 2, lineMat));
      group.add(flatBox(lineW, areaDepth, floor.centerX + areaWidth / 2, goalLineZ - areaDepth / 2, lineMat));
    }
  }
  return group;
}

/** Khán đài bậc thang ở phía sau (minZ) và bên trái (minX), có khán giả ngồi kín. */
export function buildStands(floor: Floor, isNight: boolean): THREE.Group {
  const group = new THREE.Group();
  const pal = pitchPalette(isNight);
  const concrete = new THREE.MeshStandardMaterial({ color: pal.concrete, roughness: 0.9 });
  const rows = 4;
  const rowDepth = 0.9;
  const rowRise = 0.55;
  const backSpan = floor.width + 3.4;
  const backCenterX = (floor.minX - 3.4 + floor.maxX) / 2;

  const seats: Array<{ x: number; y: number; z: number }> = [];
  const rand = seededRandom(20260125);

  for (let i = 0; i < rows; i++) {
    const h = rowRise * (i + 1);
    const back = new THREE.Mesh(new THREE.BoxGeometry(backSpan, h, rowDepth), concrete);
    back.position.set(backCenterX, h / 2, floor.minZ - 0.65 - i * rowDepth);
    back.receiveShadow = true;
    group.add(back);
    for (let x = floor.minX - 3.1; x <= floor.maxX - 0.2; x += 0.46) {
      if (rand() < 0.1) continue;
      seats.push({ x, y: h, z: floor.minZ - 0.65 - i * rowDepth });
    }

    const left = new THREE.Mesh(new THREE.BoxGeometry(rowDepth, h, floor.depth), concrete);
    left.position.set(floor.minX - 0.65 - i * rowDepth, h / 2, floor.centerZ);
    left.receiveShadow = true;
    group.add(left);
    for (let z = floor.minZ + 0.3; z <= floor.maxZ - 0.2; z += 0.46) {
      if (rand() < 0.1) continue;
      seats.push({ x: floor.minX - 0.65 - i * rowDepth, y: h, z });
    }
  }

  const bodies = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.3, 0.42, 0.2),
    new THREE.MeshStandardMaterial({ roughness: 0.75 }),
    seats.length,
  );
  const heads = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.1, 8, 6),
    new THREE.MeshStandardMaterial({ roughness: 0.8 }),
    seats.length,
  );
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  seats.forEach((seat, idx) => {
    m.makeTranslation(seat.x, seat.y + 0.21, seat.z);
    bodies.setMatrixAt(idx, m);
    bodies.setColorAt(idx, color.setHex(CROWD_COLORS[Math.floor(rand() * CROWD_COLORS.length)]!));
    m.makeTranslation(seat.x, seat.y + 0.52, seat.z);
    heads.setMatrixAt(idx, m);
    heads.setColorAt(idx, color.setHex(SKIN_COLORS[Math.floor(rand() * SKIN_COLORS.length)]!));
  });
  bodies.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
  group.add(bodies, heads);
  return group;
}

/** Biển quảng cáo thấp chạy dọc đường biên phía sau và bên trái. */
export function buildHoardings(floor: Floor, isNight: boolean): THREE.Group {
  const group = new THREE.Group();
  const mats = HOARDING_COLORS.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.5,
        emissive: new THREE.Color(c),
        emissiveIntensity: isNight ? 0.45 : 0.05,
      }),
  );
  const seg = 2.2;
  const height = 0.7;
  const backCount = Math.ceil(floor.width / seg);
  for (let i = 0; i < backCount; i++) {
    const x0 = floor.minX + i * seg;
    const w = Math.min(seg, floor.maxX - x0);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, height, 0.14), mats[i % mats.length]!);
    panel.position.set(x0 + w / 2, height / 2, floor.minZ + 0.07);
    panel.castShadow = true;
    group.add(panel);
  }
  const leftCount = Math.ceil(floor.depth / seg);
  for (let i = 0; i < leftCount; i++) {
    const z0 = floor.minZ + i * seg;
    const d = Math.min(seg, floor.maxZ - z0);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.14, height, d - 0.04), mats[(i + 1) % mats.length]!);
    panel.position.set(floor.minX + 0.07, height / 2, z0 + d / 2);
    panel.castShadow = true;
    group.add(panel);
  }
  return group;
}

/** Cột đèn pha ở góc sân (ban đêm sáng rực). */
export function buildFloodlights(floor: Floor, isNight: boolean): THREE.Group {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.5, roughness: 0.5 });
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: new THREE.Color(0xfff7d6),
    emissiveIntensity: isNight ? 1.6 : 0.12,
    roughness: 0.4,
  });
  const target = new THREE.Vector3(floor.centerX, 0, floor.centerZ);
  const corners: Array<[number, number]> = [
    [floor.minX - 4.8, floor.minZ - 4.8],
    [floor.maxX + 2.2, floor.minZ - 4.8],
    [floor.minX - 4.8, floor.maxZ + 2.2],
  ];
  for (const [x, z] of corners) {
    const tower = new THREE.Group();
    tower.position.set(x, 0, z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 9, 8), poleMat);
    pole.position.y = 4.5;
    pole.castShadow = true;
    tower.add(pole);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.3, 0.16), panelMat);
    panel.position.y = 9.4;
    tower.add(panel);
    tower.lookAt(new THREE.Vector3(target.x, 9.4, target.z));
    group.add(tower);
  }
  return group;
}

/** Cờ góc sân. */
export function buildCornerFlags(floor: Floor): THREE.Group {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
  const flagMat = new THREE.MeshBasicMaterial({ color: 0xc8102e, side: THREE.DoubleSide });
  const poleGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.95, 6);
  const flagGeo = new THREE.PlaneGeometry(0.28, 0.18);
  const xs = [floor.minX + LINE_INSET, floor.maxX - LINE_INSET];
  const zs = [floor.minZ + LINE_INSET, floor.maxZ - LINE_INSET];
  for (const x of xs) {
    for (const z of zs) {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(x, 0.475, z);
      group.add(pole);
      const flag = new THREE.Mesh(flagGeo, flagMat);
      flag.position.set(x + 0.14, 0.82, z);
      group.add(flag);
    }
  }
  return group;
}

/** Giữa sân: bục chiến thuật có quả bóng. Giữ cờ meetingTable để bấm/kéo thả vẫn hoạt động. */
export function buildCentreHuddle(x: number, z: number, isNight: boolean): THREE.Group {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.userData.meetingTable = true;

  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.7, 0.018, 36),
    new THREE.MeshStandardMaterial({ color: isNight ? 0x2a7d3f : 0x4cc065, roughness: 0.95 }),
  );
  pad.position.y = 0.012;
  pad.receiveShadow = true;
  pad.userData.meetingTable = true;
  group.add(pad);

  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.58, 0.5, 20),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
  );
  plinth.position.y = 0.25;
  plinth.castShadow = true;
  plinth.userData.meetingTable = true;
  group.add(plinth);

  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.585, 0.585, 0.1, 20, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.5, side: THREE.DoubleSide }),
  );
  band.position.y = 0.14;
  band.userData.meetingTable = true;
  group.add(band);

  const ball = createFootball(0.3);
  ball.position.y = 0.82;
  ball.userData.meetingTable = true;
  ball.userData.spin = true;
  group.add(ball);
  return group;
}

/** Ghế huấn luyện viên / băng ghế dự bị có mái che, kèm thùng nước. */
export function buildDugout(x: number, z: number, isNight: boolean): THREE.Group {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.4, roughness: 0.5 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x38bdf8 : 0x7dd3fc,
    transparent: true,
    opacity: 0.32,
    roughness: 0.2,
  });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.07, 1.0), glassMat);
  roof.position.set(0, 1.55, 0);
  group.add(roof);
  const backPanel = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.1, 0.05), glassMat);
  backPanel.position.set(0, 1.0, -0.45);
  group.add(backPanel);
  for (const sx of [-1.3, 1.3]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.55, 0.07), frameMat);
    post.position.set(sx, 0.775, -0.42);
    post.castShadow = true;
    group.add(post);
  }
  const bench = new THREE.Mesh(
    new THREE.BoxGeometry(2.3, 0.1, 0.42),
    new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.6 }),
  );
  bench.position.set(-0.1, 0.45, -0.15);
  bench.castShadow = true;
  group.add(bench);
  const benchLegs = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.4, 0.06), frameMat);
  benchLegs.position.set(-0.1, 0.2, -0.15);
  group.add(benchLegs);
  const cooler = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.42, 0.34),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.5 }),
  );
  cooler.position.set(1.2, 0.21, 0.1);
  cooler.castShadow = true;
  group.add(cooler);
  const lid = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.05, 0.36),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
  );
  lid.position.set(1.2, 0.445, 0.1);
  group.add(lid);
  return group;
}

/** Bốn chiếc nón tập ở góc khu vực của mỗi phòng ban, mang màu của phòng ban. */
export function buildZoneCones(zone: { x: number; z: number; width: number; depth: number; accentHex: string }): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(zone.accentHex), roughness: 0.55 });
  const geo = new THREE.ConeGeometry(0.1, 0.24, 10);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cone = new THREE.Mesh(geo, mat);
      cone.position.set(zone.x + sx * (zone.width / 2 - 0.2), 0.12, zone.z + sz * (zone.depth / 2 - 0.2));
      cone.castShadow = true;
      group.add(cone);
    }
  }
  return group;
}

/** Số áo dán sau lưng bot (chánh văn phòng mặc số 7). */
export function createJerseyNumberMaterial(num: number, accentHex: string): THREE.MeshBasicMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.font = "800 46px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 5;
    ctx.strokeStyle = accentHex;
    ctx.strokeText(String(num), 32, 34);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(String(num), 32, 34);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
}
