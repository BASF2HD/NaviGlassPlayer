import test from "node:test";
import assert from "node:assert/strict";

import {
    COVERFLOW_CONSTANTS,
    CoverFlowEngine,
    buildCoverWorldMatrixLH,
    buildProjectionMatrixLH,
    buildViewMatrixLH,
    computeCoverDepthTestMode,
    computeCoverFlowLayout,
    computeCoverOpacity,
    computeSlotTarget,
    projectCoverAndReflectionLH,
    projectCoverThreeRH,
} from "../public/coverflow-engine.js";

test("Three.js RH projection matches iTunes 10.7 D3D9 LH projection to < 1e-5 px across 3 viewports and all 17 visible covers", () => {
    const viewports = [
        [1129, 400, 324],
        [809, 400, 324],
        [1009, 400, 324],
    ];

    let maxErrPx = 0;
    for (const [w, h, availH] of viewports) {
        const layout = computeCoverFlowLayout(w, h, { availH });
        for (let rel = -8; rel <= 8; rel += 1) {
            const slot = computeSlotTarget(rel, layout);
            const lh = projectCoverAndReflectionLH(slot.x, slot.z, slot.angle, layout);
            const rh = projectCoverThreeRH(slot, layout);

            for (let c = 0; c < 4; c += 1) {
                maxErrPx = Math.max(
                    maxErrPx,
                    Math.abs(lh.coverCornersPx[c][0] - rh.coverCornersPx[c][0]),
                    Math.abs(lh.coverCornersPx[c][1] - rh.coverCornersPx[c][1]),
                    Math.abs(lh.reflectionCornersPx[c][0] - rh.reflectionCornersPx[c][0]),
                    Math.abs(lh.reflectionCornersPx[c][1] - rh.reflectionCornersPx[c][1])
                );
            }
        }
    }

    assert.ok(maxErrPx < 1e-5, `Expected Three.js RH vs D3D9 LH diff < 1e-5 px, got ${maxErrPx}`);
});

test("camera, projection, and world matrices match live Apple iTunes 10.7 D3D9 GPU captures", () => {
    // Directly measured live D3D9 GPU values from Apple iTunes 10.7.0.21
    const liveCaptures = [
        {
            w: 1129,
            h: 400,
            availH: 324,
            proj00: -0.7597898,
            proj11: -2.144507,
            view30: -0.0008857395,
            view31: 0.2425,
            slotPlus1Tx: -1.36186,
            slotPlus1Tz: 1.92119,
            expectedStepPx: 87,
        },
        {
            w: 809,
            h: 400,
            availH: 324,
            proj00: -1.060325,
            proj11: -2.144507,
            view30: -0.001236094,
            view31: 0.2425,
            slotPlus1Tx: -1.381811,
            slotPlus1Tz: 1.886633,
            expectedStepPx: 62,
        },
    ];

    for (const cap of liveCaptures) {
        const layout = computeCoverFlowLayout(cap.w, cap.h, { availH: cap.availH });
        const proj = buildProjectionMatrixLH(layout);
        const view = buildViewMatrixLH(layout);
        assert.ok(Math.abs(proj[0][0] - cap.proj00) < 1e-6);
        assert.ok(Math.abs(proj[1][1] - cap.proj11) < 1e-6);
        assert.ok(Math.abs(view[3][0] - cap.view30) < 1e-6);
        assert.ok(Math.abs(view[3][1] - cap.view31) < 1e-6);
        assert.equal(layout.sideStep, cap.expectedStepPx);

        const s1 = computeSlotTarget(1, layout);
        const wm = buildCoverWorldMatrixLH(s1.x, layout.yTop, s1.z, s1.angle, layout);
        assert.ok(Math.abs(wm[3][0] - cap.slotPlus1Tx) < 1e-5);
        assert.ok(Math.abs(wm[3][2] - cap.slotPlus1Tz) < 1e-5);
    }
});

test("center cover remains 1:1 square with vertical edges across arbitrary aspect ratios", () => {
    const viewports = [
        [1129, 400],
        [809, 400],
        [1009, 400],
        [800, 480],
        [1920, 1080],
    ];
    for (const [w, h] of viewports) {
        const layout = computeCoverFlowLayout(w, h, { availH: h - 76 });
        const center = computeSlotTarget(0, layout);
        const proj = projectCoverThreeRH(center, layout);
        const [tl, tr, bl, br] = proj.coverCornersPx;
        const projW = tr[0] - tl[0];
        const projH = bl[1] - tl[1];
        assert.ok(Math.abs(projW - projH) < 1e-9, `Expected square cover at ${w}x${h}, got ${projW}x${projH}`);
        // Zero-pitch camera keeps left and right edges strictly vertical
        assert.ok(Math.abs(tl[0] - bl[0]) < 1e-10);
        assert.ok(Math.abs(tr[0] - br[0]) < 1e-10);
    }
});

