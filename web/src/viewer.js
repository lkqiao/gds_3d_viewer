import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { loadPolyBin, loadViaBin } from "./loader.js";

// The 3D scene: builds the extruded layer stack + instanced vias from the
// manifest, handles camera/orbit, hover picking, cross-section clipping and the
// live view controls. Geometry is built at TRUE micrometre z; vertical
// exaggeration is applied by scaling a parent group so it stays adjustable.

const HIGHLIGHT = new THREE.Color(0xffe04d);

export class Viewer {
  constructor(container) {
    this.container = container;
    this.layers = [];          // per-layer { def, group, material, baseColor, kind, instMesh }
    this.pickables = [];       // meshes eligible for raycast
    this.onHover = null;       // callback(info|null)
    this.baseOpacity = 0.92;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(0x0d1117, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x0d1117, 2000, 6000);

    this.camera = new THREE.PerspectiveCamera(
      45, container.clientWidth / container.clientHeight, 1, 100000
    );
    this.camera.up.set(0, 0, 1); // chip Z is up

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    // lighting
    this.scene.add(new THREE.HemisphereLight(0xbfd3ff, 0x202830, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(0.6, -0.8, 1.0);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xaecbff, 0.5);
    fill.position.set(-0.7, 0.6, 0.4);
    this.scene.add(fill);

    // group hierarchy: root (centre XY) -> zGroup (z exaggeration) -> layers
    this.root = new THREE.Group();
    this.zGroup = new THREE.Group();
    this.root.add(this.zGroup);
    this.scene.add(this.root);

    // clipping
    this.clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    this.clipEnabled = false;
    this.clipAxis = "x";
    this.clipFlip = false;
    this.clipT = 0.5;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._hovered = null; // { type, mesh, instanceId, prevMat|prevColor }

    window.addEventListener("resize", () => this._resize());
    this.renderer.domElement.addEventListener("pointermove", (e) => this._onMove(e));
    this.renderer.domElement.addEventListener("pointerleave", () => this._clearHover());

    this._animate = this._animate.bind(this);
    this._animate();
  }

  // ---- build ---------------------------------------------------------------
  setMeta(manifest) {
    this.manifest = manifest;
    const [cx, cy] = manifest.center;
    this.center = { cx, cy };
    this.root.position.set(-cx, -cy, 0);
    const [sx, sy] = manifest.size_um;
    this.dieSize = Math.max(sx, sy);

    // z range across all layers (true um) for clip mapping + camera framing
    let zmin = Infinity, zmax = -Infinity;
    for (const L of manifest.layers) {
      zmin = Math.min(zmin, L.z0);
      zmax = Math.max(zmax, L.z0 + L.thickness);
    }
    this.zRange = { min: zmin, max: zmax };
    this.setExaggeration(manifest.z_exaggeration_default || 40);

    // faint die outline at substrate level
    const [x0, y0, x1, y1] = manifest.bbox;
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x0, y0, 0), new THREE.Vector3(x1, y0, 0),
      new THREE.Vector3(x1, y1, 0), new THREE.Vector3(x0, y1, 0),
      new THREE.Vector3(x0, y0, 0),
    ]);
    const outline = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x30363d }));
    this.zGroup.add(outline);
  }

  async buildLayer(def, onProgress) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(def.color),
      metalness: def.category === "metal" ? 0.55 : 0.2,
      roughness: def.category === "metal" ? 0.45 : 0.7,
      transparent: true,
      opacity: this.baseOpacity,
      side: THREE.DoubleSide,
      clippingPlanes: [],
    });
    const group = new THREE.Group();
    group.visible = def.visible !== false;
    const layerIndex = this.layers.length;
    const rec = { def, group, material: mat, baseColor: new THREE.Color(def.color),
                  kind: def.kind, instMesh: null };

    if (def.kind === "via") {
      const { count, xy } = await loadViaBin(def.file);
      const s = def.via_size || 0.2;
      const geo = new THREE.BoxGeometry(s, s, def.thickness);
      const inst = new THREE.InstancedMesh(geo, mat, count);
      inst.userData = { layerIndex, kind: "via" };
      const m = new THREE.Matrix4();
      const zc = def.z0 + def.thickness / 2;
      for (let i = 0; i < count; i++) {
        m.makeTranslation(xy[i * 2], xy[i * 2 + 1], zc);
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, rec.baseColor); // enables per-instance highlight
      }
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
      rec.instMesh = inst;
      // Vias are rendered but kept OUT of the raycast set: there are ~2M of
      // them and they're sub-0.3µm, so per-frame instance picking would stall.
    } else {
      const polys = await loadPolyBin(def.file);
      for (let pi = 0; pi < polys.length; pi++) {
        const pts = polys[pi];
        if (pts.length < 6) continue; // need >=3 points
        const shape = new THREE.Shape();
        shape.moveTo(pts[0], pts[1]);
        for (let k = 1; k < pts.length / 2; k++) shape.lineTo(pts[k * 2], pts[k * 2 + 1]);
        const geo = new THREE.ExtrudeGeometry(shape, {
          depth: def.thickness, bevelEnabled: false, curveSegments: 1,
        });
        geo.translate(0, 0, def.z0);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { layerIndex, kind: "poly", polyIndex: pi };
        group.add(mesh);
        this.pickables.push(mesh);
        if (onProgress && (pi & 511) === 0) onProgress(pi / polys.length);
      }
    }

    this.zGroup.add(group);
    this.layers.push(rec);
    this._applyClipToMaterial(mat);
    return rec;
  }

  // ---- view controls -------------------------------------------------------
  setExaggeration(v) {
    this.exag = v;
    this.zGroup.scale.z = v;
    this._updateClip();
  }

  setOpacity(v) {
    this.baseOpacity = v;
    for (const L of this.layers) {
      L.material.opacity = v;
      L.material.transparent = v < 0.999;
      L.material.needsUpdate = true;
    }
  }

  setLayerVisible(i, vis) { this.layers[i].group.visible = vis; }

  setLayerColor(i, hex) {
    const L = this.layers[i];
    L.baseColor.set(hex);
    L.material.color.set(hex);
    if (L.instMesh) {
      for (let k = 0; k < L.instMesh.count; k++) L.instMesh.setColorAt(k, L.baseColor);
      L.instMesh.instanceColor.needsUpdate = true;
    }
  }

  view(kind) {
    const S = this.dieSize;
    const zMid = ((this.zRange.min + this.zRange.max) / 2) * this.exag;
    this.controls.target.set(0, 0, zMid);
    if (kind === "top") {
      this.camera.up.set(0, 1, 0);
      this.camera.position.set(0, 0, S * 1.6);
    } else if (kind === "front") {
      this.camera.up.set(0, 0, 1);
      this.camera.position.set(0, -S * 1.4, zMid);
    } else { // iso / reset
      this.camera.up.set(0, 0, 1);
      this.camera.position.set(S * 0.85, -S * 0.95, S * 0.75 + zMid);
    }
    this.controls.update();
  }

  // ---- cross-section -------------------------------------------------------
  setClip({ enabled, axis, t, flip }) {
    if (enabled !== undefined) this.clipEnabled = enabled;
    if (axis !== undefined) this.clipAxis = axis;
    if (t !== undefined) this.clipT = t;
    if (flip !== undefined) this.clipFlip = flip;
    this._updateClip();
    for (const L of this.layers) this._applyClipToMaterial(L.material);
  }

  _updateClip() {
    let nx = 0, ny = 0, nz = 0, lo, hi;
    if (this.clipAxis === "x") { nx = -1; lo = -this.manifest.size_um[0] / 2; hi = -lo; }
    else if (this.clipAxis === "y") { ny = -1; lo = -this.manifest.size_um[1] / 2; hi = -lo; }
    else { nz = -1; lo = this.zRange.min * this.exag; hi = this.zRange.max * this.exag; }
    const pos = lo + (hi - lo) * this.clipT;
    let n = new THREE.Vector3(nx, ny, nz);
    let constant = pos; // keep side where -axis*p + pos >= 0  => p <= pos
    if (this.clipFlip) { n.negate(); constant = -pos; }
    this.clipPlane.set(n, constant);
  }

  _applyClipToMaterial(mat) {
    mat.clippingPlanes = this.clipEnabled ? [this.clipPlane] : [];
    mat.needsUpdate = true;
  }

  // ---- hover picking -------------------------------------------------------
  _onMove(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    this.pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    this._mouse = { x: e.clientX, y: e.clientY };
    this._needPick = true;
  }

  _pick() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    return hits.length ? hits[0] : null;
  }

  _clearHover() {
    if (!this._hovered) return;
    const h = this._hovered;
    if (h.type === "poly") h.mesh.material = h.prevMat;
    else if (h.type === "via") {
      h.mesh.setColorAt(h.instanceId, this.layers[h.mesh.userData.layerIndex].baseColor);
      h.mesh.instanceColor.needsUpdate = true;
    }
    this._hovered = null;
    if (this.onHover) this.onHover(null);
  }

  _processHover() {
    const hit = this._pick();
    if (!hit) { this._clearHover(); return; }
    const obj = hit.object;
    const ud = obj.userData;
    const same = this._hovered &&
      ((ud.kind === "poly" && this._hovered.mesh === obj) ||
       (ud.kind === "via" && this._hovered.mesh === obj && this._hovered.instanceId === hit.instanceId));
    if (same) { this._emitHover(ud.layerIndex, hit.point); return; }
    this._clearHover();

    if (ud.kind === "poly") {
      if (!this._hl) this._hl = new THREE.MeshStandardMaterial({
        color: HIGHLIGHT, emissive: 0x6b5300, metalness: 0.3, roughness: 0.4,
        transparent: false, side: THREE.DoubleSide,
      });
      this._hl.clippingPlanes = this.clipEnabled ? [this.clipPlane] : [];
      this._hovered = { type: "poly", mesh: obj, prevMat: obj.material };
      obj.material = this._hl;
    } else {
      obj.setColorAt(hit.instanceId, HIGHLIGHT);
      obj.instanceColor.needsUpdate = true;
      this._hovered = { type: "via", mesh: obj, instanceId: hit.instanceId };
    }
    this._emitHover(ud.layerIndex, hit.point);
  }

  _emitHover(layerIndex, worldPoint) {
    if (!this.onHover) return;
    const def = this.layers[layerIndex].def;
    // convert world XY back to GDS micrometres (undo the centring)
    const ux = worldPoint.x + this.center.cx;
    const uy = worldPoint.y + this.center.cy;
    this.onHover({
      layerIndex, def, umX: ux, umY: uy,
      screen: this._mouse,
    });
  }

  // ---- loop ----------------------------------------------------------------
  _resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _animate() {
    requestAnimationFrame(this._animate);
    this.controls.update();
    // Only re-pick when the pointer actually moved (keeps idle/orbit frames cheap).
    if (this._needPick) { this._processHover(); this._needPick = false; }
    this.renderer.render(this.scene, this.camera);
  }
}
