// The 3D renderer: draws the same scene as renderer.ts (tiles, entities, labels, the player and fog),
// but with three.js (WebGL) and a camera the user can turn, tilt, slide and zoom.
//
// Key ideas, in plain words:
//  - WORLD AXES: tile (x, y) has its centre at world (x + 0.5, 0, y + 0.5). The floor is the flat
//    plane y = 0 and +y points up, so grid x runs along world x and grid y along world z.
//  - INSTANCING: a big map has hundreds of thousands of tiles. Instead of one 3D object per tile we
//    keep ONE shape per tile kind (a flat square for floors, a cube for walls, ...) and tell the GPU
//    "draw this shape again at each of these positions" (an InstancedMesh). That is one draw call per
//    kind, however many tiles there are.
//  - LAZY BUILDING: setScene, setFog and setTheme only remember what changed (flags). Meshes,
//    sprites and labels are (re)built inside frame(), so feeding this renderer while the 3D view is
//    hidden costs next to nothing.
//  - ORBIT CAMERA: three's OrbitControls turn mouse and touch drags into camera moves around a focus
//    point on the floor (the "target"). Left-drag orbits, right-drag (or Shift+left-drag) slides the
//    target, the wheel or a pinch zooms.
//  - BILLBOARDS: entities and the player are Sprites, flat pictures that always face the camera,
//    painted once with the same glyph functions the 2D view uses.
//  - LABELS: room names are ordinary HTML elements laid over the canvas, so the text is as sharp as
//    the rest of the page. After each drawn frame we work out where each label's spot is on screen.
//  - DIRTY FLAG: like the 2D renderer, frame() does nothing unless something changed. The orbit
//    controls set the flag whenever they move the camera.

