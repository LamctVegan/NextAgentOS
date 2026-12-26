import * as THREE from "three";

import { t } from "@/lib/i18n";
import type {
  OfficeBotInput,
  OfficeDesk,
  OfficePlan,
  OfficePoint2D,
} from "@/lib/virtual-office";
import type { OfficeKpiSummary } from "@/lib/virtual-office-kpi";
import {
  buildCentreHuddle,
  buildCornerFlags,
  buildDugout,
  buildFloodlights,
  buildHoardings,
  buildPitch,
  buildStands,
  buildZoneCones,
  createFootball,
  createJerseyNumberMaterial,
  pitchPalette,
} from "@/lib/virtual-office-pitch";
import {
  buildKpiWallGroup,
  drawProceduralMonitorScreen,
  type KpiWallRig,
} from "@/lib/virtual-office-canvas";

export type LocomotionMode = "seated" | "walking_out" | "conversing" | "walking_home";

export interface AnimatedBotRig {
  botId: string;
  deskX: number;
  deskZ: number;
  deskRotationY: number;
  seatWorldX: number;
  seatWorldZ: number;
  seatRotationY: number;
  stepOutPoint: OfficePoint2D;
  bodyHex: string;
  botRoot: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftEye: THREE.Mesh;
  rightEye: THREE.Mesh;
  eyeMat: THREE.MeshBasicMaterial;
  chairGroup: THREE.Group;
  /** Quả bóng riêng của cầu thủ, lăn/chuyền theo việc bot đang làm. */
  ball: THREE.Mesh;
  deskMug: THREE.Mesh;
  heldMug: THREE.Mesh;
  tabletProp: THREE.Group;
  thoughtGroup: THREE.Group;
  codeSparksGroup: THREE.Group;
  lampBulbMat: THREE.MeshStandardMaterial;
  lampShadeMat: THREE.MeshStandardMaterial;
  statusRing: THREE.Mesh;
  statusRingMat: THREE.MeshBasicMaterial;
  selectionRing: THREE.Mesh;
  screenCanvas: HTMLCanvasElement;
  screenTexture: THREE.CanvasTexture;
  lastScreenKey: string;
  idleSettled: boolean;
  phaseOffset: number;
  mode: LocomotionMode;
  activeConversationId: string | null;
  route: OfficePoint2D[];
  routeIndex: number;
  currentX: number;
  currentZ: number;
  currentY: number;
  currentRotY: number;
  seatBlend: number;
  walkDistance: number;
}

export interface AnimatedHandoffPacket {
  curve: THREE.QuadraticBezierCurve3;
  mesh: THREE.Mesh;
  speed: number;
  offset: number;
}

export interface AnimatedConversationRing {
  ring: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  phase: number;
}

export function localToWorldPoint(originX: number, originZ: number, rotationY: number, lx: number, lz: number): OfficePoint2D {
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  return {
    x: originX + lx * cos + lz * sin,
    z: originZ - lx * sin + lz * cos,
  };
}

export function disposeSceneResources(root: THREE.Object3D) {
  root.traverse((object) => {
    if (object instanceof THREE.InstancedMesh) object.dispose();
    if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        material.dispose();
      }
    }
  });
}

export function defaultBubbleForAction(desk: OfficeDesk, botNames: Readonly<Record<string, string>>): string | null {
  if (desk.workAction === "talking" && desk.conversation) {
    if (desk.conversation.dialogueText) return desk.conversation.dialogueText;
    if (desk.conversation.partnerBotId) {
      const partnerName = botNames[desk.conversation.partnerBotId] ?? desk.conversation.partnerBotId;
      return t("office3d.activity.talkingTo", { name: partnerName });
    }
    return t("office3d.activity.typing");
  }
  if (desk.activityText) return desk.activityText;
  switch (desk.workAction) {
    case "coding":
      return t("office3d.activity.coding");
    case "terminal":
      return t("office3d.activity.terminal");
    case "researching":
      return t("office3d.activity.researching");
    case "thinking":
      return t("office3d.activity.thinking");
    case "replying":
      return t("office3d.activity.replying");
    case "screen":
      return t("office3d.activity.screen");
    case "waiting":
      return t("office3d.activity.waiting");
    default:
      return null;
  }
}