test("dual-rate exponential animation matches live iTunes 10.7 rotation (0.4^15dt) vs spatial glide (0.7^15dt)", () => {
    const layout = computeCoverFlowLayout(1129, 400, { availH: 324 });
    const engine = new CoverFlowEngine(layout, 200, 60);

    engine.setTarget(61);
    assert.equal(engine.animating, true);

    const cover61 = engine.covers.get(61);
    const startAngle = cover61.angle; // -60 deg
    const startX = cover61.x;
    const startZ = cover61.z; // 60

    // Frame 1 uses dt_initial = 0.033 s
    engine.step(0.017);
    const t1 = COVERFLOW_CONSTANTS.ANIM_DT_INITIAL_SEC * COVERFLOW_CONSTANTS.ANIM_RATE_HZ;
    const expectedAng1 = startAngle * Math.pow(0.4, t1);
    const expectedZ1 = startZ * Math.pow(0.7, t1) + 30.0 * (1.0 - Math.pow(0.7, t1));
    assert.ok(Math.abs(cover61.angle - expectedAng1) < 1e-5);
    assert.ok(Math.abs(cover61.z - expectedZ1) < 1e-5);

    // Rotation must progress faster toward target than Z depth (signature iTunes snappy flip + smooth glide)
    const angProgress = Math.abs(cover61.angle - startAngle) / 60.0;
    const zProgress = Math.abs(cover61.z - startZ) / 30.0;
    assert.ok(angProgress > zProgress * 1.5, `Expected faster rotation (${angProgress}) than Z (${zProgress})`);

    // Step until settled (must converge smoothly with zero overshoot)
    let frames = 1;
    let prevX = cover61.x;
    while (engine.animating && frames < 120) {
        engine.step(COVERFLOW_CONSTANTS.ANIM_TIMER_INTERVAL_SEC);
        assert.ok(cover61.x <= prevX + 1e-9, "Monotonic movement with zero overshoot");
        prevX = cover61.x;
        frames += 1;
    }
    assert.equal(engine.animating, false);
    assert.ok(frames >= 30 && frames <= 80, `Expected ~50-60 frames to settle at 58.8Hz, got ${frames}`);
    assert.equal(cover61.angle, 0);
    assert.equal(cover61.z, 30);
    assert.equal(cover61.x, computeSlotTarget(0, layout).x);
});

test("rapid sustained carousel scrolling and mid-flight direction reversals preserve continuity and O(27) bounds", () => {
    const layout = computeCoverFlowLayout(1280, 600, { availH: 524 });
    const engine = new CoverFlowEngine(layout, 500, 100);

    // Fast sustained sweep +25 albums (1 step every 2 frames)
    for (let s = 1; s <= 25; s += 1) {
        engine.setTarget(100 + s);
        engine.step(0.016);
        engine.step(0.016);
    }
    assert.equal(engine.selectedIndex, 125);
    assert.equal(engine.animating, true);

    // Mid-flight direction reversal back toward album 110: position must remain continuous (no teleport)
    const midCover = engine.covers.get(120);
    const xBeforeReversal = midCover.x;
    const angBeforeReversal = midCover.angle;
    engine.setTarget(110);
    assert.equal(midCover.x, xBeforeReversal, "In-flight retarget must preserve current X");
    assert.equal(midCover.angle, angBeforeReversal, "In-flight retarget must preserve current angle");

    let steps = 0;
    while (engine.animating && steps < 240) {
        engine.step(0.016);
        steps += 1;
    }
    assert.equal(engine.animating, false);
    assert.equal(engine.selectedIndex, 110);
    // Settled active map is pruned cleanly to the 27-slot window (-13..+13)
    assert.equal(engine.covers.size, 27);
});

