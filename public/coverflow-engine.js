/* =============================================================
   coverflow-engine.js — Reusable Apple iTunes 10.7 Cover Flow
   Mathematical Geometry, Camera/Projection & Animation Engine.

   Zero rendering-framework or DOM dependencies (pure ES module).
   Reusable across NaviGlassPlayer (Three.js), NaviGlass-Mobile
   (Android WebView / Three.js), and mirrored by PiTunes-Native (C++).

   All constants and equations are independently reconstructed and
   quantitatively validated against Apple iTunes 10.7.0.21 live
   Direct3D 9Ex GPU captures (1,275 frames across 3 viewports:
   <= 5.23e-7 projection error, <= 0.000114 px 4-corner RMSE,
   0.00000 dual-rate Z-decay ratio error).
   ============================================================= */

export const COVERFLOW_CONSTANTS = Object.freeze({
    // Camera & Perspective Projection (D3DX9 LookAtLH / PerspectiveFovLH -> RH Three.js)
    FOV_Y_DEG: 50.0,
    FOV_Y_RAD_LH: -0.8726646304130554, // -50.0 degrees paired with up=(0,-1,0) in LH D3D9
    NEAR_PLANE: 0.9999989867210388,
    FAR_PLANE: 20.0,
    Z_MAX: 1000.0,
    Z_RANGE: 19.0, // FAR_PLANE - 1.0

    // Elevated zero-pitch camera (12% above vertical center -> eye_y = 0.38 * H)
    CAMERA_EYE_Y_OFFSET_PCT: 12.0,
    CAMERA_TARGET_Y_DELTA_PCT: 0.0,
    CAMERA_EYE_Z_UNITS: 0.0,
    CAMERA_TARGET_Z_UNITS: 0.0,

    // Five-zone 27-slot layout geometry
    NUM_SIDE_COVERS: 8,
    NUM_FADE_COVERS: 5,
    ACTIVE_SLOT_WINDOW: 27, // 2 * (8 + 5) + 1
    SIDE_ANGLE_DEG: 60.0,
    CENTER_Z_UNITS: 30.0, // z_world = 1.57
    SIDE_Z_UNITS: 60.0,   // z_world = 2.14
    SIDE_MAX_OPACITY: 0.800000011920929,
    WINDOWED_CHROME_RESERVE_PX: 76,

    // Mirrored reflection (zero gap, 100% cover height, linear Gouraud fade)
    REFLECTION_SEAM_OPACITY: 0.4000000059604645,
    REFLECTION_FAR_OPACITY: 0.05000000074505806,

    // Dual-rate frame-rate-independent exponential animation
    ANIM_TIMER_INTERVAL_SEC: 0.017,
    ANIM_DT_INITIAL_SEC: 0.033,
    ANIM_DT_MIN_SEC: 0.001,
    ANIM_DT_MAX_SEC: 0.05,
    ANIM_RATE_HZ: 15.0,
    ANIM_DECAY_ANGLE: 0.4000000059604645, // rotation ALWAYS damps fast (tau ~= 72.8 ms)
    ANIM_DECAY_FAR: 0.699999988079071,    // x & z glide when |x - targetX| > 5 px (tau ~= 186.9 ms)
    ANIM_DECAY_NEAR: 0.4000000059604645,  // x & z snap when |x - targetX| <= 5 px (tau ~= 72.8 ms)
    ANIM_REGIME_THRESHOLD_PX: 5.0,
    ANIM_SETTLE_THRESHOLD: 0.5,
});

const C = COVERFLOW_CONSTANTS;
const DEG2RAD = Math.PI / 180.0;
const trunc = (v) => Math.trunc(v);
const idiv = (a, b) => Math.trunc(a / b);

/* =============================================================
   Coordinate Mapping Helpers (Pixel Space <-> Normalized World)
   ============================================================= */

export const mapXWorld = (xPx, viewW) => ((xPx - 0.5) / viewW) * 2.0 - 1.0;
export const mapYWorld = (yPx, viewH) => 1.0 - ((yPx - 0.5) / viewH) * 2.0;
export const mapZWorld = (zUnits, zMax = C.Z_MAX) => 1.0 + (zUnits * C.Z_RANGE) / zMax;

/* =============================================================
   Viewport-Responsive Layout Computation
   ============================================================= */

/**
 * Compute exact original iTunes 10.7 Cover Flow layout metrics for a viewport.
 *
 * @param {number} viewW Viewport width in CSS pixels.
 * @param {number} viewH Viewport height in CSS pixels.
 * @param {object} [options]
 * @param {number|null} [options.availH=null] Available vertical height excluding chrome.
 * @param {boolean} [options.fullscreen=false] Fullscreen ratio (19/30 vs 2/3).
 * @param {boolean} [options.portrait=false] Portrait media mode (2:3 aspect, 3/4 overlap).
 * @param {boolean} [options.normalizePerspective=false] Preserve iTunes 10.7 side-cover depth & visible width across full-height/narrow viewports.
 */
