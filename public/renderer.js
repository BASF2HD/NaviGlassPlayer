/* =============================================================
   renderer.js — Three.js scene management for NaviGlassPlayer
   Integrates the validated Apple iTunes 10.7 Cover Flow engine
   (`coverflow-engine.js`) with Three.js / WebGL while preserving
   the complete NaviGlassPlayer app-facing API.
   ============================================================= */

import {
    COVERFLOW_CONSTANTS,
    CoverFlowEngine,
    computeCoverFlowLayout,
    getThreeCameraParams,
} from "./coverflow-engine.js";

const TEX_SIZE = 512;
const COVER_WIDTH_SYNC_ROT_EPS = 0.06;
const COVER_WIDTH_SYNC_X_EPS = 0.04;
const MIN_STACK_OPAQUE_ALPHA = COVERFLOW_CONSTANTS.SIDE_MAX_OPACITY / COVERFLOW_CONSTANTS.NUM_SIDE_COVERS;

let scene = null;
let camera = null;
let webglRenderer = null;
let frameId = 0;
let lastFrameTimeMs = 0;
let defaultTexture = null;
let sharedQuadGeometry = null;
let sharedReflectionGeometry = null;

let engine = null;
let currentLayout = null;
let defaultYOffsetWorld = 0.0;
let yOffsetDeltaWorld = 0.0;
let captionReserveHeightPx = null;

let slideCards = new Map();
let albumTextures = [];
let coverBounds = null;
let _container = null;
let _onSnap = null;
let resizeTimerId = 0;

const textureCache = new Map();
const coverMetricsCorners = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
];

/* =============================================================
   Public App-Facing API (Preserved for app.js)
   ============================================================= */

export function initScene(container) {
    if (webglRenderer) {
        _container = container;
        return;
    }

    _container = container;
    scene = new THREE.Scene();

    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    currentLayout = _computeLayoutForViewport(width, height);
    engine = new CoverFlowEngine(currentLayout, 0, 0);

    const cam = getThreeCameraParams(currentLayout);
    camera = new THREE.PerspectiveCamera(cam.fov, cam.aspect, cam.near, cam.far);
    _applyCamera(currentLayout);

    webglRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    webglRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    webglRenderer.outputEncoding = THREE.sRGBEncoding;
    webglRenderer.sortObjects = true;
    webglRenderer.domElement.style.cursor = "grab";
    webglRenderer.domElement.style.touchAction = "none";
    container.appendChild(webglRenderer.domElement);

    // Shared unit quads reused across every cover and reflection (zero per-slide geometry allocations)
    sharedQuadGeometry = new THREE.PlaneGeometry(1, 1);
    sharedReflectionGeometry = _createSharedReflectionGeometry();
    defaultTexture = _createFallbackTexture();

    const scheduleResize = () => {
        if (resizeTimerId) {
            window.clearTimeout(resizeTimerId);
        }
        resizeTimerId = window.setTimeout(() => {
            resizeTimerId = 0;
            _handleResize(container);
        }, 80);
    };
    window.addEventListener("resize", scheduleResize);
    window.addEventListener("orientationchange", scheduleResize);
    document.addEventListener("fullscreenchange", scheduleResize);
    document.addEventListener("webkitfullscreenchange", scheduleResize);

    _handleResize(container);
}

export function setAlbumData(textures) {
    const previousLength = albumTextures.length;
    albumTextures = Array.isArray(textures) ? textures : [];

    if (!webglRenderer || !engine) {
        return;
    }

    if (!albumTextures.length) {
        _stopLoop();
        _destroySlides();
        engine.setAlbumCount(0);
        coverBounds = null;
        _renderScene();
        return;
    }

    if (previousLength !== albumTextures.length) {
        const anchorIndex =
            engine.selectedIndex >= 0
                ? _clamp(engine.selectedIndex, 0, Math.max(0, albumTextures.length - 1))
                : 0;
        _stopLoop();
        engine.setAlbumCount(albumTextures.length, anchorIndex);
        _syncSlidesFromEngine({ pruneAllOutside: true });
        for (const [index, slide] of slideCards.entries()) {
            slide.applyTexture(albumTextures[index] || defaultTexture);
        }
        _renderScene();
        _updateCoverBounds();
        if (_onSnap) {
            _onSnap(engine.selectedIndex);
        }
        return;
    }

    for (const [index, slide] of slideCards.entries()) {
        slide.applyTexture(albumTextures[index] || defaultTexture);
    }
    _renderScene();
}