import {
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  InstancedMesh,
  MOUSE,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Sphere,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { drawPlayer, GLYPHS } from "./glyphs";
import { THEMES, type Theme } from "./palette";
import type { TileGrid } from "./raster";
import type { Entity, Label } from "./renderer";
import {
  FOV_DEG,
  LABEL_MIN_PX_PER_TILE,
  floorTile,
  overheadDistance,
  pxPerTile,
  tileInstances,
} from "./scene3d";

/** Closest and farthest the camera may be from its target, in tiles. */
const MIN_DISTANCE = 3;
const MAX_DISTANCE = 4000;
/** The camera never tilts lower than 80 degrees from straight down, so it stays above the floor. */
const MAX_POLAR = (80 * Math.PI) / 180;
/** How far (in tiles) the target may wander outside the map before the controls stop it. */
const TARGET_MARGIN = 16;

const WALL_HEIGHT = 1;
const SHELF_HEIGHT = 0.5;
/** The door colour covers the middle of the tile, leaving a wall-coloured rim (3 px of 16 in 2D). */
const DOOR_INNER = 10 / 16;

/** Sprite sizes in tiles. The player is a little larger so it stands out. */
const ENTITY_SIZE = 0.9;
const PLAYER_SIZE = 1.15;
/** Side of the little canvas each glyph is painted on before it becomes a texture. */
const GLYPH_PX = 64;

/** Labels sit at half wall height above their spot, and are about this many px tall (as in 2D). */
const LABEL_HEIGHT = 0.5;
const LABEL_BOX_PX = 18;

// Light. three divides diffuse light by pi, so a total intensity of pi means "the material's own
// colour". A floor (facing straight up) gets AMBIENT + SUN * cos(sun angle) = pi, so floors look
// exactly like the 2D theme colours, while wall sides get less light and read as shaded. The sun
// shines from the north-west (screen top-left in the starting view), so the wall faces the starting
// camera sees when it tilts are the darker ones and the height reads clearly.
const SUN_DIR = new Vector3(-0.5, 1, -0.3).normalize();
const AMBIENT = 0.5 * Math.PI;
const SUN = (0.5 / SUN_DIR.y) * Math.PI;

export class Renderer3D {
  /** Called after every camera move (user drag, zoom, reset, following the player). Set by app.ts. */
  onCameraChange: (() => void) | null = null;

  private gl: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV_DEG, 1, 0.05, 10000);
  private controls: OrbitControls;
  private observer: ResizeObserver;

  // What to draw (set by the scene API, turned into 3D objects lazily in frame()).
  private grid: TileGrid = { w: 0, h: 0, cells: new Uint8Array(0), roomAt: new Int32Array(0) };
  private entities: Entity[] = [];
  private labels: Label[] = [];
  private player: { x: number; y: number } | null = null;
  private fog: Uint8Array | null = null;
  private theme: Theme = THEMES.default;

  // Flags: what must be rebuilt before the next drawn frame.
  private dirty = true;
  private sizeDirty = true;
  private tilesDirty = true;
  private spritesDirty = true;
  private labelsDirty = true;
  private themeDirty = true;
  private destroyed = false;
  private dpr = 1;

  // Shapes shared by every instance of a tile kind. Each is placed so that y = 0 is the floor.
  private planeGeo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2); // flat square, facing up
  private wallGeo = new BoxGeometry(1, WALL_HEIGHT, 1).translate(0, WALL_HEIGHT / 2, 0);
  private shelfGeo = new BoxGeometry(1, SHELF_HEIGHT, 1).translate(0, SHELF_HEIGHT / 2, 0);
  private doorGeo = new PlaneGeometry(DOOR_INNER, DOOR_INNER).rotateX(-Math.PI / 2);

  // One material per colour; setTheme only recolours them. Lambert = matte, lit by the lights below.
  private floorMat = new MeshLambertMaterial();
  private corridorMat = new MeshLambertMaterial();
  private wallMat = new MeshLambertMaterial(); // walls and the rim around doors
  private shelfMat = new MeshLambertMaterial();
  // The door colour lies in the same plane as its wall-coloured rim. polygonOffset nudges it towards
  // the camera in the depth test so it always wins, at any distance, without flickering.
  private doorMat = new MeshLambertMaterial({
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });

  private ambient = new AmbientLight(0xffffff, AMBIENT);
  private sun = new DirectionalLight(0xffffff, SUN);

  private tileGroup = new Group();
  private tileMeshes: InstancedMesh[] = [];
  private spriteGroup = new Group();
  private playerSprite: Sprite;
  /** One sprite material (and its texture) per glyph, keyed "kind:tier" or "player". */
  private glyphMats = new Map<string, SpriteMaterial>();
  private labelEls: HTMLDivElement[] = [];

  // Scratch objects reused every frame, so drawing allocates nothing.
  private tmp = new Vector3();
  private ndc = new Vector2();
  private raycaster = new Raycaster();

  constructor(
    private canvas: HTMLCanvasElement,
    private labelLayer: HTMLElement,
  ) {
    this.gl = new WebGLRenderer({ canvas, antialias: true });

    this.sun.position.copy(SUN_DIR); // a directional light shines from its position towards (0, 0, 0)
    this.scene.add(this.ambient, this.sun, this.tileGroup, this.spriteGroup);
    this.playerSprite = new Sprite(this.playerMaterial());
    this.playerSprite.scale.set(PLAYER_SIZE, PLAYER_SIZE, 1);
    this.playerSprite.visible = false; // until setPlayer
    this.scene.add(this.playerSprite);

    // Start straight overhead. The tiny z offset puts the camera a hair south of its target, so
    // "up" on screen is north (grid y decreasing), as in the 2D view.
    this.camera.position.set(0, overheadDistance(45), 0.001);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false; // no gliding after a drag: the camera stops when you stop
    this.controls.screenSpacePanning = false; // slide across the floor, not up and down the screen
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = MAX_POLAR;
    this.controls.minDistance = MIN_DISTANCE;
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.controls.addEventListener("change", this.onControlsChange);
    this.controls.update();

    this.labelLayer.style.setProperty("--label-3d-fg", this.theme.text);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    // The canvas size is read here but applied in frame(): resizing a WebGL canvas clears it, so it is
    // done just before drawing again.
    this.observer = new ResizeObserver(() => {
      this.sizeDirty = true;
      this.dirty = true;
    });
    this.observer.observe(canvas);
  }

  setScene(grid: TileGrid, entities: Entity[], labels: Label[]): void {
    this.grid = grid;
    this.entities = entities;
    this.labels = labels;
    // Keep the target near the map: it may slide at most TARGET_MARGIN tiles past the corners.
    this.controls.cursor.set(grid.w / 2, 0, grid.h / 2);
    this.controls.maxTargetRadius = Math.hypot(grid.w, grid.h) / 2 + TARGET_MARGIN;
    this.tilesDirty = true;
    this.spritesDirty = true;
    this.labelsDirty = true;
    this.dirty = true;
  }

  /** Swaps the entities and labels without touching the tiles (used when fog hides or reveals rooms). */
  setOverlays(entities: Entity[], labels: Label[]): void {
    this.entities = entities;
    this.labels = labels;
    this.spritesDirty = true;
    this.labelsDirty = true;
    this.dirty = true;
  }

  /** Moves the player. The camera target follows it, keeping the camera's angle and distance. */
  setPlayer(x: number, y: number): void {
    this.player = { x, y };
    this.moveTarget(x + 0.5, y + 0.5);
    this.dirty = true;
  }

  /** One byte per grid cell; 0 = hidden (fogged), and hidden tiles are not drawn. `null` turns fog off. */
  setFog(mask: Uint8Array | null): void {
    this.fog = mask;
    this.tilesDirty = true;
    this.dirty = true;
  }

  setTheme(t: Theme): void {
    this.theme = t;
    // The label colour is plain CSS, so it is set now (cheap), even while the 3D view is hidden.
    this.labelLayer.style.setProperty("--label-3d-fg", t.text);
    this.themeDirty = true;
    this.dirty = true;
  }

  /** Call after changing anything the renderer cannot see. */
  invalidate(): void {
    this.dirty = true;
  }

  /** The camera target in 2D world coordinates (tile (x, y) spans x..x+1), e.g. for the minimap box. */
  get focus(): { x: number; y: number } {
    return { x: this.controls.target.x, y: this.controls.target.z };
  }

  /** Slides the camera so its target is the centre of tile (x, y), keeping angle and distance. */
  focusOn(x: number, y: number): void {
    this.moveTarget(x + 0.5, y + 0.5);
  }

  /** Looks straight down at the target from the height that shows `tilesTall` tiles top to bottom. */
  resetCamera(tilesTall: number): void {
    const rows = Number.isFinite(tilesTall) && tilesTall > 0 ? tilesTall : 45;
    const d = clamp(overheadDistance(rows), MIN_DISTANCE, MAX_DISTANCE);
    const t = this.controls.target;
    this.camera.position.set(t.x, t.y + d, t.z + 0.001); // north up, as in the constructor
    this.controls.update();
    this.dirty = true;
  }

  /** Zooms towards the target. factor > 1 moves closer, like the 2D +/- keys. */
  zoomBy(factor: number): void {
    if (!(factor > 0)) return;
    const t = this.controls.target;
    const offset = this.tmp.copy(this.camera.position).sub(t);
    offset.setLength(clamp(offset.length() / factor, MIN_DISTANCE, MAX_DISTANCE));
    this.camera.position.copy(t).add(offset);
    this.controls.update();
    this.dirty = true;
  }

  /**
   * The tile under a screen point (in client pixels), found by shooting a ray from the camera
   * through that point down to the floor plane. null when the ray misses the map.
   */
  pick(clientX: number, clientY: number): { x: number; y: number } | null {
    const r = this.canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    // The canvas may have been resized since the last frame; the ray must match what is on screen.
    const aspect = r.width / r.height;
    if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
    // Normalized device coordinates: -1..1 across the canvas, with +y pointing up.
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    return floorTile(origin, direction, this.grid.w, this.grid.h);
  }

  /** Draws one frame if anything changed. Meant to be called from a requestAnimationFrame loop. */
  frame(): void {
    if (this.destroyed) return;
    if ((window.devicePixelRatio || 1) !== this.dpr) this.sizeDirty = true; // e.g. moved to another monitor
    if (this.sizeDirty) this.applySize();
    if (!this.dirty) return;
    this.dirty = false;

    if (this.themeDirty) this.applyTheme();
    if (this.tilesDirty) this.buildTiles();
    if (this.spritesDirty) this.buildSprites();
    if (this.labelsDirty) this.buildLabels();

    if (this.player) {
      this.playerSprite.position.set(this.player.x + 0.5, PLAYER_SIZE / 2, this.player.y + 0.5);
      this.playerSprite.visible = true;
    }
    this.fitClipPlanes();
    this.gl.render(this.scene, this.camera);
    this.placeLabels(); // after render(), which brings the camera's matrices up to date
  }

  /** Frees everything this renderer made: GPU buffers, textures, the WebGL context and the labels. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.observer.disconnect();
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.controls.removeEventListener("change", this.onControlsChange);
    this.controls.dispose();

    this.disposeTiles();
    this.spriteGroup.clear();
    this.disposeGlyphs();
    for (const g of [this.planeGeo, this.wallGeo, this.shelfGeo, this.doorGeo]) g.dispose();
    for (const m of [this.floorMat, this.corridorMat, this.wallMat, this.shelfMat, this.doorMat])
      m.dispose();
    this.sun.dispose();
    this.ambient.dispose();
    this.scene.clear();

    for (const el of this.labelEls) el.remove();
    this.labelEls = [];

    this.gl.dispose();
    this.gl.forceContextLoss(); // browsers allow only a few live WebGL contexts; give this one back now
    this.onCameraChange = null;
  }

  // ---- camera ------------------------------------------------------------------------------------

  private onControlsChange = (): void => {
    this.dirty = true;
    this.onCameraChange?.();
  };

  private onContextRestored = (): void => {
    this.dirty = true;
  };

  /** Moves the orbit target to floor point (wx, wz) and carries the camera along by the same amount. */
  private moveTarget(wx: number, wz: number): void {
    const t = this.controls.target;
    this.camera.position.x += wx - t.x;
    this.camera.position.z += wz - t.z;
    t.set(wx, 0, wz);
    this.controls.update(); // fires "change" (redraw + onCameraChange) if anything actually moved
  }

  /**
   * Sets the near and far clipping planes from the camera distance. A depth buffer has limited
   * precision spread between the two, so keeping them tight avoids flickering surfaces far away,
   * while far still reaches the opposite corner of the map.
   */
  private fitClipPlanes(): void {
    const cam = this.camera;
    const d = cam.position.distanceTo(this.controls.target);
    const reach = Math.hypot(this.grid.w, this.grid.h) + 2 * TARGET_MARGIN + WALL_HEIGHT;
    const near = Math.max(0.05, d / 100);
    const far = d + reach + 10;
    if (near !== cam.near || far !== cam.far) {
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
  }

  /** Matches the drawing buffer to the canvas's CSS size times DPR. */
  private applySize(): void {
    this.sizeDirty = false;
    this.dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.gl.setPixelRatio(this.dpr);
    this.gl.setSize(w, h, false); // false: leave the canvas's CSS size to the stylesheet
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true; // resizing cleared the canvas
  }

  // ---- building the scene ------------------------------------------------------------------------

  private applyTheme(): void {
    this.themeDirty = false;
    const t = this.theme;
    this.gl.setClearColor(t.void);
    this.floorMat.color.set(t.floor);
    this.corridorMat.color.set(t.corridor);
    this.wallMat.color.set(t.wall);
    this.doorMat.color.set(t.door);
    // Shelves are wall-coloured with a touch of the accent, like the accent stripes on 2D shelves, so
    // they do not read as short walls.
    this.shelfMat.color.set(t.wall).lerp(new Color(t.accent), 0.3);
    // Glyph colours are baked into their textures: repaint them all.
    this.disposeGlyphs();
    this.spritesDirty = true;
  }

  /** One InstancedMesh per tile kind, built from the grid minus fogged cells. */
  private buildTiles(): void {
    this.tilesDirty = false;
    this.disposeTiles();
    const cells = tileInstances(this.grid, this.fog);
    this.addTiles(cells.floor, this.planeGeo, this.floorMat);
    this.addTiles(cells.corridor, this.planeGeo, this.corridorMat);
    this.addTiles(cells.wall, this.wallGeo, this.wallMat);
    this.addTiles(cells.door, this.planeGeo, this.wallMat); // the door's wall-coloured rim...
    this.addTiles(cells.door, this.doorGeo, this.doorMat); // ...and the door colour inside it
    this.addTiles(cells.shelf, this.shelfGeo, this.shelfMat);
  }

  /** Draws `geo` once at the centre of each listed cell (index y * w + x). */
  private addTiles(cells: Int32Array, geo: BufferGeometry, mat: Material): void {
    if (cells.length === 0) return;
    const { w, h } = this.grid;
    const mesh = new InstancedMesh(geo, mat, cells.length);
    // Each instance has a 4x4 matrix (16 numbers, column by column). three fills them with the
    // identity; we only write the move: elements 12 and 14 are the x and z offsets.
    const m = mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i] as number;
      m[i * 16 + 12] = (c % w) + 0.5;
      m[i * 16 + 14] = Math.floor(c / w) + 0.5;
    }
    mesh.instanceMatrix.needsUpdate = true;
    // Give three the bounds of the whole map so it does not measure every instance to find them.
    mesh.boundingSphere = new Sphere(new Vector3(w / 2, 0, h / 2), Math.hypot(w, h) / 2 + 1);
    mesh.matrixAutoUpdate = false; // tiles never move
    this.tileGroup.add(mesh);
    this.tileMeshes.push(mesh);
  }

  private disposeTiles(): void {
    for (const mesh of this.tileMeshes) {
      this.tileGroup.remove(mesh);
      mesh.dispose(); // frees the instance buffer; the shared shapes and materials stay
    }
    this.tileMeshes = [];
  }

  /** One sprite per entity, standing on the floor in the middle of its tile. */
  private buildSprites(): void {
    this.spritesDirty = false;
    this.spriteGroup.clear(); // sprites share one built-in quad, so there is nothing to free here
    const t = this.theme;
    for (const e of this.entities) {
      const mat = this.glyphMaterial(`${e.kind}:${e.tier ?? ""}`, (c) =>
        GLYPHS[e.kind](c, t, 0, 0, GLYPH_PX, e.tier),
      );
      const s = new Sprite(mat);
      s.scale.set(ENTITY_SIZE, ENTITY_SIZE, 1);
      s.position.set(e.x + 0.5, ENTITY_SIZE / 2, e.y + 0.5);
      s.matrixAutoUpdate = false;
      s.updateMatrix();
      this.spriteGroup.add(s);
    }
    this.playerSprite.material = this.playerMaterial();
  }

  private playerMaterial(): SpriteMaterial {
    return this.glyphMaterial("player", (c) => drawPlayer(c, this.theme, 0, 0, GLYPH_PX));
  }

  /** The shared material for one glyph, painting its texture the first time it is asked for. */
  private glyphMaterial(key: string, paint: (c: CanvasRenderingContext2D) => void): SpriteMaterial {
    const cached = this.glyphMats.get(key);
    if (cached) return cached;
    const canvas = document.createElement("canvas");
    canvas.width = GLYPH_PX;
    canvas.height = GLYPH_PX;
    const c = canvas.getContext("2d");
    if (!c) throw new Error("Canvas 2D is not available");
    paint(c);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace; // the canvas holds ordinary screen colours
    // Transparent around the glyph; depthWrite off so neighbouring sprites never cut holes in each
    // other, while walls (drawn first) still hide sprites behind them.
    const mat = new SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    this.glyphMats.set(key, mat);
    return mat;
  }

  private disposeGlyphs(): void {
    for (const mat of this.glyphMats.values()) {
      mat.map?.dispose();
      mat.dispose();
    }
    this.glyphMats.clear();
  }

  // ---- labels ------------------------------------------------------------------------------------

  /** Makes exactly one div.label-3d per label, reusing the ones already there. */
  private buildLabels(): void {
    this.labelsDirty = false;
    const els = this.labelEls;
    while (els.length > this.labels.length) els.pop()?.remove();
    while (els.length < this.labels.length) {
      const el = document.createElement("div");
      el.className = "label-3d";
      el.hidden = true; // placeLabels shows it once it knows where it goes
      // Placed with a transform from the layer's top-left corner (cheap to move every frame).
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.top = "0";
      this.labelLayer.append(el);
      els.push(el);
    }
    this.labels.forEach((l, i) => {
      const el = els[i];
      if (el && el.textContent !== l.text) el.textContent = l.text;
    });
  }

  /**
   * Moves each label over its spot (world (x, 0.5, y)), centred and just above it as in 2D. A label is
   * hidden when its spot is behind the camera, off the canvas, or so far away that a tile there is
   * smaller than LABEL_MIN_PX_PER_TILE (the same cut-off as the 2D view's zoom limit).
   */
  private placeLabels(): void {
    const els = this.labelEls;
    if (els.length === 0) return;
    // Read the layout first and write after, so the browser lays the page out only once.
    const cr = this.canvas.getBoundingClientRect();
    const lr = this.labelLayer.getBoundingClientRect();
    const ox = cr.left - lr.left;
    const oy = cr.top - lr.top;
    const cam = this.camera;
    const v = this.tmp;
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const l = this.labels[i];
      if (!el || !l) continue;
      v.set(l.x, LABEL_HEIGHT, l.y).applyMatrix4(cam.matrixWorldInverse); // camera space
      const depth = -v.z; // the camera looks down its own -z axis
      let show = depth > cam.near && pxPerTile(cr.height, depth) >= LABEL_MIN_PX_PER_TILE;
      let sx = 0;
      let sy = 0;
      if (show) {
        v.applyMatrix4(cam.projectionMatrix); // to -1..1 across the canvas
        sx = ((v.x + 1) / 2) * cr.width;
        sy = ((1 - v.y) / 2) * cr.height;
        show = sx >= 0 && sx <= cr.width && sy >= 0 && sy - LABEL_BOX_PX <= cr.height;
      }
      if (show) {
        // Whole pixels keep the text crisp; the second translate centres the label above its spot.
        el.style.transform = `translate(${Math.round(ox + sx)}px, ${Math.round(oy + sy)}px) translate(-50%, -100%)`;
      }
      if (el.hidden === show) el.hidden = !show;
    }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