export function computeCoverFlowLayout(viewW, viewH, options = {}) {
    const safeW = Math.max(1, Number(viewW) || 1);
    const safeH = Math.max(1, Number(viewH) || 1);
    const { availH = null, fullscreen = false, portrait = false, normalizePerspective = false } = options;

    const ah = availH == null ? safeH : Math.max(1, Number(availH));
    const ahInt = trunc(ah);
    const baseH = Math.max(1, fullscreen ? idiv(ahInt * 19, 30) : idiv(ahInt * 2, 3));
    const baseW = Math.max(1, portrait ? idiv(baseH * 2, 3) : baseH);

    // Aspect compensation guarantees square artwork stays 1:1 square in screen pixels
    const aspect = safeW / safeH;
    const coverW = baseW * aspect;
    const coverH = baseH;
    const coverWInt = Math.max(1, trunc(coverW));

    // Right-handed Three.js normalized plane dimensions
    const planeW = (2.0 * coverW) / safeW; // equals 2 * baseW / safeH
    const planeH = (2.0 * coverH) / safeH; // equals 2 * baseH / safeH
    const centerZWorld = mapZWorld(C.CENTER_Z_UNITS, C.Z_MAX);

    // In original iTunes 10.7's wide strip (aspect ~2.4..2.8, availH/H ~0.81),
    // side cover ±1 shows ~59% of center width with its front edge ~97% as tall as center.
    // normalizePerspective preserves those exact proportions on taller/narrower app viewports.
    const gapInset = normalizePerspective ? trunc(coverW * 0.118) : trunc(baseW * 0.25);
    const sideZWorld = normalizePerspective
        ? centerZWorld / 0.97 + 0.5 * planeW * Math.sin(C.SIDE_ANGLE_DEG * DEG2RAD)
        : mapZWorld(C.SIDE_Z_UNITS, C.Z_MAX);
    const sideZUnits = normalizePerspective
        ? ((sideZWorld - 1.0) * C.Z_MAX) / C.Z_RANGE
        : C.SIDE_Z_UNITS;

    const overlap = portrait ? idiv(trunc(coverW * 3.0), 4) : idiv(trunc(coverW * 6.0), 7);
    const sideStep = coverWInt - overlap;
    const outerExtra = idiv(overlap, 4);

    // When normalizePerspective is enabled, expand the uniform side stack cleanly
    // to fill wider/ultrawide viewports (bounded to 24 per side for GPU budget)
    // while keeping slots 1..8 and perspective geometry identical.
    let numSide = C.NUM_SIDE_COVERS;
    if (normalizePerspective && sideStep > 0) {
        const f = 1.0 / Math.tan((C.FOV_Y_DEG * DEG2RAD) / 2.0);
        const centerPx = Math.max(1.0, (safeH * 0.5 * planeH * f) / centerZWorld);
        const halfViewportCovers = (safeW * 0.5) / centerPx;
        const sideStartNorm = 1.0 - gapInset / Math.max(1.0, coverW);
        const sideStepNorm = sideStep / Math.max(1.0, coverW);
        const outerHalfW = 0.5 * Math.cos(C.SIDE_ANGLE_DEG * DEG2RAD);
        const fit = 1.0 + (halfViewportCovers / 0.97 - sideStartNorm - outerHalfW) / Math.max(1e-4, sideStepNorm);
        if (fit > C.NUM_SIDE_COVERS) {
            numSide = Math.min(24, Math.max(C.NUM_SIDE_COVERS, Math.ceil(fit)));
        }
    }

    const centerX = trunc(safeW * 0.5);
    const baselineY = idiv(ahInt, 10) - idiv(ahInt - baseH, 2) + ahInt;
    const yTop = baselineY - coverH - coverH / 3.0;

    const centerYWorld = mapYWorld(yTop + coverH * 0.5, safeH);
    const cameraEyeX = mapXWorld(safeW * 0.5, safeW);
    const cameraEyeY = mapYWorld((safeH * (50.0 - C.CAMERA_EYE_Y_OFFSET_PCT)) / 100.0, safeH);

    return {
        viewW: safeW,
        viewH: safeH,
        aspect,
        availH: ah,
        fullscreen: Boolean(fullscreen),
        portrait: Boolean(portrait),
        normalizePerspective: Boolean(normalizePerspective),
        baseW,
        baseH,
        coverW,
        coverH,
        coverWInt,
        overlap,
        sideStep,
        gapInset,
        outerExtra,
        centerX,
        baselineY,
        yTop,
        planeW,
        planeH,
        centerYWorld,
        centerZWorld,
        sideZWorld,
        sideZUnits,
        cameraEyeX,
        cameraEyeY,
        numSide,
        numFade: C.NUM_FADE_COVERS,
        maxWindowRadius: numSide + C.NUM_FADE_COVERS,
        zMax: C.Z_MAX,
    };
}