export function setTextureAtIndex(index, texture) {
    if (index < 0 || index >= albumTextures.length) {
        return;
    }
    const nextTexture = texture || defaultTexture;
    albumTextures[index] = nextTexture;
    const slide = slideCards.get(index);
    if (slide) {
        slide.applyTexture(nextTexture);
        if (!engine?.animating) {
            _renderScene();
        }
    }
}

export function navigateTo(index) {
    if (!albumTextures.length || !engine) {
        return;
    }
    const prevSelected = engine.selectedIndex;
    const clamped = engine.setTarget(index);
    if (clamped < 0) {
        return;
    }

    if (!engine.animating) {
        _syncSlidesFromEngine({ pruneAllOutside: true });
        _renderScene();
        _updateCoverBounds();
        if (prevSelected !== clamped && _onSnap) {
            _onSnap(clamped);
        }
        return;
    }

    _syncSlidesFromEngine({ pruneAllOutside: false });
    _startLoop();
}

export function jumpTo(index) {
    if (!albumTextures.length || !engine) {
        return;
    }
    _stopLoop();
    const clamped = engine.jumpTo(index);
    _syncSlidesFromEngine({ pruneAllOutside: true });
    _renderScene();
    _updateCoverBounds();
    if (_onSnap && clamped >= 0) {
        _onSnap(clamped);
    }
}

export function renderOnce() {
    if (!webglRenderer || !scene || !camera) {
        return;
    }
    if (engine && albumTextures.length) {
        _syncSlidesFromEngine({ pruneAllOutside: !engine.animating });
    }
    _renderScene();
    _updateCoverBounds();
}

export function onSnap(fn) {
    _onSnap = fn;
}

export function getTargetIndex() {
    return engine && engine.selectedIndex >= 0 ? engine.selectedIndex : 0;
}

export function getScrollOffset() {
    return engine && engine.selectedIndex >= 0 ? engine.selectedIndex : 0;
}

export function getSideCount() {
    return currentLayout ? currentLayout.numSide : COVERFLOW_CONSTANTS.NUM_SIDE_COVERS;
}

export function getCenterCoverMetrics() {
    if (!currentLayout) {
        return { width: 0, height: 0, offsetY: 0, defaultOffsetY: 0 };
    }
    return {
        width: currentLayout.planeW,
        height: currentLayout.planeH,
        offsetY: currentLayout.centerYWorld + yOffsetDeltaWorld,
        defaultOffsetY: currentLayout.centerYWorld + defaultYOffsetWorld,
    };
}

export function setCaptionReserveHeight(reservePx) {
    const normalized = Number.isFinite(reservePx) && reservePx >= 0 ? Math.round(reservePx) : null;
    if (captionReserveHeightPx === normalized && currentLayout?.fullscreen === _isFullscreenPlayerActive()) {
        return false;
    }
    captionReserveHeightPx = normalized;
    if (!_container || !camera || !webglRenderer || !engine) {
        return true;
    }

    const width = _container.clientWidth || 1;
    const height = _container.clientHeight || 1;
    currentLayout = _computeLayoutForViewport(width, height);
    yOffsetDeltaWorld = defaultYOffsetWorld;
    _applyCamera(currentLayout);

    engine.setLayout(currentLayout, { immediate: !engine.animating });
    if (albumTextures.length && engine.selectedIndex >= 0) {
        _syncSlidesFromEngine({ pruneAllOutside: !engine.animating });
    }
    _renderScene();
    _updateCoverBounds();
    return true;
}

export function setNaviGlassPlayerOffsetY(nextOffsetY) {
    if (!Number.isFinite(nextOffsetY) || !currentLayout) {
        return false;
    }
    const defaultY = currentLayout.centerYWorld + defaultYOffsetWorld;
    // Allow app.js layout positioning to keep playback strip / album info clear without distorting perspective
    const clampedOffsetY = _clamp(nextOffsetY, defaultY - 0.35, defaultY + 0.45);
    const nextDelta = clampedOffsetY - currentLayout.centerYWorld;
    if (Math.abs(nextDelta - yOffsetDeltaWorld) < 1e-4) {
        return false;
    }

    yOffsetDeltaWorld = nextDelta;
    if (engine && albumTextures.length) {
        _syncSlidesFromEngine({ pruneAllOutside: !engine.animating });
    }
    _renderScene();
    _updateCoverBounds();
    return true;
}