test("continuous opacity, reflection fade, and outside-in draw ordering match iTunes 10.7", () => {
    const layout = computeCoverFlowLayout(1129, 400, { availH: 324 });
    assert.ok(Math.abs(computeCoverOpacity(computeSlotTarget(0, layout).x, layout) - 1.0) < 1e-6);
    assert.ok(Math.abs(computeCoverOpacity(computeSlotTarget(1, layout).x, layout) - 0.8) < 1e-6);
    assert.ok(Math.abs(computeCoverOpacity(computeSlotTarget(-1, layout).x, layout) - 0.8) < 1e-6);
    assert.ok(Math.abs(computeCoverOpacity(computeSlotTarget(8, layout).x, layout) - 0.1) < 1e-6);
    assert.equal(computeCoverOpacity(computeSlotTarget(9, layout).x, layout), 0.0);
    assert.equal(computeCoverOpacity(computeSlotTarget(-9, layout).x, layout), 0.0);

    const engine = new CoverFlowEngine(layout, 120, 60);
    const ordered = engine.getOrderedVisibleCovers();
    assert.equal(ordered.length, 17); // -8..+8 visible
    // Last drawn cover must be the center cover (painter's algorithm outside-in)
    assert.equal(ordered[ordered.length - 1].albumIndex, 60);
    for (let i = 1; i < ordered.length; i += 1) {
        assert.ok(ordered[i].transform.distFromCenterPx <= ordered[i - 1].transform.distFromCenterPx + 1e-6);
    }
    const centerTr = ordered[ordered.length - 1].transform;
    assert.ok(Math.abs(centerTr.reflectionSeamAlpha - 0.4) < 1e-6);
    assert.ok(Math.abs(centerTr.reflectionFarAlpha - 0.05) < 1e-6);
});

test("fast multi-album jump never draws outer side covers in front of inner side covers or the center cover", () => {
    const layout = computeCoverFlowLayout(1280, 650, { availH: 430 });
    const engine = new CoverFlowEngine(layout, 40, 10);
    const centerLeft = computeSlotTarget(0, layout).x;

    // Jump 3 albums left (10 -> 7), skipping over 9 (rel=+2) and 8 (rel=+1)
    engine.setTarget(7);
    let checkedRightStack = false;
    for (let frame = 1; frame <= 60 && engine.animating; frame += 1) {
        engine.step(1 / 60);
        const ordered = engine.getOrderedVisibleCovers();
        const posOf = (idx) => ordered.findIndex((o) => o.albumIndex === idx);
        const pCenter = posOf(7);
        const pSide1 = posOf(8);
        const pSide2 = posOf(9);
        assert.ok(pCenter >= 0 && pSide1 >= 0 && pSide2 >= 0);
        // Side +1 must never slice across the selected center cover
        assert.ok(pSide1 < pCenter, `Frame ${frame}: rel=+1 (${pSide1}) drew on top of center (${pCenter})`);
        const x8 = engine.covers.get(8).x;
        const x9 = engine.covers.get(9).x;
        if (x8 >= centerLeft && x9 > x8) {
            // Once on the right stack, inner cover 8 draws in front of outer cover 9
            checkedRightStack = true;
            assert.ok(pSide2 < pSide1, `Frame ${frame}: outer right cover 9 (${pSide2}) drew on top of inner cover 8 (${pSide1})`);
        } else if (x9 <= centerLeft && x8 < x9) {
            // While still departing the left stack, inner cover 9 stays in front of outer cover 8 (no frame-1 pop)
            assert.ok(pSide1 < pSide2, `Frame ${frame}: outer left cover 8 (${pSide1}) popped in front of inner cover 9 (${pSide2})`);
        }
    }
    assert.ok(checkedRightStack, "Expected covers 8 and 9 to reach the right stack during settle");
});

