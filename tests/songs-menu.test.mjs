import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { albumTitleYearIdentity, normalizeAlbumGroupTitle } from "../public/album-identity.js";

const source = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

function fixture() {
    const tracks = [
        { kind: "song", id: "old", title: "Old", album: "Old Album", year: "1991", starred: true },
        { kind: "song", id: "new-one", title: "New One", album: "New Album", year: "2022", starred: true },
        { kind: "song", id: "new-two", title: "New Two", album: "New Album", year: "2022", starred: false },
    ];
    const state = {
        connected: true, browseMode: "songs", settings: {
            songsBrowseScope: "all", songsDisplayMode: "song", songsBrowseSort: "year-desc",
        },
    };
    const dropdown = { innerHTML: "", addEventListener(_, handler) { this.click = handler; } };
    const context = {
        state, elements: { songsDropdown: dropdown }, browseEntries: tracks,
        BROWSE_MODE: { SONGS: "songs", STARRED: "starred", SEARCH: "search" },
        TRACK_DISPLAY_MODE: { ALBUM: "album", SONG: "song" },
        BROWSE_CACHE_SCHEMA_VERSION: 8,
        browseCountFailed: false, progressiveAlbumLoad: null,
        alphaCollator: new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }),
        pickText: (...values) => values.find((value) => String(value || "").trim()) || "",
        isUnknownAlbumTitle: (title) => normalizeAlbumGroupTitle(title) === "unknown album",
        albumTitleYearIdentity, normalizeAlbumGroupTitle,
        normalizeBrowseSort: (sort) => sort,
        fetchLibrarySongTracks: async () => tracks,
        fetchStarredSongs: async () => tracks.filter((track) => track.starred),
        ensureAlbumDetails: () => assert.fail("The known album metadata should be sufficient"),
        getBrowseEntryCacheKey: () => ["songs", state.settings.songsBrowseScope,
            state.settings.songsDisplayMode, state.settings.songsBrowseSort, 0].join("|"),
        renderSortOptions: () => "", renderDropdownCheck: (checked) => checked ? "✓" : "",
        finalizeBrowseDropdown: (_, __, count) => { dropdown.count = count; },
        saveSettings() {},
        renderBrowseMenus() { context.renderSongsDropdown(); },
        async reloadBrowseEntries() {
            const entries = await context.fetchSongs();
            context.browseEntries = context.sortBrowseEntriesForCurrentMode(entries);
            context.browseCountKey = context.getBrowseEntryCacheKey();
        },
        async setBrowseMode(mode) {
            state.browseMode = mode;
            await context.reloadBrowseEntries();
            context.renderBrowseMenus();
        },
    };
    context.browseCountKey = context.getBrowseEntryCacheKey();
    runInNewContext([
        section("async function buildAlbumGroupEntries(", "function groupAlbumEntriesByTitle("),
        section("async function fetchSongs(", "async function fetchArtistSongs("),
        section("function browseSortText(", "function sortDrawerItemsAtoZ("),
        section("function browseModeFromCacheKey(", "function getBrowseEntryCache("),
        section("function getBrowseMenuCountText(", "function getMoreBrowseCountMode("),
        section("function renderSongsDropdown(", "function renderArtistDropdown("),
        section('    elements.songsDropdown.addEventListener("click",', '    elements.moreDropdown.addEventListener("click",'),
    ].join("\n"), context);

    function click(selector, dataset) {
        return dropdown.click({
            stopPropagation() {},
            target: { closest: (match) => selector === match ? { dataset } : null },
        });
    }
    function checked(attribute) {
        const button = dropdown.innerHTML.match(new RegExp('<button[^>]*' + attribute + '[^>]*>'))?.[0];
        assert.ok(button, attribute);
        return button.includes('aria-pressed="true"') && button.includes("is-selected");
    }
    return { context, state, dropdown, checked, click, tracks };
}

test("All Songs and Favourite switch scope independently of the Group by album toggle", async () => {
    const { context, state, dropdown, checked, click } = fixture();
    const group = () => click("button[data-display-action='songs-display']", {});
    const scope = (songsScope) => click("button[data-songs-scope]", { songsScope });
    const allChecked = () => checked('data-songs-scope="all"');
    const favouriteChecked = () => checked('data-songs-scope="favourite"');
    const groupedChecked = () => checked('data-display-action="songs-display"');

    await group();
    assert.equal(allChecked(), true);
    assert.equal(groupedChecked(), true);
    assert.equal(favouriteChecked(), false);
    assert.equal(dropdown.count, "3");
    assert.deepEqual(Array.from(context.browseEntries, (entry) => entry.title), ["New Album", "Old Album"]);
    assert.equal(context.browseEntries[0].groupTracks.length, 2);

    await scope("favourite");
    assert.equal(favouriteChecked(), true);
    assert.equal(groupedChecked(), true);
    assert.equal(allChecked(), false);
    assert.equal(dropdown.count, "2");
    assert.equal(context.browseEntries[0].groupTracks.length, 1);

    await scope("all");
    assert.equal(allChecked(), true);
    assert.equal(groupedChecked(), true);
    assert.equal(dropdown.count, "3");

    await group();
    assert.equal(allChecked(), true);
    assert.equal(groupedChecked(), false);
    assert.equal(context.browseEntries.length, 3);
    await scope("favourite");
    assert.equal(favouriteChecked(), true);
    assert.equal(groupedChecked(), false);
    assert.equal(dropdown.count, "2");
    assert.equal(state.settings.songsBrowseSort, "year-desc");
    await scope("all");
    assert.equal(allChecked(), true);
    assert.equal(groupedChecked(), false);
    assert.equal(dropdown.count, "3");
});

test("An in-flight grouped fetch keeps its requested display even if grouping is toggled", async () => {
    const { context, state, tracks } = fixture();
    let finish;
    context.fetchLibrarySongTracks = () => new Promise((resolve) => { finish = resolve; });
    state.settings.songsDisplayMode = "album";
    const loading = context.fetchSongs();
    state.settings.songsDisplayMode = "song";
    finish(tracks);
    const result = await loading;
    assert.equal(result.length, 2);
    assert.equal(result[0].kind, "album");
});

test("Songs cache rejects entries from a different scope or grouping", async () => {
    const { context, state } = fixture();
    state.settings.songsDisplayMode = "album";
    const entries = await context.fetchSongs();
    const cache = { cacheSchema: 8, mode: "songs", entries };
    assert.equal(context.isBrowseCacheValueValid("songs|all|album|year-desc|0", cache), true);
    assert.equal(context.isBrowseCacheValueValid("songs|favourite|album|year-desc|0", cache), false);
    assert.equal(context.isBrowseCacheValueValid("songs|all|song|year-desc|0", cache), false);
});