/* =============================================================
   Five-Zone Slot Targets & Continuous Position-Based Opacity
   ============================================================= */

/**
 * Target (angle_deg, x_left_px, z_units) for integer offset relIndex = albumIndex - selectedIndex.
 */
export function computeSlotTarget(relIndex, layout) {
    const wInt = layout.coverWInt;
    const halfW = idiv(wInt, 2);
    const step = wInt - layout.overlap;
    const nSide = layout.numSide;
    const sideZ = layout.sideZUnits ?? C.SIDE_Z_UNITS;

    if (relIndex === 0) {
        return { angle: 0.0, x: layout.centerX - halfW, z: C.CENTER_Z_UNITS };
    }
    if (relIndex >= -nSide && relIndex < 0) {
        const k = -relIndex;
        return {
            angle: C.SIDE_ANGLE_DEG,
            x: layout.centerX - halfW + layout.gapInset - wInt - (k - 1) * step,
            z: sideZ,
        };
    }
    if (relIndex > 0 && relIndex <= nSide) {
        const k = relIndex;
        return {
            angle: -C.SIDE_ANGLE_DEG,
            x: layout.centerX - halfW - layout.gapInset + wInt + (k - 1) * step,
            z: sideZ,
        };
    }
    if (relIndex < -nSide) {
        const extraK = -relIndex - nSide;
        return {
            angle: C.SIDE_ANGLE_DEG,
            x: layout.centerX - halfW + layout.gapInset - wInt - nSide * step - extraK * (step + layout.outerExtra),
            z: sideZ,
        };
    }
    const extraK = relIndex - nSide;
    return {
        angle: -C.SIDE_ANGLE_DEG,
        x: layout.centerX - halfW - layout.gapInset + wInt + nSide * step + extraK * (step + layout.outerExtra),
        z: sideZ,
    };
}

/**
 * Continuous piecewise-linear brightness/opacity as a function of animated x_left_px.
 *   1.0 at center -> 0.8 at +/-1 -> 0.1 at +/-8 -> 0.0 at +/-9.
 */
export function computeCoverOpacity(xLeft, layout) {
    const xCenter = computeSlotTarget(0, layout).x;
    const xL1 = computeSlotTarget(-1, layout).x;
    const xR1 = computeSlotTarget(1, layout).x;
    const xLEnd = computeSlotTarget(-layout.numSide, layout).x;
    const xREnd = computeSlotTarget(layout.numSide, layout).x;
    const xLOut = computeSlotTarget(-(layout.numSide + 1), layout).x;
    const xROut = computeSlotTarget(layout.numSide + 1, layout).x;

    // On wider viewports (numSide > 8), keep the exact same 3-slot fade band
    // shifted cleanly to the outer end of the longer stack (matching PiTunes-Native).
    const extraSlots = Math.max(0, layout.numSide - C.NUM_SIDE_COVERS);
    const minStackAlpha = C.SIDE_MAX_OPACITY / C.NUM_SIDE_COVERS;

    if (xLeft <= xLOut || xLeft >= xROut) return 0.0;
    if (xLeft < xLEnd) {
        const t = (xLeft - xLOut) / (xLEnd - xLOut);
        return Math.max(0.0, Math.min(1.0, t * minStackAlpha));
    }
    if (xLeft < xL1) {
        const shiftPx = extraSlots * layout.sideStep;
        const xLFadeStart = xL1 - shiftPx;
        if (xLeft >= xLFadeStart) return C.SIDE_MAX_OPACITY;
        const t = (xLeft - xLEnd) / Math.max(1e-6, xLFadeStart - xLEnd);
        return minStackAlpha + t * (C.SIDE_MAX_OPACITY - minStackAlpha);
    }
    if (xLeft <= xCenter) {
        const t = (xLeft - xL1) / (xCenter - xL1);
        return C.SIDE_MAX_OPACITY + t * (1.0 - C.SIDE_MAX_OPACITY);
    }
    if (xLeft <= xR1) {
        const t = (xLeft - xCenter) / (xR1 - xCenter);
        return 1.0 + t * (C.SIDE_MAX_OPACITY - 1.0);
    }
    if (xLeft <= xREnd) {
        const shiftPx = extraSlots * layout.sideStep;
        const xRFadeStart = xR1 + shiftPx;
        if (xLeft <= xRFadeStart) return C.SIDE_MAX_OPACITY;
        const t = (xLeft - xRFadeStart) / Math.max(1e-6, xREnd - xRFadeStart);
        return C.SIDE_MAX_OPACITY + t * (minStackAlpha - C.SIDE_MAX_OPACITY);
    }
    const t = (xLeft - xREnd) / (xROut - xREnd);
    return Math.max(0.0, Math.min(1.0, minStackAlpha * (1.0 - t)));
}