export function populateOfficeWorldGroup<T extends OfficeBotInput>(opts: {
  scene: THREE.Scene;
  worldGroup: THREE.Group;
  plan: OfficePlan<T>;
  kpi: OfficeKpiSummary;
  isNight: boolean;
  selectedBotId: string | null;
}): {
  rigs: AnimatedBotRig[];
  pickables: THREE.Object3D[];
  zoneRugs: THREE.Object3D[];
  kpiWall: KpiWallRig;
} {
  const { scene, worldGroup, plan, kpi, isNight, selectedBotId } = opts;
  const rigs: AnimatedBotRig[] = [];
  const pickables: THREE.Object3D[] = [];
  const zoneRugs: THREE.Object3D[] = [];
  const denseMode = plan.desks.length > 16;
  const castShadows = !denseMode;

  const maxFloorSpan = Math.max(plan.floor.width, plan.floor.depth);
  const fogDensity = Math.min(0.011, 0.36 / Math.max(32, maxFloorSpan));
  const pal = pitchPalette(isNight);
  scene.background = new THREE.Color(pal.sky);
  scene.fog = new THREE.FogExp2(pal.sky, fogDensity);

  const hemi = new THREE.HemisphereLight(
    isNight ? 0xdbeafe : 0xffffff,
    isNight ? 0x14301b : 0x7bbf7b,
    isNight ? 0.85 : 1.1,
  );
  hemi.position.set(0, 18, 0);
  worldGroup.add(hemi);

  const sun = new THREE.DirectionalLight(isNight ? 0xfff3d1 : 0xfffbeb, isNight ? 1.35 : 1.65);
  sun.position.set(14, 22, 16);
  sun.castShadow = castShadows;
  if (castShadows) {
    const shadowBound = maxFloorSpan * 0.75;
    sun.shadow.camera.left = -shadowBound;
    sun.shadow.camera.right = shadowBound;
    sun.shadow.camera.top = shadowBound;
    sun.shadow.camera.bottom = -shadowBound;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = Math.max(68, shadowBound * 2.6);
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
  }
  worldGroup.add(sun);

  const fill = new THREE.DirectionalLight(isNight ? 0x93c5fd : 0xe0f2fe, isNight ? 0.4 : 0.35);
  fill.position.set(-14, 10, -10);
  worldGroup.add(fill);

  // LivingTwinOS: sân bóng thay cho văn phòng cũ (xem virtual-office-pitch.ts).
  const { floor, meetingTable } = plan;
  worldGroup.add(buildPitch(floor, meetingTable, isNight));
  worldGroup.add(buildStands(floor, isNight));
  worldGroup.add(buildHoardings(floor, isNight));
  worldGroup.add(buildFloodlights(floor, isNight));
  worldGroup.add(buildCornerFlags(floor));

  const wallThickness = 0.22;
  const kpiBoardWidth = Math.min(5.6, Math.max(4.1, floor.width - 5.6));
  const kpiBuilt = buildKpiWallGroup(
    floor.centerX,
    floor.minZ + wallThickness + 0.04,
    kpiBoardWidth,
    kpi,
  );
  worldGroup.add(kpiBuilt.group);
  pickables.push(kpiBuilt.group);

  worldGroup.add(buildDugout(floor.maxX - 2.35, floor.minZ + 0.95, isNight));
  if (plan.desks.length > 0) {
    const huddleGroup = buildCentreHuddle(meetingTable.x, meetingTable.z, isNight);
    worldGroup.add(huddleGroup);
    if (plan.desks.length >= 2) {
      pickables.push(huddleGroup);
    }
  }

  for (const zone of plan.zones) {
    const zoneColor = new THREE.Color(zone.accentHex);
    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(zone.width, 0.028, zone.depth),
      new THREE.MeshStandardMaterial({
        color: zoneColor.clone().lerp(new THREE.Color(pal.grassA), 0.38),
        roughness: 0.95,
      }),
    );
    rug.position.set(zone.x, 0.014, zone.z);
    rug.receiveShadow = true;
    rug.userData.zoneKey = zone.key;
    rug.userData.zoneName = zone.name;
    worldGroup.add(rug);
    zoneRugs.push(rug);

    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(zone.width, 0.036, 0.1),
      new THREE.MeshBasicMaterial({ color: zoneColor, transparent: true, opacity: 0.9 }),
    );
    strip.position.set(zone.x, 0.02, zone.z + zone.depth / 2 - 0.05);
    worldGroup.add(strip);

    worldGroup.add(buildZoneCones(zone));
  }

  const sharedGeo = {
    boardBase: new THREE.CylinderGeometry(0.24, 0.26, 0.036, 14),
    boardPole: new THREE.BoxGeometry(0.08, 0.8, 0.06),
    shorts: new THREE.CylinderGeometry(0.078, 0.092, 0.15, 10),
    kitBand: new THREE.CylinderGeometry(0.197, 0.197, 0.05, 14),
    hair: new THREE.SphereGeometry(0.228, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.46),
    armband: new THREE.CylinderGeometry(0.064, 0.064, 0.05, 8),
    jerseyNumber: new THREE.PlaneGeometry(0.22, 0.22),
    tabletop: new THREE.BoxGeometry(1.78, 0.075, 0.88),
    leg: new THREE.BoxGeometry(0.06, 0.72, 0.06),
    deskMat: new THREE.BoxGeometry(0.92, 0.012, 0.42),
    keyboard: new THREE.BoxGeometry(0.44, 0.022, 0.16),
    mouse: new THREE.BoxGeometry(0.075, 0.022, 0.11),
    mug: new THREE.CylinderGeometry(0.052, 0.046, 0.11, 8),
    heldMug: new THREE.CylinderGeometry(0.046, 0.042, 0.1, 8),
    spark: new THREE.OctahedronGeometry(0.036, 0),
    standNeck: new THREE.BoxGeometry(0.08, 0.28, 0.06),
    bezel: new THREE.BoxGeometry(1.02, 0.62, 0.05),
    screenPlane: new THREE.PlaneGeometry(0.95, 0.55),
    lampBase: new THREE.CylinderGeometry(0.08, 0.09, 0.03, 8),
    lampStem: new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6),
    lampShade: new THREE.ConeGeometry(0.11, 0.13, 8),
    lampBulb: new THREE.SphereGeometry(0.042, 8, 8),
    chairPedestal: new THREE.CylinderGeometry(0.04, 0.04, 0.4, 6),
    chairBase: new THREE.CylinderGeometry(0.25, 0.25, 0.035, 8),
    chairSeat: new THREE.BoxGeometry(0.48, 0.07, 0.46),
    chairBack: new THREE.BoxGeometry(0.44, 0.36, 0.06),
    dragHit: new THREE.CylinderGeometry(0.27, 0.27, 1.12, 8),
    legLimb: new THREE.CapsuleGeometry(0.055, 0.16, 4, denseMode ? 6 : 10),
    shoe: new THREE.BoxGeometry(0.11, 0.065, 0.16),
    torso: new THREE.CapsuleGeometry(0.19, 0.22, denseMode ? 5 : 8, denseMode ? 8 : 14),
    head: new THREE.SphereGeometry(0.215, denseMode ? 10 : 16, denseMode ? 8 : 14),
    visor: new THREE.BoxGeometry(0.28, 0.14, 0.08),
    eye: new THREE.BoxGeometry(0.052, 0.058, 0.02),
    crown: new THREE.CylinderGeometry(0.115, 0.1, 0.09, 6),
    earCup: new THREE.CylinderGeometry(0.065, 0.065, 0.045, 8),
    orb: new THREE.SphereGeometry(0.036, 8, 8),
    armLimb: new THREE.CapsuleGeometry(0.055, 0.2, 4, denseMode ? 6 : 10),
    tabletBody: new THREE.BoxGeometry(0.24, 0.31, 0.022),
    tabletScreen: new THREE.PlaneGeometry(0.2, 0.27),
    statusRing: new THREE.RingGeometry(0.36, 0.46, denseMode ? 18 : 28),
    selectionRing: new THREE.RingGeometry(0.62, 0.74, denseMode ? 22 : 36),
  };

  const lampColor = 0xfde68a;
  const sharedMat = {
    kitWhite: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.6 }),
    armband: new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.5 }),
    chiefWood: new THREE.MeshStandardMaterial({ color: isNight ? 0x78553a : 0xb4845c, roughness: 0.58 }),
    memberWood: new THREE.MeshStandardMaterial({ color: isNight ? 0x475569 : 0xd6d3d1, roughness: 0.58 }),
    leg: new THREE.MeshStandardMaterial({ color: isNight ? 0x0f172a : 0x334155, metalness: 0.5, roughness: 0.45 }),
    deskPad: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 }),
    keyboard: new THREE.MeshStandardMaterial({ color: isNight ? 0xe2e8f0 : 0x334155, roughness: 0.5 }),
    mouse: new THREE.MeshStandardMaterial({ color: isNight ? 0xe2e8f0 : 0x475569, roughness: 0.45 }),
    bezel: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.3 }),
    chair: new THREE.MeshStandardMaterial({ color: isNight ? 0x1e293b : 0x334155, roughness: 0.72 }),
    dragHit: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    shoe: new THREE.MeshStandardMaterial({ color: 0xfde047, roughness: 0.5 }),
    visor: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.3 }),
    crown: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: new THREE.Color(0xd97706),
      emissiveIntensity: 0.25,
      metalness: 0.65,
      roughness: 0.28,
    }),
    earCup: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 }),
    thought: new THREE.MeshBasicMaterial({ color: 0xfbbf24 }),
    tabletBody: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35 }),
    tabletScreen: new THREE.MeshBasicMaterial({ color: 0xbae6fd }),
    selectionRing: new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    inertLampShade: new THREE.MeshStandardMaterial({
      color: isNight ? 0x334155 : 0x475569,
      emissive: new THREE.Color(lampColor),
      emissiveIntensity: 0.14,
      roughness: 0.5,
    }),
    inertLampBulb: new THREE.MeshStandardMaterial({
      color: lampColor,
      emissive: new THREE.Color(lampColor),
      emissiveIntensity: 0.65,
    }),
  };

  const botMatByKey = new Map<string, THREE.MeshStandardMaterial>();
  const getBotMat = (hex: string, colorName: string | undefined) => {
    const metal = colorName === "chrome" || colorName === "silver";
    const key = `${hex}:${metal ? 1 : 0}`;
    let mat = botMatByKey.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        roughness: 0.36,
        metalness: metal ? 0.55 : 0.08,
      });
      botMatByKey.set(key, mat);
    }
    return mat;
  };

  let memberKitCounter = 0;

  plan.desks.forEach((desk, deskIndex) => {
    // Số áo: chánh văn phòng mặc số 7, các bot còn lại đánh số 1, 2, 3... bỏ qua số 7.
    let kitNumber = 7;
    if (desk.role !== "chief") {
      memberKitCounter += 1;
      if (memberKitCounter === 7) memberKitCounter += 1;
      kitNumber = memberKitCounter;
    }

    const station = new THREE.Group();
    station.position.set(desk.x, 0, desk.z);
    station.rotation.y = desk.rotationY;
    station.userData.botId = desk.bot.id;
    worldGroup.add(station);

    // LivingTwinOS: không còn bàn ghế. Mỗi bot là một cầu thủ đứng trên sân, bên cạnh có
    // bảng chiến thuật (màn hình việc đang làm) trên cột, dưới chân có quả bóng riêng.
    const botMat = getBotMat(desk.bodyHex, desk.bot.color);

    const boardBase = new THREE.Mesh(sharedGeo.boardBase, sharedMat.leg);
    boardBase.position.set(0.04, 0.018, -0.22);
    boardBase.receiveShadow = castShadows;
    station.add(boardBase);
    const boardPole = new THREE.Mesh(sharedGeo.boardPole, sharedMat.leg);
    boardPole.position.set(0.04, 0.4, -0.22);
    boardPole.castShadow = castShadows;
    boardPole.userData.botId = desk.bot.id;
    station.add(boardPole);
    pickables.push(boardPole);

    // Chai nước: không đặt lên cảnh nữa, chỉ còn là chai trên tay khi bot "uống nước" lúc rảnh.
    const deskMug = new THREE.Mesh(sharedGeo.mug, botMat);
    deskMug.position.set(-0.62, 0.83, 0.16);

    const codeSparksGroup = new THREE.Group();
    codeSparksGroup.position.set(-0.04, 0, 0.08);
    codeSparksGroup.visible = false;
    if (!denseMode) {
      const sparkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(desk.bodyHex) });
      for (let s = 0; s < 3; s++) {
        const spark = new THREE.Mesh(sharedGeo.spark, sparkMat);
        spark.position.set((s - 1) * 0.18, 0.88, 0);
        codeSparksGroup.add(spark);
      }
      station.add(codeSparksGroup);
    }

    const monitorGroup = new THREE.Group();
    monitorGroup.position.set(0.04, 1.11, -0.22);
    monitorGroup.rotation.x = -0.09;
    station.add(monitorGroup);

    const bezel = new THREE.Mesh(sharedGeo.bezel, sharedMat.bezel);
    bezel.castShadow = castShadows;
    bezel.userData.botId = desk.bot.id;
    monitorGroup.add(bezel);
    pickables.push(bezel);

    const screenCanvas = document.createElement("canvas");
    screenCanvas.width = denseMode ? 160 : 256;
    screenCanvas.height = denseMode ? 96 : 154;
    drawProceduralMonitorScreen(screenCanvas, desk.bodyHex, desk.screenState, desk.workAction, 0);

    const screenTexture = new THREE.CanvasTexture(screenCanvas);
    screenTexture.colorSpace = THREE.SRGBColorSpace;
    screenTexture.generateMipmaps = false;
    screenTexture.minFilter = THREE.LinearFilter;

    const screenPlane = new THREE.Mesh(
      sharedGeo.screenPlane,
      new THREE.MeshBasicMaterial({ map: screenTexture }),
    );
    screenPlane.position.z = 0.028;
    monitorGroup.add(screenPlane);

    // Đèn trạng thái trên đỉnh bảng chiến thuật (sáng theo việc bot đang làm).
    let lampShadeMat = sharedMat.inertLampShade;
    let lampBulbMat = sharedMat.inertLampBulb;
    if (!denseMode) {
      lampShadeMat = new THREE.MeshStandardMaterial({
        color: isNight ? 0x334155 : 0x475569,
        emissive: new THREE.Color(lampColor),
        emissiveIntensity: 0.14,
        roughness: 0.5,
      });
      lampBulbMat = new THREE.MeshStandardMaterial({
        color: lampColor,
        emissive: new THREE.Color(lampColor),
        emissiveIntensity: 0.65,
      });
      const lampBulb = new THREE.Mesh(sharedGeo.lampBulb, lampBulbMat);
      lampBulb.scale.setScalar(1.7);
      lampBulb.position.set(0.04, 1.5, -0.22);
      station.add(lampBulb);
    }

    // Không còn ghế: giữ một nhóm rỗng để mã chuyển động cũ không lỗi.
    const chairGroup = new THREE.Group();

    const seatWorld = localToWorldPoint(desk.x, desk.z, desk.rotationY, -0.08, 0.53);
    const seatRotY = desk.rotationY + Math.PI;

    const playerBall = createFootball(0.1);
    playerBall.position.set(
      seatWorld.x + Math.sin(seatRotY) * 0.4,
      0.112,
      seatWorld.z + Math.cos(seatRotY) * 0.4,
    );
    worldGroup.add(playerBall);

    const botRoot = new THREE.Group();
    botRoot.position.set(seatWorld.x, 0.28, seatWorld.z);
    botRoot.rotation.y = seatRotY;
    botRoot.userData.botId = desk.bot.id;
    botRoot.userData.dragBotId = desk.bot.id;
    worldGroup.add(botRoot);

    const dragHitVolume = new THREE.Mesh(sharedGeo.dragHit, sharedMat.dragHit);
    dragHitVolume.position.set(0, 0.36, 0);
    dragHitVolume.userData.botId = desk.bot.id;
    dragHitVolume.userData.dragBotId = desk.bot.id;
    botRoot.add(dragHitVolume);
    pickables.push(dragHitVolume);

    const bodyGroup = new THREE.Group();
    botRoot.add(bodyGroup);

    const buildLeg = (side: -1 | 1) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.095, 0.06, 0);
      const legMesh = new THREE.Mesh(sharedGeo.legLimb, botMat);
      legMesh.position.set(0, -0.14, 0);
      hip.add(legMesh);
      const shortsMesh = new THREE.Mesh(sharedGeo.shorts, sharedMat.kitWhite);
      shortsMesh.position.set(0, -0.02, 0);
      hip.add(shortsMesh);
      const shoe = new THREE.Mesh(sharedGeo.shoe, sharedMat.shoe);
      shoe.position.set(0, -0.26, 0.03);
      hip.add(shoe);
      return hip;
    };
    const leftLeg = buildLeg(-1);
    const rightLeg = buildLeg(1);
    botRoot.add(leftLeg, rightLeg);

    const torso = new THREE.Mesh(sharedGeo.torso, botMat);
    torso.position.y = 0.24;
    torso.castShadow = castShadows;
    bodyGroup.add(torso);

    const kitBand = new THREE.Mesh(sharedGeo.kitBand, sharedMat.kitWhite);
    kitBand.position.y = 0.2;
    bodyGroup.add(kitBand);

    if (!denseMode) {
      const jerseyNumber = new THREE.Mesh(sharedGeo.jerseyNumber, createJerseyNumberMaterial(kitNumber, desk.bodyHex));
      jerseyNumber.position.set(0, 0.3, -0.196);
      jerseyNumber.rotation.y = Math.PI;
      bodyGroup.add(jerseyNumber);
    }

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.58, 0);
    bodyGroup.add(headGroup);

    const head = new THREE.Mesh(sharedGeo.head, botMat);
    head.scale.set(1.06, 0.96, 1);
    head.castShadow = castShadows;
    headGroup.add(head);

    const visor = new THREE.Mesh(sharedGeo.visor, sharedMat.visor);
    visor.position.set(0, 0.01, 0.175);
    headGroup.add(visor);

    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const leftEye = new THREE.Mesh(sharedGeo.eye, eyeMat);
    leftEye.position.set(-0.062, 0.012, 0.218);
    headGroup.add(leftEye);
    const rightEye = new THREE.Mesh(sharedGeo.eye, eyeMat);
    rightEye.position.set(0.062, 0.012, 0.218);
    headGroup.add(rightEye);

    const hairCap = new THREE.Mesh(sharedGeo.hair, sharedMat.hair);
    hairCap.position.set(0, 0.015, -0.015);
    hairCap.rotation.x = -0.22;
    headGroup.add(hairCap);

    if (desk.role === "chief") {
      const crownBand = new THREE.Mesh(sharedGeo.crown, sharedMat.crown);
      crownBand.position.y = 0.275;
      headGroup.add(crownBand);
    } else if (!denseMode) {
      const leftEar = new THREE.Mesh(sharedGeo.earCup, sharedMat.earCup);
      leftEar.rotation.z = Math.PI / 2;
      leftEar.position.set(-0.225, 0.01, 0);
      headGroup.add(leftEar);
      const rightEar = new THREE.Mesh(sharedGeo.earCup, sharedMat.earCup);
      rightEar.rotation.z = Math.PI / 2;
      rightEar.position.set(0.225, 0.01, 0);
      headGroup.add(rightEar);
    }

    const thoughtGroup = new THREE.Group();
    thoughtGroup.position.set(0, 0.96, 0);
    thoughtGroup.visible = false;
    if (!denseMode) {
      for (let orbIdx = 0; orbIdx < 3; orbIdx++) {
        const angle = (orbIdx / 3) * Math.PI * 2;
        const orb = new THREE.Mesh(sharedGeo.orb, sharedMat.thought);
        orb.position.set(Math.cos(angle) * 0.18, (orbIdx % 2) * 0.04, Math.sin(angle) * 0.18);
        thoughtGroup.add(orb);
      }
      bodyGroup.add(thoughtGroup);
    }

    const buildArm = (side: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.23, 0.34, 0.02);
      const limb = new THREE.Mesh(sharedGeo.armLimb, botMat);
      limb.position.set(0, -0.14, 0);
      pivot.add(limb);
      return pivot;
    };
    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);
    if (desk.role === "chief") {
      const captainBand = new THREE.Mesh(sharedGeo.armband, sharedMat.armband);
      captainBand.position.set(0, -0.06, 0);
      leftArm.add(captainBand);
    }
    bodyGroup.add(leftArm, rightArm);

    const tabletProp = new THREE.Group();
    tabletProp.position.set(0.06, -0.26, 0.12);
    tabletProp.rotation.set(0.75, -0.25, 0);
    tabletProp.visible = false;
    if (!denseMode) {
      const tabletBody = new THREE.Mesh(sharedGeo.tabletBody, sharedMat.tabletBody);
      const tabletScreen = new THREE.Mesh(sharedGeo.tabletScreen, sharedMat.tabletScreen);
      tabletScreen.position.z = 0.013;
      tabletProp.add(tabletBody, tabletScreen);
      leftArm.add(tabletProp);
    }

    const heldMug = new THREE.Mesh(sharedGeo.heldMug, botMat);
    heldMug.position.set(-0.03, -0.25, 0.08);
    heldMug.rotation.x = Math.PI / 2;
    heldMug.visible = false;
    if (!denseMode) {
      rightArm.add(heldMug);
    }

    const statusRingMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.4,
      side: THREE.DoubleSide,
    });
    const statusRing = new THREE.Mesh(sharedGeo.statusRing, statusRingMat);
    statusRing.rotation.x = -Math.PI / 2;
    statusRing.position.set(seatWorld.x, 0.032, seatWorld.z);
    statusRing.visible = false;
    worldGroup.add(statusRing);

    const selectionRing = new THREE.Mesh(sharedGeo.selectionRing, sharedMat.selectionRing);
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.position.set(seatWorld.x, 0.034, seatWorld.z);
    selectionRing.visible = selectedBotId === desk.bot.id;
    worldGroup.add(selectionRing);

    rigs.push({
      botId: desk.bot.id,
      deskX: desk.x,
      deskZ: desk.z,
      deskRotationY: desk.rotationY,
      seatWorldX: seatWorld.x,
      seatWorldZ: seatWorld.z,
      seatRotationY: seatRotY,
      stepOutPoint: desk.stepOutPoint,
      bodyHex: desk.bodyHex,
      botRoot,
      bodyGroup,
      headGroup,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      leftEye,
      rightEye,
      eyeMat,
      chairGroup,
      ball: playerBall,
      deskMug,
      heldMug,
      tabletProp,
      thoughtGroup,
      codeSparksGroup,
      lampBulbMat,
      lampShadeMat,
      statusRing,
      statusRingMat,
      selectionRing,
      screenCanvas,
      screenTexture,
      lastScreenKey: `${desk.screenState}:${desk.workAction}`,
      idleSettled: false,
      phaseOffset: deskIndex * 1.93,
      mode: "seated",
      activeConversationId: null,
      route: [],
      routeIndex: 0,
      currentX: seatWorld.x,
      currentZ: seatWorld.z,
      currentY: 0.28,
      currentRotY: seatRotY,
      seatBlend: 1,
      walkDistance: 0,
    });
  });

  return {
    rigs,
    pickables,
    zoneRugs,
    kpiWall: kpiBuilt.rig,
  };
}