export function worldToScreenY(worldY) {
    if (!camera || !webglRenderer || !currentLayout) return null;
    const vec = new THREE.Vector3(currentLayout.cameraEyeX, worldY, -currentLayout.centerZWorld);
    vec.project(camera);
    return (-vec.y * 0.5 + 0.5) * webglRenderer.domElement.clientHeight;
}

export function worldToScreenX(worldX) {
    if (!camera || !webglRenderer || !currentLayout) return null;
    const vec = new THREE.Vector3(worldX, currentLayout.centerYWorld + yOffsetDeltaWorld, -currentLayout.centerZWorld);
    vec.project(camera);
    return (vec.x * 0.5 + 0.5) * webglRenderer.domElement.clientWidth;
}

export function getActiveCoverBounds() {
    return coverBounds ? { ...coverBounds } : null;
}

export function loadTexture(url) {
    if (!url) return Promise.resolve(defaultTexture);
    if (textureCache.has(url)) return Promise.resolve(textureCache.get(url));

    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";

        img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = TEX_SIZE;
            canvas.height = TEX_SIZE;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);

            const tex = new THREE.CanvasTexture(canvas);
            tex.generateMipmaps = false;
            tex.minFilter = THREE.LinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.encoding = THREE.sRGBEncoding;

            textureCache.set(url, tex);
            resolve(tex);
        };

        img.onerror = () => resolve(defaultTexture);
        img.src = url;
    });
}

export function textureFromCanvas(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.encoding = THREE.sRGBEncoding;
    return tex;
}

export function getDefaultTexture() {
    return defaultTexture;
}

/**
 * Diagnostic snapshot for automated browser validation tests (read-only).
 */
export function getCoverFlowDebugState() {
    return {
        animating: Boolean(engine?.animating),
        idleLoopStopped: frameId === 0,
        selectedIndex: engine ? engine.selectedIndex : -1,
        albumCount: albumTextures.length,
        activeSlideMeshCount: slideCards.size,
        layout: currentLayout ? { ...currentLayout } : null,
        yOffsetDeltaWorld,
        camera: camera
            ? {
                  fov: camera.fov,
                  aspect: camera.aspect,
                  near: camera.near,
                  far: camera.far,
                  position: [camera.position.x, camera.position.y, camera.position.z],
              }
            : null,
        renderInfo: webglRenderer?.info?.render ? { ...webglRenderer.info.render } : null,
        coverBounds: coverBounds ? { ...coverBounds } : null,
    };
}

/* =============================================================
   Internal Animation Loop (Idle Zero-Draw When Settled)
   ============================================================= */

function _startLoop() {
    if (frameId || !webglRenderer) {
        return;
    }
    lastFrameTimeMs = performance.now();
    frameId = window.requestAnimationFrame(_tick);
}

function _stopLoop() {
    if (!frameId) {
        return;
    }
    window.cancelAnimationFrame(frameId);
    frameId = 0;
}

function _tick(nowMs) {
    frameId = 0;
    if (!webglRenderer || !engine) {
        return;
    }

    const dtSec = lastFrameTimeMs > 0 ? (nowMs - lastFrameTimeMs) / 1000.0 : COVERFLOW_CONSTANTS.ANIM_TIMER_INTERVAL_SEC;
    lastFrameTimeMs = nowMs;

    const stillMoving = engine.step(dtSec);
    _syncSlidesFromEngine({ pruneAllOutside: !stillMoving });
    _renderScene();
    _updateCoverBounds();

    if (stillMoving) {
        frameId = window.requestAnimationFrame(_tick);
    } else {
        // Animation settled: zero-draw idle state + notify app.js
        if (_onSnap && engine.selectedIndex >= 0) {
            _onSnap(engine.selectedIndex);
        }
    }
}

/* =============================================================
   Scene Synchronization (Exact Outside-In Painter's Order)
   ============================================================= */