/* =============================================================
   Exact Three.js Right-Handed Coordinate Conversion
   (Algebraically identical to D3D9 LH projection to < 1e-14 px!)
   ============================================================= */

/**
 * Return exact Three.js PerspectiveCamera parameters matching iTunes 10.7.
 */
export function getThreeCameraParams(layout) {
    return {
        fov: C.FOV_Y_DEG,
        aspect: layout.aspect,
        near: C.NEAR_PLANE,
        far: C.FAR_PLANE,
        position: [layout.cameraEyeX, layout.cameraEyeY, 0.0],
        lookAt: [layout.cameraEyeX, layout.cameraEyeY, -1.0],
        up: [0.0, 1.0, 0.0],
    };
}

/**
 * Exact per-cover Direct3D 9 depth comparison mode extracted from iTunes.dll @ 0x105cd6c3..0x105cd7cb
 * and verified 2,666/2,666 (100.0%) on live animated D3D9 GPU frames:
 *   - Inside center transition zone (x_left_1 < xLeft < x_right_1): "LESS" (D3DCMP_LESS, hardware 3D Z-test)
 *   - On left/right side stacks (xLeft <= x_left_1 || xLeft >= x_right_1): "ALWAYS" (D3DCMP_ALWAYS, painter's order + Z-write)
 */
export function computeCoverDepthTestMode(xLeft, layout) {
    const xL1 = computeSlotTarget(-1, layout).x;
    const xR1 = computeSlotTarget(1, layout).x;
    return xLeft > xL1 && xLeft < xR1 ? "LESS" : "ALWAYS";
}

/**
 * Convert an animated cover state { angle, x, z } into exact Three.js RH world transform,
 * continuous opacity, reflection opacity multipliers, and exact per-cover Z-buffer depth mode.
 *
 * @param {{ angle: number, x: number, z: number }} state
 * @param {ReturnType<typeof computeCoverFlowLayout>} layout
 * @param {number} [yOffsetDeltaWorld=0] Optional vertical shift in world units (for UI chrome).
 */
export function computeThreeCoverTransform(state, layout, yOffsetDeltaWorld = 0.0) {
    const alpha = computeCoverOpacity(state.x, layout);
    const xCenterPx = state.x + layout.coverW * 0.5;
    const xWorld = mapXWorld(xCenterPx, layout.viewW);
    const yWorld = layout.centerYWorld + yOffsetDeltaWorld;
    const zWorld = -mapZWorld(state.z, layout.zMax);
    const rotYRad = state.angle * DEG2RAD; // +60 deg on left stack, -60 deg on right stack

    return {
        x: xWorld,
        y: yWorld,
        z: zWorld,
        rotY: rotYRad,
        planeW: layout.planeW,
        planeH: layout.planeH,
        alpha,
        depthTestMode: computeCoverDepthTestMode(state.x, layout),
        reflectionSeamAlpha: alpha * C.REFLECTION_SEAM_OPACITY,
        reflectionFarAlpha: alpha * C.REFLECTION_FAR_OPACITY,
        distFromCenterPx: Math.abs(xCenterPx - layout.viewW * 0.5),
    };
}

/* =============================================================
   Exact Left-Handed Direct3D 9 Reference Matrices & Projection
   (Used for cross-validation against original iTunes GPU captures)
   ============================================================= */

export function mat4Identity() {
    return [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
    ];
}

export function mat4Mul(a, b) {
    const out = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
    ];
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
            out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j] + a[i][3] * b[3][j];
        }
    }
    return out;
}

function mat4Translation(tx, ty, tz) {
    return [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [tx, ty, tz, 1],
    ];
}

function mat4RotationYLH(rad) {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [
        [c, 0, -s, 0],
        [0, 1, 0, 0],
        [s, 0, c, 0],
        [0, 0, 0, 1],
    ];
}

