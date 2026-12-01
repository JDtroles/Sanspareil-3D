import * as THREE from "three";
import { SparkRenderer, SplatMesh, SparkControls } from "@sparkjsdev/spark";

const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $("view"), model: $("model"), loading: $("loading"), loadingText: $("loading-text"),
  bar: $("bar-fill"), tour: $("tour"), tourMode: $("tour-mode"), path: $("path"), reset: $("reset"),
  helpBtn: $("help-btn"), help: $("help"), info: $("info"), surr: $("surroundings"), surrBox: $("surr-box"),
};

// ---------- three.js / Spark setup ----------
const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x101114);
const camera = new THREE.PerspectiveCamera(60, 1, 0.001, 1000);
scene.add(new SparkRenderer({ renderer }));

// The reconstruction's "up" is arbitrary; the splat mesh is rotated so that up = +Y,
// which the Spark pointer controls (yaw around Y, clamped pitch) assume.
// (The rotation goes on the SplatMesh itself; a parent group's transform was not applied in tests.)
const align = new THREE.Quaternion();

const controls = new SparkControls({ canvas: ui.canvas });

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// ---------- camera path (filmed trajectory) ----------
let path = null;   // { curve, quats, length }
let t = 0;         // position along the path, 0..1
let startT = 0;    // start view (models.json "start": image name of a well-reconstructed frame)
let touring = false;
let tourDuration = 240; // seconds for the whole path, set per model
// Orbit tour around the center of the column area (models.json "orbit": {center, radius} in model
// coordinates, computed by scripts/tour_center.py); the slider then sets the orbit angle.
let orbit = null;       // { center: Vector3 (aligned), radius, seconds }
let mode = "path";      // "orbit" | "path"