export function rebuildDynamicConnectionsGroup<T extends OfficeBotInput>(
  dynamicGroup: THREE.Group,
  plan: OfficePlan<T>,
): {
  packets: AnimatedHandoffPacket[];
  convRings: AnimatedConversationRing[];
} {
  disposeSceneResources(dynamicGroup);
  dynamicGroup.clear();
  const packets: AnimatedHandoffPacket[] = [];
  const convRings: AnimatedConversationRing[] = [];

  plan.conversations.forEach((conv, idx) => {
    const radius = conv.kind === "lounge-meeting" ? 1.55 : 0.78;
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.1, radius, 36), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(conv.center.x, 0.028, conv.center.z);
    dynamicGroup.add(ring);
    convRings.push({ ring, mat: ringMat, phase: idx * 1.2 });
  });

  plan.handoffs.forEach((handoff, index) => {
    const start = new THREE.Vector3(handoff.from.x, handoff.from.y, handoff.from.z);
    const end = new THREE.Vector3(handoff.to.x, handoff.to.y, handoff.to.z);
    const distance = start.distanceTo(end);
    const mid = start.clone().lerp(end, 0.5);
    mid.y += Math.min(2.6, Math.max(1.05, distance * 0.28));

    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const points = curve.getPoints(32);
    const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
    const lineColor = handoff.state === "running" ? 0x10b981 : handoff.state === "queued" ? 0xf59e0b : 0x64748b;
    const lineMat = new THREE.LineBasicMaterial({
      color: lineColor,
      transparent: true,
      opacity: handoff.state === "connected" ? 0.26 : 0.72,
    });
    dynamicGroup.add(new THREE.Line(lineGeo, lineMat));

    if (handoff.state === "running" || handoff.state === "queued") {
      // LivingTwinOS: việc chuyển giữa các bot là quả bóng bay theo đường chuyền.
      for (let copy = 0; copy < 2; copy++) {
        const orb = createFootball(0.12);
        dynamicGroup.add(orb);
        packets.push({
          curve,
          mesh: orb,
          speed: handoff.state === "running" ? 0.55 : 0.28,
          offset: (index * 0.23 + copy * 0.5) % 1,
        });
      }
    }
  });

  return { packets, convRings };
}