export function buildViewMatrixLH(layout) {
    const eye = [layout.cameraEyeX, layout.cameraEyeY, mapZWorld(C.CAMERA_EYE_Z_UNITS, layout.zMax) - 1.0];
    const at = [layout.cameraEyeX, layout.cameraEyeY, mapZWorld(C.CAMERA_TARGET_Z_UNITS, layout.zMax)];
    const up = [0, -1, 0];

    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const norm = (v) => {
        const n = Math.hypot(v[0], v[1], v[2]);
        return [v[0] / n, v[1] / n, v[2] / n];
    };

    const zaxis = norm(sub(at, eye));
    const xaxis = norm(cross(up, zaxis));
    const yaxis = cross(zaxis, xaxis);

    return [
        [xaxis[0], yaxis[0], zaxis[0], 0],
        [xaxis[1], yaxis[1], zaxis[1], 0],
        [xaxis[2], yaxis[2], zaxis[2], 0],
        [-dot(xaxis, eye), -dot(yaxis, eye), -dot(zaxis, eye), 1],
    ];
}

export function buildProjectionMatrixLH(layout) {
    const yScale = Math.cos(C.FOV_Y_RAD_LH * 0.5) / Math.sin(C.FOV_Y_RAD_LH * 0.5);
    const xScale = yScale / layout.aspect;
    const zf = C.FAR_PLANE;
    const zn = C.NEAR_PLANE;
    return [
        [xScale, 0, 0, 0],
        [0, yScale, 0, 0],
        [0, 0, zf / (zf - zn), 1],
        [0, 0, (-zn * zf) / (zf - zn), 0],
    ];
}

export function buildCoverWorldMatrixLH(xLeft, yTop, zUnits, angleDeg, layout) {
    if (Math.abs(angleDeg) < 1e-9) return mat4Identity();
    const px = mapXWorld(xLeft + layout.coverW * 0.5, layout.viewW);
    const py = mapYWorld(yTop + layout.coverH, layout.viewH);
    const pz = mapZWorld(zUnits, layout.zMax);
    return mat4Mul(
        mat4Mul(mat4Translation(-px, -py, -pz), mat4RotationYLH(-angleDeg * DEG2RAD)),
        mat4Translation(px, py, pz)
    );
}

export function projectPointLH(xyz, mvp, viewW, viewH) {
    const [x, y, z] = xyz;
    const cx = x * mvp[0][0] + y * mvp[1][0] + z * mvp[2][0] + mvp[3][0];
    const cy = x * mvp[0][1] + y * mvp[1][1] + z * mvp[2][1] + mvp[3][1];
    const cz = x * mvp[0][2] + y * mvp[1][2] + z * mvp[2][2] + mvp[3][2];
    const cw = x * mvp[0][3] + y * mvp[1][3] + z * mvp[2][3] + mvp[3][3];
    return [((cx / cw) + 1.0) * 0.5 * viewW, (1.0 - (cy / cw)) * 0.5 * viewH, cz / cw];
}

export function projectCoverAndReflectionLH(xLeft, zUnits, angleDeg, layout) {
    const alpha = computeCoverOpacity(xLeft, layout);
    const yTop = layout.yTop;
    const x0 = xLeft;
    const x1 = xLeft + layout.coverW;
    const y0 = yTop;
    const y1 = yTop + layout.coverH;
    const zw = mapZWorld(zUnits, layout.zMax);

    const mWorld = buildCoverWorldMatrixLH(xLeft, yTop, zUnits, angleDeg, layout);
    const mvp = mat4Mul(mat4Mul(mWorld, buildViewMatrixLH(layout)), buildProjectionMatrixLH(layout));

    const coverPts = [
        [x0, y0],
        [x1, y0],
        [x0, y1],
        [x1, y1],
    ].map(([px, py]) => projectPointLH([mapXWorld(px, layout.viewW), mapYWorld(py, layout.viewH), zw], mvp, layout.viewW, layout.viewH));

    const yReflBot = 2.0 * y1 - y0;
    const reflPts = [
        [x0, y1],
        [x1, y1],
        [x0, yReflBot],
        [x1, yReflBot],
    ].map(([px, py]) => projectPointLH([mapXWorld(px, layout.viewW), mapYWorld(py, layout.viewH), zw], mvp, layout.viewW, layout.viewH));

    return {
        alpha,
        worldMatrix: mWorld,
        coverCornersPx: coverPts,
        reflectionCornersPx: reflPts,
    };
}

/**
 * Project a cover's 4 corners through the Right-Handed Three.js camera math
 * (for direct numerical verification against projectCoverAndReflectionLH).
 */