function buildPath(cams, up) {
  align.setFromUnitVectors(new THREE.Vector3(...up).normalize(), new THREE.Vector3(0, 1, 0));
  const pts = cams.map((c) => new THREE.Vector3(...c.p).applyQuaternion(align));
  const quats = cams.map((c) => align.clone().multiply(new THREE.Quaternion(...c.q)));
  // cumulative length along straight segments between the recorded cameras
  const lengths = [0];
  for (let i = 1; i < pts.length; i++) lengths.push(lengths[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return { pts, quats, lengths, length: lengths[lengths.length - 1], names: cams.map((c) => c.name) };
}

const _fwd = new THREE.Vector3(), _q = new THREE.Quaternion(), _target = new THREE.Vector3();
function placeOnPath(u) {
  if (!path) return;
  t = Math.min(1, Math.max(0, u));
  const s = t * path.length, L = path.lengths;
  let i = 0;
  while (i < L.length - 2 && L[i + 1] < s) i++;
  const f = L[i + 1] > L[i] ? Math.min(1, (s - L[i]) / (L[i + 1] - L[i])) : 0;
  // smoothstep inside each segment, so the tour eases through the recorded viewpoints
  const g = f * f * (3 - 2 * f);
  camera.position.lerpVectors(path.pts[i], path.pts[i + 1], g);
  _q.slerpQuaternions(path.quats[i], path.quats[i + 1], g);
  // keep the horizon level: look along the recorded direction but with world up
  _fwd.set(0, 0, -1).applyQuaternion(_q);
  camera.up.set(0, 1, 0);
  camera.lookAt(_target.copy(camera.position).add(_fwd));
  ui.path.value = String(t);
}

function placeOnOrbit(u) {
  t = ((u % 1) + 1) % 1;
  const a = 2 * Math.PI * t;
  camera.position.set(orbit.center.x + orbit.radius * Math.cos(a), orbit.center.y,
                      orbit.center.z + orbit.radius * Math.sin(a));
  camera.up.set(0, 1, 0);
  camera.lookAt(orbit.center);   // look across the center towards the pillars on the far side
  ui.path.value = String(t);
}

function place(u) { mode === "orbit" && orbit ? placeOnOrbit(u) : placeOnPath(u); }
function startView() { mode === "orbit" && orbit ? placeOnOrbit(0) : placeOnPath(startT); }

function setMode(m) {
  mode = m === "orbit" && orbit ? "orbit" : "path";
  ui.tourMode.value = mode;
  ui.path.title = mode === "orbit" ? "Angle around the center" : "Position along the filmed path";
  setTouring(false);
  startView();
}

function setTouring(on) {
  touring = on && (!!path || !!orbit);
  ui.tour.textContent = touring ? "❚❚ Pause" : "▶ Tour";
  if (touring && t >= 1) t = 0;
}

// ---------- model loading ----------
let mesh = null;
let models = [];

// models.json "crop": URL of a copy without the surroundings (scripts/crop_ruin.py), same coordinates
function meshUrl(m) { return m.crop && !ui.surr.checked ? m.crop : m.url; }

async function loadMesh(m) {
  const url = meshUrl(m);
  ui.loading.hidden = false;
  ui.loadingText.textContent = `Loading ${m.label}…`;
  ui.bar.style.width = "0%";
  if (mesh) { scene.remove(mesh); mesh.dispose(); mesh = null; }
  const next = new SplatMesh({
    url,
    onProgress: (e) => {
      if (e.lengthComputable) {
        ui.bar.style.width = `${(100 * e.loaded / e.total).toFixed(1)}%`;
        ui.loadingText.textContent = `Loading ${m.label}… ${(e.loaded / 1e6).toFixed(0)} / ${(e.total / 1e6).toFixed(0)} MB`;
      }
    },
  });
  next.quaternion.copy(align);
  scene.add(next);
  mesh = next;
  try {
    await next.initialized;
  } catch (err) {
    ui.loadingText.textContent = `Could not load the model: ${err?.message ?? err}`;
    return;
  }
  if (mesh !== next) return;   // superseded by a later load
  ui.loading.hidden = true;
  const n = next.packedSplats?.numSplats;
  ui.info.textContent = [m.note, url === m.crop ? "surroundings removed" : null,
                         n ? `${(n / 1e6).toFixed(2)} M Gaussians` : null].filter(Boolean).join(" · ");
}

async function loadModel(m) {
  setTouring(false);
  ui.surrBox.hidden = !m.crop;
  const cams = m.cameras ? await fetch(m.cameras).then((r) => r.json()) : null;
  path = cams ? buildPath(cams.cameras, cams.up) : null;
  if (cams) {
    camera.fov = Math.min(50, cams.fov_y);
    camera.updateProjectionMatrix();
    // movement speeds relative to scene size (the reconstruction has no metric scale)
    const k = path.length / 250;
    controls.fpsMovement.moveSpeed = k;
    controls.pointerControls.slideSpeed = 0.006 * k;
    controls.pointerControls.scrollSpeed = 0.0015 * k;
    tourDuration = m.tourSeconds ?? 240;
    // first exported camera at or after the configured frame (cameras are subsampled)
    const k0 = Math.max(0, m.start ? path.names.findIndex((n) => n >= m.start) : 0);
    startT = path.lengths[k0] / path.length;
  }
  orbit = m.orbit ? { center: new THREE.Vector3(...m.orbit.center).applyQuaternion(align),
                      radius: m.orbit.radius, seconds: m.orbit.seconds ?? 90 } : null;
  ui.tourMode.hidden = !orbit;
  setMode(orbit ? "orbit" : "path");
  await loadMesh(m);
}

async function init() {
  if (!document.createElement("canvas").getContext("webgl2")) {
    ui.loadingText.textContent = "Your browser does not support WebGL2, which this viewer needs.";
    return;
  }
  models = await fetch("models.json").then((r) => r.json());
  ui.surr.checked = new URLSearchParams(location.search).get("surroundings") !== "0";
  for (const m of models) ui.model.add(new Option(m.label, m.id));
  const wanted = new URLSearchParams(location.search).get("model");
  const m = models.find((x) => x.id === wanted) ?? models[0];
  ui.model.value = m.id;
  await loadModel(m);
}

// ---------- UI events ----------
ui.model.addEventListener("change", () => {
  const m = models.find((x) => x.id === ui.model.value);
  const url = new URL(location.href);
  url.searchParams.set("model", m.id);
  history.replaceState(null, "", url);
  loadModel(m);
});
ui.surr.addEventListener("change", () => {
  const url = new URL(location.href);
  if (ui.surr.checked) url.searchParams.delete("surroundings"); else url.searchParams.set("surroundings", "0");
  history.replaceState(null, "", url);
  loadMesh(models.find((x) => x.id === ui.model.value));   // keeps the current view and tour
});
ui.tour.addEventListener("click", () => setTouring(!touring));
ui.tourMode.addEventListener("change", () => setMode(ui.tourMode.value));
ui.reset.addEventListener("click", () => { setTouring(false); startView(); });
ui.path.addEventListener("input", () => { setTouring(false); place(parseFloat(ui.path.value)); });
ui.helpBtn.addEventListener("click", () => { ui.help.hidden = !ui.help.hidden; });
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === "Space") { e.preventDefault(); setTouring(!touring); }
  if (e.code === "KeyR") { setTouring(false); startView(); }
});

// ---------- render loop ----------
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (touring) {
    if (mode === "orbit" && orbit) placeOnOrbit(t + dt / orbit.seconds);   // loops endlessly
    else { placeOnPath(t + dt / tourDuration); if (t >= 1) setTouring(false); }
  }
  // any user input through the controls takes over from the tour
  if (controls.update(camera) && touring) setTouring(false);
  renderer.render(scene, camera);
});

init().catch((err) => {
  ui.loadingText.textContent = `Error: ${err?.message ?? err}`;
});