function _syncSlidesFromEngine({ pruneAllOutside = false } = {}) {
    if (!scene || !engine || !currentLayout) {
        return;
    }

    const ordered = engine.getOrderedVisibleCovers(yOffsetDeltaWorld);
    const visibleSet = new Set();

    for (let drawIdx = 0; drawIdx < ordered.length; drawIdx += 1) {
        const { albumIndex, transform } = ordered[drawIdx];
        visibleSet.add(albumIndex);

        let slide = slideCards.get(albumIndex);
        if (!slide) {
            slide = new SlideCard(albumIndex, albumTextures[albumIndex] || defaultTexture);
            slideCards.set(albumIndex, slide);
            scene.add(slide);
        }

        slide.visible = true;
        slide.position.set(transform.x, transform.y, transform.z);
        slide.rotation.set(0, transform.rotY, 0);
        slide.updateLayoutAndAppearance(
            transform.planeW,
            transform.planeH,
            transform.alpha,
            drawIdx,
            transform.depthTestMode
        );
    }

    // Hide or dispose slides outside the visible / active engine set
    for (const [albumIndex, slide] of Array.from(slideCards.entries())) {
        if (!visibleSet.has(albumIndex)) {
            if (pruneAllOutside || !engine.covers.has(albumIndex) || albumIndex >= albumTextures.length) {
                slide.dispose();
                scene.remove(slide);
                slideCards.delete(albumIndex);
            } else {
                slide.visible = false;
            }
        }
    }
}

function _destroySlides() {
    for (const slide of slideCards.values()) {
        slide.dispose();
        scene.remove(slide);
    }
    slideCards.clear();
}

function _renderScene() {
    if (!scene || !camera || !webglRenderer) {
        return;
    }
    webglRenderer.render(scene, camera);
}

/* =============================================================
   Viewport Resize & Camera Helpers
   ============================================================= */

function _isFullscreenPlayerActive() {
    return Boolean(
        document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.body?.classList.contains("is-player-fullscreen")
    );
}

function _measureTopPlaybackClearancePx(safeH) {
    const stripEl = document.getElementById("playback-strip");
    const measuredH = stripEl ? Math.round(stripEl.getBoundingClientRect().height || stripEl.offsetHeight || 0) : 0;
    const stripH = measuredH > 0 ? measuredH : Math.round(_clamp(safeH * 0.048, 28, 38));
    // Top margin (~10px) + strip height (~34px) + clear gap below strip (~10px)
    return stripH + 20;
}

function _computeDefaultTopShiftWorld(layout, topClearancePx) {
    // Compute exact projected top Y of the center cover in pixels at yOffsetDeltaWorld = 0
    const f = 1.0 / Math.tan((COVERFLOW_CONSTANTS.FOV_Y_DEG * Math.PI) / 360.0);
    const topYWorld = layout.centerYWorld + layout.planeH * 0.5;
    const ndcTop = ((topYWorld - layout.cameraEyeY) * f) / layout.centerZWorld;
    const defaultTopPx = (1.0 - ndcTop) * 0.5 * layout.viewH;
    const neededDownPx = Math.max(0, topClearancePx - defaultTopPx);
    if (neededDownPx <= 0.5) {
        return 0.0;
    }
    // Screen pixels per world Y unit at centerZWorld: pxPerUnit = (H / 2) * (f / centerZWorld)
    const pxPerWorldY = (layout.viewH * 0.5 * f) / layout.centerZWorld;
    return -(neededDownPx / pxPerWorldY);
}