test("wide viewport expands uniform side stack and far-target jumps keep outside-in draw order", () => {
    const wide = computeCoverFlowLayout(1920, 480, { availH: 360, normalizePerspective: true });
    assert.ok(wide.numSide > COVERFLOW_CONSTANTS.NUM_SIDE_COVERS, `Expected numSide > 8 on wide viewport, got ${wide.numSide}`);

    // Slots 1..8 keep identical spacing, and fade band shifts cleanly to the outer end of the wider stack
    const s1 = computeSlotTarget(1, wide).x;
    const s2 = computeSlotTarget(2, wide).x;
    const s9 = computeSlotTarget(9, wide).x;
    const s10 = computeSlotTarget(10, wide).x;
    assert.equal(s10 - s9, s2 - s1);
    assert.ok(computeCoverOpacity(computeSlotTarget(wide.numSide - 3, wide).x, wide) >= 0.3);
    assert.equal(computeCoverOpacity(computeSlotTarget(wide.numSide + 1, wide).x, wide), 0.0);

    // Far multi-album jump (10 -> 30): on both left and right stacks, outer covers must always draw behind inner covers
    const layout = computeCoverFlowLayout(1280, 650, { availH: 430, normalizePerspective: true });
    const engine = new CoverFlowEngine(layout, 60, 10);
    const centerLeft = computeSlotTarget(0, layout).x;
    engine.setTarget(30);
    engine.step(1 / 60);
    const ordered = engine.getOrderedVisibleCovers();
    const posOf = (idx) => ordered.findIndex((o) => o.albumIndex === idx);
    // Check right-stack pair currently right of center (13 inner, 14 outer) and left-stack pair (9 inner, 8 outer)
    assert.ok(engine.covers.get(13).x > centerLeft && engine.covers.get(14).x > engine.covers.get(13).x);
    assert.ok(posOf(14) >= 0 && posOf(13) >= 0 && posOf(9) >= 0 && posOf(8) >= 0);
    assert.ok(posOf(14) < posOf(13), "Outer right-stack cover 14 must draw behind inner cover 13 during far jump");
    assert.ok(posOf(8) < posOf(9), "Outer left-stack cover 8 must draw behind inner cover 9 during far jump");
});

test("rapid consecutive scrolling never lets a tilted outgoing cover crop the center cover", () => {
    const layout = computeCoverFlowLayout(1280, 650, { availH: 430, normalizePerspective: true });
    const engine = new CoverFlowEngine(layout, 60, 10);
    // Simulate rapid 4-step swipe (10 -> 11 -> 12 -> 13 -> 14) with 1 frame between retargets
    for (const next of [11, 12, 13, 14]) {
        engine.setTarget(next);
        engine.step(1 / 60);
    }
    for (let frame = 0; frame < 60 && engine.animating; frame += 1) {
        engine.step(1 / 60);
        const ordered = engine.getOrderedVisibleCovers();
        const posOf = (idx) => ordered.findIndex((o) => o.albumIndex === idx);
        const pCenter = posOf(14);
        assert.ok(pCenter >= 0);
        // Outgoing cover 10 (absRel=4) and tilted neighbours 12/13 must never draw on top of center 14
        for (const other of [10, 11, 12, 13, 15, 16]) {
            const pOther = posOf(other);
            if (pOther >= 0) {
                assert.ok(pOther < pCenter, `Frame ${frame}: cover ${other} (${pOther}) drew over center 14 (${pCenter})`);
            }
        }
    }
});

test("unbounded fast-scroll stream spawns intermediate covers monotonically without +/-13 clumping and switches ZFUNC in center zone", () => {
    const layout = computeCoverFlowLayout(1280, 650, { availH: 430, normalizePerspective: true });
    const engine = new CoverFlowEngine(layout, 120, 10);

    // Verify per-cover hardware Z-buffer mode rule (D3DCMP_LESS in center zone, D3DCMP_ALWAYS on side stacks)
    assert.equal(computeCoverDepthTestMode(computeSlotTarget(0, layout).x, layout), "LESS");
    assert.equal(computeCoverDepthTestMode(computeSlotTarget(-1, layout).x, layout), "ALWAYS");
    assert.equal(computeCoverDepthTestMode(computeSlotTarget(1, layout).x, layout), "ALWAYS");

    // Jump +30 albums (10 -> 40): every intermediate cover must spawn strictly monotonically without clumping at +13
    engine.setTarget(40);
    for (let i = 10; i < 40; i += 1) {
        const a = engine.covers.get(i);
        const b = engine.covers.get(i + 1);
        assert.ok(a && b, `Expected intermediate cover ${i} and ${i + 1} to be active`);
        assert.ok(b.x > a.x, `Cover ${i + 1} (${b.x}) must start strictly right of cover ${i} (${a.x}) with no +/-13 clumping`);
        assert.ok(b.targetX > a.targetX, `Cover ${i + 1} target (${b.targetX}) must remain strictly right of cover ${i} (${a.targetX})`);
    }
    assert.equal(engine.settledIndex, 10, "settledIndex must remain anchored until animation settles");

    // Step until settled and confirm clean pruning + settledIndex update
    let steps = 0;
    while (engine.animating && steps < 240) {
        engine.step(1 / 60);
        steps += 1;
    }
    assert.equal(engine.animating, false);
    assert.equal(engine.settledIndex, 40);
    assert.equal(engine.covers.size, layout.maxWindowRadius * 2 + 1);
});
