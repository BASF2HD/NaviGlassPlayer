/* =============================================================
   naviglassplayer.js — Cover Flow Geometry Facade
   Backed by the validated Apple iTunes 10.7 Cover Flow engine
   (`coverflow-engine.js`) while preserving NaviGlassPlayer's
   existing module exports.
   ============================================================= */

import {
    COVERFLOW_CONSTANTS,
    CoverFlowEngine,
    computeCoverFlowLayout,
    computeCoverOpacity,
    computeSlotTarget,
    computeThreeCoverTransform,
    getThreeCameraParams,
} from "./coverflow-engine.js";

export {
    COVERFLOW_CONSTANTS,
    CoverFlowEngine,
    computeCoverFlowLayout,
    computeCoverOpacity,
    computeSlotTarget,
    computeThreeCoverTransform,
    getThreeCameraParams,
};

export const CONFIG = Object.freeze({
    visibleSideCount: COVERFLOW_CONSTANTS.NUM_SIDE_COVERS,
    fadeSideCount: COVERFLOW_CONSTANTS.NUM_FADE_COVERS,
    maxSideCount: COVERFLOW_CONSTANTS.NUM_SIDE_COVERS,
    sideAngle: COVERFLOW_CONSTANTS.SIDE_ANGLE_DEG,
    fovYDeg: COVERFLOW_CONSTANTS.FOV_Y_DEG,
    centerZUnits: COVERFLOW_CONSTANTS.CENTER_Z_UNITS,
    sideZUnits: COVERFLOW_CONSTANTS.SIDE_Z_UNITS,
    sideMaxOpacity: COVERFLOW_CONSTANTS.SIDE_MAX_OPACITY,
    reflectionVisible: true,
    reflectionSeamOpacity: COVERFLOW_CONSTANTS.REFLECTION_SEAM_OPACITY,
    reflectionFarOpacity: COVERFLOW_CONSTANTS.REFLECTION_FAR_OPACITY,
    reflectionGap: 0.0,
});

/**
 * Original Apple iTunes 10.7 Cover Flow always displays 8 primary visible covers
 * per side (+/-1..+/-8) plus 5 outer fade-buffer covers per side (+/-9..+/-13).
 */
export function computeVisibleSideCount(containerWidth) {
    void containerWidth;
    return COVERFLOW_CONSTANTS.NUM_SIDE_COVERS;
}

/**
 * Compute validated Three.js RH transform for a cover at signed integer slot offset.
 */
export function computeCoverTransform(distance, viewW = 1129, viewH = 400) {
    const layout = computeCoverFlowLayout(viewW, viewH, {
        availH: Math.max(120, viewH - COVERFLOW_CONSTANTS.WINDOWED_CHROME_RESERVE_PX),
    });
    const rel = Math.round(distance);
    const target = computeSlotTarget(rel, layout);
    const tr = computeThreeCoverTransform(target, layout);
    return {
        x: tr.x,
        y: tr.y,
        z: tr.z,
        rotY: tr.rotY,
        scaleXY: 1.0,
        opacity: tr.alpha,
    };
}

/**
 * Compute outside-in sorted visible cover transforms around scrollOffset.
 */
export function computeLayout(scrollOffset, totalItems, sideCount, viewW = 1129, viewH = 400) {
    if (totalItems <= 0) return [];
    const layout = computeCoverFlowLayout(viewW, viewH, {
        availH: Math.max(120, viewH - COVERFLOW_CONSTANTS.WINDOWED_CHROME_RESERVE_PX),
    });
    const engine = new CoverFlowEngine(layout, totalItems, Math.round(scrollOffset));
    const ordered = engine.getOrderedVisibleCovers();
    const limit = sideCount != null ? sideCount : COVERFLOW_CONSTANTS.NUM_SIDE_COVERS;
    return ordered
        .filter((item) => Math.abs(item.albumIndex - Math.round(scrollOffset)) <= limit)
        .map((item) => ({
            albumIndex: item.albumIndex,
            x: item.transform.x,
            y: item.transform.y,
            z: item.transform.z,
            rotY: item.transform.rotY,
            scaleXY: 1.0,
            opacity: item.transform.alpha,
        }));
}