function _computeLayoutForViewport(width, height) {
    const safeW = Math.max(1, width || 1);
    const safeH = Math.max(1, height || 1);
    const fullscreen = _isFullscreenPlayerActive();

    // Measure actual overlaid controls chrome inside NaviGlassPlayer (matching iTunes 'cftx' chrome subtraction)
    let controlsOverlayH = 0;
    if (!fullscreen) {
        const controlsEl = document.getElementById("controls");
        if (controlsEl) {
            const rect = controlsEl.getBoundingClientRect();
            const containerBottom = _container?.getBoundingClientRect().bottom ?? safeH;
            if (rect.height > 0 && rect.top < containerBottom) {
                controlsOverlayH = Math.round(containerBottom - rect.top);
            }
        }
    }

    const topClearancePx = _measureTopPlaybackClearancePx(safeH);

    // On narrow portrait viewports (W < H), ensure the 1:1 square center cover fits cleanly within 88% of screen width
    const ratio = fullscreen ? 19.0 / 30.0 : 2.0 / 3.0;
    const f = 1.0 / Math.tan((COVERFLOW_CONSTANTS.FOV_Y_DEG * Math.PI) / 360.0);
    const centerZ = 1.0 + (COVERFLOW_CONSTANTS.CENTER_Z_UNITS * COVERFLOW_CONSTANTS.Z_RANGE) / COVERFLOW_CONSTANTS.Z_MAX;
    const projectedWidthPerAvailH = (ratio * f) / centerZ;

    // Reserve top playback strip + bottom controls/info chrome so center cover, reflection & info panel stay cleanly framed
    let availH;
    if (captionReserveHeightPx != null) {
        const desiredCoverPx = Math.max(96, safeH - topClearancePx - controlsOverlayH - captionReserveHeightPx);
        availH = Math.max(100, Math.floor(desiredCoverPx / projectedWidthPerAvailH));
    } else {
        const baseChrome = fullscreen
            ? Math.min(76, Math.round(safeH * 0.1)) + Math.round(topClearancePx * 0.5)
            : Math.max(COVERFLOW_CONSTANTS.WINDOWED_CHROME_RESERVE_PX, Math.round(safeH * 0.14)) +
              controlsOverlayH +
              Math.round(topClearancePx * 0.65);
        availH = Math.max(120, safeH - baseChrome);
    }

    const maxAvailHForWidth = Math.floor((safeW * 0.88) / projectedWidthPerAvailH);
    if (maxAvailHForWidth > 0 && availH > maxAvailHForWidth) {
        availH = Math.max(90, maxAvailHForWidth);
    }

    const layout = computeCoverFlowLayout(safeW, safeH, {
        availH,
        fullscreen,
        portrait: false,
        normalizePerspective: true,
    });
    defaultYOffsetWorld = _computeDefaultTopShiftWorld(layout, topClearancePx);
    return layout;
}

function _applyCamera(layout) {
    if (!camera || !layout) return;
    const cam = getThreeCameraParams(layout);
    camera.fov = cam.fov;
    camera.aspect = cam.aspect;
    camera.near = cam.near;
    camera.far = cam.far;
    camera.position.set(cam.position[0], cam.position[1], cam.position[2]);
    camera.up.set(cam.up[0], cam.up[1], cam.up[2]);
    camera.lookAt(cam.lookAt[0], cam.lookAt[1], cam.lookAt[2]);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
}

function _handleResize(container) {
    if (!camera || !webglRenderer || !engine) {
        return;
    }
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    webglRenderer.setSize(width, height);

    currentLayout = _computeLayoutForViewport(width, height);
    yOffsetDeltaWorld = defaultYOffsetWorld;
    _applyCamera(currentLayout);

    engine.setLayout(currentLayout, { immediate: !engine.animating });
    if (albumTextures.length && engine.selectedIndex >= 0) {
        _syncSlidesFromEngine({ pruneAllOutside: !engine.animating });
    }
    _renderScene();
    _updateCoverBounds();
}

/* =============================================================
   Active Center Cover Screen Bounds Measurement (for app.js)
   ============================================================= */

function _measureCenterCoverBounds() {
    if (!camera || !webglRenderer || !engine || engine.selectedIndex < 0 || !currentLayout) {
        return null;
    }

    const slide = slideCards.get(engine.selectedIndex);
    if (!slide?.topPlane || !slide.visible) {
        return null;
    }

    const centerState = engine.covers.get(engine.selectedIndex);
    if (
        centerState &&
        (Math.abs(slide.rotation.y) > COVER_WIDTH_SYNC_ROT_EPS ||
            Math.abs(slide.position.x - currentLayout.cameraEyeX) > COVER_WIDTH_SYNC_X_EPS)
    ) {
        return "unstable";
    }

    slide.updateMatrixWorld(true);
    const rect = webglRenderer.domElement.getBoundingClientRect();
    const viewW = rect.width || currentLayout.viewW;
    const viewH = rect.height || currentLayout.viewH;

    // Unit PlaneGeometry corners: (-0.5, -0.5) .. (+0.5, +0.5)
    const corners = [
        [-0.5, -0.5],
        [+0.5, -0.5],
        [+0.5, +0.5],
        [-0.5, +0.5],
    ];

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < 4; i += 1) {
        const pt = coverMetricsCorners[i];
        pt.set(corners[i][0], corners[i][1], 0);
        pt.applyMatrix4(slide.topPlane.matrixWorld);
        pt.project(camera);

        const vx = (pt.x * 0.5 + 0.5) * viewW;
        const vy = (-pt.y * 0.5 + 0.5) * viewH;
        minX = Math.min(minX, vx);
        maxX = Math.max(maxX, vx);
        minY = Math.min(minY, vy);
        maxY = Math.max(maxY, vy);
    }

    return {
        left: minX,
        right: maxX,
        top: minY,
        bottom: maxY,
        width: maxX - minX,
        height: maxY - minY,
        centerX: (minX + maxX) / 2,
        centerY: (minY + maxY) / 2,
    };
}