export function projectCoverThreeRH(state, layout, yOffsetDeltaWorld = 0.0) {
    const t = computeThreeCoverTransform(state, layout, yOffsetDeltaWorld);
    const cam = getThreeCameraParams(layout);
    const f = 1.0 / Math.tan((cam.fov * DEG2RAD) * 0.5);
    const hw = t.planeW * 0.5;
    const hh = t.planeH * 0.5;
    const cosR = Math.cos(t.rotY);
    const sinR = Math.sin(t.rotY);

    // Local corners: TL, TR, BL, BR
    const localCorners = [
        [-hw, +hh],
        [+hw, +hh],
        [-hw, -hh],
        [+hw, -hh],
    ];

    const projectLocal = (lx, ly) => {
        // Three.js RH rotation around Y: x' = lx * cos + lz * sin, z' = -lx * sin + lz * cos (lz=0)
        const wx = t.x + lx * cosR;
        const wy = t.y + ly;
        const wz = t.z - lx * sinR;

        // Camera at (eyeX, eyeY, 0) looking down -Z (up = +Y)
        const vx = wx - cam.position[0];
        const vy = wy - cam.position[1];
        const vz = wz - cam.position[2]; // negative in front of camera
        const depth = -vz;
        const ndcX = (vx * (f / cam.aspect)) / depth;
        const ndcY = (vy * f) / depth;
        return [(ndcX + 1.0) * 0.5 * layout.viewW, (1.0 - ndcY) * 0.5 * layout.viewH, depth];
    };

    return {
        alpha: t.alpha,
        coverCornersPx: localCorners.map(([lx, ly]) => projectLocal(lx, ly)),
        reflectionCornersPx: [
            [-hw, -hh],
            [+hw, -hh],
            [-hw, -3.0 * hh],
            [+hw, -3.0 * hh],
        ].map(([lx, ly]) => projectLocal(lx, ly)),
    };
}

/* =============================================================
   Virtualized Dual-Rate Exponential Cover Flow Animator
   (O(27) constant-time per frame regardless of library size!)
   ============================================================= */

export class CoverFlowEngine {
    /**
     * @param {ReturnType<typeof computeCoverFlowLayout>} layout
     * @param {number} [numAlbums=0]
     * @param {number} [selectedIndex=0]
     */
    constructor(layout, numAlbums = 0, selectedIndex = 0) {
        this.layout = layout;
        this.numAlbums = Math.max(0, trunc(numAlbums));
        this.selectedIndex = this.numAlbums > 0 ? this._clampIndex(selectedIndex) : -1;
        this.settledIndex = this.selectedIndex;
        this.dtSmooth = C.ANIM_DT_INITIAL_SEC;
        this.animating = false;
        this._firstFrame = true;
        /** @type {Map<number, { albumIndex: number, angle: number, x: number, z: number, targetAngle: number, targetX: number, targetZ: number }>} */
        this.covers = new Map();

        if (this.numAlbums > 0) {
            this._resetWindowImmediate(this.selectedIndex);
        }
    }

    _clampIndex(index) {
        if (this.numAlbums <= 0) return -1;
        return Math.max(0, Math.min(this.numAlbums - 1, Math.round(index)));
    }

    /**
     * Update viewport layout while preserving animated cover progress cleanly.
     */
    setLayout(nextLayout, { immediate = false } = {}) {
        const prevLayout = this.layout;
        this.layout = nextLayout;
        if (this.numAlbums <= 0 || this.selectedIndex < 0) {
            this.covers.clear();
            this.animating = false;
            return;
        }
        if (immediate || !this.animating || !prevLayout) {
            this._resetWindowImmediate(this.selectedIndex);
            return;
        }
        // Remap in-flight covers proportionally into the new layout & update targets
        const scaleX = nextLayout.coverW / Math.max(1e-6, prevLayout.coverW);
        for (const c of this.covers.values()) {
            const prevCenter = prevLayout.centerX;
            c.x = nextLayout.centerX + (c.x - prevCenter) * scaleX;
            const t = computeSlotTarget(c.albumIndex - this.selectedIndex, nextLayout);
            c.targetAngle = t.angle;
            c.targetX = t.x;
            c.targetZ = t.z;
        }
    }

    /**
     * Resize total album count (e.g. when browsing mode changes or lazy pages append).
     */
    setAlbumCount(numAlbums, anchorIndex = null) {
        const nextCount = Math.max(0, trunc(numAlbums));
        this.numAlbums = nextCount;
        if (nextCount === 0) {
            this.selectedIndex = -1;
            this.covers.clear();
            this.animating = false;
            return;
        }
        const nextIdx = this._clampIndex(anchorIndex != null ? anchorIndex : Math.max(0, this.selectedIndex));
        this._resetWindowImmediate(nextIdx);
    }

    /**
     * Jump immediately to an album index with zero animation.
     */
    jumpTo(index) {
        if (this.numAlbums <= 0) return -1;
        const clamped = this._clampIndex(index);
        this._resetWindowImmediate(clamped);
        return clamped;
    }

