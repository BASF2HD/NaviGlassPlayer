import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { matchesRadioQuery, radioDirectorySearchTerms } from "../public/radio-search.js";
import { playbackStep } from "../public/playback-order.js";

const source = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

function station(id, title = id, extra = {}) {
    return { kind: "radio", id, key: `radio:${id}`, title, streamUrl: `https://example.com/${id}`, ...extra };
}

function fixture(browseEntries = []) {
    const state = {
        browseMode: "radio", browseIndex: 0, activeEntryKey: browseEntries[0]?.key,
        savedRadioStations: browseEntries, settings: { repeatMode: "off", shuffle: false },
    };
    const played = [];
    const centered = [];
    const context = {
        state, browseEntries, BROWSE_MODE: { RADIO: "radio" }, URL, matchesRadioQuery, playbackStep,
        pickText: (value) => value || "",
        sortSearchEntries: (entries) => entries,
        ensureTextures() {}, updateUI() {}, positionInfoPanel() {},
        navigateTo(index) { centered.push(index); },
        async playTrackList(queue, index) {
            state.playbackIndex = index;
            state.currentTrack = queue[index];
            played.push(state.currentTrack.id);
            context.syncBrowseToTrack(state.currentTrack);
        },
    };
    runInNewContext([
        section("function radioStationStreamIdentity(", "function radioStationMutationKey("),
        section("function mergeRadioSearchResults(", "function applyCoverEntries("),
        section("function entryContainsPlaybackTrack(", "async function playAdjacentBrowseEntry("),
        section("function syncBrowseToTrack(", "function animateBrowseBackToTrack("),
        section("async function getPlaybackContextForEntry(", "async function playTrackList("),
        section("async function cmdPrev(", "function previewSeekFromClientX("),
    ].join("\n"), context);
    return { state, context, played, centered };
}

test("radio search can match a reordered station name and search directory language or tags", () => {
    assert.equal(matchesRadioQuery("Tamil Sun FM", "sun-tamil-radio"), true);
    assert.equal(matchesRadioQuery("Tamil Sun FM", "Sun FM", "Tamil"), true);
    assert.equal(matchesRadioQuery("Tamil Sun FM", "Sun FM", "English"), false);
    assert.deepEqual(radioDirectorySearchTerms("Tamil Sun FM"), [{ name: "Tamil Sun FM" }, { name: "sun" }]);
    assert.deepEqual(radioDirectorySearchTerms("Tamil"), [{ name: "Tamil" }, { language: "Tamil" }, { tag: "Tamil" }]);
});

test("saved stations appear even if the directory omits them and keep their saved name when matched", () => {
    const saved = station("saved", "Tamil Sun FM");
    const unrelated = station("unrelated", "Tamil Hits");
    const directory = station("directory", "sun-tamil-radio", {
        originalStreamUrl: saved.streamUrl, iconUrl: "/api/radio/icon?token=demo",
    });
    const { context } = fixture([saved, unrelated]);
    assert.deepEqual(Array.from(context.mergeRadioSearchResults([], [saved, unrelated], "Tamil Sun FM")), [saved]);
    const [result, duplicate] = context.mergeRadioSearchResults([directory], [saved], "Tamil Sun FM");
    assert.equal(duplicate, undefined);
    assert.equal(result.title, saved.title);
    assert.equal(result.iconUrl, directory.iconUrl);
    assert.equal(context.getSavedRadioStation(result), saved);
});

test("radio transport keeps advancing and centres each playing station even before the prior scroll settles", async () => {
    const entries = ["a", "b", "c", "d"].map((id) => station(id));
    const { context, state, played, centered } = fixture(entries);
    const first = await context.getPlaybackContextForEntry(entries[0]);
    state.playbackQueue = first.tracks;
    state.playbackOrder = [0, 1, 2, 3];
    state.playbackQueueKey = first.key;
    await context.playTrackList(first.tracks, first.startIndex);
    await context.cmdNext();
    await context.cmdNext();
    await context.cmdNext();
    await context.cmdPrev();
    assert.deepEqual(played, ["a", "b", "c", "d", "c"]);
    assert.deepEqual(centered, [1, 2, 3, 2]);
    assert.equal(context.hasAdjacentBrowseEntry(entries[3], 1), false);
    assert.equal(context.hasAdjacentBrowseEntry(station("other"), 1), false);
});