function _updateCoverBounds() {
    const measured = _measureCenterCoverBounds();
    if (measured === null) {
        coverBounds = null;
        return;
    }
    if (measured === "unstable") {
        return;
    }
    coverBounds = measured;
}

/* =============================================================
   Shared Procedural Textures (Fallback Cover & Exact Linear Reflection)
   ============================================================= */

function _createFallbackTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = TEX_SIZE;
    canvas.height = TEX_SIZE;
    const ctx = canvas.getContext("2d");

    const grad = ctx.createLinearGradient(0, 0, TEX_SIZE, TEX_SIZE);
    grad.addColorStop(0, "#2c2c3e");
    grad.addColorStop(1, "#18182a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, TEX_SIZE - 16, TEX_SIZE - 16);

    ctx.fillStyle = "#555568";
    ctx.font = "bold 144px serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("♫", TEX_SIZE / 2, TEX_SIZE / 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.encoding = THREE.sRGBEncoding;
    return tex;
}

/**
 * Convert D3D9 sRGB-space scalar brightness [0..1] into Three.js linear color space
 * so outputEncoding = THREE.sRGBEncoding renders the exact iTunes 10.7 brightness curve.
 */
function _srgbBrightnessToLinear(v) {
    const c = _clamp(v, 0.0, 1.0);
    return Math.pow(c, 2.2);
}

/**
 * Shared reflection unit quad with exact original Apple iTunes 10.7 linear Gouraud
 * vertex-color fade (0.40 at seam -> 0.05 at far bottom edge, zero gap, 100% height).
 * Uses opaque RGB darkening (matching iTunes.dll @ 0x105cde04..0x105cdfbb on dark
 * backgrounds) so overlapping side-cover reflections cleanly occlude one another
 * with zero semi-transparent ghosting.
 */
function _createSharedReflectionGeometry() {
    const geom = new THREE.PlaneGeometry(1, 1);
    const pos = geom.attributes.position;
    const seamLin = _srgbBrightnessToLinear(COVERFLOW_CONSTANTS.REFLECTION_SEAM_OPACITY); // 0.40 sRGB
    const farLin = _srgbBrightnessToLinear(COVERFLOW_CONSTANTS.REFLECTION_FAR_OPACITY);   // 0.05 sRGB
    const colors = new Float32Array(pos.count * 3);

    // Note: reflectionPlane has rotation.x = Math.PI, so local y < 0 (-0.5) maps to the
    // top seam touching the cover bottom, and local y > 0 (+0.5) maps to the far bottom edge.
    for (let i = 0; i < pos.count; i += 1) {
        const y = pos.getY(i);
        const c = y < 0 ? seamLin : farLin;
        colors[i * 3] = c;
        colors[i * 3 + 1] = c;
        colors[i * 3 + 2] = c;
    }
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geom;
}

function _clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

/* =============================================================
   SlideCard Mesh Pair (Cover Quad + Seamless Mirrored Reflection)
   Uses shared unit PlaneGeometry + unlit MeshBasicMaterial (2 tris/quad)
   ============================================================= */