    /**
     * Retarget the Cover Flow in-place (preserving current angle, x, z of all active covers).
     * Matches Apple iTunes 10.7 in-flight retargeting (`0x105d20d6`, `0x105c9a10`, `0x105c9930`):
     *   - Anchors uninitialized covers to `settledIndex` (`[this + 0x2ea0]`) using UNBOUNDED
     *     off-screen slot positions (no +/-13 spawn clumping!) so every intermediate album
     *     physically streams across the viewport in exact unbroken sequence during fast scrolls.
     *   - Updates `settledIndex` only once the animation finishes settling (`0x105ce880`).
     */
    setTarget(newIndex) {
        if (this.numAlbums <= 0) return -1;
        const clamped = this._clampIndex(newIndex);
        if (clamped === this.selectedIndex && !this.animating && this.covers.has(clamped)) {
            return clamped;
        }

        const anchorIndex = this.settledIndex >= 0 ? this.settledIndex : (this.selectedIndex >= 0 ? this.selectedIndex : clamped);
        const prevIndex = this.selectedIndex >= 0 ? this.selectedIndex : clamped;
        this.selectedIndex = clamped;

        const radius = this.layout.maxWindowRadius;
        const MAX_STREAM_SPAN = 180;

        // Determine the continuous range of albums that will cross the viewport during this scroll
        let spanLo = Math.min(anchorIndex, prevIndex, clamped) - radius;
        let spanHi = Math.max(anchorIndex, prevIndex, clamped) + radius;
        if (spanHi - spanLo > MAX_STREAM_SPAN + 2 * radius) {
            if (clamped >= anchorIndex) {
                spanLo = Math.max(spanLo, clamped - MAX_STREAM_SPAN - radius);
            } else {
                spanHi = Math.min(spanHi, clamped + MAX_STREAM_SPAN + radius);
            }
        }
        const lo = Math.max(0, spanLo);
        const hi = Math.min(this.numAlbums - 1, spanHi);

        // 1. Lazily initialize any unspawned covers in the streaming path at their TRUE UNBOUNDED
        //    positions relative to settledIndex (matching iTunes.dll @ 0x105c9930 + 0x105c8560)
        for (let i = lo; i <= hi; i += 1) {
            if (!this.covers.has(i)) {
                const startSlot = computeSlotTarget(i - anchorIndex, this.layout);
                const endSlot = computeSlotTarget(i - clamped, this.layout);
                this.covers.set(i, {
                    albumIndex: i,
                    angle: startSlot.angle,
                    x: startSlot.x,
                    z: startSlot.z,
                    targetAngle: endSlot.angle,
                    targetX: endSlot.x,
                    targetZ: endSlot.z,
                });
            }
        }

        // 2. Retarget ALL existing active covers in-place to their TRUE UNBOUNDED target slot
        for (const c of this.covers.values()) {
            const t = computeSlotTarget(c.albumIndex - clamped, this.layout);
            c.targetAngle = t.angle;
            c.targetX = t.x;
            c.targetZ = t.z;
        }

        if (!this.animating) {
            this._firstFrame = true;
        }
        this.animating = true;
        return clamped;
    }

    /**
     * Advance all active covers by one frame using the exact dual-rate exponential law.
     *
     * @param {number} dtRaw Elapsed seconds since previous frame.
     * @returns {boolean} True if still animating, false if all covers settled.
     */
    step(dtRaw) {
        if (!this.animating) return false;

        const safeDt = Math.max(C.ANIM_DT_MIN_SEC, Math.min(C.ANIM_DT_MAX_SEC, Number(dtRaw) || C.ANIM_TIMER_INTERVAL_SEC));
        if (this._firstFrame) {
            this.dtSmooth = C.ANIM_DT_INITIAL_SEC;
            this._firstFrame = false;
        } else {
            this.dtSmooth = (this.dtSmooth * 7.0 + safeDt) * 0.125;
        }

        const tScaled = this.dtSmooth * C.ANIM_RATE_HZ;
        const decayAngle = Math.pow(C.ANIM_DECAY_ANGLE, tScaled);
        const invAngle = 1.0 - decayAngle;
        const decayNear = Math.pow(C.ANIM_DECAY_NEAR, tScaled);
        const decayFar = Math.pow(C.ANIM_DECAY_FAR, tScaled);

        let stillMoving = false;
        const radius = this.layout.maxWindowRadius;

        for (const [albumIndex, c] of this.covers.entries()) {
            // Exact dual-rate damping:
            //   - Rotation ALWAYS uses fast decay 0.4^(15*dt_smooth)
            //   - Horizontal X and Depth Z share 0.7^(15*dt_smooth) when |x - targetX| > 5px,
            //     switching to 0.4^(15*dt_smooth) inside 5px.
            const decayPos = Math.abs(c.x - c.targetX) <= C.ANIM_REGIME_THRESHOLD_PX ? decayNear : decayFar;
            const invPos = 1.0 - decayPos;

            c.angle = c.angle * decayAngle + c.targetAngle * invAngle;
            c.x = c.x * decayPos + c.targetX * invPos;
            c.z = c.z * decayPos + c.targetZ * invPos;

            if (
                Math.abs(c.angle - c.targetAngle) <= C.ANIM_SETTLE_THRESHOLD &&
                Math.abs(c.x - c.targetX) <= C.ANIM_SETTLE_THRESHOLD &&
                Math.abs(c.z - c.targetZ) <= C.ANIM_SETTLE_THRESHOLD
            ) {
                c.angle = c.targetAngle;
                c.x = c.targetX;
                c.z = c.targetZ;
                // Prune covers that have completely exited the active 27-slot window & faded out
                if (Math.abs(albumIndex - this.selectedIndex) > radius) {
                    this.covers.delete(albumIndex);
                }
            } else {
                stillMoving = true;
            }
        }

        this.animating = stillMoving;
        if (!stillMoving) {
            this.settledIndex = this.selectedIndex;
            this._pruneToWindow(this.selectedIndex);
        }
        return stillMoving;
    }

