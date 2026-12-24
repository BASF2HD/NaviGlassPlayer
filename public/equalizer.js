// Built-in 10-band graphic equalizer. Processes the existing <audio> element in-page via Web Audio;
// it never replaces the element, its source, or the playback queue.

export const EQ_STORAGE_KEY = "naviglass-equalizer";
export const EQ_FREQUENCIES = Object.freeze([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
export const EQ_GAIN_MIN = -12;
export const EQ_GAIN_MAX = 12;
export const EQ_PREAMP_MIN = -12;
export const EQ_PREAMP_MAX = 6;
export const EQ_Q = 1.41;
export const EQ_RAMP_SECONDS = 0.015;   // Parameter smoothing time constant (no zipper noise).
export const EQ_BYPASS_SECONDS = 0.012; // Dry/wet crossfade time constant (~40 ms to settle).
const MAX_CUSTOM_PRESETS = 50;
const SOFT_CLIP_KNEE = 0.89;           // ≈ -1 dBFS; the waveshaper is exactly linear below this.
const SOFT_CLIP_INPUT_SCALE = 0.5;     // Lets the curve cover ±2.0 (+6 dB) before clamping.

export const EQ_BUILTIN_PRESETS = Object.freeze([
    { id: "flat", name: "Flat", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    { id: "bass-boost", name: "Bass Boost", bands: [6, 5.5, 4.5, 3, 1, 0, 0, 0, 0, 0] },
    { id: "treble-boost", name: "Treble Boost", bands: [0, 0, 0, 0, 0, 1, 2.5, 4, 5, 6] },
    { id: "vocal", name: "Vocal", bands: [-2, -2, -1, 0, 2, 3.5, 3.5, 2, 0, -1] },
    { id: "rock", name: "Rock", bands: [5, 4, 3, 1, -1, -1, 1, 3, 4, 4.5] },
    { id: "electronic", name: "Electronic", bands: [5, 4.5, 1.5, 0, -2, 1.5, 1, 1.5, 4, 5] },
    { id: "classical", name: "Classical", bands: [4, 3, 2.5, 2, -1, -1, 0, 2, 3, 3.5] },
].map((preset) => Object.freeze({ ...preset, preamp: 0, builtIn: true, bands: Object.freeze(preset.bands) })));

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const roundHalf = (value) => Math.round(value * 2) / 2;
const dbToGain = (db) => Math.pow(10, db / 20);
export const clampBand = (value) => roundHalf(clamp(Number(value) || 0, EQ_GAIN_MIN, EQ_GAIN_MAX));
export const clampPreamp = (value) => roundHalf(clamp(Number(value) || 0, EQ_PREAMP_MIN, EQ_PREAMP_MAX));
const flatBands = () => EQ_FREQUENCIES.map(() => 0);

function bandType(index) {
    return index === 0 ? "lowshelf" : index === EQ_FREQUENCIES.length - 1 ? "highshelf" : "peaking";
}

/** Biquad coefficients exactly as the Web Audio spec defines them (RBJ cookbook, shelf slope S = 1). */
function biquadCoefficients(type, frequency, gainDb, q, sampleRate) {
    const A = Math.pow(10, gainDb / 40);
    const w0 = 2 * Math.PI * frequency / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    if (type === "peaking") {
        const alpha = sin / (2 * q);
        return [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
    }
    const alpha = sin / 2 * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * alpha;
    if (type === "lowshelf") {
        return [A * ((A + 1) - (A - 1) * cos + k), 2 * A * ((A - 1) - (A + 1) * cos), A * ((A + 1) - (A - 1) * cos - k),
            (A + 1) + (A - 1) * cos + k, -2 * ((A - 1) + (A + 1) * cos), (A + 1) + (A - 1) * cos - k];
    }
    return [A * ((A + 1) + (A - 1) * cos + k), -2 * A * ((A - 1) + (A + 1) * cos), A * ((A + 1) + (A - 1) * cos - k),
        (A + 1) - (A - 1) * cos + k, 2 * ((A - 1) - (A + 1) * cos), (A + 1) - (A - 1) * cos - k];
}

function magnitude([b0, b1, b2, a0, a1, a2], w) {
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2);
    const dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
    return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** Combined response (dB) of the whole filter chain at the given frequencies. */
export function equalizerResponseDb(bands, frequencies, sampleRate = 48000) {
    const coefficients = EQ_FREQUENCIES.map((f, i) => biquadCoefficients(bandType(i), f, Number(bands[i]) || 0, EQ_Q, sampleRate));
    return frequencies.map((f) => {
        const w = 2 * Math.PI * f / sampleRate;
        return 20 * Math.log10(coefficients.reduce((gain, c) => gain * magnitude(c, w), 1));
    });
}

const RESPONSE_GRID = (() => {
    const grid = [...EQ_FREQUENCIES];
    for (let i = 0; i <= 240; i += 1) grid.push(20 * Math.pow(1000, i / 240));
    return grid;
})();

/** Negative dB that cancels the loudest point of the curve, so boosts never push the signal over 0 dBFS. */
export function autoHeadroomDb(bands, sampleRate = 48000) {
    if (!bands.some((gain) => gain > 0)) return 0;
    const nyquist = sampleRate / 2;
    const peak = Math.max(...equalizerResponseDb(bands, RESPONSE_GRID.filter((f) => f < nyquist * 0.98), sampleRate));
    return peak > 0 ? -Math.ceil(peak * 10) / 10 : 0;
}

/** Transparent below -1 dBFS, smoothly saturating to a hard ceiling of 1.0 above it. */
export function softClipCurve(size = 8193) {
    const curve = new Float32Array(size);
    for (let i = 0; i < size; i += 1) {
        const x = (i / (size - 1)) * 2 - 1;
        const input = x / SOFT_CLIP_INPUT_SCALE;
        const magnitudeIn = Math.abs(input);
        const out = magnitudeIn <= SOFT_CLIP_KNEE ? magnitudeIn
            : SOFT_CLIP_KNEE + (1 - SOFT_CLIP_KNEE) * Math.tanh((magnitudeIn - SOFT_CLIP_KNEE) / (1 - SOFT_CLIP_KNEE));
        curve[i] = Math.sign(input) * Math.min(1, out);
    }
    return curve;
}

function sanitizeBands(value) {
    return Array.isArray(value) && value.length === EQ_FREQUENCIES.length ? value.map(clampBand) : null;
}

function sanitizeName(value) {
    return String(value || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40);
}

/** Persistent EQ state, presets and custom presets. Pure data, no Web Audio. */
export class EqualizerSettings {
    constructor(storage) {
        this.storage = storage;
        this.enabled = false;
        this.bands = flatBands();
        this.preamp = 0;
        this.presetId = "flat";
        this.custom = [];
        try {
            const saved = JSON.parse(storage?.getItem(EQ_STORAGE_KEY) || "null");
            if (saved && typeof saved === "object") {
                this.enabled = saved.enabled === true;
                this.bands = sanitizeBands(saved.bands) || this.bands;
                this.preamp = clampPreamp(saved.preamp);
                this.custom = (Array.isArray(saved.custom) ? saved.custom : [])
                    .map((preset) => ({ id: String(preset?.id || ""), name: sanitizeName(preset?.name), bands: sanitizeBands(preset?.bands), preamp: clampPreamp(preset?.preamp) }))
                    .filter((preset) => /^custom-[a-z0-9-]{1,40}$/.test(preset.id) && preset.name && preset.bands)
                    .slice(0, MAX_CUSTOM_PRESETS);
                const presetId = String(saved.presetId ?? "flat");
                this.presetId = presetId === "" || this.findPreset(presetId) ? presetId : "";
            }
        } catch { /* Storage may be unavailable or corrupt; fall back to flat. */ }
    }
    get presets() { return [...EQ_BUILTIN_PRESETS, ...this.custom]; }
    findPreset(id) { return this.presets.find((preset) => preset.id === id) || null; }
    snapshot() {
        return { enabled: this.enabled, bands: [...this.bands], preamp: this.preamp, presetId: this.presetId,
            custom: this.custom.map((preset) => ({ ...preset, bands: [...preset.bands] })) };
    }
    save() {
        try { this.storage?.setItem(EQ_STORAGE_KEY, JSON.stringify(this.snapshot())); }
        catch { /* Settings still apply for this session. */ }
    }
    setEnabled(enabled) { this.enabled = enabled === true; }
    setBand(index, gain) {
        if (!Number.isInteger(index) || index < 0 || index >= EQ_FREQUENCIES.length) return;
        this.bands[index] = clampBand(gain);
        this.presetId = this.matchingPresetId();
    }
    setPreamp(gain) { this.preamp = clampPreamp(gain); this.presetId = this.matchingPresetId(); }
    matchingPresetId() {
        const current = this.findPreset(this.presetId);
        if (current && current.preamp === this.preamp && current.bands.every((gain, i) => gain === this.bands[i])) return current.id;
        return "";
    }
    applyPreset(id) {
        const preset = this.findPreset(id);
        if (!preset) return false;
        this.bands = [...preset.bands];
        this.preamp = preset.preamp;
        this.presetId = preset.id;
        return true;
    }
    reset() { return this.applyPreset("flat"); }
    savePreset(name) {
        const clean = sanitizeName(name);
        if (!clean) throw new Error("Enter a preset name.");
        const existing = this.custom.find((preset) => preset.name.toLocaleLowerCase() === clean.toLocaleLowerCase());
        if (EQ_BUILTIN_PRESETS.some((preset) => preset.name.toLocaleLowerCase() === clean.toLocaleLowerCase()))
            throw new Error("That name is used by a built-in preset.");
        if (!existing && this.custom.length >= MAX_CUSTOM_PRESETS) throw new Error("Delete a custom preset before saving another.");
        const preset = existing || { id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: clean };
        preset.name = clean;
        preset.bands = [...this.bands];
        preset.preamp = this.preamp;
        if (!existing) this.custom.push(preset);
        this.presetId = preset.id;
        return preset;
    }
    deletePreset(id) {
        const index = this.custom.findIndex((preset) => preset.id === id);
        if (index < 0) return false;
        this.custom.splice(index, 1);
        if (this.presetId === id) this.presetId = "";
        return true;
    }
}

function isSameOrigin(url, base) {
    if (!url) return true;
    try { return new URL(url, base).origin === new URL(base).origin; }
    catch { return false; }
}

/**
 * Web Audio graph:
 *   element → source ─┬─ dry ───────────────────────────────────────────── ┐
 *                     └─ preamp → 10 × biquad → soft clip(scale→shaper) → wet ┴→ destination
 * The graph is only created the first time the EQ is switched on. Browsers cannot detach an element from
 * Web Audio once captured, so afterwards "Off" is a pure dry pass-through via a short crossfade.
 */
export class EqualizerEngine {
    constructor(audio, settings, {
        AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext,
        location = globalThis.location,
        userActivation = globalThis.navigator?.userActivation,
        changed = () => {},
    } = {}) {
        this.audio = audio;
        this.settings = settings;
        this.AudioContextClass = AudioContextClass;
        this.baseUrl = location?.href || "http://localhost/";
        this.userActivation = userActivation;
        this.changed = changed;
        this.context = null;
        this.nodes = null;
        this.sinkId = audio?.sinkId || "";
        this.message = "";
        this.supported = typeof AudioContextClass === "function";
        this.contextSinkSupported = this.supported && typeof AudioContextClass.prototype?.setSinkId === "function";
        this.onMediaEvent = () => this.maybeAttach();
        this.onPlay = () => { this.maybeAttach(); this.resume(); };
        for (const name of ["loadstart", "loadedmetadata", "canplay"]) audio?.addEventListener?.(name, this.onMediaEvent);
        audio?.addEventListener?.("play", this.onPlay);
        audio?.addEventListener?.("playing", this.onPlay);
    }
    get attached() { return !!this.nodes; }
    /** True once audio is (or is about to be) routed through Web Audio, so sources must stay same-origin. */
    get needsSameOriginSources() { return this.attached || (this.supported && this.settings.enabled); }
    get blockedBySink() { return !!this.sinkId && !this.contextSinkSupported; }
    emit() { this.changed(this); }

    currentSource() { return this.audio?.currentSrc || this.audio?.src || ""; }

    canAttachNow() {
        if (!this.supported || this.attached) return false;
        if (this.blockedBySink) return false;
        // Cross-origin media is silent inside Web Audio; wait for the next same-origin source instead.
        if (!isSameOrigin(this.currentSource(), this.baseUrl)) return false;
        return true;
    }

    maybeAttach() {
        if (!this.settings.enabled || this.attached) return;
        if (this.userActivation && this.userActivation.hasBeenActive === false) return;
        if (this.canAttachNow()) this.attach();
        else this.updateMessage();
    }

    attach() {
        if (this.attached) return true;
        let context;
        try {
            context = new this.AudioContextClass({ latencyHint: "playback" });
            const source = context.createMediaElementSource(this.audio);
            const dry = context.createGain();
            const wet = context.createGain();
            const preamp = context.createGain();
            const clipIn = context.createGain();
            const shaper = context.createWaveShaper();
            const filters = EQ_FREQUENCIES.map((frequency, index) => {
                const filter = context.createBiquadFilter();
                filter.type = bandType(index);
                filter.frequency.value = frequency;
                filter.Q.value = EQ_Q;
                filter.gain.value = 0;
                return filter;
            });
            dry.gain.value = 1;
            wet.gain.value = 0;
            clipIn.gain.value = SOFT_CLIP_INPUT_SCALE;
            shaper.curve = softClipCurve();
            shaper.oversample = "none";
            source.connect(dry);
            dry.connect(context.destination);
            source.connect(preamp);
            filters.reduce((previous, filter) => { previous.connect(filter); return filter; }, preamp).connect(clipIn);
            clipIn.connect(shaper);
            shaper.connect(wet);
            wet.connect(context.destination);
            this.context = context;
            this.nodes = { source, dry, wet, preamp, clipIn, shaper, filters };
        } catch (error) {
            try { context?.close?.(); } catch { /* ignore */ }
            this.supported = false;
            this.message = "Equalizer is unavailable in this browser. Playback continues without it.";
            this.emit();
            return false;
        }
        context.addEventListener?.("statechange", () => {
            if (context.state !== "running" && this.audio && !this.audio.paused) this.resume();
        });
        if (this.sinkId && this.contextSinkSupported) context.setSinkId(this.sinkId).catch(() => {});
        this.resume();
        this.apply();
        return true;
    }

    resume() {
        if (this.context && this.context.state !== "running" && this.context.state !== "closed") {
            this.context.resume?.().catch?.(() => {});
        }
    }

    ramp(param, value, timeConstant = EQ_RAMP_SECONDS) {
        const now = this.context.currentTime;
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.setTargetAtTime(value, now, timeConstant);
    }

    headroomDb() { return autoHeadroomDb(this.settings.bands, this.context?.sampleRate || 48000); }

    /** Pushes the current settings into the graph with smoothing; never touches the media element. */
    apply() {
        if (this.settings.enabled && !this.attached) this.maybeAttach();
        if (!this.attached) { this.updateMessage(); this.emit(); return; }
        const { filters, preamp, dry, wet } = this.nodes;
        filters.forEach((filter, i) => this.ramp(filter.gain, this.settings.bands[i]));
        this.ramp(preamp.gain, dbToGain(this.settings.preamp + this.headroomDb()));
        const on = this.settings.enabled && !this.blockedBySink;
        this.ramp(wet.gain, on ? 1 : 0, EQ_BYPASS_SECONDS);
        this.ramp(dry.gain, on ? 0 : 1, EQ_BYPASS_SECONDS);
        this.updateMessage();
        this.emit();
    }

    updateMessage() {
        if (!this.supported) this.message ||= "Equalizer is unavailable in this browser.";
        else if (this.blockedBySink) this.message = "This browser can't route the equalizer to the selected output. Choose System default to use the EQ.";
        else if (this.settings.enabled && !this.attached && !isSameOrigin(this.currentSource(), this.baseUrl))
            this.message = "The equalizer starts with the next song or station.";
        else this.message = "";
    }

    /** Called by audio output selection so processed audio follows the chosen DAC. */
    async setSink(id) {
        this.sinkId = String(id || "");
        if (this.context && this.contextSinkSupported) {
            try { await this.context.setSinkId(this.sinkId); } catch { /* Output module reports device errors. */ }
        }
        this.apply();
    }

    /** Message for the output panel when an attached graph cannot follow the element's sink. */
    sinkWarning(id) {
        return id && this.attached && !this.contextSinkSupported
            ? "Equalizer audio stays on the system default in this browser. Reload the page with the EQ off to use this output." : "";
    }
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

const formatDb = (db) => `${db > 0 ? "+" : ""}${Number(db).toFixed(Math.abs(db % 1) > 0 ? 1 : 0)} dB`;
const formatFrequency = (f) => (f >= 1000 ? `${f / 1000}k` : String(f));

/** Builds the Settings → Equalizer section. Mirrors the audio output panel's DOM/class conventions. */
export function createEqualizerSettings(engine) {
    const settings = engine.settings;
    const root = element("div", "equalizer-settings");
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", "Equalizer");

    const header = element("div", "settings-summary");
    const title = element("span", "browse-dropdown-label", "Enable equalizer");
    const toggle = element("button", "settings-step-btn equalizer-toggle");
    toggle.type = "button";
    header.append(title, toggle);

    const presetLabel = element("label", "equalizer-field-label", "Preset");
    const preset = element("select", "equalizer-preset");
    preset.id = "equalizer-preset-select";
    presetLabel.htmlFor = preset.id;

    const bandsRow = element("div", "equalizer-bands");
    const bandControls = EQ_FREQUENCIES.map((frequency, index) => {
        const band = element("div", "equalizer-band");
        const value = element("span", "equalizer-band-value");
        const input = element("input", "equalizer-slider");
        Object.assign(input, { type: "range", min: String(EQ_GAIN_MIN), max: String(EQ_GAIN_MAX), step: "0.5" });
        input.id = `equalizer-band-${index}`;
        input.dataset.band = String(index);
        input.setAttribute("aria-label", `${formatFrequency(frequency)} Hz`);
        const label = element("label", "equalizer-band-label", formatFrequency(frequency));
        label.htmlFor = input.id;
        band.append(value, input, label);
        bandsRow.append(band);
        return { input, value };
    });

    const preampRow = element("div", "equalizer-preamp");
    const preampLabel = element("label", "equalizer-field-label", "Preamp");
    const preampInput = element("input", "equalizer-preamp-slider");
    Object.assign(preampInput, { type: "range", min: String(EQ_PREAMP_MIN), max: String(EQ_PREAMP_MAX), step: "0.5" });
    preampInput.id = "equalizer-preamp";
    preampLabel.htmlFor = preampInput.id;
    const preampValue = element("span", "equalizer-band-value");
    preampRow.append(preampLabel, preampInput, preampValue);

    const actions = element("div", "settings-stepper equalizer-actions");
    const makeButton = (text) => { const b = element("button", "settings-step-btn", text); b.type = "button"; actions.append(b); return b; };
    const reset = makeButton("Reset to Flat");
    const save = makeButton("Save preset…");
    const remove = makeButton("Delete preset");

    const headroom = element("p", "audio-output-hint equalizer-headroom");
    const status = element("p", "audio-output-status");
    status.setAttribute("role", "status");
    root.append(header, presetLabel, preset, bandsRow, preampRow, actions, headroom, status);

    let flash = "";
    const setProgress = (input, value, min, max) => {
        input.style.setProperty("--eq-progress", `${((value - min) / (max - min)) * 100}%`);
    };

    function renderPresets() {
        const options = [];
        if (!settings.presetId) options.push(new Option("Custom (unsaved)", ""));
        const builtIn = document.createElement("optgroup"); builtIn.label = "Built-in";
        for (const p of EQ_BUILTIN_PRESETS) builtIn.append(new Option(p.name, p.id));
        options.push(builtIn);
        if (settings.custom.length) {
            const custom = document.createElement("optgroup"); custom.label = "My presets";
            for (const p of settings.custom) custom.append(new Option(p.name, p.id));
            options.push(custom);
        }
        preset.replaceChildren(...options);
        preset.value = settings.presetId;
    }

    function render() {
        const on = settings.enabled;
        toggle.textContent = on ? "On" : "Off";
        toggle.classList.toggle("is-active", on);
        toggle.setAttribute("aria-pressed", String(on));
        toggle.disabled = !engine.supported;
        root.classList.toggle("is-bypassed", !on);
        renderPresets();
        bandControls.forEach(({ input, value }, i) => {
            const gain = settings.bands[i];
            if (document.activeElement !== input || Number(input.value) !== gain) input.value = String(gain);
            value.textContent = `${gain > 0 ? "+" : ""}${gain}`;
            input.setAttribute("aria-valuetext", formatDb(gain));
            setProgress(input, gain, EQ_GAIN_MIN, EQ_GAIN_MAX);
        });
        preampInput.value = String(settings.preamp);
        preampValue.textContent = formatDb(settings.preamp);
        setProgress(preampInput, settings.preamp, EQ_PREAMP_MIN, EQ_PREAMP_MAX);
        remove.disabled = !settings.custom.some((p) => p.id === settings.presetId);
        const auto = engine.headroomDb();
        headroom.textContent = auto < 0 ? `Clipping protection: ${formatDb(auto)} automatic headroom.` : "Boosts get automatic headroom so audio never clips.";
        status.textContent = flash || engine.message;
    }

    const commit = () => { settings.save(); engine.apply(); };
    toggle.addEventListener("click", () => {
        settings.setEnabled(!settings.enabled);
        flash = "";
        if (settings.enabled && !engine.attached) engine.maybeAttach();
        commit();
    });
    preset.addEventListener("change", () => { if (settings.applyPreset(preset.value)) { flash = ""; commit(); } });
    bandsRow.addEventListener("input", (event) => {
        const index = Number(event.target?.dataset?.band);
        if (!Number.isInteger(index)) return;
        settings.setBand(index, event.target.value);
        engine.apply(); // Real-time, smoothed; persisted on "change".
    });
    bandsRow.addEventListener("change", () => settings.save());
    preampInput.addEventListener("input", () => { settings.setPreamp(preampInput.value); engine.apply(); });
    preampInput.addEventListener("change", () => settings.save());
    reset.addEventListener("click", () => { settings.reset(); flash = ""; commit(); });
    save.addEventListener("click", () => {
        const current = settings.custom.find((p) => p.id === settings.presetId);
        const name = window.prompt("Save equalizer preset as:", current?.name || "");
        if (name == null) return;
        try { const saved = settings.savePreset(name); flash = `Saved “${saved.name}”.`; commit(); }
        catch (error) { flash = error.message; render(); }
    });
    remove.addEventListener("click", () => {
        const current = settings.custom.find((p) => p.id === settings.presetId);
        if (!current || !window.confirm(`Delete the equalizer preset “${current.name}”? Your current sound stays the same.`)) return;
        settings.deletePreset(current.id);
        flash = `Deleted “${current.name}”.`;
        commit();
    });
    // Keep arrow keys on sliders/select from reaching the global cover-flow shortcuts.
    root.addEventListener("keydown", (event) => { if (event.key !== "Escape") event.stopPropagation(); });

    const previousChanged = engine.changed;
    engine.changed = (value) => { previousChanged(value); render(); };
    render();
    return root;
}

export function createEqualizer(audio, options = {}) {
    let storage; try { storage = window.localStorage; } catch { /* private mode */ }
    const settings = new EqualizerSettings(storage);
    const engine = new EqualizerEngine(audio, settings, options);
    const element = createEqualizerSettings(engine);
    return { settings, engine, element };
}