class SlideCard extends THREE.Object3D {
    constructor(index, texture) {
        super();
        this.index = index;

        // Unlit textured quads matching iTunes D3DRS_LIGHTING=FALSE, D3DRS_CULLMODE=NONE,
        // with per-cover D3DRS_ZFUNC switched dynamically (LESS in center zone, ALWAYS on side stacks)
        this.topMaterial = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 1.0,
            depthTest: true,
            depthWrite: true,
            depthFunc: THREE.AlwaysDepth,
            side: THREE.DoubleSide,
        });

        this.reflectionMaterial = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            vertexColors: true,
            transparent: true,
            opacity: 1.0,
            depthTest: true,
            depthWrite: true,
            depthFunc: THREE.AlwaysDepth,
            side: THREE.DoubleSide,
        });

        this.topPlane = new THREE.Mesh(sharedQuadGeometry, this.topMaterial);
        this.topPlane.frustumCulled = false;
        this.add(this.topPlane);

        // Mirrored reflection seamlessly touching bottom edge (0 px gap, 100% cover height)
        this.reflectionPlane = new THREE.Mesh(sharedReflectionGeometry, this.reflectionMaterial);
        this.reflectionPlane.frustumCulled = false;
        this.reflectionPlane.rotation.x = Math.PI;
        this.add(this.reflectionPlane);

        this.applyTexture(texture || defaultTexture);
    }

    applyTexture(texture) {
        const nextTexture = texture || defaultTexture;
        this.topMaterial.map = nextTexture;
        this.reflectionMaterial.map = nextTexture;
        this.topMaterial.needsUpdate = true;
        this.reflectionMaterial.needsUpdate = true;
    }

    updateLayoutAndAppearance(planeW, planeH, alpha, drawIdx, depthTestMode = "ALWAYS") {
        this.topPlane.scale.set(planeW, planeH, 1);
        this.topPlane.position.set(0, 0, 0);

        // Exact 0 px gap mirrored below the cover bottom edge
        this.reflectionPlane.scale.set(planeW, planeH, 1);
        this.reflectionPlane.position.set(0, -planeH, 0);

        // Exact iTunes 10.7 interleaved per-cover draw order (cover then coplanar reflection,
        // matching live D3D9 Frame 329 calls 192501..193310) paired with hardware D3DRS_ZFUNC:
        //   - Side stacks: AlwaysDepth (outside-in painter's order + Z-buffer fill)
        //   - Center transition zone (x_l1 < x < x_r1): LessDepth (true 3D hardware occlusion)
        this.topPlane.renderOrder = drawIdx * 2;
        this.reflectionPlane.renderOrder = drawIdx * 2 + 1;

        // Keep visible side covers bright and evenly lit (matching macOS iTunes
        // fast-scroll captures) with a gentle fade only at the extreme left/right
        // edges (alpha < 0.30, slots ±6..±9) so fast scrolling never produces
        // opaque black-shaded slabs on the trailing side.
        const clampedAlpha = _clamp(alpha, 0.0, 1.0);
        const EDGE_FADE_START = 0.30;
        let srgbBrightness;
        let edgeFadeOpacity;
        if (clampedAlpha >= EDGE_FADE_START) {
            const t = (clampedAlpha - EDGE_FADE_START) / (1.0 - EDGE_FADE_START);
            srgbBrightness = 0.78 + 0.22 * t;
            edgeFadeOpacity = 1.0;
        } else {
            const t = clampedAlpha / EDGE_FADE_START;
            const smooth = t * t * (3.0 - 2.0 * t);
            srgbBrightness = 0.32 + 0.46 * smooth;
            edgeFadeOpacity = smooth;
        }
        const linearBrightness = _srgbBrightnessToLinear(srgbBrightness);
        const depthFunc = depthTestMode === "LESS" ? THREE.LessDepth : THREE.AlwaysDepth;
        const depthWrite = edgeFadeOpacity >= 0.999;

        this.topMaterial.color.setRGB(linearBrightness, linearBrightness, linearBrightness);
        this.topMaterial.opacity = edgeFadeOpacity;
        this.topMaterial.depthTest = true;
        this.topMaterial.depthWrite = depthWrite;
        this.topMaterial.depthFunc = depthFunc;

        this.reflectionMaterial.color.setRGB(linearBrightness, linearBrightness, linearBrightness);
        this.reflectionMaterial.opacity = edgeFadeOpacity;
        this.reflectionMaterial.depthTest = true;
        this.reflectionMaterial.depthWrite = depthWrite;
        this.reflectionMaterial.depthFunc = depthFunc;
    }

    dispose() {
        // Note: sharedQuadGeometry and sharedReflectionGeometry are module-shared and NOT disposed per slide
        this.topMaterial.dispose();
        this.reflectionMaterial.dispose();
    }
}
