import test from "node:test";
import assert from "node:assert/strict";
import {
    EQ_BUILTIN_PRESETS, EQ_FREQUENCIES, EQ_STORAGE_KEY, EqualizerEngine, EqualizerSettings,
    autoHeadroomDb, equalizerResponseDb, softClipCurve,
} from "../public/equalizer.js";

function memoryStorage(initial) {
    const values = new Map(initial ? [[EQ_STORAGE_KEY, JSON.stringify(initial)]] : []);
    return { values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
}

class FakeParam {
    constructor(value) { this.value = value; this.calls = []; }
    cancelScheduledValues(t) { this.calls.push(["cancel", t]); }
    setValueAtTime(v, t) { this.calls.push(["set", v, t]); }
    setTargetAtTime(v, t, tc) { this.calls.push(["target", v, t, tc]); this.value = v; }
}
class FakeNode {
    constructor(kind) { this.kind = kind; this.outputs = []; }
    connect(node) { this.outputs.push(node); return node; }
}
function fakeContextClass({ sink = true } = {}) {
    const created = [];
    class FakeContext {
        constructor(options) {
            this.options = options; this.currentTime = 12.5; this.sampleRate = 48000; this.state = "suspended";
            this.destination = new FakeNode("destination"); this.sinkCalls = []; this.resumes = 0; created.push(this);
        }
        createMediaElementSource(el) { this.element = el; this.source = new FakeNode("source"); return this.source; }
        createGain() { const n = new FakeNode("gain"); n.gain = new FakeParam(1); return n; }
        createBiquadFilter() { const n = new FakeNode("biquad"); n.gain = new FakeParam(0); n.frequency = new FakeParam(350); n.Q = new FakeParam(1); return n; }
        createWaveShaper() { return new FakeNode("shaper"); }
        resume() { this.resumes += 1; this.state = "running"; return Promise.resolve(); }
        addEventListener() {}
    }
    if (sink) FakeContext.prototype.setSinkId = function (id) { this.sinkCalls.push(id); return Promise.resolve(); };
    return { FakeContext, created };
}
function fakeAudio(src = "/navidrome/rest/stream.view?id=1") {
    const listeners = {};
    return {
        src, currentSrc: src, currentTime: 42, paused: false, sinkId: "", loads: 0,
        load() { this.loads += 1; },
        addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
        fire(name) { for (const fn of listeners[name] || []) fn(); },
    };
}
const location = { href: "http://player.local/" };

test("settings default to flat/off and sanitise corrupt or out-of-range storage", () => {
    assert.deepEqual(new EqualizerSettings(memoryStorage()).snapshot().bands, EQ_FREQUENCIES.map(() => 0));
    const s = new EqualizerSettings(memoryStorage({ enabled: true, preamp: 99, bands: [40, -40, 1.26, 0, 0, 0, 0, 0, 0, "x"], presetId: "nope",
        custom: [{ id: "custom-a", name: "Mine", bands: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] }, { id: "../evil", name: "x", bands: [] }] }));
    assert.equal(s.enabled, true);
    assert.equal(s.preamp, 6);
    assert.deepEqual(s.bands, [12, -12, 1.5, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(s.presetId, "");
    assert.equal(s.custom.length, 1);
    const broken = memoryStorage(); broken.values.set(EQ_STORAGE_KEY, "{not json");
    assert.equal(new EqualizerSettings(broken).enabled, false);
});

test("built-in presets cover the required set and apply/reset correctly", () => {
    assert.deepEqual(EQ_BUILTIN_PRESETS.map((p) => p.name), ["Flat", "Bass Boost", "Treble Boost", "Vocal", "Rock", "Electronic", "Classical"]);
    const s = new EqualizerSettings(memoryStorage());
    assert.ok(s.applyPreset("rock"));
    assert.equal(s.presetId, "rock");
    s.setBand(0, 2);
    assert.equal(s.presetId, "", "editing a band marks the preset as unsaved");
    s.reset();
    assert.equal(s.presetId, "flat");
    assert.ok(s.bands.every((g) => g === 0));
});

test("custom presets save, overwrite by name, persist and delete", () => {
    const storage = memoryStorage();
    const s = new EqualizerSettings(storage);
    s.setBand(3, 4.5);
    const saved = s.savePreset("  Late night  ");
    assert.equal(saved.name, "Late night");
    assert.equal(s.presetId, saved.id);
    s.setBand(3, 2);
    assert.equal(s.savePreset("late NIGHT").id, saved.id, "same name overwrites");
    assert.throws(() => s.savePreset("Rock"), /built-in/);
    assert.throws(() => s.savePreset("   "), /name/);
    s.save();
    const reloaded = new EqualizerSettings(storage);
    assert.equal(reloaded.custom[0].bands[3], 2);
    assert.equal(reloaded.presetId, saved.id);
    assert.ok(reloaded.deletePreset(saved.id));
    assert.equal(reloaded.presetId, "");
    assert.equal(reloaded.deletePreset("flat"), false, "built-ins cannot be deleted");
});

test("auto headroom cancels the combined peak so boosted curves never exceed 0 dB", () => {
    assert.equal(autoHeadroomDb(EQ_FREQUENCIES.map(() => 0)), 0);
    assert.equal(autoHeadroomDb(EQ_FREQUENCIES.map(() => -6)), 0);
    for (const bands of [EQ_FREQUENCIES.map(() => 12), [12, 0, 12, 0, 12, 0, 12, 0, 12, 0], ...EQ_BUILTIN_PRESETS.map((p) => p.bands)]) {
        const headroom = autoHeadroomDb(bands);
        const grid = Array.from({ length: 400 }, (_, i) => 20 * Math.pow(1000, i / 399));
        const peak = Math.max(...equalizerResponseDb(bands, grid));
        assert.ok(peak + headroom <= 0.05, `peak ${peak} + headroom ${headroom}`);
    }
    // Overlapping +12 dB bands stack above +12 dB; headroom must account for that.
    assert.ok(autoHeadroomDb(EQ_FREQUENCIES.map(() => 12)) < -12);
});

test("filter maths matches expected gains at band centres", () => {
    const bands = [0, 0, 0, 0, 0, 6, 0, 0, 0, 0];
    const [at1k] = equalizerResponseDb(bands, [1000]);
    assert.ok(Math.abs(at1k - 6) < 0.6, `1 kHz ≈ +6 dB, got ${at1k}`);
    const [at62] = equalizerResponseDb(bands, [62]);
    assert.ok(Math.abs(at62) < 0.1);
});

test("soft clip curve is transparent below -1 dBFS and never exceeds 1.0", () => {
    const curve = softClipCurve(8193);
    const valueAt = (input) => curve[Math.round(((input * 0.5) + 1) / 2 * 8192)];
    assert.ok(Math.abs(valueAt(0.5) - 0.5) < 1e-6);
    assert.ok(Math.abs(valueAt(-0.8) + 0.8) < 1e-3, "grid step tolerance");
    assert.ok(Math.max(...curve) <= 1 && Math.min(...curve) >= -1);
    assert.ok(valueAt(1.5) > valueAt(1.0) && valueAt(1.0) > valueAt(0.9), "monotonic above the knee");
});

test("no Web Audio graph exists until the EQ is switched on", () => {
    const { FakeContext, created } = fakeContextClass();
    const audio = fakeAudio();
    const engine = new EqualizerEngine(audio, new EqualizerSettings(memoryStorage()), { AudioContextClass: FakeContext, location });
    audio.fire("play"); audio.fire("loadstart");
    engine.apply();
    assert.equal(created.length, 0);
    assert.equal(engine.needsSameOriginSources, false);
});

test("switching on builds the chain, crossfades with ramps and never touches playback", () => {
    const { FakeContext, created } = fakeContextClass();
    const audio = fakeAudio();
    const settings = new EqualizerSettings(memoryStorage());
    settings.applyPreset("bass-boost");
    const engine = new EqualizerEngine(audio, settings, { AudioContextClass: FakeContext, location });
    settings.setEnabled(true);
    engine.apply();
    assert.equal(created.length, 1);
    const ctx = created[0];
    const { source, dry, wet, preamp, filters, shaper, clipIn } = engine.nodes;
    assert.equal(ctx.element, audio);
    assert.deepEqual(source.outputs, [dry, preamp]);
    assert.deepEqual(dry.outputs, [ctx.destination]);
    assert.equal(filters.length, 10);
    assert.deepEqual(filters.map((f) => f.type), ["lowshelf", ...Array(8).fill("peaking"), "highshelf"]);
    assert.deepEqual(filters.map((f) => f.frequency.value), EQ_FREQUENCIES);
    assert.equal(filters[9].outputs[0], clipIn);
    assert.equal(clipIn.outputs[0], shaper);
    assert.deepEqual(shaper.outputs, [wet]);
    assert.deepEqual(wet.outputs, [ctx.destination]);
    assert.equal(wet.gain.value, 1);
    assert.equal(dry.gain.value, 0);
    assert.ok(preamp.gain.value < 1, "auto headroom attenuates boosted curves");
    assert.deepEqual(filters.map((f) => f.gain.value), EQ_BUILTIN_PRESETS[1].bands);
    for (const param of [wet.gain, dry.gain, filters[0].gain]) {
        assert.deepEqual(param.calls.slice(-3).map((c) => c[0]), ["cancel", "set", "target"], "smoothed, not jumped");
    }
    assert.ok(ctx.resumes >= 1);

    settings.setEnabled(false); engine.apply();
    settings.setEnabled(true); engine.apply();
    settings.setEnabled(false); engine.apply();
    assert.equal(created.length, 1, "toggling reuses the graph");
    assert.equal(wet.gain.value, 0);
    assert.equal(dry.gain.value, 1);
    assert.equal(audio.loads, 0);
    assert.equal(audio.currentTime, 42);
    assert.equal(audio.src, "/navidrome/rest/stream.view?id=1");
    assert.equal(audio.paused, false);
});

test("saved state restores the EQ on the next play after user activation", () => {
    const { FakeContext, created } = fakeContextClass();
    const audio = fakeAudio();
    const settings = new EqualizerSettings(memoryStorage({ enabled: true, bands: EQ_FREQUENCIES.map(() => 3), preamp: 0, presetId: "" }));
    const activation = { hasBeenActive: false };
    new EqualizerEngine(audio, settings, { AudioContextClass: FakeContext, location, userActivation: activation });
    audio.fire("loadstart");
    assert.equal(created.length, 0, "never creates a suspended context before a gesture");
    activation.hasBeenActive = true;
    audio.fire("play");
    assert.equal(created.length, 1);
});

test("cross-origin sources defer capture so external radio is never silenced", () => {
    const { FakeContext, created } = fakeContextClass();
    const audio = fakeAudio("https://radio.example.com/live.mp3");
    const settings = new EqualizerSettings(memoryStorage());
    const engine = new EqualizerEngine(audio, settings, { AudioContextClass: FakeContext, location });
    settings.setEnabled(true); engine.apply();
    assert.equal(created.length, 0);
    assert.match(engine.message, /next song/);
    assert.equal(engine.needsSameOriginSources, true, "next radio URL should go through the same-origin relay");
    audio.src = audio.currentSrc = "/api/radio/saved-stream?stationId=7";
    audio.fire("loadstart");
    assert.equal(created.length, 1);
    assert.equal(engine.message, "");
});

test("processed audio follows the selected DAC, or stays bypassed where it cannot", async () => {
    const { FakeContext, created } = fakeContextClass();
    const audio = fakeAudio();
    const settings = new EqualizerSettings(memoryStorage());
    const engine = new EqualizerEngine(audio, settings, { AudioContextClass: FakeContext, location });
    settings.setEnabled(true); engine.apply();
    await engine.setSink("usb-dac");
    assert.deepEqual(created[0].sinkCalls, ["usb-dac"]);
    assert.equal(engine.sinkWarning("usb-dac"), "");

    const noSink = fakeContextClass({ sink: false });
    const audio2 = fakeAudio();
    const settings2 = new EqualizerSettings(memoryStorage());
    const engine2 = new EqualizerEngine(audio2, settings2, { AudioContextClass: noSink.FakeContext, location });
    await engine2.setSink("usb-dac");
    settings2.setEnabled(true); engine2.apply();
    assert.equal(noSink.created.length, 0, "does not capture audio that would lose the chosen DAC");
    assert.match(engine2.message, /System default/);
});

test("missing Web Audio support leaves playback untouched", () => {
    const audio = fakeAudio();
    const settings = new EqualizerSettings(memoryStorage());
    const engine = new EqualizerEngine(audio, settings, { AudioContextClass: undefined, location });
    settings.setEnabled(true); engine.apply();
    assert.equal(engine.attached, false);
    assert.equal(engine.needsSameOriginSources, false);
    assert.match(engine.message, /unavailable/);
});
