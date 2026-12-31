import {
  CanvasTexture,
  Color,
  CubicBezierCurve3,
  DirectionalLight,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

import { ADDED_ROW, ART_SIZE, CHANGED_FILE, colored, DEPENDENTS, FINDING, INK, rowMiddle } from "@/components/landing/hero-story";
import { momentAt, REPLAY_TIME, SCENE_TIME } from "@/components/landing/hero-timeline";

/** How the scene is held: x and y from -1 to 1 (mouse or finger), `open` from 0 to 1 (scrolled away). */
export interface HeroPose {
  x: number;
  y: number;
  open: number;
}

export interface Hero3d {
  /** Starts the story: the line changes, the files unfold, the finding lands. */
  play: () => void;
  /** Sends the pulses along the threads once more. */
  replay: () => void;
  hold: (pose: HeroPose) => void;
  dispose: () => void;
}

// Measured like the flat picture (560 by 500), at 100 to one unit, from its middle.
const SCALE = 0.01;
const FIELD_OF_VIEW = 26;
const DEPTH = 0.14;
const FRONT = DEPTH / 2;

// The first is how the flat picture leans (.hero-scene-layers), so one can fade into the other.
const LEAN = { flat: { x: -4, y: -8 }, held: { x: 3, y: -15 } };
const TURN = { x: 8, y: 17 };

const FILE = { width: 246, height: 122, row: 45 };
/** Where everything comes to rest. */
const REST = {
  change: new Vector3(-1.3, 0.3, 0.45),
  finding: new Vector3(-1.02, -1.86, 1.35),
  files: [
    { at: new Vector3(1.85, 2.2, -1.7), turn: -6 },
    { at: new Vector3(2.32, 0.82, -0.4), turn: -16 },
    { at: new Vector3(2.5, -0.66, -1.5), turn: -8 },
    { at: new Vector3(2.02, -2.06, -0.2), turn: -16 },
  ],
  fileSize: 0.86,
};
/** How far that reaches from the middle, to fit it to the screen; and how far it may pass the flat picture's left side, where the words are. */
const REACH = { left: 3.2, right: 3.75, up: 2.85, down: 2.75 };
const BESIDE_WORDS = 0.2;
const SCREEN_EDGE = 0.2;
const LARGEST = 1.3;

// After this many slow frames in a row the scene is drawn with fewer pixels.
const SLOW_FRAMES = 10;
const SLOW_MS = 28;

function surface(color: string, more: { roughness?: number; emissive?: string; emissiveIntensity?: number } = {}) {
  return new MeshStandardMaterial({ color, roughness: 0.68, metalness: 0.1, ...more });
}

function slab(width: number, height: number, depth: number, material: MeshStandardMaterial, radius = 0.06): Mesh {
  const box = new RoundedBoxGeometry(width * SCALE, height * SCALE, depth, 4, Math.min(radius, depth / 2, (height * SCALE) / 2));
  const mesh = new Mesh(box, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

type Pen = CanvasRenderingContext2D;

const mono = (size: number) => `${size}px "IBM Plex Mono", monospace`;
const sans = (size: number, weight = 600) => `${weight} ${size}px "IBM Plex Sans", sans-serif`;

function write(pen: Pen, text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left"): void {
  pen.font = font;
  pen.fillStyle = color;
  pen.textAlign = align;
  pen.fillText(text, x, y);
}

function writeCode(pen: Pen, code: string, x: number, y: number, size: number, keyword: string = INK.keyword): void {
  let at = x;
  for (const part of colored(code)) {
    write(pen, part.text, at, y, mono(size), part.keyword ? keyword : INK.text);
    at += pen.measureText(part.text).width;
  }
}

/** Text laid on a surface, drawn at four times its size so it stays sharp when it comes close. */
function print(width: number, height: number, anisotropy: number, draw: (pen: Pen) => void): Mesh {
  const sharpness = 4;
  const canvas = document.createElement("canvas");
  canvas.width = width * sharpness;
  canvas.height = height * sharpness;
  const pen = canvas.getContext("2d");
  if (pen) {
    pen.scale(sharpness, sharpness);
    draw(pen);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return new Mesh(new PlaneGeometry(width * SCALE, height * SCALE), new MeshBasicMaterial({ map: texture, transparent: true }));
}

/** From a place in a box, measured from its top left, to the scene's measure from the box's middle. */
const inBox = (box: { width: number; height: number }, x: number, y: number, z: number) =>
  new Vector3((x - box.width / 2) * SCALE, (box.height / 2 - y) * SCALE, z);

function changedFile(anisotropy: number) {
  const { box, rows, rowHeight, name } = CHANGED_FILE;
  const group = new Group();
  group.add(slab(box.width, box.height, DEPTH, surface(INK.panel)));

  const text = print(box.width, box.height, anisotropy, (pen) => {
    write(pen, name, 16, 27, mono(12), INK.text);
    pen.fillStyle = INK.edge;
    pen.fillRect(8, 41, box.width - 16, 1);
    rows.forEach((row, i) => {
      if (row.change) return;
      write(pen, row.number, 24, rowMiddle(i) + 3.5, mono(9.5), INK.quiet, "right");
      writeCode(pen, row.code, 42, rowMiddle(i) + 3.5, 10.5);
    });
  });
  text.position.z = FRONT + 0.004;
  group.add(text);

  // The two changed lines are strips of their own, so the change can rise out of the file.
  const strips = rows.flatMap((row, i) => {
    if (!row.change) return [];
    const { change } = row;
    const strip = new Group();
    const depth = change === "added" ? 0.09 : 0.03;
    const body = slab(box.width - 6, rowHeight - 1, depth, surface(INK[`${change}Row`], { roughness: 0.7 }), 0.02);
    const line = print(box.width - 6, rowHeight, anisotropy, (pen) => {
      const y = rowHeight / 2 + 3.5;
      write(pen, row.number, 21, y, mono(9.5), INK[change], "right");
      write(pen, change === "added" ? "+" : "−", 27, y, mono(10.5), INK[change]);
      writeCode(pen, row.code, 39, y, 10.5);
    });
    line.position.z = depth / 2 + 0.003;
    strip.add(body, line);
    strip.position.copy(inBox(box, box.width / 2, rowMiddle(i), FRONT + depth / 2 - 0.01));
    group.add(strip);
    return [strip];
  });
  const added = strips[strips.length - 1];
  const exit = new Object3D(); // where the threads leave the changed line
  exit.position.copy(inBox(box, box.width - 3, rowMiddle(ADDED_ROW), FRONT + 0.05));
  group.add(exit);
  return { group, added, exit };
}

function dependentFile(file: (typeof DEPENDENTS)[number], anisotropy: number) {
  const group = new Group();
  group.add(slab(FILE.width, FILE.height, DEPTH * 0.8, surface(INK.panel)));
  const front = (DEPTH * 0.8) / 2;
  const light = surface(INK.row, { roughness: 0.6, emissive: INK.linked, emissiveIntensity: 0 });
  const strip = slab(FILE.width - 6, 17, 0.04, light, 0.02);
  strip.position.copy(inBox(FILE, FILE.width / 2, FILE.row, front + 0.01));
  const text = print(FILE.width, FILE.height, anisotropy, (pen) => {
    write(pen, file.name, 13, 23, mono(12), INK.text);
    // Keywords in the first line are pale: it lies on the strip that lights up in the keyword color.
    file.code.forEach((line, i) => writeCode(pen, line, 13, FILE.row + 3 + i * 16, 9.3, i === 0 ? INK.pale : undefined));
  });
  text.position.z = front + 0.034;
  const entry = new Object3D(); // where its thread arrives
  entry.position.copy(inBox(FILE, 3, FILE.row, front + 0.02));
  group.add(strip, text, entry);
  return { group, light, entry };
}

function findingCard(anisotropy: number): Group {
  const { box } = FINDING;
  const group = new Group();
  const text = print(box.width, box.height, anisotropy, (pen) => {
    pen.fillStyle = "rgb(138 82 7 / 0.14)";
    pen.beginPath();
    pen.roundRect(16, 14, 74, 20, 4);
    pen.fill();
    write(pen, FINDING.badge, 25, 28, sans(11.5), INK.readFirst);
    write(pen, FINDING.place, 102, 28, mono(11), INK.cardQuiet);
    write(pen, FINDING.severity, box.width - 16, 28, sans(11.5), INK.high, "right");
    write(pen, FINDING.title, 16, 57, sans(15.5), INK.cardText);
    write(pen, FINDING.reason, 16, 78, sans(12.5, 400), INK.cardQuiet);
  });
  text.position.z = FRONT + 0.004;
  group.add(slab(box.width, box.height, DEPTH, surface(INK.card, { roughness: 0.6, emissive: INK.card, emissiveIntensity: 0.2 })), text);
  return group;
}

/** Lets the page answer clicks and draw before more work is done. */
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

function texturesIn(scene: Scene): Texture[] {
  const found: Texture[] = [];
  scene.traverse((object) => {
    if (object instanceof Mesh && object.material instanceof MeshBasicMaterial && object.material.map) found.push(object.material.map);
  });
  return found;
}

/** A thread between two moving ends, and the pulse that runs along it. */
class Thread {
  readonly tube: Mesh;
  readonly pulse: Mesh;
  private readonly curve = new CubicBezierCurve3();

  constructor(material: MeshStandardMaterial, pulseMaterial: MeshStandardMaterial, ball: SphereGeometry) {
    this.tube = new Mesh(new TubeGeometry(this.curve, 1, 0.01, 3), material);
    this.pulse = new Mesh(ball, pulseMaterial);
    this.pulse.visible = false;
  }

  update(from: Vector3, to: Vector3, drawn: number, pulse: number | null): void {
    this.tube.visible = drawn > 0.01;
    this.pulse.visible = pulse !== null;
    if (!this.tube.visible) return;
    const reach = Math.max(0.35, (to.x - from.x) * 0.6);
    this.curve.v0.copy(from);
    this.curve.v1.set(from.x + reach, from.y, from.z + 0.25);
    this.curve.v2.set(to.x - reach, to.y, to.z + 0.1);
    this.curve.v3.copy(to);
    this.curve.updateArcLengths(); // otherwise it keeps the length it had before
    this.tube.geometry.dispose();
    this.tube.geometry = new TubeGeometry(this.curve, 48, 0.016, 8);
    this.tube.geometry.setDrawRange(0, Math.floor(48 * drawn) * 8 * 6);
    if (pulse !== null) this.curve.getPointAt(pulse, this.pulse.position);
  }
}

/**
 * The hero illustration as solid objects under real light. Draws only while something moves. Throws when this device can't draw it well;
 * the flat picture then stays. `picture` is the element the flat one fills: the scene starts exactly there.
 */
export async function startHero3d(canvas: HTMLCanvasElement, picture: HTMLElement, onLost: () => void): Promise<Hero3d> {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true, failIfMajorPerformanceCaveat: true });
  if (!context) throw new Error("This device draws 3D too slowly");
  await Promise.all([mono(11), sans(12), sans(12, 400)].map((font) => document.fonts.load(font)));

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.debug.checkShaderErrors = false; // asking for errors makes the page wait for the graphics card
  renderer.shadowMap.enabled = true;
  const anisotropy = renderer.capabilities.getMaxAnisotropy();

  const scene = new Scene();
  scene.add(new HemisphereLight("#eef3ff", "#66707c", 2.1));
  // From the right, so that it never shines from a panel straight into the camera.
  const sun = new DirectionalLight("#ffffff", 2.6);
  sun.position.set(5.5, 6, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 3;
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 24 });
  const edge = new DirectionalLight("#c4d0ff", 2); // picks out the edges on the far side
  edge.position.set(-7, 5, -2);
  scene.add(sun, edge);

  const model = new Group();
  scene.add(model);
  // Built piece by piece, with the page free to answer in between.
  const change = changedFile(anisotropy);
  await breathe();
  const files: ReturnType<typeof dependentFile>[] = [];
  for (const file of DEPENDENTS) {
    files.push(dependentFile(file, anisotropy));
    await breathe();
  }
  const finding = findingCard(anisotropy);
  await breathe();
  const ball = new SphereGeometry(0.07, 20, 14);
  const threadMaterial = surface(INK.thread, { emissive: INK.thread, emissiveIntensity: 0.25 });
  const pulseMaterial = surface(INK.pulse, { emissive: INK.pulse, emissiveIntensity: 0.6 });
  const threads = files.map(() => new Thread(threadMaterial, pulseMaterial, ball));
  model.add(change.group, finding, ...files.map((file) => file.group), ...threads.flatMap((thread) => [thread.tube, thread.pulse]));

  const { box } = CHANGED_FILE;
  const flatChange = inBox(ART_SIZE, box.x + box.width / 2, box.y + box.height / 2, 0);
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 60);
  const fitted = { scale: 1, x: 0 }; // the resting scene shrinks on narrow screens, and grows to the right on wide ones
  let held: HeroPose = { x: 0, y: 0, open: 0 };
  let time = 0;
  let replayed: number | null = null;
  const from = new Vector3();
  const to = new Vector3();
  const unlit = new Color(INK.row);
  const linked = new Color(INK.linked);

  const arrange = () => {
    const now = momentAt(time, files.length, replayed);
    const { settled } = now;
    const lerp = MathUtils.lerp;
    model.scale.setScalar(lerp(1, fitted.scale, settled));
    model.position.x = fitted.x * settled;
    model.rotation.set(
      MathUtils.degToRad(lerp(LEAN.flat.x, LEAN.held.x, settled) + held.y * TURN.x * settled),
      MathUtils.degToRad(lerp(LEAN.flat.y, LEAN.held.y, settled) + held.x * TURN.y * settled - held.open * 12),
      0,
    );
    change.group.position.lerpVectors(flatChange, REST.change, settled);
    change.group.position.z += held.open * 0.5;
    change.group.rotation.y = MathUtils.degToRad(6 * settled);
    change.added.scale.set(1, Math.max(0.001, now.change), Math.max(0.001, now.change));
    change.added.position.z = FRONT + 0.035 + 0.1 * now.change;
    change.added.visible = now.change > 0;

    files.forEach((file, i) => {
      const { at, turn } = REST.files[i];
      const moment = now.files[i];
      const spread = 1 + held.open * 0.3;
      file.group.visible = moment.out > 0.01;
      file.group.position.set(
        lerp(REST.change.x, at.x * spread, moment.out),
        lerp(REST.change.y, at.y * spread, moment.out),
        lerp(-0.6, at.z - held.open * 1.4, moment.out) - moment.push * 0.35,
      );
      file.group.rotation.set(0, MathUtils.degToRad(lerp(50, turn, moment.out)), 0);
      file.group.scale.setScalar(Math.max(0.001, lerp(0.3, REST.fileSize, moment.out)));
      file.light.color.lerpColors(unlit, linked, moment.lit);
      file.light.emissiveIntensity = moment.lit * 0.7;
    });

    finding.visible = now.finding > 0.001;
    finding.position.copy(REST.finding);
    finding.position.y += (1 - now.finding) * -1.4;
    finding.position.z += (1 - now.finding) * 2.4 + held.open * 0.9;
    finding.rotation.set(MathUtils.degToRad((1 - now.finding) * -38), MathUtils.degToRad(5), 0);
    finding.scale.setScalar(Math.max(0.001, Math.min(1, now.finding * 1.6)));

    model.updateMatrixWorld(true);
    model.worldToLocal(change.exit.getWorldPosition(from));
    files.forEach((file, i) => {
      model.worldToLocal(file.entry.getWorldPosition(to));
      threads[i].update(from, to, now.files[i].thread, now.files[i].pulse);
    });
  };

  let frame = 0;
  let playing = false;
  let last: number | null = null;
  let previous = 0;
  let slow = 0;
  let sharpest = 2;
  const keepUp = (now: number) => {
    const took = now - previous;
    previous = now;
    if (sharpest === 1 || took > 200) return; // already lowered, or a pause between movements
    slow = took > SLOW_MS ? slow + 1 : 0;
    if (slow < SLOW_FRAMES) return;
    sharpest = 1;
    fit();
  };
  const draw = () => {
    frame ||= requestAnimationFrame((now) => {
      frame = 0;
      keepUp(now);
      const step = last === null ? 0 : Math.min(0.05, (now - last) / 1000); // a hidden tab doesn't skip the story
      if (playing) time = Math.min(SCENE_TIME, time + step);
      if (replayed !== null) replayed += step;
      if (time >= SCENE_TIME) playing = false;
      if (replayed !== null && replayed > REPLAY_TIME) replayed = null;
      arrange();
      renderer.render(scene, camera);
      const moving = playing || replayed !== null;
      last = moving ? now : null;
      if (moving) draw();
    });
  };

  const fit = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    const art = picture.getBoundingClientRect();
    if (!width || !height || !art.width) return;
    const area = canvas.getBoundingClientRect();
    const middle = { x: art.left - area.left + art.width / 2, y: art.top - area.top + art.height / 2 };
    const unit = art.width / (ART_SIZE.width * SCALE); // pixels
    // The camera looks at the picture's middle, wherever that is on the canvas: the canvas is a window onto a larger view.
    const view = { width: 2 * Math.max(middle.x, width - middle.x), height: 2 * Math.max(middle.y, height - middle.y) };
    camera.aspect = view.width / view.height;
    camera.setViewOffset(view.width, view.height, view.width / 2 - middle.x, view.height / 2 - middle.y, width, height);
    camera.position.z = view.height / unit / 2 / Math.tan(MathUtils.degToRad(FIELD_OF_VIEW / 2)) + FRONT;
    camera.far = camera.position.z + 20;
    camera.updateProjectionMatrix();
    const room = {
      left: Math.min(middle.x / unit - SCREEN_EDGE, (ART_SIZE.width * SCALE) / 2 + BESIDE_WORDS),
      right: (width - middle.x) / unit - SCREEN_EDGE,
      up: middle.y / unit,
      down: (height - middle.y) / unit,
    };
    fitted.scale = Math.min(
      LARGEST,
      (room.left + room.right) / (REACH.left + REACH.right),
      room.up / REACH.up,
      room.down / REACH.down,
    );
    fitted.x = REACH.left * fitted.scale - room.left;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, sharpest));
    renderer.setSize(width, height, false);
    draw();
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(canvas);
  sizes.observe(picture);
  canvas.addEventListener("webglcontextlost", onLost);

  time = SCENE_TIME; // everything in view, so all of it is prepared
  arrange();
  await renderer.compileAsync(scene, camera);
  for (const texture of texturesIn(scene)) {
    renderer.initTexture(texture);
    await breathe();
  }
  time = 0;
  fit();

  return {
    play() {
      playing = time < SCENE_TIME;
      draw();
    },
    replay() {
      if (time < SCENE_TIME || replayed !== null) return;
      replayed = 0;
      draw();
    },
    hold(pose) {
      held = pose;
      draw();
    },
    dispose() {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        object.geometry.dispose();
        for (const material of [object.material].flat()) {
          if ("map" in material && material.map instanceof Texture) material.map.dispose();
          material.dispose();
        }
      });
      sun.dispose();
      renderer.dispose();
    },
  };
}