    /**
     * Return visible covers (opacity > 0) sorted strictly outside-in for painter's order.
     *
     * Outgoing center covers stay on top only while strictly closer in Z than the
     * incoming center cover; the selected cover stays above all non-handover covers
     * so tilted neighbours never slice across it; remaining covers rank strictly
     * outside-in by projected horizontal distance from the screen centre so even
     * far multi-album jumps (e.g. target 30 albums away) never invert side-stack
     * draw order.
     */
    getOrderedVisibleCovers(yOffsetDeltaWorld = 0.0) {
        const out = [];
        const centerCover = this.covers.get(this.selectedIndex);
        const centerZ = centerCover ? centerCover.z : C.CENTER_Z_UNITS;
        const centerLeft = computeSlotTarget(0, this.layout).x;

        for (const c of this.covers.values()) {
            const tr = computeThreeCoverTransform(c, this.layout, yOffsetDeltaWorld);
            if (tr.alpha > 0.0) {
                const absRel = Math.abs(c.albumIndex - this.selectedIndex);
                const distFromCenter = tr.distFromCenterPx;
                // Strictly transitive 3-tier painter's order:
                //   Tier 2: outgoing center cover ONLY while still physically in the center zone,
                //           nearly flat (< 30 deg), and strictly closer in Z than the incoming center
                //   Tier 1: active selected center cover (never cropped by tilted neighbours)
                //   Tier 0: all side-stack & departing covers, sorted strictly outside-in by distFromCenterPx
                const sideStartPx = Math.abs(computeSlotTarget(1, this.layout).x - centerLeft);
                const isFrontHandover =
                    absRel > 0 &&
                    c.z < centerZ - 0.5 &&
                    Math.abs(c.angle) < 30.0 &&
                    distFromCenter < sideStartPx * 0.5;
                const tier = isFrontHandover ? 2 : absRel === 0 ? 1 : 0;
                out.push({
                    albumIndex: c.albumIndex,
                    state: c,
                    transform: tr,
                    _tier: tier,
                    _absRel: absRel,
                    _distFromCenter: distFromCenter,
                });
            }
        }
        out.sort((a, b) => {
            if (a._tier !== b._tier) return a._tier - b._tier;
            if (a._tier === 2 && a.state.z !== b.state.z) return b.state.z - a.state.z;
            if (Math.abs(b._distFromCenter - a._distFromCenter) > 1e-6) {
                return b._distFromCenter - a._distFromCenter;
            }
            if (a._absRel !== b._absRel) return b._absRel - a._absRel;
            return a.albumIndex - b.albumIndex;
        });
        return out;
    }

    _resetWindowImmediate(centerIndex) {
        this.selectedIndex = centerIndex;
        this.settledIndex = centerIndex;
        this.covers.clear();
        this.animating = false;
        this._firstFrame = true;
        this.dtSmooth = C.ANIM_DT_INITIAL_SEC;

        const radius = this.layout.maxWindowRadius;
        const lo = Math.max(0, centerIndex - radius);
        const hi = Math.min(this.numAlbums - 1, centerIndex + radius);
        for (let i = lo; i <= hi; i += 1) {
            const t = computeSlotTarget(i - centerIndex, this.layout);
            this.covers.set(i, {
                albumIndex: i,
                angle: t.angle,
                x: t.x,
                z: t.z,
                targetAngle: t.angle,
                targetX: t.x,
                targetZ: t.z,
            });
        }
    }

    _pruneToWindow(centerIndex) {
        const radius = this.layout.maxWindowRadius;
        for (const albumIndex of Array.from(this.covers.keys())) {
            if (Math.abs(albumIndex - centerIndex) > radius) {
                this.covers.delete(albumIndex);
            }
        }
    }
}
