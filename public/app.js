import {
    initScene,
    setAlbumData,
    setTextureAtIndex,
    navigateTo,
    jumpTo,
    renderOnce,
    onSnap,
    loadTexture,
    textureFromCanvas,
    getDefaultTexture,
    getSideCount,
    getActiveCoverBounds,
    getCenterCoverMetrics,
    setCaptionReserveHeight,
    setNaviGlassPlayerOffsetY,
    worldToScreenX,
    worldToScreenY,
} from "./renderer.js";
import {
    albumReleaseYearsMatch,
    albumTitleYearIdentity,
    normalizeAlbumGroupTitle,
} from "./album-identity.js?v=1";
import { resolveVerticalMenuPlacement } from "./context-menu-position.js?v=1";
import { matchesRadioQuery } from "./radio-search.js?v=1";
import {
    resolveDrawerDisplayNumber,
    stepDrawerSelectionIndex,
} from "./drawer-navigation.js?v=1";
import { audioStreamParams, isTimeInRanges, needsSeekRecovery, streamElapsed, streamDuration, needsServerOffsetSeek } from "./audio-seek.js?v=3";
import { browserPlaybackProfile, createPlaybackDecisions, decisionStreamParams } from "./navidrome-playback.js?v=2";
import { normalizeRepeatMode, nextRepeatMode, buildPlaybackOrder, playbackStep, samePlaybackQueue } from "./playback-order.js?v=1";
import { createAudioOutputSettings } from "./audio-output.js?v=3";
import { createEqualizer } from "./equalizer.js?v=4";
import { metadataText, readMusicMetadata, commonAlbumYear, albumTitleWithYear, readRadioStreamMetadata } from "./music-metadata.js?v=4";
import { createRequestQueue } from "./request-queue.js?v=1";

const STORAGE_KEY = "naviglassplayer-settings";
const LEGACY_SESSION_PASSWORD_KEY = "naviglassplayer-session-password";
const DEFAULT_SERVER_URL = "http://100.121.7.84:4533";
const LEGACY_DEFAULT_SERVER_URL = "http://127.0.0.1:4533";
const CLIENT_NAME = "naviglassplayer";
const API_VERSION = "1.16.1";
const UNLIMITED_BROWSE_LIMIT = 0;
const ALBUM_PAGE_SIZE = 200;
const ALBUM_APPEND_YIELD_MS = 0;
const SONG_PAGE_SIZE = 250;
const LARGE_BATCH_SIZE = 10000;
const MAX_BROWSE_ENTRY_CACHE_ITEMS = 16;
const MAX_HOT_TEXTURE_CACHE_ITEMS = 500;
const TEXTURE_PRELOAD_EXTRA_COVERS = 10;
const TEXTURE_PRELOAD_MAX_RADIUS = 32;
const DRAWER_DETAIL_PREFETCH_RADIUS = 6;
const DRAWER_DETAIL_PREFETCH_MAX_ALBUMS = 24;
const CACHE_DB_NAME = "naviglassplayer-cache";
const CACHE_DB_VERSION = 1;
const BROWSE_CACHE_STORE = "browseViews";
const ARTWORK_CACHE_STORE = "artwork";
const BROWSE_CACHE_SCHEMA_VERSION = 8;
const PERSISTENT_BROWSE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PERSISTENT_ARTWORK_ITEMS = 3500;
const STREAM_CACHE_SEEK_WAIT_MS = 45000;
const STREAM_CACHE_POLL_MS = 900;
const STREAM_CACHE_HANDOFF_POLL_MS = 1200;
const DEFAULT_FONT_SCALE = 1;
const MIN_FONT_SCALE = 0.5;
const MAX_FONT_SCALE = 1.6;
const MIN_YEAR = 1950;
const VALID_ALBUM_SHELVES = new Set([
    "alphabeticalByName",
    "alphabeticalByArtist",
    "recent",
    "newest",
    "frequent",
    "random",
    "highest",
]);
const TRACK_DISPLAY_MODE = Object.freeze({
    ALBUM: "album",
    SONG: "song",
});
const VALID_TRACK_DISPLAY_MODES = new Set(Object.values(TRACK_DISPLAY_MODE));
const alphaCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const BROWSE_MODE = Object.freeze({
    ALBUM: "album",
    SONGS: "songs",
    ARTIST: "artist",
    ALBUM_ARTIST: "albumArtist",
    COMPOSER: "composer",
    PLAYLIST: "playlist",
    SEARCH: "search",
    YEAR: "year",
    GENRE: "genre",
    RATING: "rating",
    STARRED: "starred",
    RADIO: "radio",
});

const DEFAULT_BROWSE_SORT = "year-desc";
const SORT_DEFAULTS_VERSION = 2;

const defaultSettings = {
    serverUrl: DEFAULT_SERVER_URL,
    username: "",
    password: "",
    shelf: "alphabeticalByName",
    albumLimit: UNLIMITED_BROWSE_LIMIT,
    fontScale: DEFAULT_FONT_SCALE,
    viewMode: BROWSE_MODE.ALBUM,
    selectedArtistId: "",
    selectedArtistName: "",
    selectedAlbumArtist: "",
    selectedComposer: "",
    artistPanel: "artist",
    artistBrowseSort: DEFAULT_BROWSE_SORT,
    artistDisplayMode: TRACK_DISPLAY_MODE.ALBUM,
    selectedPlaylistId: "",
    moreMode: "",
    selectedGenre: "",
    selectedYear: "",
    albumBrowseScope: "all",
    albumBrowseSort: DEFAULT_BROWSE_SORT,
    songsBrowseScope: "all",
    songsBrowseSort: DEFAULT_BROWSE_SORT,
    songsDisplayMode: TRACK_DISPLAY_MODE.ALBUM,
    playlistBrowseSort: DEFAULT_BROWSE_SORT,
    playlistDisplayMode: TRACK_DISPLAY_MODE.ALBUM,
    sortDefaultsVersion: SORT_DEFAULTS_VERSION,
    repeatMode: "off",
    shuffle: false,
};

const HEART_ICON_OUTLINE_PATH =
    "M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5 18.5 5 20 6.5 20 8.5c0 2.89-3.14 5.74-7.9 10.05z";
const HEART_ICON_FILLED_PATH =
    "m12 21.35-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54z";

const elements = {
    app: document.getElementById("app"),
    container: document.getElementById("naviglassplayer-container"),
    playbackStrip: document.getElementById("playback-strip"),
    infoPanel: document.getElementById("info-panel"),
    trackTitle: document.getElementById("track-title"),
    trackArtist: document.getElementById("track-artist"),
    trackAlbum: document.getElementById("track-album"),
    btnInfoMenu: document.getElementById("btn-info-menu"),
    btnInfoFavourite: document.getElementById("btn-info-favourite"),
    infoFavouriteIconPath: document.getElementById("info-favourite-icon-path"),
    infoContextMenu: document.getElementById("info-context-menu"),
    btnDrawer: document.getElementById("btn-drawer"),
    btnPrev: document.getElementById("btn-prev"),
    btnPlay: document.getElementById("btn-play"),
    btnFsPrev: document.getElementById("btn-fs-prev"),
    btnFsPlay: document.getElementById("btn-fs-play"),
    btnFsNext: document.getElementById("btn-fs-next"),
    fullscreenTransport: document.getElementById("fullscreen-transport"),
    btnBrowsePrev: document.getElementById("btn-browse-prev"),
    browseStrip: document.getElementById("browse-strip"),
    btnNext: document.getElementById("btn-next"),
    btnBrowseNext: document.getElementById("btn-browse-next"),
    btnDrawerClose: document.getElementById("btn-drawer-close"),
    btnDrawerFavourite: document.getElementById("btn-drawer-favourite"),
    songsDrawer: document.getElementById("songs-drawer"),
    songsDrawerBackdrop: document.getElementById("songs-drawer-backdrop"),
    songsDrawerCount: document.getElementById("songs-drawer-count"),
    songsDrawerEyebrow: document.getElementById("songs-drawer-eyebrow"),
    songsDrawerTitle: document.getElementById("songs-drawer-title"),
    songsDrawerSubtitle: document.getElementById("songs-drawer-subtitle"),
    drawerFavouriteIconPath: document.getElementById("drawer-favourite-icon-path"),
    songsTableWrap: document.querySelector("#songs-drawer .songs-table-wrap"),
    songsTableBody: document.getElementById("songs-table-body"),
    songDrawerContextMenu: document.getElementById("song-drawer-context-menu"),
    songInfoModal: document.getElementById("song-info-modal"),
    songInfoCard: document.querySelector("#song-info-modal .song-info-card"),
    songInfoContent: document.getElementById("song-info-content"),
    songInfoEyebrow: document.getElementById("song-info-eyebrow"),
    songInfoTitle: document.getElementById("song-info-title"),
    btnSongInfoClose: document.getElementById("btn-song-info-close"),
    iconPlay: document.getElementById("icon-play"),
    iconPause: document.getElementById("icon-pause"),
    iconFsPlay: document.getElementById("icon-fs-play"),
    iconFsPause: document.getElementById("icon-fs-pause"),
    seekTime: document.getElementById("seek-time"),
    seekTrack: document.getElementById("seek-track"),
    seekFill: document.getElementById("seek-fill"),
    seekHandle: document.getElementById("seek-handle"),
    btnRepeat: document.getElementById("btn-repeat"),
    repeatSongMark: document.getElementById("repeat-song-mark"),
    btnShuffle: document.getElementById("btn-shuffle"),
    btnSearch: document.getElementById("btn-search"),
    btnPlayerFullscreen: document.getElementById("btn-player-fullscreen"),
    searchPanel: document.getElementById("search-panel"),
    searchInput: document.getElementById("search-input"),
    btnSearchClear: document.getElementById("btn-search-clear"),
    btnSearchClose: document.getElementById("btn-search-close"),
    searchMeta: document.getElementById("search-meta"),
    searchResults: document.getElementById("search-results"),
    btnVolume: document.getElementById("btn-volume"),
    volumePopover: document.getElementById("volume-popover"),
    volumeIconPath: document.getElementById("volume-icon-path"),
    volumeSlider: document.getElementById("volume-slider"),
    controls: document.getElementById("controls"),
    controlsMain: document.getElementById("controls-main"),
    transport: document.getElementById("transport"),
    browseBarShell: document.getElementById("browse-bar-shell"),
    browseBar: document.getElementById("browse-bar"),
    statusOverlay: document.getElementById("status-overlay"),
    statusText: document.getElementById("status-text"),
    browseAlbum: document.getElementById("browse-album"),
    albumDropdown: document.getElementById("album-dropdown"),
    browseSongs: document.getElementById("browse-songs"),
    songsDropdown: document.getElementById("songs-dropdown"),
    browseArtist: document.getElementById("browse-artist"),
    artistDropdown: document.getElementById("artist-dropdown"),
    browsePlaylist: document.getElementById("browse-playlist"),
    playlistDropdown: document.getElementById("playlist-dropdown"),
    browseMore: document.getElementById("browse-more"),
    moreDropdown: document.getElementById("more-dropdown"),
    browseSettings: document.getElementById("browse-settings"),
    settingsDropdown: document.getElementById("settings-dropdown"),
    connectModal: document.getElementById("connect-modal"),
    equalizerModal: document.getElementById("equalizer-modal"),
    equalizerModalContent: document.getElementById("equalizer-modal-content"),
    btnEqualizerClose: document.getElementById("btn-equalizer-close"),
    connectUrlInput: document.getElementById("connect-url-input"),
    connectUsernameInput: document.getElementById("connect-username-input"),
    connectPasswordInput: document.getElementById("connect-password-input"),
    btnConnectPasswordToggle: document.getElementById("btn-connect-password-toggle"),
    connectHelper: document.getElementById("connect-helper"),
    btnConnectClose: document.getElementById("btn-connect-close"),
    btnConnectCancel: document.getElementById("btn-connect-cancel"),
    btnConnectSave: document.getElementById("btn-connect-save"),
    connectForm: document.getElementById("connect-form"),
    exportModal: document.getElementById("export-modal"),
    exportCard: document.querySelector("#export-modal .export-card"),
    exportFavouriteSongs: document.getElementById("export-favourite-songs"),
    exportFavouriteAlbums: document.getElementById("export-favourite-albums"),
    exportPlaylists: document.getElementById("export-playlists"),
    exportPlaylistsPanel: document.getElementById("export-playlists-panel"),
    exportPlaylistsSummary: document.getElementById("export-playlists-summary"),
    exportPlaylistList: document.getElementById("export-playlist-list"),
    exportStatus: document.getElementById("export-status"),
    exportProgress: document.getElementById("export-progress"),
    exportProgressBar: document.querySelector("#export-progress span"),
    btnExportClose: document.getElementById("btn-export-close"),
    btnExportCancel: document.getElementById("btn-export-cancel"),
    btnExportDownload: document.getElementById("btn-export-download"),
    btnExportSelectAll: document.getElementById("btn-export-select-all"),
    btnExportSelectNone: document.getElementById("btn-export-select-none"),
    audioPlayer: document.getElementById("audio-player"),
};

const browseButtons = [
    elements.browseAlbum,
    elements.browseSongs,
    elements.browseArtist,
    elements.browsePlaylist,
    elements.browseMore,
    elements.browseSettings,
];

const initialSettings = loadSettings();
function syncEqualizerMenuToggle() {
    const button = elements.settingsDropdown?.querySelector('button[data-settings-action="equalizer-toggle"]');
    if (!button) return;
    const on = equalizer.settings.enabled;
    button.textContent = on ? "On" : "Off";
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", String(on));
    button.disabled = !equalizer.engine.supported;
}

const equalizer = createEqualizer(elements.audioPlayer, { changed: () => syncEqualizerMenuToggle() });
elements.equalizerModalContent?.append(equalizer.element);
const audioOutputSettings = createAudioOutputSettings(elements.audioPlayer, {
    sinkChanged: (id) => equalizer.engine.setSink(id),
    sinkWarning: (id) => equalizer.engine.sinkWarning(id),
});

const DEFAULT_CAPTION_FONT_SIZES = Object.freeze({ title: 50, artist: 31, album: 31 });

function getAutoCaptionFontSizes(viewW, viewH) {
    const w = Math.max(240, Number(viewW) || elements.container?.clientWidth || window.innerWidth || 1280);
    const h = Math.max(240, Number(viewH) || elements.container?.clientHeight || window.innerHeight || 720);
    const isPortrait = h > w;
    if (w >= 1180 && h >= 720) {
        return { ...DEFAULT_CAPTION_FONT_SIZES };
    }
    if (!isPortrait && h <= 500) {
        // Mobile landscape (e.g. 667x375, 844x390, 932x430)
        const t = clamp((h - 320) / 180, 0, 1);
        return {
            title: Math.round(16 + t * 8),
            artist: Math.round(12 + t * 5),
            album: Math.round(11 + t * 5),
        };
    }
    if (isPortrait && w <= 767) {
        // Mobile portrait (e.g. 375x667, 390x844, 430x932)
        const t = clamp((w - 320) / 220, 0, 1);
        return {
            title: Math.round(20 + t * 8),
            artist: Math.round(14 + t * 5),
            album: Math.round(13 + t * 5),
        };
    }
    // Tablet (portrait or landscape) / compact desktop window
    const tW = clamp((w - 700) / 480, 0, 1);
    const tH = clamp((h - 500) / 220, 0, 1);
    const t = isPortrait ? tW * 0.65 : Math.min(tW, tH);
    return {
        title: Math.round(28 + t * (DEFAULT_CAPTION_FONT_SIZES.title - 28)),
        artist: Math.round(19 + t * (DEFAULT_CAPTION_FONT_SIZES.artist - 19)),
        album: Math.round(18 + t * (DEFAULT_CAPTION_FONT_SIZES.album - 18)),
    };
}

let albumInfoFontScale = initialSettings.fontScale;
let captionFontMode = "auto";
let windowedAutoCaptionSizes = null;
let captionFontSizes = (() => {
    try {
        const saved = JSON.parse(window.localStorage.getItem("naviglassplayer-caption-font-sizes") || "null");
        if (saved && typeof saved === "object") {
            const title = Math.max(10, Math.min(80, Math.round(Number(saved.title) || DEFAULT_CAPTION_FONT_SIZES.title)));
            const artist = Math.max(10, Math.min(80, Math.round(Number(saved.artist) || DEFAULT_CAPTION_FONT_SIZES.artist)));
            const album = Math.max(10, Math.min(80, Math.round(Number(saved.album) || DEFAULT_CAPTION_FONT_SIZES.album)));
            if (saved.mode === "auto") {
                captionFontMode = "auto";
                return { ...DEFAULT_CAPTION_FONT_SIZES };
            }
            if (saved.mode === "custom") {
                captionFontMode = "custom";
                return { title, artist, album };
            }
            // Legacy storage without explicit mode: migrate default presets into Dynamic (Auto)
            const isLegacyDefault =
                (title === 40 && artist === 25 && album === 25) ||
                (title === DEFAULT_CAPTION_FONT_SIZES.title &&
                    artist === DEFAULT_CAPTION_FONT_SIZES.artist &&
                    album === DEFAULT_CAPTION_FONT_SIZES.album);
            if (isLegacyDefault) {
                captionFontMode = "auto";
                return { ...DEFAULT_CAPTION_FONT_SIZES };
            }
            captionFontMode = "custom";
            return { title, artist, album };
        }
    } catch (_error) {}
    captionFontMode = "auto";
    return { ...DEFAULT_CAPTION_FONT_SIZES };
})();

function getEffectiveCaptionFontSizes(viewW, viewH) {
    return captionFontMode === "custom" ? captionFontSizes : getAutoCaptionFontSizes(viewW, viewH);
}
let browseEntries = [];
let browseCountKey = "";
let browseCountFailed = false;
let textures = [];
let textureLoadPromises = new Map();
let activeCoverHitBox = null;
let statusHideTimer = null;
let browseLoadId = 0;
let drawerLoadId = 0;
let progressiveAlbumLoad = null;
let searchTimerId = 0;
let searchLoadId = 0;
let searchBase = null;
let savedRadioStationsLoadId = 0;
let radioNowPlayingTitle = "";
let radioNowPlayingTimer = 0;
let radioNowPlayingRequest = null;
let lastSearchClickIndex = -1;
let lastSearchClickAt = 0;
let streamRecoveryAttempts = 0;
let streamRecoveryTrackKey = "";
let seekRetryTimerId = 0;
let seekPrepareId = 0;
let seekPointerActive = false;
let pendingSeek = null;
const nativeStreamFallbackKeys = new Set();
let playbackLoadId = 0;
let playbackFallback = null;
let playbackDecision = null;
let playbackStreamOffset = 0;
let playbackCompatibility = false;
let decisionApiUnavailable = false;
const playbackDecisions = createPlaybackDecisions(
    fetchPlaybackDecision,
    browserPlaybackProfile((mime) => elements.audioPlayer.canPlayType(mime), navigator.userAgent),
    browserPlaybackProfile((mime) => elements.audioPlayer.canPlayType(mime), navigator.userAgent, true)
);
let browsePlayRequestId = 0;
let streamCacheReadyKeys = new Set();
let streamCacheHandoffDoneKeys = new Set();
let streamCacheHandoffTimerId = 0;
let streamCacheHandoffInProgress = false;
let playbackIntentPlaying = false;
let playlistMembershipCache = new Map();
let playlistMembershipLoadPromises = new Map();
let playlistDetailsLoadPromises = new Map();
let pendingFavouriteMutations = new Set();
let pendingFavouriteMutationPromises = new Map();
let mutatedFavouriteAlbumIds = new Set();
let liveStarredTrackIds = null;
let liveStarredAlbumIds = null;
let radioDirectoryLookups = new Map();
const radioArtworkSaves = new Map();
const generatedRadioTextures = new WeakSet();
let browseEntryCache = new Map();
let activeBrowseEntryCacheKey = "";
let coverTextureCache = new Map();
let albumDetailsLoadPromises = new Map();
let drawerDetailPrefetchTimerId = 0;
let drawerContextLoad = null;
const albumDetailPrefetchQueue = createRequestQueue(2);
const artworkRequestQueue = createRequestQueue(6);
let songMenuPositionFrameId = 0;
let cacheDbPromise = null;
let activeLibraryCacheScope = "";
let persistentArtworkWriteCount = 0;
const blockedPersistentBrowseCacheKeys = new Set();
const blockedPersistentBrowseCachePrefixes = new Set();
const freshPersistentBrowseCacheKeys = new Set();
let blockAllPersistentBrowseCaches = false;
let exportRunId = 0;
let exportRunning = false;
let exportPlaylistOptions = [];

const state = {
    settings: initialSettings,
    authMode: "token",
    browseMode: normalizeBrowseMode(initialSettings.viewMode),
    browseIndex: 0,
    activeEntryKey: null,
    activeDropdown: null,
    activeMorePanel: null,
    searchOpen: false,
    searchQuery: "",
    searchLoading: false,
    radioInternetSearch: false,
    radioSearchResults: [],
    radioSearchError: "",
    radioSearchHasMore: false,
    radioSearchLoadingMore: false,
    radioSearchOffset: 0,
    activeRadioSearchMenuIndex: null,
    savedRadioStations: [],
    playerFullscreen: false,
    drawerOpen: false,
    pendingBrowseIndex: null,
    drawerContext: { key: "", title: "Songs", subtitle: "", items: [], loading: false, albumId: "", albumStarred: false },
    drawerSelectionIndex: null,
    activeSongMenuIndex: null,
    activeSongMenuMode: "actions",
    activeInfoMenuMode: "closed",
    activeInfoMenuSubject: null,
    infoTrackIndex: null,
    connected: false,
    artistOptions: [],
    albumArtistOptions: [],
    albumArtistAlbumCache: [],
    composerOptions: [],
    composerSongCache: [],
    playlistOptions: [],
    genreOptions: [],
    detailsCache: new Map(),
    playbackQueue: [],
    playbackOrder: [],
    playbackQueueKey: "",
    playbackIndex: -1,
    currentTrack: null,
    currentAlbumId: "",
};

const playbackState = {
    playing: false,
    volume: 100,
    title: "",
    artist: "",
    album: "",
    qualityPrimary: "Connect to Navidrome",
    qualitySecondary: "Browser playback",
    elapsed: 0,
    duration: 0,
    timelineUpdatedAt: 0,
};

initScene(elements.container);
onSnap(handleSnap);
setupAudio();
setupInput();
portalBrowseDropdowns();
updatePlaybackStripUI();
updatePlaybackModeControls();
updateBrowseStripUI();
renderBrowseMenus();
renderSongsDrawer();
positionInfoPanel();

if (state.settings.username && state.settings.password) {
    connect().catch((error) => {
        console.error(error);
        showConnectError(error.message || "Could not connect to Navidrome.");
    });
} else {
    setConnectModalOpen(true);
}

let resizeLayoutTimer = 0;
function scheduleResizeLayout() {
    if (resizeLayoutTimer) {
        window.clearTimeout(resizeLayoutTimer);
    }
    resizeLayoutTimer = window.setTimeout(() => {
        resizeLayoutTimer = 0;
        positionInfoPanel();
        scheduleActiveSongMenuPosition();
    }, 120);
}

window.addEventListener("resize", scheduleResizeLayout);
window.addEventListener("orientationchange", scheduleResizeLayout);
let nativePlayerFullscreenActive = false;

function handleNativeFullscreenChange() {
    const nativeActive = Boolean(getFullscreenElement());
    if (nativeActive) {
        nativePlayerFullscreenActive = true;
        state.playerFullscreen = true;
    } else if (nativePlayerFullscreenActive) {
        nativePlayerFullscreenActive = false;
        state.playerFullscreen = false;
    }
    syncPlayerFullscreenState();
}

document.addEventListener("fullscreenchange", handleNativeFullscreenChange);
document.addEventListener("webkitfullscreenchange", handleNativeFullscreenChange);

function normalizeBrowseMode(value) {
    return Object.values(BROWSE_MODE).includes(value) ? value : BROWSE_MODE.ALBUM;
}

function normalizeAlbumShelf(value) {
    return VALID_ALBUM_SHELVES.has(value) ? value : defaultSettings.shelf;
}

function normalizeMoreMode(value) {
    return [
        BROWSE_MODE.YEAR,
        BROWSE_MODE.GENRE,
        BROWSE_MODE.RADIO,
    ].includes(value)
        ? value
        : "";
}

function normalizeArtistPanel(value) {
    return ["artist", "albumArtist", "composer"].includes(value) ? value : "artist";
}

function isArtistBrowseMode(mode = state.browseMode) {
    return [
        BROWSE_MODE.ARTIST,
        BROWSE_MODE.ALBUM_ARTIST,
        BROWSE_MODE.COMPOSER,
    ].includes(mode);
}

function browseModeForArtistPanel(panel = state.settings.artistPanel) {
    if (panel === "albumArtist") {
        return BROWSE_MODE.ALBUM_ARTIST;
    }
    if (panel === "composer") {
        return BROWSE_MODE.COMPOSER;
    }
    return BROWSE_MODE.ARTIST;
}

function normalizeTrackDisplayMode(value) {
    return VALID_TRACK_DISPLAY_MODES.has(value) ? value : TRACK_DISPLAY_MODE.ALBUM;
}

function normalizeBrowseSort(value) {
    return ["title", "year-asc", "year-desc"].includes(value) ? value : DEFAULT_BROWSE_SORT;
}

function loadSettings() {
    try {
        const storedRaw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
        const { selectedFolderPath: _selectedFolderPath, ...stored } = storedRaw;
        if (!stored.serverUrl || normalizeServerUrl(stored.serverUrl) === LEGACY_DEFAULT_SERVER_URL) {
            stored.serverUrl = DEFAULT_SERVER_URL;
        }
        if (_selectedFolderPath) {
            const sanitized = { ...storedRaw };
            sanitized.serverUrl = stored.serverUrl;
            delete sanitized.selectedFolderPath;
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
        }
        const shouldUseNewSortDefaults = stored.sortDefaultsVersion !== SORT_DEFAULTS_VERSION;
        const legacySessionPassword = window.sessionStorage.getItem(LEGACY_SESSION_PASSWORD_KEY) || "";
        const savedSortOrDefault = (value) =>
            normalizeBrowseSort(shouldUseNewSortDefaults ? DEFAULT_BROWSE_SORT : value || DEFAULT_BROWSE_SORT);
        return {
            ...defaultSettings,
            ...stored,
            password: String(stored.password || legacySessionPassword || ""),
            serverUrl: normalizeServerUrl(stored.serverUrl || defaultSettings.serverUrl),
            shelf: normalizeAlbumShelf(stored.shelf || defaultSettings.shelf),
            // Force unlimited browsing by default; older saved limits are intentionally ignored.
            albumLimit: UNLIMITED_BROWSE_LIMIT,
            fontScale: clampNumber(Number(stored.fontScale) || DEFAULT_FONT_SCALE, MIN_FONT_SCALE, MAX_FONT_SCALE),
            viewMode: normalizeBrowseMode(stored.viewMode || defaultSettings.viewMode),
            moreMode: normalizeMoreMode(stored.moreMode || ""),
            selectedArtistId: String(stored.selectedArtistId || ""),
            selectedArtistName: String(stored.selectedArtistName || ""),
            selectedAlbumArtist: String(stored.selectedAlbumArtist || ""),
            selectedComposer: String(stored.selectedComposer || ""),
            artistPanel: normalizeArtistPanel(stored.artistPanel),
            artistBrowseSort: savedSortOrDefault(stored.artistBrowseSort),
            artistDisplayMode: normalizeTrackDisplayMode(stored.artistDisplayMode || defaultSettings.artistDisplayMode),
            selectedPlaylistId: String(stored.selectedPlaylistId || ""),
            selectedGenre: String(stored.selectedGenre || ""),
            selectedYear: String(stored.selectedYear || ""),
            albumBrowseScope: stored.albumBrowseScope === "favourite" ? "favourite" : "all",
            albumBrowseSort: savedSortOrDefault(stored.albumBrowseSort),
            songsBrowseScope: stored.songsBrowseScope === "favourite" ? "favourite" : "all",
            songsBrowseSort: savedSortOrDefault(stored.songsBrowseSort),
            songsDisplayMode: normalizeTrackDisplayMode(stored.songsDisplayMode || defaultSettings.songsDisplayMode),
            playlistBrowseSort: savedSortOrDefault(stored.playlistBrowseSort),
            playlistDisplayMode: normalizeTrackDisplayMode(stored.playlistDisplayMode || defaultSettings.playlistDisplayMode),
            sortDefaultsVersion: SORT_DEFAULTS_VERSION,
            repeatMode: normalizeRepeatMode(stored.repeatMode),
            shuffle: stored.shuffle === true,
        };
    } catch {
        return { ...defaultSettings };
    }
}

function saveSettings() {
    const browseMode = searchBase?.mode ?? state.browseMode;
    state.settings.fontScale = albumInfoFontScale;
    state.settings.viewMode = browseMode;
    state.settings.moreMode = normalizeMoreMode(
        [
            BROWSE_MODE.YEAR,
            BROWSE_MODE.GENRE,
            BROWSE_MODE.RADIO,
        ].includes(browseMode)
            ? browseMode
            : ""
    );
    state.settings.albumBrowseScope = state.settings.albumBrowseScope === "favourite" ? "favourite" : "all";
    state.settings.albumBrowseSort = normalizeBrowseSort(state.settings.albumBrowseSort);
    state.settings.songsBrowseScope = state.settings.songsBrowseScope === "favourite" ? "favourite" : "all";
    state.settings.songsBrowseSort = normalizeBrowseSort(state.settings.songsBrowseSort);
    state.settings.songsDisplayMode = normalizeTrackDisplayMode(state.settings.songsDisplayMode);
    state.settings.playlistBrowseSort = normalizeBrowseSort(state.settings.playlistBrowseSort);
    state.settings.playlistDisplayMode = normalizeTrackDisplayMode(state.settings.playlistDisplayMode);
    state.settings.artistPanel = normalizeArtistPanel(state.settings.artistPanel);
    state.settings.selectedArtistId = String(state.settings.selectedArtistId || "");
    state.settings.selectedArtistName = String(state.settings.selectedArtistName || "");
    state.settings.selectedAlbumArtist = String(state.settings.selectedAlbumArtist || "");
    state.settings.selectedComposer = String(state.settings.selectedComposer || "");
    state.settings.artistBrowseSort = normalizeBrowseSort(state.settings.artistBrowseSort);
    state.settings.artistDisplayMode = normalizeTrackDisplayMode(state.settings.artistDisplayMode);
    state.settings.sortDefaultsVersion = SORT_DEFAULTS_VERSION;
    state.settings.repeatMode = normalizeRepeatMode(state.settings.repeatMode);
    state.settings.shuffle = state.settings.shuffle === true;
    const persistedSettings = { ...state.settings };
    window.sessionStorage.removeItem(LEGACY_SESSION_PASSWORD_KEY);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistedSettings));
}

function normalizeServerUrl(value) {
    let normalized = String(value || defaultSettings.serverUrl).trim().replace(/,+$/, "").trim();
    if (!normalized) {
        return defaultSettings.serverUrl;
    }
    if (!/^https?:\/\//i.test(normalized)) {
        normalized = `http://${normalized}`;
    }
    return normalized.replace(/\/+$/, "");
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function isTextEntryTarget(target) {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    const tagName = target.tagName.toLowerCase();
    return tagName === "input" || tagName === "textarea" || target.isContentEditable;
}

function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function pickText(...values) {
    for (const value of values) {
        const text = String(value ?? "").trim();
        if (text) {
            return text;
        }
    }
    return "";
}

function ensureArray(value) {
    return Array.isArray(value) ? value : value ? [value] : [];
}

function isCacheDbAvailable() {
    return typeof window !== "undefined" && "indexedDB" in window;
}

function openCacheDb() {
    if (!isCacheDbAvailable()) {
        return Promise.resolve(null);
    }
    if (cacheDbPromise) {
        return cacheDbPromise;
    }

    cacheDbPromise = new Promise((resolve) => {
        const request = window.indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(BROWSE_CACHE_STORE)) {
                const store = db.createObjectStore(BROWSE_CACHE_STORE, { keyPath: "scopedKey" });
                store.createIndex("scope", "scope", { unique: false });
            }
            if (!db.objectStoreNames.contains(ARTWORK_CACHE_STORE)) {
                const store = db.createObjectStore(ARTWORK_CACHE_STORE, { keyPath: "scopedKey" });
                store.createIndex("scope", "scope", { unique: false });
                store.createIndex("lastUsed", "lastUsed", { unique: false });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
            console.warn("IndexedDB cache unavailable", request.error);
            resolve(null);
        };
        request.onblocked = () => resolve(null);
    });

    return cacheDbPromise;
}

function runCacheStore(storeName, mode, callback) {
    return openCacheDb().then((db) => {
        if (!db) {
            return null;
        }
        return new Promise((resolve) => {
            const tx = db.transaction(storeName, mode);
            const store = tx.objectStore(storeName);
            let result = null;
            tx.oncomplete = () => resolve(result);
            tx.onerror = () => resolve(null);
            tx.onabort = () => resolve(null);
            result = callback(store);
        });
    });
}

function requestToPromise(request) {
    return new Promise((resolve) => {
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => resolve(null);
    });
}

function getLibraryCacheScope() {
    return [
        normalizeServerUrl(state.settings.serverUrl),
        String(state.settings.username || "").trim().toLocaleLowerCase(),
    ].join("|");
}

function scopedCacheKey(key) {
    return `${getLibraryCacheScope()}::${key}`;
}

function getEntryCoverCacheKey(entry, size = 512) {
    if (!entry) {
        return "";
    }
    if (entry.kind === "radio") {
        const radioId = pickText(radioStationStreamIdentity(entry), entry.externalUuid, entry.id, entry.title, entry.key);
        if (entry.coverArt) {
            return `radio-cover:${radioId}:${entry.coverArt}:${size}`;
        }
        return radioId ? `radio:${radioId}:${size}` : "";
    }
    const id = pickText(entry.coverArt, entry.albumId, entry.id, entry.key);
    return id ? `art:${id}:${size}` : "";
}

function getTextureLookupKeys(entry, size = 512) {
    return [
        entry?.key || "",
        getEntryCoverCacheKey(entry, size),
    ].filter(Boolean);
}

function rememberTextureForEntry(entry, texture, size = 512) {
    const key = getEntryCoverCacheKey(entry, size);
    if (!key || !texture || generatedRadioTextures.has(texture)) {
        return;
    }
    coverTextureCache.delete(key);
    coverTextureCache.set(key, texture);
    while (coverTextureCache.size > MAX_HOT_TEXTURE_CACHE_ITEMS) {
        coverTextureCache.delete(coverTextureCache.keys().next().value);
    }
}

function getHotTextureForEntry(entry, size = 512) {
    const key = getEntryCoverCacheKey(entry, size);
    if (!key || !coverTextureCache.has(key)) {
        return null;
    }
    const texture = coverTextureCache.get(key);
    coverTextureCache.delete(key);
    coverTextureCache.set(key, texture);
    return texture;
}

function buildTexturesForEntries(entries, previousTextures = new Map()) {
    return entries.map((entry) => {
        const hotTexture = getHotTextureForEntry(entry);
        if (hotTexture) {
            return hotTexture;
        }
        for (const key of getTextureLookupKeys(entry)) {
            const texture = previousTextures.get(key);
            if (texture) {
                rememberTextureForEntry(entry, texture);
                return texture;
            }
        }
        return null;
    });
}

function collectTextureLookup(entries, entryTextures) {
    const lookup = new Map();
    entries.forEach((entry, index) => {
        const texture = entryTextures[index];
        if (!texture || generatedRadioTextures.has(texture)) {
            return;
        }
        for (const key of getTextureLookupKeys(entry)) {
            lookup.set(key, texture);
        }
        rememberTextureForEntry(entry, texture);
    });
    return lookup;
}

function isPersistentBrowseCacheBlocked(cacheKey) {
    if (freshPersistentBrowseCacheKeys.has(cacheKey)) {
        return false;
    }
    if (blockAllPersistentBrowseCaches || blockedPersistentBrowseCacheKeys.has(cacheKey)) {
        return true;
    }
    for (const prefix of blockedPersistentBrowseCachePrefixes) {
        if (cacheKey === prefix || cacheKey.startsWith(prefix)) {
            return true;
        }
    }
    return false;
}

function markPersistentBrowseCacheFresh(cacheKey) {
    if (cacheKey) {
        freshPersistentBrowseCacheKeys.add(cacheKey);
    }
}

function blockPersistentBrowseCache(mode = "") {
    if (!mode) {
        blockAllPersistentBrowseCaches = true;
        freshPersistentBrowseCacheKeys.clear();
        return;
    }
    const prefix = `${browseCachePart(mode)}|`;
    blockedPersistentBrowseCacheKeys.add(mode);
    blockedPersistentBrowseCachePrefixes.add(prefix);
}

async function getPersistentBrowseEntryCache(cacheKey) {
    if (!cacheKey || isPersistentBrowseCacheBlocked(cacheKey)) {
        return null;
    }
    const record = await runCacheStore(BROWSE_CACHE_STORE, "readonly", (store) =>
        requestToPromise(store.get(scopedCacheKey(cacheKey)))
    );
    if (!record?.value || Date.now() - Number(record.updatedAt || 0) > PERSISTENT_BROWSE_CACHE_TTL_MS) {
        return null;
    }
    if (!isBrowseCacheValueValid(cacheKey, record.value)) {
        deletePersistentBrowseEntryCaches(browseModeFromCacheKey(cacheKey));
        return null;
    }
    return record.value;
}

function persistBrowseEntryCache(cacheKey, value) {
    if (!cacheKey || !value) {
        return;
    }
    const scope = getLibraryCacheScope();
    void runCacheStore(BROWSE_CACHE_STORE, "readwrite", (store) => {
        store.put({
            scopedKey: scopedCacheKey(cacheKey),
            scope,
            cacheKey,
            updatedAt: Date.now(),
            value,
        });
        return true;
    });
}

function deletePersistentBrowseEntryCaches(mode = "") {
    const scope = getLibraryCacheScope();
    const prefix = mode ? `${browseCachePart(mode)}|` : "";
    void runCacheStore(BROWSE_CACHE_STORE, "readwrite", (store) => {
        const request = store.openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
                return;
            }
            const record = cursor.value;
            const sameScope = record?.scope === scope;
            const cacheKey = String(record?.cacheKey || "");
            const matchesMode = !mode || cacheKey === mode || cacheKey.startsWith(prefix);
            if (sameScope && matchesMode) {
                cursor.delete();
            }
            cursor.continue();
        };
        return true;
    });
}

async function getPersistentArtworkBlob(coverKey, scope = getLibraryCacheScope()) {
    if (!coverKey) {
        return null;
    }
    const record = await runCacheStore(ARTWORK_CACHE_STORE, "readonly", (store) =>
        requestToPromise(store.get(`${scope}::${coverKey}`))
    );
    if (record) {
        void runCacheStore(ARTWORK_CACHE_STORE, "readwrite", (store) => {
            store.put({ ...record, lastUsed: Date.now() });
            return true;
        });
    }
    return record?.blob || null;
}

function persistArtworkBlob(coverKey, blob, scope = getLibraryCacheScope()) {
    if (!coverKey || !blob || !String(blob.type || "").startsWith("image/")) {
        return;
    }
    persistentArtworkWriteCount += 1;
    const saved = runCacheStore(ARTWORK_CACHE_STORE, "readwrite", (store) => {
        store.put({
            scopedKey: `${scope}::${coverKey}`,
            scope,
            coverKey,
            blob,
            updatedAt: Date.now(),
            lastUsed: Date.now(),
        });
        return true;
    });
    if (persistentArtworkWriteCount % 75 === 0) {
        void prunePersistentArtworkCache();
    }
    return saved;
}

async function prunePersistentArtworkCache() {
    const scope = getLibraryCacheScope();
    await runCacheStore(ARTWORK_CACHE_STORE, "readwrite", (store) => {
        const records = [];
        const request = store.openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
                records
                    .filter((record) => record.scope === scope)
                    .sort((left, right) => Number(left.lastUsed || 0) - Number(right.lastUsed || 0))
                    .slice(0, Math.max(0, records.filter((record) => record.scope === scope).length - MAX_PERSISTENT_ARTWORK_ITEMS))
                    .forEach((record) => store.delete(record.scopedKey));
                return;
            }
            records.push(cursor.value);
            cursor.continue();
        };
        return true;
    });
}

async function loadTextureFromBlob(blob) {
    if (!blob) {
        return null;
    }
    const objectUrl = URL.createObjectURL(blob);
    try {
        return await loadTexture(objectUrl);
    } finally {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
}

const ARTWORK_SKIPPED_SENTINEL = "__artwork_skipped__";

async function fetchArtworkBlob(coverUrl) {
    try {
        const response = await fetch(coverUrl, { headers: { accept: "image/*" } });
        if (response.ok) {
            const blob = await response.blob();
            return blob.type.startsWith("image/") ? blob : null;
        }
    } catch {
        // The image loader can still handle artwork without fetch access.
    }
    return null;
}

async function fetchCoverTexture(coverUrl, coverKey, scope) {
    if (!coverUrl) {
        return null;
    }
    const blob = await fetchArtworkBlob(coverUrl);
    const texture = await loadTextureFromBlob(blob);
    if (texture && texture !== getDefaultTexture()) {
        if (coverKey) {
            void persistArtworkBlob(coverKey, blob, scope);
        }
        return texture;
    }
    return loadTexture(coverUrl);
}

async function loadArtworkTexture(entry, coverKey, index = NaN) {
    const scope = getLibraryCacheScope();
    const pending = radioArtworkSaves.get(`${scope}::${coverKey}`);
    if (pending) {
        await pending;
    }
    const cachedBlob = await getPersistentArtworkBlob(coverKey, scope);
    const cachedTexture = await loadTextureFromBlob(cachedBlob);
    if (cachedTexture && cachedTexture !== getDefaultTexture()) {
        return cachedTexture;
    }
    return artworkRequestQueue.run(async () => {
        if (Number.isFinite(index)) {
            const maxKeepDist = getSideCount() + TEXTURE_PRELOAD_EXTRA_COVERS + 4;
            if (Math.abs(index - state.browseIndex) > maxKeepDist) {
                return ARTWORK_SKIPPED_SENTINEL;
            }
        }
        if (entry.kind !== "radio" || entry.coverArt) {
            const texture = await fetchCoverTexture(coverArtUrl(entry, 512), coverKey, scope);
            if (entry.kind !== "radio" || (texture && texture !== getDefaultTexture())) {
                return texture;
            }
        }
        const coverUrl = await resolveRadioCoverUrl(entry);
        return fetchCoverTexture(coverUrl, entry.coverArt ? "" : coverKey, scope);
    }, {
        priority: () => {
            if (entry.key === state.activeEntryKey) return 10000;
            if (!Number.isFinite(index)) return 0;
            const dist = Math.abs(index - state.browseIndex);
            if (dist === 0) return 10000;
            const visibleRadius = getSideCount() + 2;
            return dist <= visibleRadius ? 1000 - dist : -dist;
        },
    });
}

function formatSongCount(count) {
    const safeCount = Math.max(0, Number(count || 0));
    return `${safeCount} ${safeCount === 1 ? "song" : "songs"}`;
}

function randomSalt(length = 12) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
}

function authParams({ expectsJson = true, authMode = "token" } = {}) {
    const params = {
        u: state.settings.username,
        v: API_VERSION,
        c: CLIENT_NAME,
    };

    if (expectsJson) {
        params.f = "json";
    }

    if (authMode === "token") {
        const salt = randomSalt();
        params.s = salt;
        params.t = md5Utf8(`${state.settings.password}${salt}`);
    } else {
        params.p = encodePassword(state.settings.password);
    }

    return params;
}

function encodePassword(password) {
    return `enc:${Array.from(new TextEncoder().encode(password))
        .map((value) => value.toString(16).padStart(2, "0"))
        .join("")}`;
}

function buildProxyUrl(path, extraParams = {}, options = {}) {
    const expectsJson = options.expectsJson ?? true;
    const authMode = options.authMode || state.authMode;
    const params = new URLSearchParams({
        ...authParams({ expectsJson, authMode }),
        ...Object.fromEntries(
            Object.entries(extraParams).map(([key, value]) => [key, String(value)])
        ),
        __origin: state.settings.serverUrl,
    });
    return `/navidrome${path}?${params.toString()}`;
}

function buildServerApiUrl(path, extraParams = {}, options = {}) {
    const expectsJson = options.expectsJson ?? true;
    const authMode = options.authMode || state.authMode;
    const params = new URLSearchParams({
        ...authParams({ expectsJson, authMode }),
        ...Object.fromEntries(
            Object.entries(extraParams).map(([key, value]) => [key, String(value)])
        ),
        __origin: state.settings.serverUrl,
    });
    return `${path}?${params.toString()}`;
}

async function fetchJson(path, params = {}) {
    const modes = state.authMode === "token" ? ["token", "encoded"] : [state.authMode];
    let lastError;

    for (const authMode of modes) {
        const response = await fetch(buildProxyUrl(path, params, { authMode }), {
            cache: "no-store",
            headers: { accept: "application/json" },
        });

        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("Navidrome returned an invalid response.");
        }

        const envelope = payload["subsonic-response"];
        const message =
            envelope?.error?.message || payload?.error || payload?.details || `HTTP ${response.status}`;

        if (response.ok && envelope?.status === "ok") {
            state.authMode = authMode;
            return envelope;
        }

        lastError = new Error(message || "Navidrome request failed.");
        if (!/wrong username or password/i.test(message || "")) {
            throw lastError;
        }
    }

    throw new Error(
        `${lastError?.message || "Wrong username or password"}. Use your Navidrome app login, not the Linux SSH password.`
    );
}

async function fetchServerCachedJson(path, params = {}, { priority = "high" } = {}) {
    const modes = state.authMode === "token" ? ["token", "encoded"] : [state.authMode];
    let lastError;

    for (const authMode of modes) {
        const response = await fetch(buildServerApiUrl(path, params, { authMode }), {
            cache: "no-store",
            headers: { accept: "application/json" },
            priority,
        });

        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("NaviGlassPlayer cache returned an invalid response.");
        }

        const envelope = payload["subsonic-response"];
        const message =
            envelope?.error?.message || payload?.error || payload?.details || `HTTP ${response.status}`;

        if (response.ok && envelope?.status === "ok") {
            state.authMode = authMode;
            return envelope;
        }

        lastError = new Error(message || "Cached Navidrome request failed.");
        if (!/wrong username or password/i.test(message || "")) {
            throw lastError;
        }
    }

    throw new Error(
        `${lastError?.message || "Wrong username or password"}. Use your Navidrome app login, not the Linux SSH password.`
    );
}

function shouldUsePhoneSeekCache() {
    const userAgent = navigator.userAgent || "";
    const mobileUserAgent = /Android|iPhone|iPod|Mobile/i.test(userAgent)
        || (/iPad/i.test(userAgent) && navigator.maxTouchPoints > 1);
    const coarsePointer = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
    return mobileUserAgent || (coarsePointer && window.innerWidth <= 900);
}

function isServerCachedTrack(track) {
    return Boolean(
        track?.id
        && !track.previewUrl
        && !track.streamUrl
        && track.kind !== "radio"
    );
}

function serverStreamCacheKey(track) {
    const params = serverStreamParams(track);
    return isServerCachedTrack(track) ? `${track.id}|${params.format}|${params.maxBitRate}` : "";
}

function serverStreamParams(track) {
    return audioStreamParams(track, (mimeType) => elements.audioPlayer.canPlayType(mimeType),
        nativeStreamFallbackKeys.has(`${state.settings.serverUrl}|${track?.id}`));
}

function usesCachedPlaybackRoute(track) {
    return isServerCachedTrack(track) && !hasPlaybackDecision(track);
}

function hasPlaybackDecision(track = state.currentTrack) {
    return Boolean(playbackDecision && getTrackRecoveryKey(track) === getTrackRecoveryKey());
}

async function fetchPlaybackDecision(id, profile) {
    if (decisionApiUnavailable) return null;
    const response = await fetch(buildProxyUrl("/rest/getTranscodeDecision", { mediaId: id, mediaType: "song" }), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(profile),
        signal: AbortSignal.timeout(12000),
    });
    if ([404, 405, 501].includes(response.status)) {
        decisionApiUnavailable = true;
        return null;
    }
    const payload = await response.json();
    const envelope = payload["subsonic-response"];
    if (!response.ok || envelope?.status !== "ok") {
        throw new Error(envelope?.error?.message || "Navidrome could not prepare playback.");
    }
    if (!envelope.transcodeDecision) throw new Error("Navidrome returned no playback decision.");
    return envelope.transcodeDecision;
}

function warmServerStreamCache(track) {
    if (!usesCachedPlaybackRoute(track)) {
        return;
    }
    fetch(buildServerApiUrl("/api/cache/navidrome/warm-stream", serverStreamParams(track)), {
        headers: { accept: "application/json" },
    })
        .then((response) => response.ok ? response.json() : null)
        .then((payload) => {
            if (payload?.ready) {
                streamCacheReadyKeys.add(serverStreamCacheKey(track));
            }
        })
        .catch(() => {});
}

async function getServerStreamCacheStatus(track) {
    if (!isServerCachedTrack(track)) {
        return { ready: true, caching: false, size: 0 };
    }
    const response = await fetch(buildServerApiUrl("/api/cache/navidrome/stream-status", serverStreamParams(track)), {
        headers: { accept: "application/json" },
    });
    if (!response.ok) {
        throw new Error(`Audio cache status failed with HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (payload?.ready) {
        streamCacheReadyKeys.add(serverStreamCacheKey(track));
    }
    return payload;
}

async function waitForServerStreamCacheReady(track, prepareId, timeoutMs = STREAM_CACHE_SEEK_WAIT_MS) {
    if (!isServerCachedTrack(track)) {
        return true;
    }
    const cacheKey = serverStreamCacheKey(track);
    if (streamCacheReadyKeys.has(cacheKey)) {
        return true;
    }
    warmServerStreamCache(track);
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
        if (prepareId !== seekPrepareId || getTrackRecoveryKey(track) !== getTrackRecoveryKey(state.currentTrack)) {
            return false;
        }
        try {
            const status = await getServerStreamCacheStatus(track);
            if (status?.ready) {
                return true;
            }
        } catch {
            // Keep polling; the warm stream may still be in progress.
        }
        await new Promise((resolve) => window.setTimeout(resolve, STREAM_CACHE_POLL_MS));
    }
    return false;
}

function clearStreamCacheHandoffTimer() {
    if (streamCacheHandoffTimerId) {
        window.clearTimeout(streamCacheHandoffTimerId);
        streamCacheHandoffTimerId = 0;
    }
}

function cacheReadyPlaybackUrl(track) {
    const url = new URL(playbackUrl(track), window.location.href);
    url.searchParams.set("__ready", String(Date.now()));
    return `${url.pathname}${url.search}`;
}

async function switchPhonePlaybackToCachedStream(track, trackKey) {
    if (streamCacheHandoffInProgress || pendingSeek || seekPointerActive || !usesCachedPlaybackRoute(track)) {
        return;
    }
    if (streamCacheHandoffDoneKeys.has(trackKey)) {
        return;
    }
    if (!state.currentTrack || getTrackRecoveryKey(state.currentTrack) !== trackKey) {
        return;
    }

    const shouldResume = playbackIntentPlaying || !elements.audioPlayer.paused;
    const prepareId = seekPrepareId;
    const resumeAt = Math.max(0, Number(elements.audioPlayer.currentTime || playbackState.elapsed || 0));
    streamCacheHandoffInProgress = true;
    try {
        elements.audioPlayer.preload = "auto";
        elements.audioPlayer.src = cacheReadyPlaybackUrl(track);
        elements.audioPlayer.load();
        await waitForAudioReady(3200);
        if (prepareId !== seekPrepareId || !state.currentTrack || getTrackRecoveryKey(state.currentTrack) !== trackKey) {
            return;
        }
        streamCacheHandoffDoneKeys.add(trackKey);
        if (resumeAt > 0) {
            setAudioCurrentTime(resumeAt);
        }
        if (shouldResume && playbackIntentPlaying) {
            await elements.audioPlayer.play().catch((error) => {
                if (error?.name !== "AbortError") {
                    playbackIntentPlaying = false;
                    reportPlaybackFailure(error);
                }
            });
        }
    } finally {
        streamCacheHandoffInProgress = false;
    }
}

function scheduleStreamCacheHandoff(track = state.currentTrack) {
    clearStreamCacheHandoffTimer();
    if (!usesCachedPlaybackRoute(track) || serverStreamParams(track).format === "raw") {
        return;
    }
    const trackKey = getTrackRecoveryKey(track);
    if (!trackKey || !playbackIntentPlaying) {
        return;
    }
    if (streamCacheHandoffDoneKeys.has(trackKey)) {
        return;
    }
    streamCacheHandoffTimerId = window.setTimeout(async () => {
        streamCacheHandoffTimerId = 0;
        if (!state.currentTrack || getTrackRecoveryKey(state.currentTrack) !== trackKey || !playbackIntentPlaying) {
            return;
        }
        try {
            const status = await getServerStreamCacheStatus(track);
            if (status?.ready && !pendingSeek && !seekPointerActive) {
                // Desktop keeps its source; phones also use the completed file
                // to recover interrupted transcoded streams.
                if (shouldUsePhoneSeekCache()) await switchPhonePlaybackToCachedStream(track, trackKey);
                return;
            }
        } catch {
            // Keep polling; the cache warm-up may still be underway.
        }
        if (state.currentTrack && getTrackRecoveryKey(state.currentTrack) === trackKey && playbackIntentPlaying) {
            scheduleStreamCacheHandoff(track);
        }
    }, STREAM_CACHE_HANDOFF_POLL_MS);
}

function coverArtUrl(entry, size = 700) {
    const id = entry?.coverArt || entry?.albumId || entry?.id;
    if (!id) {
        return null;
    }
    return buildProxyUrl("/rest/getCoverArt.view", { id, size }, { expectsJson: false });
}

function isSameOriginUrl(value) {
    try {
        return new URL(value, window.location.href).origin === window.location.origin;
    } catch {
        return false;
    }
}

function streamUrl(track) {
    return buildProxyUrl("/rest/stream.view", serverStreamParams(track), { expectsJson: false });
}

function playbackUrl(track) {
    if (track?.previewUrl || track?.streamUrl) {
        const direct = track.previewUrl || track.streamUrl;
        // Web Audio cannot hear cross-origin streams; while the equalizer is in use, saved stations go through the server.
        if (track.kind === "radio" && !track.previewUrl && track.id && equalizer.engine.needsSameOriginSources
            && !isSameOriginUrl(direct)) {
            return buildServerApiUrl("/api/radio/saved-stream", { stationId: track.id });
        }
        return direct;
    }
    if (hasPlaybackDecision(track)) {
        return buildProxyUrl("/rest/getTranscodeStream", decisionStreamParams(track.id, playbackDecision, playbackStreamOffset), { expectsJson: false });
    }
    if (!usesCachedPlaybackRoute(track)) {
        return streamUrl(track);
    }
    return buildServerApiUrl(
        "/api/cache/navidrome/stream",
        serverStreamParams(track),
        { expectsJson: false }
    );
}

function normalizeAlbum(album) {
    const metadata = readMusicMetadata(album, { isAlbum: true });
    const artist = metadata.albumArtist || "Unknown Artist";
    const year = String(album.year || "").trim();
    const userRating = Number(album.userRating || album.rating || 0);
    const averageRating = Number(album.averageRating || 0);
    return {
        kind: "album",
        key: `album:${album.id}`,
        id: String(album.id || ""),
        title: pickText(album.name, "Untitled Album"),
        subtitle: [artist, year].filter(Boolean).join("  ·  "),
        artist,
        ...metadata,
        genre: pickText(album.genre),
        coverArt: album.coverArt || album.id,
        songCount: Number(album.songCount || 0),
        year,
        duration: Number(album.duration || 0),
        starred: Boolean(album.starred),
        rating: Number.isFinite(userRating) ? userRating : 0,
        averageRating: Number.isFinite(averageRating) ? averageRating : 0,
    };
}

function hasAlbumRating(album) {
    return Number(album?.rating || 0) > 0 || Number(album?.averageRating || 0) > 0;
}

function shouldFallbackFromEmptyMode(mode) {
    void mode;
    return false;
}

function normalizeTrack(track, options = {}) {
    const id = String(track.id || options.fallbackId || "");
    const albumId = String(track.albumId || track.parent || options.albumId || "");
    const metadata = readMusicMetadata(track, options);
    const artist = metadata.trackArtist || metadataText(options.artist, metadata.albumArtist) || "Unknown Artist";
    const album = pickText(
        track.album,
        track.albumName,
        track.albumTitle,
        track.displayAlbum,
        track.parentTitle,
        options.albumTitle,
        "Unknown Album"
    );
    const year = String(track.year || options.year || "");
    const genre = pickText(track.genre, options.genre);

    return {
        kind: "song",
        key:
            options.key ||
            `song:${options.source || "library"}:${options.contextId || albumId || "item"}:${id || options.index || 0}`,
        id,
        title: pickText(track.title, `Track ${(options.index || 0) + 1}`),
        subtitle: [artist, album].filter(Boolean).join("  ·  "),
        artist,
        ...metadata,
        album,
        albumId,
        coverArt: track.coverArt || options.coverArt || albumId || id || "",
        duration: Number(track.duration || 0),
        trackNo: Number(track.track || options.trackNo || 0),
        bitRate: Number(track.bitRate || track.bitrate || 0),
        codec: pickText(track.codec, track.contentType),
        playCount: Number(track.playCount || track.play_count || 0),
        suffix: pickText(track.suffix, options.suffix),
        year,
        genre,
        starred: Boolean(track.starred),
        file: pickText(track.path, track.file),
        source: options.source || "library",
        contextId: String(options.contextId || ""),
        playlistId: String(options.playlistId || ""),
        playlistName: pickText(options.playlistName),
        playlistIndex: options.source === BROWSE_MODE.PLAYLIST ? Number(options.playlistIndex ?? options.index ?? -1) : -1,
        artistContext: pickText(options.artistContext),
        drawerAlbumId: String(options.drawerAlbumId || albumId || ""),
    };
}

function hashText(value) {
    let hash = 2166136261;
    for (const char of String(value || "")) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function stationInitials(title) {
    const words = String(title || "Radio")
        .split(/[\s\-_/.:]+/)
        .map((word) => Array.from(word.trim())[0])
        .filter(Boolean);
    return (words.slice(0, 2).join("") || Array.from(title || "R")[0] || "R").toUpperCase();
}

function coverInitials(title) {
    const words = String(title || "Music")
        .split(/[\s\-_/.:()[\]]+/)
        .map((word) => Array.from(word.trim())[0])
        .filter(Boolean);
    return (words.slice(0, 2).join("") || Array.from(title || "M")[0] || "M").toUpperCase();
}

function wrapCoverText(ctx, text, maxWidth, maxLines) {
    const words = String(text || "Radio").split(/\s+/).filter(Boolean);
    const lines = [];
    let current = "";

    for (const word of words.length ? words : [text]) {
        const next = current ? `${current} ${word}` : word;
        if (ctx.measureText(next).width <= maxWidth || !current) {
            current = next;
            continue;
        }
        lines.push(current);
        current = word;
        if (lines.length === maxLines - 1) {
            break;
        }
    }

    if (current && lines.length < maxLines) {
        lines.push(current);
    }

    while (lines.length > maxLines) {
        lines.pop();
    }

    const lastIndex = lines.length - 1;
    if (lastIndex >= 0 && ctx.measureText(lines[lastIndex]).width > maxWidth) {
        const chars = Array.from(lines[lastIndex]);
        while (chars.length > 1 && ctx.measureText(`${chars.join("")}...`).width > maxWidth) {
            chars.pop();
        }
        lines[lastIndex] = `${chars.join("")}...`;
    }

    return lines;
}

function createGeneratedCoverTexture(entry) {
    const size = 512;
    const title = pickText(entry?.title, entry?.album, "Untitled");
    const artist = pickText(entry?.artist, entry?.subtitle, entry?.genre, "Unknown Artist");
    const label = entry?.kind === "song" ? "Song" : entry?.kind === "radio" ? "Radio" : "Album";
    const hash = hashText(`${entry?.kind || ""}:${title}:${artist}:${entry?.id || entry?.key || ""}`);
    const palette = [
        ["#171923", "#3b536f", "#c7d7ff"],
        ["#1d1722", "#75445e", "#ffd0e2"],
        ["#13201c", "#3c725f", "#cff8df"],
        ["#211b13", "#866b35", "#ffe0a3"],
        ["#141c26", "#7c4c42", "#ffd1bd"],
        ["#171926", "#5f5aa2", "#ddd9ff"],
    ];
    const [baseColor, accentColor, textAccent] = palette[hash % palette.length];
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, baseColor);
    gradient.addColorStop(0.6, accentColor);
    gradient.addColorStop(1, "#05070d");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = "rgba(255,255,255,0.09)";
    ctx.beginPath();
    ctx.arc(94, 88, 142, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.20)";
    ctx.beginPath();
    ctx.arc(420, 390, 172, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.20)";
    ctx.lineWidth = 10;
    ctx.strokeRect(38, 38, size - 76, size - 76);
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 5;
    ctx.strokeRect(56, 56, size - 112, size - 112);

    ctx.fillStyle = textAccent;
    ctx.font = "800 118px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(coverInitials(title), size / 2, 206);

    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(0, 320, size, 192);
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 40px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    const titleLines = wrapCoverText(ctx, title, 420, 2);
    const titleStartY = titleLines.length > 1 ? 370 : 388;
    titleLines.forEach((line, index) => {
        ctx.fillText(line, size / 2, titleStartY + index * 44);
    });

    ctx.fillStyle = "rgba(255,255,255,0.70)";
    ctx.font = "700 22px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    const artistLines = wrapCoverText(ctx, artist, 390, 1);
    ctx.fillText(artistLines[0] || label, size / 2, 470);

    ctx.fillStyle = "rgba(255,255,255,0.62)";
    ctx.font = "800 18px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(label.toUpperCase(), size / 2, 88);

    return textureFromCanvas(canvas);
}

function createRadioCoverTexture(station) {
    const size = 512;
    const title = pickText(station?.title, "Radio");
    const genre = pickText(station?.genre, "Internet Radio");
    const hash = hashText(`${title}:${station?.streamUrl || station?.id || ""}`);
    const palette = [
        ["#111827", "#2f6f8f", "#9fd8ff"],
        ["#191724", "#6f4aa3", "#f4c2ff"],
        ["#101820", "#b35d24", "#ffd08a"],
        ["#10231d", "#2f8f72", "#b7f4da"],
        ["#20131c", "#9c315f", "#ffc0d9"],
        ["#151a2d", "#5263c7", "#c7d2ff"],
    ];
    const [baseColor, accentColor, textAccent] = palette[hash % palette.length];
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, baseColor);
    gradient.addColorStop(0.55, accentColor);
    gradient.addColorStop(1, "#05070d");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = "rgba(255,255,255,0.10)";
    ctx.beginPath();
    ctx.arc(82, 74, 132, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.arc(418, 402, 180, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.36)";
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(256, 218, 76, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(256, 218, 116, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();

    ctx.fillStyle = "rgba(0,0,0,0.24)";
    ctx.fillRect(0, 326, size, 186);
    ctx.fillStyle = textAccent;
    ctx.font = "700 120px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(stationInitials(title), size / 2, 218);

    ctx.fillStyle = "#ffffff";
    ctx.font = "800 42px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    const titleLines = wrapCoverText(ctx, title, 420, 2);
    const titleStartY = titleLines.length > 1 ? 374 : 390;
    titleLines.forEach((line, index) => {
        ctx.fillText(line, size / 2, titleStartY + index * 46);
    });

    ctx.fillStyle = "rgba(255,255,255,0.72)";
    ctx.font = "700 22px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(genre.toUpperCase(), size / 2, 474);

    const texture = textureFromCanvas(canvas);
    generatedRadioTextures.add(texture);
    return texture;
}

function normalizeRadioStation(station, index = 0) {
    const id = String(station.id || station.streamUrl || station.name || station.title || index);
    const { title, suffix, bitRate } = readRadioStreamMetadata(station, pickText(station.name, station.title, `Radio ${index + 1}`));
    const stream = pickText(station.streamUrl);
    const homePage = pickText(station.homePageUrl, station.homepageUrl);
    const genre = pickText(station.genre, station.tags, station.category, "Radio");
    return {
        kind: "radio",
        key: `radio:${id}`,
        id,
        title,
        subtitle: "Live radio",
        artist: title,
        album: "Radio",
        albumId: "",
        coverArt: pickText(station.coverArt),
        duration: 0,
        trackNo: index + 1,
        bitRate,
        suffix,
        year: "",
        genre,
        composer: "",
        starred: false,
        file: stream,
        source: BROWSE_MODE.RADIO,
        contextId: BROWSE_MODE.RADIO,
        playlistId: "",
        playlistName: "",
        playlistIndex: -1,
        artistContext: "",
        drawerAlbumId: "",
        streamUrl: stream,
        originalStreamUrl: pickText(station.originalStreamUrl),
        previewUrl: pickText(station.previewUrl),
        metadataUrl: String(station.metadataUrl || "").startsWith("/api/radio/now-playing?token=")
            ? station.metadataUrl : "",
        iconUrl: pickText(station.iconUrl),
        homePageUrl: homePage,
        favicon: pickText(station.favicon, station.artUrl),
        country: pickText(station.country),
        language: pickText(station.language),
        tags: pickText(station.tags),
        externalUuid: pickText(station.externalUuid, station.stationuuid),
        source: pickText(station.source, BROWSE_MODE.RADIO),
    };
}

function normalizeIdentityText(value) {
    return pickText(value).trim().toLocaleLowerCase();
}

function isUnknownAlbumTitle(value) {
    const title = normalizeAlbumGroupTitle(value);
    return !title || [
        "unknown",
        "unknown album",
        "untitled",
        "untitled album",
        "no album",
    ].includes(title);
}

function tracksReferToSameSong(left, right) {
    if (!left || !right) {
        return false;
    }

    const leftId = String(left.id || "");
    const rightId = String(right.id || "");
    if (leftId && rightId && leftId === rightId) {
        return true;
    }

    const leftFile = normalizeIdentityText(left.file);
    const rightFile = normalizeIdentityText(right.file);
    if (leftFile && rightFile && leftFile === rightFile) {
        return true;
    }

    const leftTitle = normalizeIdentityText(left.title);
    const rightTitle = normalizeIdentityText(right.title);
    const leftArtist = normalizeIdentityText(left.artist);
    const rightArtist = normalizeIdentityText(right.artist);
    const leftAlbum = normalizeIdentityText(left.album);
    const rightAlbum = normalizeIdentityText(right.album);
    const leftDuration = Math.round(Number(left.duration || 0));
    const rightDuration = Math.round(Number(right.duration || 0));
    const durationsMatch =
        leftDuration > 0 && rightDuration > 0
            ? Math.abs(leftDuration - rightDuration) <= 2
            : leftDuration === rightDuration;

    return Boolean(leftTitle && rightTitle) &&
        leftTitle === rightTitle &&
        leftArtist === rightArtist &&
        leftAlbum === rightAlbum &&
        durationsMatch;
}

function getTrackPlaylistMembershipCacheKey(track) {
    const id = String(track?.id || "");
    if (id) {
        return `id:${id}`;
    }
    return [
        normalizeIdentityText(track?.file),
        normalizeIdentityText(track?.title),
        normalizeIdentityText(track?.artist),
        normalizeIdentityText(track?.album),
        Math.round(Number(track?.duration || 0)),
    ].join("|");
}

function clearTrackPlaylistMembershipCache(track) {
    const key = getTrackPlaylistMembershipCacheKey(track);
    if (key) {
        playlistMembershipCache.delete(key);
    }
}

async function loadTrackPlaylistMemberships(track, { force = false } = {}) {
    const key = getTrackPlaylistMembershipCacheKey(track);
    if (!key) {
        return new Map();
    }
    if (force) {
        playlistMembershipCache.delete(key);
    }
    if (!force && playlistMembershipCache.has(key)) {
        return playlistMembershipCache.get(key);
    }
    if (playlistMembershipLoadPromises.has(key)) {
        return playlistMembershipLoadPromises.get(key);
    }

    const loadPromise = (async () => {
        const playlists = await ensurePlaylistOptions();
        const memberships = new Map();
        await mapWithConcurrency(playlists, 6, async (playlistOption) => {
            const playlistId = String(playlistOption.id || "");
            if (!playlistId) {
                return;
            }
            const playlist = await ensurePlaylistDetails(playlistId);
            const index = playlist.tracks.findIndex((playlistTrack) => tracksReferToSameSong(playlistTrack, track));
            if (index >= 0) {
                memberships.set(playlistId, {
                    playlistId,
                    index,
                    title: playlist.title || playlistOption.title || "playlist",
                });
            }
        });
        playlistMembershipCache.set(key, memberships);
        return memberships;
    })();

    playlistMembershipLoadPromises.set(key, loadPromise);
    try {
        return await loadPromise;
    } finally {
        if (playlistMembershipLoadPromises.get(key) === loadPromise) {
            playlistMembershipLoadPromises.delete(key);
        }
    }
}

async function mapWithConcurrency(items, concurrency, worker) {
    const queue = [...items];
    const workerCount = Math.min(Math.max(1, concurrency), queue.length);
    await Promise.all(
        Array.from({ length: workerCount }, async () => {
            while (queue.length) {
                await worker(queue.shift());
            }
        })
    );
}

async function buildAlbumGroupEntries(tracks, { source, contextId = source } = {}) {
    const groups = new Map();
    for (const track of tracks) {
        if (!track?.id) {
            continue;
        }
        const albumKey = songAlbumGroupKey(track);
        if (!groups.has(albumKey)) {
            groups.set(albumKey, {
                kind: "album",
                key: `album-group:${source}:${contextId}:${albumKey}`,
                id: track.albumId || albumKey,
                title: pickText(track.album, "Unknown Album"),
                artist: pickText(track.albumArtist, track.artist, "Unknown Artist"),
                albumArtist: track.albumArtist || "",
                subtitle: "",
                coverArt: track.coverArt || track.albumId || track.id,
                year: track.year || "",
                source,
                contextId: String(contextId || source),
                groupTracks: [],
            });
        }
        groups.get(albumKey).groupTracks.push(track);
    }

    const entries = [...groups.values()].map((entry) => ({
        ...entry,
        subtitle: `${entry.artist}  ·  ${entry.groupTracks.length} ${entry.groupTracks.length === 1 ? "song" : "songs"}`,
        songCount: entry.groupTracks.length,
        duration: entry.groupTracks.reduce((total, track) => total + Number(track.duration || 0), 0),
        groupTracks: sortBrowseEntriesAtoZ(entry.groupTracks),
    }));

    await Promise.all(
        entries.map(async (entry) => {
            if (!entry.id || entry.title !== "Unknown Album") {
                return;
            }
            try {
                const album = await ensureAlbumDetails(entry.id);
                entry.title = album.title || entry.title;
                entry.artist = album.artist || entry.artist;
                entry.coverArt = album.coverArt || entry.coverArt;
                entry.year = album.year || entry.year;
                entry.subtitle = `${entry.artist}  ·  ${entry.songCount} ${entry.songCount === 1 ? "song" : "songs"}`;
            } catch {
                // Keep the song-derived fallback if this album id cannot be fetched.
            }
        })
    );

    return entries;
}

function albumShelfGroupKey({ title = "", year = "", fallback = "" } = {}) {
    const albumTitle = normalizeAlbumGroupTitle(title);
    if (albumTitle && albumTitle !== "unknown album") {
        return `album-shelf:${albumTitleYearIdentity(title, year)}`;
    }
    return `fallback:${pickText(fallback)}`;
}

function songAlbumGroupKey(track) {
    const albumTitle = normalizeAlbumGroupTitle(track?.album);
    if (albumTitle && albumTitle !== "unknown album") {
        return `song-album-title:${albumTitleYearIdentity(track.album, track.year)}`;
    }
    const albumId = pickText(track?.albumId);
    if (albumId) {
        return `song-album-id:${albumId}`;
    }
    const coverArt = pickText(track?.coverArt);
    if (coverArt) {
        return `song-cover:${coverArt}`;
    }
    return `song-fallback:${pickText(track?.id, track?.title)}`;
}

function groupAlbumEntriesByTitle(entries) {
    const groups = new Map();
    const passthrough = [];

    for (const entry of entries) {
        if (entry?.kind !== "album" || Array.isArray(entry.groupTracks)) {
            passthrough.push(entry);
            continue;
        }

        const groupKey = albumShelfGroupKey({
            title: entry.title,
            year: entry.year,
            fallback: pickText(entry.coverArt, entry.key),
        });
        if (!groups.has(groupKey)) {
            groups.set(groupKey, {
                ...entry,
                key: `album-title-group:${groupKey}`,
                groupAlbumIds: Array.isArray(entry.groupAlbumIds)
                    ? [...entry.groupAlbumIds]
                    : entry.id ? [entry.id] : [],
                songCount: Number(entry.songCount || 0),
                duration: Number(entry.duration || 0),
            });
            continue;
        }

        const existing = groups.get(groupKey);
        const nextAlbumIds = Array.isArray(entry.groupAlbumIds)
            ? entry.groupAlbumIds
            : entry.id ? [entry.id] : [];
        for (const albumId of nextAlbumIds) {
            if (albumId && !existing.groupAlbumIds.includes(albumId)) {
                existing.groupAlbumIds.push(albumId);
            }
        }
        existing.songCount += Number(entry.songCount || 0);
        existing.duration += Number(entry.duration || 0);
        existing.starred = Boolean(existing.starred || entry.starred);
        existing.year = existing.year || entry.year || "";
    }

    return passthrough.concat([...groups.values()]);
}

function groupRawAlbumEntriesIfNeeded(entries) {
    return entries.some((entry) => entry?.kind === "album" && !Array.isArray(entry.groupTracks))
        ? groupAlbumEntriesByTitle(entries)
        : entries;
}

function normalizeArtistOptions(payload) {
    const artists = [];
    for (const indexGroup of ensureArray(payload.artists?.index)) {
        for (const artist of ensureArray(indexGroup.artist)) {
            artists.push({
                id: String(artist.id || artist.name || ""),
                title: pickText(artist.name, "Unknown Artist"),
                subtitle: `${artist.albumCount || 0} ${Number(artist.albumCount || 0) === 1 ? "album" : "albums"}`,
                value: pickText(artist.name, "Unknown Artist"),
            });
        }
    }
    artists.sort((left, right) =>
        left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: "base" })
    );
    return artists;
}

async function ensureArtistOptions(force = false) {
    if (!force && state.artistOptions.length) {
        return state.artistOptions;
    }
    const payload = await fetchJson("/rest/getArtists.view");
    state.artistOptions = normalizeArtistOptions(payload);
    const selectedById = state.artistOptions.find((artist) => artist.id === state.settings.selectedArtistId);
    const selectedName = String(state.settings.selectedArtistName || "").toLocaleLowerCase();
    const selectedByName = selectedName
        ? state.artistOptions.find((artist) => artist.title.toLocaleLowerCase() === selectedName)
        : null;

    if (selectedById) {
        state.settings.selectedArtistName = selectedById.title || state.settings.selectedArtistName;
        saveSettings();
    } else if (selectedByName) {
        state.settings.selectedArtistId = selectedByName.id;
        state.settings.selectedArtistName = selectedByName.title;
        saveSettings();
    } else if (!state.settings.selectedArtistId && !state.settings.selectedArtistName) {
        const firstUsefulArtist =
            state.artistOptions.find((artist) => artist.title && artist.title !== "Unknown Artist") ||
            state.artistOptions[0];
        state.settings.selectedArtistId = firstUsefulArtist?.id || "";
        state.settings.selectedArtistName = firstUsefulArtist?.title || "";
        saveSettings();
    }
    return state.artistOptions;
}

function normalizeAlbumArtistOptions(albums) {
    const albumArtists = new Map();
    for (const album of albums) {
        const value = pickText(album?.albumArtist, album?.artist, "Unknown Album Artist");
        const key = value.toLocaleLowerCase();
        const existing = albumArtists.get(key) || {
            value,
            title: value,
            albumCount: 0,
            songCount: 0,
        };
        existing.albumCount += 1;
        existing.songCount += Number(album?.songCount || 0);
        albumArtists.set(key, existing);
    }

    return [...albumArtists.values()]
        .map((albumArtist) => ({
            ...albumArtist,
            subtitle: `${albumArtist.albumCount} ${albumArtist.albumCount === 1 ? "album" : "albums"}`,
        }))
        .sort((left, right) =>
            left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: "base" })
        );
}

async function fetchAlbumArtistAlbumCache() {
    const albums = [];
    const seen = new Set();

    for (let offset = 0; ; offset += ALBUM_PAGE_SIZE) {
        const batch = await fetchAlbumShelfPage("alphabeticalByArtist", offset, ALBUM_PAGE_SIZE);
        for (const album of batch) {
            if (!album.id || seen.has(album.id)) {
                continue;
            }
            seen.add(album.id);
            albums.push(album);
        }
        if (batch.length < ALBUM_PAGE_SIZE) {
            break;
        }
    }

    return albums;
}

async function ensureAlbumArtistOptions(force = false) {
    if (!force && state.albumArtistOptions.length) {
        return state.albumArtistOptions;
    }
    if (force || !state.albumArtistAlbumCache.length) {
        state.albumArtistAlbumCache = await fetchAlbumArtistAlbumCache();
    }
    state.albumArtistOptions = normalizeAlbumArtistOptions(state.albumArtistAlbumCache);

    if (!state.albumArtistOptions.some((artist) => artist.value === state.settings.selectedAlbumArtist)) {
        const firstUsefulArtist =
            state.albumArtistOptions.find((artist) => artist.title && artist.title !== "Unknown Album Artist") ||
            state.albumArtistOptions[0];
        state.settings.selectedAlbumArtist = firstUsefulArtist?.value || "";
        saveSettings();
    }
    return state.albumArtistOptions;
}

function normalizeComposerOptions(tracks) {
    const composers = new Map();
    for (const track of tracks) {
        const names = String(track?.composer || "")
            .split(/[;,]/)
            .map((name) => name.trim())
            .filter(Boolean);
        for (const name of names) {
            const key = name.toLocaleLowerCase();
            const existing = composers.get(key) || { value: name, title: name, songCount: 0, albumIds: new Set() };
            existing.songCount += 1;
            if (track.albumId) {
                existing.albumIds.add(track.albumId);
            }
            composers.set(key, existing);
        }
    }

    return [...composers.values()]
        .map((composer) => {
            const albumCount = composer.albumIds.size;
            return {
                value: composer.value,
                title: composer.title,
                songCount: composer.songCount,
                albumCount,
                subtitle: albumCount
                    ? `${albumCount} ${albumCount === 1 ? "album" : "albums"}`
                    : formatSongCount(composer.songCount),
            };
        })
        .sort((left, right) =>
            left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: "base" })
        );
}

async function ensureComposerOptions(force = false) {
    if (!force && state.composerOptions.length) {
        return state.composerOptions;
    }
    if (force || !state.composerSongCache.length) {
        state.composerSongCache = await fetchLibrarySongTracks({
            source: BROWSE_MODE.COMPOSER,
            contextId: BROWSE_MODE.COMPOSER,
            keyPrefix: "composer-source",
            maxItems: LARGE_BATCH_SIZE,
        });
    }
    state.composerOptions = normalizeComposerOptions(state.composerSongCache);
    if (!state.composerOptions.some((composer) => composer.value === state.settings.selectedComposer)) {
        state.settings.selectedComposer = state.composerOptions[0]?.value || "";
        saveSettings();
    }
    return state.composerOptions;
}

async function ensurePlaylistOptions(force = false) {
    if (!force && state.playlistOptions.length) {
        return state.playlistOptions;
    }
    const payload = await fetchJson("/rest/getPlaylists.view");
    state.playlistOptions = ensureArray(payload.playlists?.playlist)
        .map((playlist) => {
            const songCount = Math.max(0, Number(playlist.songCount || 0));
            return {
                id: String(playlist.id || ""),
                title: pickText(playlist.name, "Playlist"),
                songCount,
                subtitle: formatSongCount(songCount),
                value: String(playlist.id || ""),
            };
        })
        .sort((left, right) =>
            left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: "base" })
        );
    await refreshEmptyPlaylistCounts();
    if (!state.playlistOptions.some((playlist) => playlist.id === state.settings.selectedPlaylistId)) {
        state.settings.selectedPlaylistId = state.playlistOptions[0]?.id || "";
        saveSettings();
    }
    return state.playlistOptions;
}

async function refreshEmptyPlaylistCounts() {
    const emptyPlaylists = state.playlistOptions.filter((playlist) => playlist.id && playlist.songCount === 0);
    await Promise.all(
        emptyPlaylists.map(async (playlist) => {
            try {
                const details = await ensurePlaylistDetails(playlist.id);
                const songCount = details.tracks.length;
                if (songCount > 0) {
                    playlist.songCount = songCount;
                    playlist.subtitle = formatSongCount(songCount);
                }
            } catch (error) {
                console.warn(`Unable to refresh playlist count for ${playlist.title}`, error);
            }
        })
    );
}

async function ensureGenreOptions(force = false) {
    if (!force && state.genreOptions.length) {
        return state.genreOptions;
    }
    const payload = await fetchJson("/rest/getGenres.view");
    const rawGenres = Array.isArray(payload.genres)
        ? payload.genres
        : ensureArray(payload.genres?.genre);
    state.genreOptions = rawGenres
        .map((genre) => ({
            value: String(genre.value || "").trim(),
            title: String(genre.value || "").trim(),
            subtitle: `${genre.albumCount || 0} ${Number(genre.albumCount || 0) === 1 ? "album" : "albums"}`,
        }))
        .filter((genre) => genre.value)
        .sort((left, right) =>
            left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: "base" })
        );
    if (!state.genreOptions.some((genre) => genre.value === state.settings.selectedGenre)) {
        state.settings.selectedGenre = state.genreOptions[0]?.value || "";
        saveSettings();
    }
    return state.genreOptions;
}

function buildYearOptions() {
    const years = [];
    const currentYear = new Date().getFullYear();
    for (let year = currentYear; year >= MIN_YEAR; year -= 1) {
        years.push(String(year));
    }
    if (state.settings.selectedYear && !years.includes(state.settings.selectedYear)) {
        years.unshift(state.settings.selectedYear);
    }
    return years;
}

async function getAlbumShelfRequestForMode(mode) {
    switch (mode) {
        case BROWSE_MODE.YEAR:
            if (!state.settings.selectedYear) {
                state.settings.selectedYear = buildYearOptions()[0] || "";
                saveSettings();
            }
            return {
                type: "byYear",
                extraParams: {
                    fromYear: state.settings.selectedYear,
                    toYear: state.settings.selectedYear,
                },
            };
        case BROWSE_MODE.GENRE:
            if (!state.settings.selectedGenre) {
                await ensureGenreOptions();
            }
            return {
                type: "byGenre",
                extraParams: { genre: state.settings.selectedGenre },
            };
        case BROWSE_MODE.RATING:
            return { type: "highest", extraParams: { requireRated: true } };
        case BROWSE_MODE.ALBUM:
            if (state.settings.albumBrowseScope === "favourite") {
                return null;
            }
            if (normalizeBrowseSort(state.settings.albumBrowseSort) !== "title") {
                return null;
            }
            return {
                type: normalizeAlbumShelf(state.settings.shelf),
                extraParams: {},
            };
        default:
            return null;
    }
}

async function fetchAlbumShelfPage(type, offset = 0, size = ALBUM_PAGE_SIZE, extraParams = {}) {
    if (size <= 0) {
        return [];
    }
    const { requireRated = false, ...requestParams } = extraParams;
    const payload = await fetchJson("/rest/getAlbumList2.view", {
        type,
        size,
        offset,
        ...requestParams,
    });
    const batch = ensureArray(payload.albumList2?.album);
    const albums = [];
    const seen = new Set();
    for (const album of batch) {
        const id = String(album.id || "");
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const normalized = normalizeAlbum(album);
        if (requireRated && !hasAlbumRating(normalized)) {
            continue;
        }
        albums.push(normalized);
    }
    return albums;
}

async function fetchAlbumShelf(type, extraParams = {}) {
    const albums = [];
    const seen = new Set();
    const maxItems = state.settings.albumLimit > 0 ? state.settings.albumLimit : Number.POSITIVE_INFINITY;

    for (let offset = 0; ; offset += ALBUM_PAGE_SIZE) {
        const remaining = Number.isFinite(maxItems) ? Math.max(0, maxItems - albums.length) : ALBUM_PAGE_SIZE;
        const pageSize = Number.isFinite(maxItems) ? Math.min(ALBUM_PAGE_SIZE, remaining) : ALBUM_PAGE_SIZE;
        if (pageSize <= 0) {
            break;
        }
        const batch = await fetchAlbumShelfPage(type, offset, pageSize, extraParams);
        for (const album of batch) {
            if (!album.id || seen.has(album.id)) {
                continue;
            }
            seen.add(album.id);
            albums.push(album);
        }
        if (type === "random" || batch.length < pageSize || (Number.isFinite(maxItems) && albums.length >= maxItems)) {
            break;
        }
    }

    return albums;
}

async function fetchLibrarySongTracks({ source, contextId = source, keyPrefix = source, maxItems } = {}) {
    const songs = [];
    const seen = new Set();
    const limit = Number.isFinite(maxItems)
        ? maxItems
        : state.settings.albumLimit > 0 ? state.settings.albumLimit : Number.POSITIVE_INFINITY;

    for (let offset = 0; ; offset += SONG_PAGE_SIZE) {
        const remaining = Number.isFinite(limit) ? Math.max(0, limit - songs.length) : SONG_PAGE_SIZE;
        const pageSize = Number.isFinite(limit) ? Math.min(SONG_PAGE_SIZE, remaining) : SONG_PAGE_SIZE;
        if (pageSize <= 0) {
            break;
        }

        const payload = await fetchJson("/rest/search3.view", {
            query: "",
            songCount: pageSize,
            songOffset: offset,
            albumCount: 0,
            artistCount: 0,
        });
        const batch = ensureArray(payload.searchResult3?.song);

        for (const track of batch) {
            const songId = String(track.id || "");
            if (songId && seen.has(songId)) {
                continue;
            }
            if (songId) {
                seen.add(songId);
            }
            songs.push(
                normalizeTrack(track, {
                    source,
                    contextId,
                    key: `song:${keyPrefix}:${songId || offset + songs.length}`,
                    index: songs.length,
                })
            );
        }

        if (batch.length < pageSize || (Number.isFinite(limit) && songs.length >= limit)) {
            break;
        }
    }

    return songs;
}

async function fetchSongs() {
    const grouped = state.settings.songsDisplayMode === TRACK_DISPLAY_MODE.ALBUM;
    if (state.settings.songsBrowseScope === "favourite") {
        const songs = await fetchStarredSongs();
        return grouped
            ? await buildAlbumGroupEntries(songs, { source: BROWSE_MODE.SONGS, contextId: "favourite" })
            : songs;
    }

    const songs = await fetchLibrarySongTracks({
        source: BROWSE_MODE.SONGS,
        contextId: BROWSE_MODE.SONGS,
        keyPrefix: "songs",
    });

    return grouped
        ? await buildAlbumGroupEntries(songs, { source: BROWSE_MODE.SONGS, contextId: BROWSE_MODE.SONGS })
        : songs;
}

async function fetchArtistSongs() {
    const artists = await ensureArtistOptions();
    const selectedName = String(state.settings.selectedArtistName || "").toLocaleLowerCase();
    const selectedArtist =
        artists.find((artist) => artist.id === state.settings.selectedArtistId) ||
        (selectedName ? artists.find((artist) => artist.title.toLocaleLowerCase() === selectedName) : null) ||
        artists.find((artist) => artist.title && artist.title !== "Unknown Artist") ||
        artists[0];
    if (!selectedArtist) {
        return [];
    }
    state.settings.selectedArtistId = selectedArtist.id;
    state.settings.selectedArtistName = selectedArtist.title || selectedArtist.value || "";
    saveSettings();

    const normalize = (track, index, overrides = {}) =>
        normalizeTrack(track, {
            source: BROWSE_MODE.ARTIST,
            contextId: selectedArtist.value,
            artistContext: selectedArtist.value,
            key: `song:artist:${selectedArtist.id}:${track.id || index}`,
            index,
            ...overrides,
        });

    if (state.settings.artistDisplayMode === TRACK_DISPLAY_MODE.SONG) {
        try {
            const payload = await fetchJson("/rest/getTopSongs.view", {
                artist: selectedArtist.value,
                count: state.settings.albumLimit > 0 ? Math.max(state.settings.albumLimit, 50) : LARGE_BATCH_SIZE,
            });
            const topSongs = ensureArray(payload.topSongs?.song);
            if (topSongs.length) {
                return topSongs.map(normalize);
            }
        } catch (error) {
            // Fall through to album-based fallback.
        }
    }

    // Fetch artist albums and flatten their tracks. Grouped mode needs this
    // path because getTopSongs often omits reliable album metadata.
    const artistPayload = await fetchJson("/rest/getArtist.view", { id: selectedArtist.id });
    const albums = ensureArray(artistPayload.artist?.album);
    if (!albums.length) {
        return [];
    }
    const albumPayloads = await Promise.all(
        albums.map((album) =>
            fetchJson("/rest/getAlbum.view", { id: album.id }).catch(() => null)
        )
    );
    const songs = [];
    for (const ap of albumPayloads) {
        const album = ap?.album;
        if (!album) continue;
        for (const track of ensureArray(album.song)) {
            songs.push(normalize(track, songs.length, {
                albumId: album.id,
                albumTitle: album.title || album.name,
                artist: pickText(track.artist, album.artist, selectedArtist.value),
                albumArtist: pickText(album.artist, selectedArtist.value),
                year: album.year,
                coverArt: album.coverArt,
            }));
        }
    }
    return state.settings.artistDisplayMode === TRACK_DISPLAY_MODE.ALBUM
        ? await buildAlbumGroupEntries(songs, { source: BROWSE_MODE.ARTIST, contextId: selectedArtist.value })
        : songs;
}

async function fetchAlbumArtistSongs() {
    const albumArtists = await ensureAlbumArtistOptions();
    const selectedAlbumArtist =
        albumArtists.find((artist) => artist.value === state.settings.selectedAlbumArtist) ||
        albumArtists.find((artist) => artist.title && artist.title !== "Unknown Album Artist") ||
        albumArtists[0];
    if (!selectedAlbumArtist) {
        return [];
    }
    state.settings.selectedAlbumArtist = selectedAlbumArtist.value;
    saveSettings();

    if (!state.albumArtistAlbumCache.length) {
        state.albumArtistAlbumCache = await fetchAlbumArtistAlbumCache();
    }
    const selectedKey = selectedAlbumArtist.value.toLocaleLowerCase();
    const albums = state.albumArtistAlbumCache.filter(
        (album) => pickText(album?.albumArtist, album?.artist, "Unknown Album Artist").toLocaleLowerCase() === selectedKey
    );

    if (state.settings.artistDisplayMode === TRACK_DISPLAY_MODE.ALBUM) {
        return albums.map((album) => ({
            ...album,
            source: BROWSE_MODE.ALBUM_ARTIST,
            contextId: selectedAlbumArtist.value,
        }));
    }

    const albumPayloads = await Promise.all(
        albums.map((album) =>
            fetchJson("/rest/getAlbum.view", { id: album.id }).catch(() => null)
        )
    );
    const songs = [];
    for (const ap of albumPayloads) {
        const album = ap?.album;
        if (!album) continue;
        const albumArtist = pickText(album.artist, selectedAlbumArtist.value);
        for (const track of ensureArray(album.song)) {
            songs.push(normalizeTrack(track, {
                source: BROWSE_MODE.ALBUM_ARTIST,
                contextId: selectedAlbumArtist.value,
                key: `song:albumArtist:${selectedKey}:${track.id || songs.length}`,
                albumId: album.id,
                albumTitle: album.title || album.name,
                artist: pickText(track.artist, albumArtist),
                albumArtist,
                year: album.year,
                coverArt: album.coverArt,
                index: songs.length,
            }));
        }
    }

    return songs;
}

async function fetchComposerSongs() {
    const composers = await ensureComposerOptions();
    const selectedComposer =
        composers.find((composer) => composer.value === state.settings.selectedComposer) || composers[0];
    if (!selectedComposer) {
        return [];
    }
    state.settings.selectedComposer = selectedComposer.value;
    saveSettings();

    if (!state.composerSongCache.length) {
        state.composerSongCache = await fetchLibrarySongTracks({
            source: BROWSE_MODE.COMPOSER,
            contextId: selectedComposer.value,
            keyPrefix: "composer-source",
            maxItems: LARGE_BATCH_SIZE,
        });
    }
    const selectedKey = selectedComposer.value.toLocaleLowerCase();
    const songs = state.composerSongCache
        .filter((track) =>
            String(track?.composer || "")
                .split(/[;,]/)
                .map((name) => name.trim().toLocaleLowerCase())
                .includes(selectedKey)
        )
        .map((track, index) => ({
            ...track,
            source: BROWSE_MODE.COMPOSER,
            contextId: selectedComposer.value,
            key: `song:composer:${selectedKey}:${track.id || index}`,
            index,
        }));

    return state.settings.artistDisplayMode === TRACK_DISPLAY_MODE.ALBUM
        ? await buildAlbumGroupEntries(songs, { source: BROWSE_MODE.COMPOSER, contextId: selectedComposer.value })
        : songs;
}

async function fetchPlaylistSongs() {
    const playlists = await ensurePlaylistOptions();
    const selectedPlaylist =
        playlists.find((playlist) => playlist.id === state.settings.selectedPlaylistId) || playlists[0];
    if (!selectedPlaylist) {
        return [];
    }
    state.settings.selectedPlaylistId = selectedPlaylist.id;
    saveSettings();
    const payload = await fetchJson("/rest/getPlaylist.view", { id: selectedPlaylist.id });
    const songs = ensureArray(payload.playlist?.entry).map((track, index) =>
        normalizeTrack(track, {
            source: BROWSE_MODE.PLAYLIST,
            contextId: selectedPlaylist.id,
            playlistId: selectedPlaylist.id,
            playlistName: selectedPlaylist.title,
            key: `song:playlist:${selectedPlaylist.id}:${track.id || index}`,
            index,
        })
    );
    return state.settings.playlistDisplayMode === TRACK_DISPLAY_MODE.ALBUM
        ? await buildAlbumGroupEntries(songs, { source: BROWSE_MODE.PLAYLIST, contextId: selectedPlaylist.id })
        : songs;
}

async function awaitPendingFavouriteMutations() {
    if (!pendingFavouriteMutationPromises.size) {
        return;
    }
    await Promise.allSettled([...pendingFavouriteMutationPromises.values()]);
}

function recordStarredSnapshot(starred2) {
    if (!starred2 || typeof starred2 !== "object") {
        return;
    }
    liveStarredTrackIds = new Set(
        ensureArray(starred2.song)
            .map((track) => String(track?.id || "").trim())
            .filter(Boolean)
    );
    liveStarredAlbumIds = new Set(
        ensureArray(starred2.album)
            .map((album) => String(album?.id || "").trim())
            .filter(Boolean)
    );
}

async function fetchStarredSongs() {
    await awaitPendingFavouriteMutations();
    const payload = await fetchJson("/rest/getStarred2.view");
    recordStarredSnapshot(payload.starred2);
    return ensureArray(payload.starred2?.song).map((track, index) => ({
        ...normalizeTrack(track, {
            source: BROWSE_MODE.STARRED,
            contextId: BROWSE_MODE.STARRED,
            key: `song:starred:${track.id || index}`,
            index,
        }),
        starred: track?.starred !== false,
    }));
}

async function fetchStarredAlbums() {
    await awaitPendingFavouriteMutations();
    const payload = await fetchJson("/rest/getStarred2.view");
    recordStarredSnapshot(payload.starred2);
    const albums = ensureArray(payload.starred2?.album).map((album) => ({
        ...normalizeAlbum(album),
        starred: album?.starred !== false,
    }));
    if (albums.length) {
        return albums;
    }

    const songs = ensureArray(payload.starred2?.song).map((track, index) => ({
        ...normalizeTrack(track, {
            source: BROWSE_MODE.ALBUM,
            contextId: "favourite",
            key: `song:album-favourite:${track.id || index}`,
            index,
        }),
        starred: track?.starred !== false,
    }));
    return await buildAlbumGroupEntries(songs, { source: BROWSE_MODE.ALBUM, contextId: "favourite" });
}

async function fetchRadioStations() {
    const requestId = ++savedRadioStationsLoadId;
    const payload = await fetchJson("/rest/getInternetRadioStations.view");
    const stations = ensureArray(payload.internetRadioStations?.internetRadioStation)
        .map(normalizeRadioStation)
        .filter((station) => station.streamUrl);
    if (requestId === savedRadioStationsLoadId) {
        state.savedRadioStations = stations;
    }
    return stations;
}

function radioStationStreamIdentity(entry) {
    const streamUrl = pickText(entry?.streamUrl);
    try {
        const url = new URL(streamUrl);
        url.hash = "";
        return url.href;
    } catch {
        return streamUrl;
    }
}

function radioStationsMatch(left, right) {
    if (!left || !right) return false;
    if (left.externalUuid && left.externalUuid === right.externalUuid) return true;
    const leftUrl = radioStationStreamIdentity(left);
    const rightUrl = radioStationStreamIdentity(right);
    if (!leftUrl || !rightUrl) return false;
    const leftOriginal = radioStationStreamIdentity({ streamUrl: left.originalStreamUrl });
    const rightOriginal = radioStationStreamIdentity({ streamUrl: right.originalStreamUrl });
    return leftUrl === rightUrl || leftUrl === rightOriginal || rightUrl === leftOriginal ||
        Boolean(leftOriginal && leftOriginal === rightOriginal);
}

function getSavedRadioStation(entry, stations = state.savedRadioStations) {
    return stations.find((station) => radioStationsMatch(station, entry));
}

function radioStationMutationKey(entry) {
    return `radio:${radioStationStreamIdentity(entry)}`;
}

async function fetchCommunityRadioStations(query, streamUrl = "", { limit = 60, offset = 0 } = {}) {
    const params = new URLSearchParams({
        q: query,
        limit: String(limit),
        offset: String(offset),
    });
    if (streamUrl) {
        params.set("streamUrl", streamUrl);
    }
    const response = await fetch(`/api/radio/search?${params.toString()}`, {
        headers: { accept: "application/json" },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(payload.details || payload.error || "Community radio search failed");
    }
    return {
        stations: ensureArray(payload.stations).map(normalizeRadioStation).filter((station) => station.streamUrl),
        hasMore: Boolean(payload.hasMore),
        nextOffset: Number(payload.nextOffset ?? offset + limit),
    };
}

function findRadioDirectoryDetails(entry) {
    const key = radioStationStreamIdentity(entry);
    if (!key) {
        return Promise.resolve(null);
    }
    const pending = radioDirectoryLookups.get(key);
    if (pending) {
        return pending;
    }

    const lookup = fetchCommunityRadioStations(entry.title, entry.streamUrl, { limit: 20 })
        .then(({ stations }) => {
            const matches = stations.filter((station) =>
                radioStationStreamIdentity(station) === key ||
                radioStationStreamIdentity({ streamUrl: station.originalStreamUrl }) === key
            );
            const exact = matches[0];
            const title = normalizeIdentityText(entry.title);
            const artwork = matches.find((station) => station.iconUrl) || stations.find(
                (station) => station.iconUrl && normalizeIdentityText(station.title) === title
            );
            return { exact, artwork };
        })
        .catch(() => null)
        .finally(() => {
            if (radioDirectoryLookups.get(key) === lookup) {
                radioDirectoryLookups.delete(key);
            }
        });
    radioDirectoryLookups.set(key, lookup);
    return lookup;
}

async function enrichRadioStation(entry) {
    const details = await findRadioDirectoryDetails(entry);
    if (!details) {
        return;
    }
    const { exact, artwork } = details;
    entry.iconUrl ||= artwork?.iconUrl || "";
    entry.favicon ||= artwork?.favicon || "";
    if (!exact) {
        return;
    }
    entry.suffix = exact.suffix || entry.suffix;
    entry.bitRate = exact.bitRate || entry.bitRate;
    entry.homePageUrl ||= exact.homePageUrl;
    entry.metadataUrl ||= exact.metadataUrl;
    if (entry === state.currentTrack) {
        updateNowPlayingMeta(entry);
        void startRadioNowPlaying();
    }
    if (entry === state.currentTrack || entry === getCurrentBrowseEntry()) {
        updateBrowseSummary();
    }
    if (state.drawerOpen && state.drawerContext.items.some(({ track }) => track === entry)) {
        renderSongsDrawer();
    }
}

async function resolveRadioCoverUrl(entry) {
    if (!entry.iconUrl) {
        await enrichRadioStation(entry);
    }
    return entry.iconUrl;
}

function saveRadioSearchArtwork(entry) {
    if (!entry.iconUrl) {
        return;
    }
    const scope = getLibraryCacheScope();
    const coverKey = getEntryCoverCacheKey(entry);
    const key = `${scope}::${coverKey}`;
    if (radioArtworkSaves.has(key)) {
        return;
    }
    const saving = fetchArtworkBlob(entry.iconUrl)
        .then((blob) => persistArtworkBlob(coverKey, blob, scope))
        .catch(() => null)
        .finally(() => radioArtworkSaves.delete(key));
    radioArtworkSaves.set(key, saving);
}

async function addRadioStationToNavidrome(entry) {
    if (!entry?.streamUrl) {
        return;
    }
    const stations = await fetchRadioStations();
    if (getSavedRadioStation(entry, stations)) {
        saveRadioSearchArtwork(entry);
        flashStatus(`${entry.title} is already saved in Navidrome`, 2400);
        renderSearchPanel();
        return;
    }
    await fetchJson("/rest/createInternetRadioStation.view", {
        streamUrl: entry.streamUrl,
        name: entry.title,
        homepageUrl: entry.homePageUrl || "",
    });
    saveRadioSearchArtwork(entry);
    invalidateBrowseEntryCache(BROWSE_MODE.RADIO);
    await fetchRadioStations();
    renderSearchPanel();
    flashStatus(`Added ${entry.title} to Navidrome`, 2400);
}

async function removeSavedRadioStation(entry) {
    const stationId = String(entry?.id || "");
    if (!stationId) {
        flashStatus("Could not identify this radio station.", 2200);
        return;
    }

    await fetchJson("/rest/deleteInternetRadioStation.view", { id: stationId });
    invalidateBrowseEntryCache(BROWSE_MODE.RADIO);
    radioDirectoryLookups.delete(radioStationStreamIdentity(entry));
    await fetchRadioStations();

    state.activeSongMenuIndex = null;
    state.activeSongMenuMode = "actions";
    state.activeInfoMenuMode = "closed";
    state.activeInfoMenuSubject = null;

    if (state.drawerContext.key === entry.key || state.drawerContext.key === state.activeEntryKey) {
        setSongsDrawerOpen(false);
    }

    if (state.browseMode === BROWSE_MODE.RADIO) {
        await reloadBrowseEntries({ animate: false });
    } else {
        renderSongsDrawer();
        renderInfoActionMenu();
        renderBrowseMenus();
    }
    renderSearchPanel();
    flashStatus(`Removed ${entry.title || "radio station"}`, 2200);
}

async function changeRadioSearchSave(entry, toggle) {
    const key = radioStationMutationKey(entry);
    if (pendingFavouriteMutations.has(key)) {
        return;
    }

    pendingFavouriteMutations.add(key);
    renderSearchPanel();
    try {
        const savedStation = toggle && getSavedRadioStation(entry);
        if (savedStation) {
            await removeSavedRadioStation(savedStation);
        } else {
            await addRadioStationToNavidrome(entry);
        }
    } catch (error) {
        console.error(error);
        flashStatus(`Could not update saved station: ${error.message || error}`, 2800);
    } finally {
        pendingFavouriteMutations.delete(key);
        renderSearchPanel();
    }
}

async function fetchSearchEntries(query, albumsOnly) {
    const trimmed = query.trim();
    if (!trimmed) {
        return [];
    }
    const payload = await fetchJson("/rest/search3.view", {
        query: trimmed,
        albumCount: 80,
        songCount: albumsOnly ? 0 : 120,
        artistCount: 0,
    });
    const albums = ensureArray(payload.searchResult3?.album).map(normalizeAlbum);
    if (albumsOnly) {
        return albums;
    }
    const songs = ensureArray(payload.searchResult3?.song).map((track, index) =>
        normalizeTrack(track, {
            source: BROWSE_MODE.SEARCH,
            contextId: trimmed,
            key: `song:search:${trimmed}:${track.id || index}`,
            index,
        })
    );
    const seen = new Set();
    return sortBrowseEntriesAtoZ([...albums, ...songs]).filter((entry) => {
        if (!entry?.key || seen.has(entry.key)) {
            return false;
        }
        seen.add(entry.key);
        return true;
    });
}

async function fetchBrowseEntriesForMode(mode) {
    switch (mode) {
        case BROWSE_MODE.SONGS:
            return fetchSongs();
        case BROWSE_MODE.ARTIST:
            return fetchArtistSongs();
        case BROWSE_MODE.ALBUM_ARTIST:
            return fetchAlbumArtistSongs();
        case BROWSE_MODE.COMPOSER:
            return fetchComposerSongs();
        case BROWSE_MODE.PLAYLIST:
            return fetchPlaylistSongs();
        case BROWSE_MODE.YEAR:
            if (!state.settings.selectedYear) {
                state.settings.selectedYear = buildYearOptions()[0] || "";
                saveSettings();
            }
            return fetchAlbumShelf("byYear", {
                fromYear: state.settings.selectedYear,
                toYear: state.settings.selectedYear,
            });
        case BROWSE_MODE.GENRE:
            if (!state.settings.selectedGenre) {
                await ensureGenreOptions();
            }
            return fetchAlbumShelf("byGenre", { genre: state.settings.selectedGenre });
        case BROWSE_MODE.RATING:
            return fetchAlbumShelf("highest");
        case BROWSE_MODE.STARRED:
            return fetchStarredSongs();
        case BROWSE_MODE.RADIO:
            return fetchRadioStations();
        case BROWSE_MODE.ALBUM:
        default:
            if (state.settings.albumBrowseScope === "favourite") {
                return fetchStarredAlbums();
            }
            return fetchAlbumShelf(normalizeAlbumShelf(state.settings.shelf));
    }
}

function browseCachePart(value) {
    return encodeURIComponent(String(value ?? ""));
}

function getBrowseEntryCacheKey(mode = state.browseMode) {
    const settings = state.settings;
    const limit = Number(settings.albumLimit || 0);
    switch (mode) {
        case BROWSE_MODE.ALBUM:
            return [
                mode,
                settings.albumBrowseScope === "favourite" ? "favourite" : "all",
                normalizeBrowseSort(settings.albumBrowseSort),
                normalizeAlbumShelf(settings.shelf),
                limit,
            ].map(browseCachePart).join("|");
        case BROWSE_MODE.SONGS:
            return [
                mode,
                settings.songsBrowseScope === "favourite" ? "favourite" : "all",
                normalizeTrackDisplayMode(settings.songsDisplayMode),
                normalizeBrowseSort(settings.songsBrowseSort),
                limit,
            ].map(browseCachePart).join("|");
        case BROWSE_MODE.ARTIST:
            return [
                mode,
                settings.selectedArtistId,
                settings.selectedArtistName,
                normalizeTrackDisplayMode(settings.artistDisplayMode),
                normalizeBrowseSort(settings.artistBrowseSort),
                limit,
            ].map(browseCachePart).join("|");
        case BROWSE_MODE.ALBUM_ARTIST:
            return [
                mode,
                settings.selectedAlbumArtist,
                normalizeTrackDisplayMode(settings.artistDisplayMode),
                normalizeBrowseSort(settings.artistBrowseSort),
                limit,
            ].map(browseCachePart).join("|");
        case BROWSE_MODE.COMPOSER:
            return [
                mode,
                settings.selectedComposer,
                normalizeTrackDisplayMode(settings.artistDisplayMode),
                normalizeBrowseSort(settings.artistBrowseSort),
                limit,
            ].map(browseCachePart).join("|");
        case BROWSE_MODE.PLAYLIST:
            return [
                mode,
                settings.selectedPlaylistId,
                normalizeTrackDisplayMode(settings.playlistDisplayMode),
                normalizeBrowseSort(settings.playlistBrowseSort),
            ].map(browseCachePart).join("|");
        case BROWSE_MODE.YEAR:
            return [mode, settings.selectedYear, limit].map(browseCachePart).join("|");
        case BROWSE_MODE.GENRE:
            return [mode, settings.selectedGenre, limit].map(browseCachePart).join("|");
        case BROWSE_MODE.RATING:
        case BROWSE_MODE.STARRED:
        case BROWSE_MODE.RADIO:
            return [mode, limit].map(browseCachePart).join("|");
        default:
            return "";
    }
}

function browseModeFromCacheKey(cacheKey = "") {
    return decodeURIComponent(String(cacheKey).split("|", 1)[0] || "");
}

function isLiveFavouriteBrowseMode(mode = state.browseMode) {
    const albumMode = BROWSE_MODE.ALBUM || "album";
    const songsMode = BROWSE_MODE.SONGS || "songs";
    const starredMode = BROWSE_MODE.STARRED || "starred";
    return mode === starredMode ||
        (mode === songsMode && state.settings.songsBrowseScope === "favourite") ||
        (mode === albumMode && state.settings.albumBrowseScope === "favourite");
}

function isLiveFavouriteCacheKey(cacheKey = "") {
    const albumMode = BROWSE_MODE.ALBUM || "album";
    const songsMode = BROWSE_MODE.SONGS || "songs";
    const starredMode = BROWSE_MODE.STARRED || "starred";
    const parts = String(cacheKey || "").split("|").map((part) => {
        try {
            return decodeURIComponent(part);
        } catch {
            return part;
        }
    });
    const mode = parts[0] || "";
    const scope = parts[1] || "";
    return mode === starredMode ||
        ((mode === songsMode || mode === albumMode) && scope === "favourite");
}

function isSearchResultEntry(entry) {
    return entry?.source === BROWSE_MODE.SEARCH || String(entry?.key || "").startsWith("song:search:");
}

function entryMatchesBrowseCacheMode(mode, entry) {
    switch (mode) {
        case BROWSE_MODE.ALBUM:
        case BROWSE_MODE.YEAR:
        case BROWSE_MODE.GENRE:
        case BROWSE_MODE.RATING:
            return entry?.kind === "album";
        case BROWSE_MODE.RADIO:
            return entry?.kind === "radio";
        default:
            return true;
    }
}

function isBrowseCacheValueValid(cacheKey, value) {
    if (!value || !Array.isArray(value.entries)) {
        return false;
    }
    if (value.cacheSchema !== BROWSE_CACHE_SCHEMA_VERSION) {
        return false;
    }
    const expectedMode = browseModeFromCacheKey(cacheKey);
    if (value.mode && value.mode !== expectedMode) {
        return false;
    }
    if (expectedMode === BROWSE_MODE.SONGS) {
        const [, scope, display] = cacheKey.split("|");
        const grouped = display === TRACK_DISPLAY_MODE.ALBUM;
        const contextId = scope === "favourite"
            ? grouped ? "favourite" : BROWSE_MODE.STARRED
            : BROWSE_MODE.SONGS;
        return value.entries.every((entry) => !isSearchResultEntry(entry) &&
            entry?.contextId === contextId &&
            (grouped
                ? entry?.kind === "album" && Array.isArray(entry.groupTracks)
                : entry?.kind === "song"));
    }
    return value.entries.every((entry) =>
        !isSearchResultEntry(entry) && entryMatchesBrowseCacheMode(expectedMode, entry)
    );
}

function getBrowseEntryCache(cacheKey = getBrowseEntryCacheKey()) {
    const key = cacheKey;
    if (!key) {
        return null;
    }
    const cached = browseEntryCache.get(key) || null;
    if (!cached) {
        return null;
    }
    if (!isBrowseCacheValueValid(key, cached)) {
        browseEntryCache.delete(key);
        deletePersistentBrowseEntryCaches(browseModeFromCacheKey(key));
        return null;
    }
    return cached;
}

function setBrowseEntryCache(cacheKey = activeBrowseEntryCacheKey) {
    const key = cacheKey;
    if (!key || state.browseMode === BROWSE_MODE.SEARCH || isLiveFavouriteCacheKey(key)) {
        return;
    }
    const cacheValue = {
        cacheSchema: BROWSE_CACHE_SCHEMA_VERSION,
        mode: browseModeFromCacheKey(key),
        entries: browseEntries.slice(),
        browseIndex: clamp(state.browseIndex, 0, Math.max(0, browseEntries.length - 1)),
        activeEntryKey: state.activeEntryKey || "",
        progressive: progressiveAlbumLoad
            ? {
                type: progressiveAlbumLoad.type,
                extraParams: { ...progressiveAlbumLoad.extraParams },
                nextOffset: progressiveAlbumLoad.nextOffset,
                maxItems: progressiveAlbumLoad.maxItems,
                done: progressiveAlbumLoad.done,
            }
            : null,
    };
    if (!isBrowseCacheValueValid(key, cacheValue)) {
        browseEntryCache.delete(key);
        deletePersistentBrowseEntryCaches(browseModeFromCacheKey(key));
        return;
    }
    browseEntryCache.delete(key);
    browseEntryCache.set(key, cacheValue);
    markPersistentBrowseCacheFresh(key);
    persistBrowseEntryCache(key, cacheValue);
    while (browseEntryCache.size > MAX_BROWSE_ENTRY_CACHE_ITEMS) {
        browseEntryCache.delete(browseEntryCache.keys().next().value);
    }
}

function invalidateBrowseEntryCache(mode = "", { persistent = true } = {}) {
    if (!mode) {
        browseEntryCache.clear();
        activeBrowseEntryCacheKey = "";
        if (persistent) {
            blockPersistentBrowseCache();
            deletePersistentBrowseEntryCaches();
        }
        return;
    }
    const prefix = `${browseCachePart(mode)}|`;
    for (const key of [...browseEntryCache.keys()]) {
        if (key === mode || key.startsWith(prefix)) {
            browseEntryCache.delete(key);
        }
    }
    if (activeBrowseEntryCacheKey === mode || activeBrowseEntryCacheKey.startsWith(prefix)) {
        activeBrowseEntryCacheKey = "";
    }
    if (persistent) {
        blockPersistentBrowseCache(mode);
        deletePersistentBrowseEntryCaches(mode);
    }
}

function invalidateLibraryCaches({ persistent = true } = {}) {
    drawerLoadId += 1;
    drawerContextLoad = null;
    state.drawerContext = { key: "", title: "Songs", subtitle: "", items: [], loading: false, albumId: "", albumStarred: false };
    albumDetailPrefetchQueue.clear();
    artworkRequestQueue.clear();
    invalidateBrowseEntryCache("", { persistent });
    textureLoadPromises.clear();
    radioDirectoryLookups.clear();
    playlistMembershipCache.clear();
    playlistMembershipLoadPromises.clear();
    playlistDetailsLoadPromises.clear();
    streamCacheReadyKeys.clear();
    streamCacheHandoffDoneKeys.clear();
    clearStreamCacheHandoffTimer();
    albumDetailsLoadPromises.clear();
    if (drawerDetailPrefetchTimerId) {
        window.clearTimeout(drawerDetailPrefetchTimerId);
        drawerDetailPrefetchTimerId = 0;
    }
    state.detailsCache.clear();
    mutatedFavouriteAlbumIds.clear();
    liveStarredTrackIds = null;
    liveStarredAlbumIds = null;
    state.artistOptions = [];
    state.albumArtistOptions = [];
    state.albumArtistAlbumCache = [];
    state.composerOptions = [];
    state.composerSongCache = [];
    state.playlistOptions = [];
    state.genreOptions = [];
}

async function ensureAlbumDetails(albumId, { prefetch = false, fresh = false } = {}) {
    const normalizedAlbumId = String(albumId || "");
    const key = `album:${normalizedAlbumId}`;
    const bypassServerCache = fresh || (typeof mutatedFavouriteAlbumIds !== "undefined" && mutatedFavouriteAlbumIds.has(normalizedAlbumId));
    if (!bypassServerCache && state.detailsCache.has(key)) {
        return state.detailsCache.get(key);
    }
    if (!bypassServerCache && albumDetailsLoadPromises.has(key)) {
        return albumDetailsLoadPromises.get(key);
    }
    const scope = getLibraryCacheScope();
    const loadPromise = (async () => {
        const payload = bypassServerCache
            ? await fetchJson("/rest/getAlbum.view", { id: normalizedAlbumId })
            : await fetchServerCachedJson("/api/cache/navidrome/album", { id: normalizedAlbumId },
                { priority: prefetch ? "low" : "high" });
        const album = normalizeAlbum(payload.album || {});
        if (typeof liveStarredAlbumIds !== "undefined" && liveStarredAlbumIds && album.id) {
            album.starred = liveStarredAlbumIds.has(album.id);
        }
        album.tracks = ensureArray(payload.album?.song).map((track, index) => {
            const normalized = normalizeTrack(track, {
                source: "album",
                contextId: album.id,
                albumId: album.id,
                albumTitle: album.title,
                artist: album.artist,
                albumArtist: album.albumArtist,
                composer: album.composerSource === "tag" ? album.composer : "",
                coverArt: album.coverArt || album.id,
                year: album.year,
                key: `song:album:${album.id}:${track.id || index}`,
                index,
            });
            if (typeof liveStarredTrackIds !== "undefined" && liveStarredTrackIds && normalized.id) {
                normalized.starred = liveStarredTrackIds.has(normalized.id);
            }
            return normalized;
        });
        if (scope === getLibraryCacheScope()) state.detailsCache.set(key, album);
        return album;
    })().finally(() => {
        if (albumDetailsLoadPromises.get(key) === loadPromise) albumDetailsLoadPromises.delete(key);
    });
    albumDetailsLoadPromises.set(key, loadPromise);
    return loadPromise;
}

function albumDetailIdsForEntry(entry) {
    if (!entry || Array.isArray(entry.groupTracks)) {
        return [];
    }
    if (Array.isArray(entry.groupAlbumIds) && entry.groupAlbumIds.length) {
        return entry.groupAlbumIds.filter(Boolean).map(String);
    }
    const albumId = pickText(entry.drawerAlbumId, entry.albumId, entry.kind === "album" ? entry.id : "");
    return albumId ? [albumId] : [];
}

function prefetchAlbumDetailIds(albumIds) {
    const uniqueIds = [...new Set(albumIds.map(String).filter(Boolean))];
    albumDetailPrefetchQueue.clear();
    for (const albumId of uniqueIds.slice(0, DRAWER_DETAIL_PREFETCH_MAX_ALBUMS)) {
        const key = `album:${albumId}`;
        if (state.detailsCache.has(key) || albumDetailsLoadPromises.has(key)) {
            continue;
        }
        albumDetailPrefetchQueue.run(() => ensureAlbumDetails(albumId, { prefetch: true })).catch(() => {});
    }
}

function scheduleDrawerDetailPrefetch(centerIndex = state.browseIndex) {
    if (!state.connected || !browseEntries.length) {
        return;
    }
    if (drawerDetailPrefetchTimerId) {
        window.clearTimeout(drawerDetailPrefetchTimerId);
    }
    drawerDetailPrefetchTimerId = window.setTimeout(() => {
        drawerDetailPrefetchTimerId = 0;
        const center = clamp(centerIndex, 0, Math.max(0, browseEntries.length - 1));
        const radius = clamp(DRAWER_DETAIL_PREFETCH_RADIUS, 1, Math.max(1, browseEntries.length));
        const lo = Math.max(0, center - radius);
        const hi = Math.min(browseEntries.length - 1, center + radius);
        const ids = [];
        for (const index of getTexturePreloadOrder(center, lo, hi)) {
            ids.push(...albumDetailIdsForEntry(browseEntries[index]));
            if (ids.length >= DRAWER_DETAIL_PREFETCH_MAX_ALBUMS) {
                break;
            }
        }
        prefetchAlbumDetailIds(ids);
    }, 300);
}

async function ensurePlaylistDetails(playlistId) {
    const key = `playlist:${playlistId}`;
    if (state.detailsCache.has(key)) {
        return state.detailsCache.get(key);
    }
    if (playlistDetailsLoadPromises.has(key)) {
        return playlistDetailsLoadPromises.get(key);
    }

    const loadPromise = (async () => {
        const playlistLabel =
            state.playlistOptions.find((playlist) => playlist.id === playlistId)?.title || "Playlist";
        const payload = await fetchJson("/rest/getPlaylist.view", { id: playlistId });
        const playlist = {
            id: String(payload.playlist?.id || playlistId),
            title: pickText(payload.playlist?.name, playlistLabel),
            tracks: ensureArray(payload.playlist?.entry).map((track, index) =>
                normalizeTrack(track, {
                    source: BROWSE_MODE.PLAYLIST,
                    contextId: String(playlistId),
                    playlistId: String(playlistId),
                    playlistName: pickText(payload.playlist?.name, playlistLabel),
                    key: `song:playlist:${playlistId}:${track.id || index}`,
                    index,
                })
            ),
        };
        const playlistOption = state.playlistOptions.find((option) => option.id === playlist.id);
        if (playlistOption) {
            playlistOption.title = playlist.title;
            playlistOption.songCount = playlist.tracks.length;
            playlistOption.subtitle = formatSongCount(playlist.tracks.length);
        }
        state.detailsCache.set(key, playlist);
        return playlist;
    })();

    playlistDetailsLoadPromises.set(key, loadPromise);
    try {
        return await loadPromise;
    } finally {
        if (playlistDetailsLoadPromises.get(key) === loadPromise) {
            playlistDetailsLoadPromises.delete(key);
        }
    }
}

async function ensureArtistTopSongs(artistName) {
    const key = `artist:${artistName}`;
    if (state.detailsCache.has(key)) {
        return state.detailsCache.get(key);
    }
    const payload = await fetchJson("/rest/getTopSongs.view", {
        artist: artistName,
        count: state.settings.albumLimit > 0 ? Math.max(state.settings.albumLimit, 50) : LARGE_BATCH_SIZE,
    });
    const tracks = ensureArray(payload.topSongs?.song).map((track, index) =>
        normalizeTrack(track, {
            source: BROWSE_MODE.ARTIST,
            contextId: artistName,
            artistContext: artistName,
            key: `song:artist:${artistName}:${track.id || index}`,
            index,
        })
    );
    const result = { title: artistName, tracks };
    state.detailsCache.set(key, result);
    return result;
}

async function getDrawerContextForEntry(entry) {
    if (!entry) {
        return { key: "", title: "Songs", subtitle: "", items: [] };
    }

    if (Array.isArray(entry.groupTracks)) {
        const items = sortDrawerItemsByTrackNumber(
            entry.groupTracks.map((track, index) => ({
                track,
                index: track.playlistIndex >= 0 ? track.playlistIndex : index,
            }))
        );
        return {
            key: entry.key,
            title: entry.title,
            subtitle: entry.subtitle || entry.artist,
            playlistId: entry.source === BROWSE_MODE.PLAYLIST ? String(entry.contextId || "") : "",
            playlistName: "",
            albumId: entry.id,
            albumYear: entry.year || commonAlbumYear(entry.groupTracks.map((track) => track.year)),
            albumStarred: Boolean(
                entry.starred ||
                (typeof liveStarredAlbumIds !== "undefined" && liveStarredAlbumIds?.has(String(entry.id || "")))
            ),
            items,
        };
    }

    if (Array.isArray(entry.groupAlbumIds) && entry.groupAlbumIds.length) {
        const albums = await Promise.all(
            entry.groupAlbumIds.map((albumId) => ensureAlbumDetails(albumId))
        );
        const tracks = albums
            .filter(Boolean)
            .flatMap((album) => album.tracks || []);
        return {
            key: entry.key,
            title: entry.title,
            subtitle: entry.subtitle || entry.artist,
            albumId: entry.groupAlbumIds[0] || entry.id,
            albumYear: entry.year || commonAlbumYear(albums.map((album) => album.year)),
            albumStarred: Boolean(entry.starred),
            items: sortDrawerItemsByTrackNumber(tracks.map((track, index) => ({ track, index }))),
        };
    }

    if (entry.kind === "album") {
        const album = await ensureAlbumDetails(entry.id);
        return {
            key: entry.key,
            title: album.title,
            subtitle: album.artist,
            albumId: album.id,
            albumYear: album.year || entry.year || "",
            albumStarred: Boolean(album.starred),
            items: sortDrawerItemsByTrackNumber(album.tracks.map((track, index) => ({ track, index }))),
        };
    }

    if (entry.source === BROWSE_MODE.PLAYLIST && entry.playlistId) {
        const playlist = await ensurePlaylistDetails(entry.playlistId);
        return {
            key: entry.key,
            title: playlist.title,
            subtitle: `${playlist.tracks.length} ${playlist.tracks.length === 1 ? "song" : "songs"}`,
            playlistId: playlist.id,
            playlistName: playlist.title,
            items: sortDrawerItemsAtoZ(
                playlist.tracks.map((track, index) => ({ track, index }))
            ),
        };
    }

    if (entry.source === BROWSE_MODE.ARTIST && entry.kind === "song") {
        return {
            key: entry.key,
            title: entry.title,
            subtitle: entry.subtitle,
            items: [{ track: entry, index: 0 }],
        };
    }

    if (entry.source === BROWSE_MODE.SONGS && entry.kind === "song") {
        return {
            key: entry.key,
            title: entry.title,
            subtitle: entry.subtitle,
            items: [{ track: entry, index: 0 }],
        };
    }

    if (entry.drawerAlbumId || entry.albumId) {
        const album = await ensureAlbumDetails(entry.drawerAlbumId || entry.albumId);
        return {
            key: entry.key,
            title: album.title,
            subtitle: album.artist,
            albumId: album.id,
            albumYear: album.year || entry.year || "",
            albumStarred: Boolean(album.starred),
            items: sortDrawerItemsByTrackNumber(album.tracks.map((track, index) => ({ track, index }))),
        };
    }

    return {
        key: entry.key,
        title: entry.title,
        subtitle: entry.subtitle,
        items: [{ track: entry, index: 0 }],
    };
}

function drawerContextSignature(entry) {
    return JSON.stringify([
        entry?.key,
        entry?.year,
        entry?.groupAlbumIds || entry?.drawerAlbumId || entry?.albumId || entry?.id,
        entry?.groupTracks?.map((track) => track.key || track.id),
    ]);
}

async function ensureDrawerContext() {
    const entry = getCurrentBrowseEntry();
    const entryKey = entry?.key || "";

    if (!entry) {
        drawerLoadId += 1;
        drawerContextLoad = null;
        state.drawerContext = { key: "", title: "Songs", subtitle: "", items: [], loading: false, albumId: "", albumStarred: false };
        renderSongsDrawer();
        return state.drawerContext;
    }

    const signature = drawerContextSignature(entry);
    if (state.drawerContext.signature === signature && !state.drawerContext.loading && !state.drawerContext.error) {
        return state.drawerContext;
    }
    if (drawerContextLoad?.signature === signature) return drawerContextLoad.promise;

    const requestId = ++drawerLoadId;
    state.drawerContext = {
        key: entryKey,
        title: entry.title,
        albumYear: entry.kind === "album" ? entry.year : "",
        subtitle: entry.subtitle,
        items: [],
        loading: true,
        albumId: "",
        albumStarred: false,
        signature,
    };
    renderSongsDrawer();

    const promise = (async () => {
        try {
            const context = await getDrawerContextForEntry(entry);
            if (requestId !== drawerLoadId) return state.drawerContext;
            state.drawerContext = { ...context, key: entryKey, signature, loading: false };
            playbackDecisions.prefetch(context.items.map(({ track }) => track).filter(isServerCachedTrack).map((track) => track.id));
        } catch (error) {
            if (requestId !== drawerLoadId) return state.drawerContext;
            state.drawerContext = {
                ...state.drawerContext, loading: false,
                error: "Could not load songs. Close and reopen the drawer to retry.",
            };
            console.warn("Unable to load drawer songs", error);
        }
        renderSongsDrawer();
        return state.drawerContext;
    })();
    drawerContextLoad = { signature, promise };
    try {
        return await promise;
    } finally {
        if (drawerContextLoad?.promise === promise) drawerContextLoad = null;
    }
}

let managedImportTimer = 0;
let managedRevisionRequest = null;
let managedSeenScope = "";
let managedSeenRevision = null;
let managedWatchRequested = false;
function checkManagedLibrary({ refresh = true } = {}) {
    if (!state.connected) return Promise.resolve();
    if (managedRevisionRequest) { managedWatchRequested = true; return managedRevisionRequest; }
    managedRevisionRequest = (async () => {
        let managed = false, activeImport = false;
        try {
            const response = await fetch("/api/manage/status", { cache: "no-store" });
            if (!response.ok) return;
            const info = await response.json();
            if (!info.available || !Number.isFinite(info.libraryRevision)) return;
            managed = true; activeImport = info.importRunning;
            const scope = getLibraryCacheScope();
            if (managedSeenScope !== scope) {
                managedSeenScope = scope;
                managedSeenRevision = null;
            }
            const key = `naviglass-managed-revision:${scope}`;
            const revision = String(info.libraryRevision);
            // Every open player tracks its own revision, even if another tab updated localStorage.
            let previous = managedSeenRevision;
            if (previous === null) { try { previous = localStorage.getItem(key); } catch {} }
            if (previous !== revision) {
                invalidateLibraryCaches();
                if (refresh) {
                    renderBrowseMenus();
                    await reloadBrowseEntries({ animate: false });
                    void warmMenus();
                }
            }
            managedSeenRevision = revision;
            try { localStorage.setItem(key, revision); } catch {}
        } catch { /* Normal playback continues if management is unavailable. */ }
        finally {
            window.clearTimeout(managedImportTimer);
            const followUp = managedWatchRequested;
            managedWatchRequested = false;
            managedImportTimer = managed || followUp ? window.setTimeout(() => {
                managedImportTimer = 0;
                void checkManagedLibrary();
            }, followUp ? 0 : activeImport ? 3000 : 15000) : 0;
        }
    })().finally(() => { managedRevisionRequest = null; });
    return managedRevisionRequest;
}

async function connect({ onAuthenticated } = {}) {
    state.settings.serverUrl = normalizeServerUrl(state.settings.serverUrl);
    saveSettings();
    const nextCacheScope = getLibraryCacheScope();
    if (activeLibraryCacheScope && activeLibraryCacheScope !== nextCacheScope) {
        invalidateLibraryCaches({ persistent: false });
        coverTextureCache.clear();
    }
    state.connected = false;
    playbackLoadId += 1;
    playbackIntentPlaying = false;
    elements.audioPlayer.pause();
    elements.audioPlayer.removeAttribute("src");
    elements.audioPlayer.load();
    playbackDecision = null;
    playbackStreamOffset = 0;
    playbackFallback = null;
    seekPrepareId += 1;
    pendingSeek = null;
    clearStreamCacheHandoffTimer();
    playbackDecisions.invalidate();
    decisionApiUnavailable = false;
    showStatus("Connecting to Navidrome...");
    await fetchJson("/rest/ping.view");
    state.connected = true;
    activeLibraryCacheScope = nextCacheScope;
    onAuthenticated?.();
    // The all-songs shelf is intentionally a full-library view, so restoring
    // it immediately on connect makes startup feel much slower. Artist,
    // Album Artist, and Composer are scoped selections and should persist normally.
    if (state.browseMode === BROWSE_MODE.SONGS) {
        state.browseMode = BROWSE_MODE.ALBUM;
    }
    hideStatus();
    renderBrowseMenus();
    await checkManagedLibrary({ refresh: false });
    await reloadBrowseEntries({ animate: false });
    warmMenus();
    flashStatus(`Connected to ${state.settings.serverUrl}`);
}

async function warmMenus() {
    await Promise.allSettled([
        ensureArtistOptions(),
        ensurePlaylistOptions(),
        ensureGenreOptions(),
    ]);
    renderBrowseMenus();
}

function appendBrowseEntries(nextEntries) {
    if (!nextEntries.length) {
        return 0;
    }

    if (nextEntries.some((entry) => entry?.kind === "album" && !Array.isArray(entry.groupTracks))) {
        const activeKey = state.activeEntryKey || browseEntries[state.browseIndex]?.key || "";
        const existingTextures = collectTextureLookup(browseEntries, textures);
        const previousLength = browseEntries.length;
        browseEntries = sortBrowseEntriesForCurrentMode(groupAlbumEntriesByTitle(browseEntries.concat(nextEntries)));
        textures = buildTexturesForEntries(browseEntries, existingTextures);
        const nextIndex = activeKey ? browseEntries.findIndex((entry) => entry.key === activeKey) : -1;
        if (nextIndex >= 0) {
            state.browseIndex = nextIndex;
            state.activeEntryKey = browseEntries[nextIndex]?.key || null;
        }
        setAlbumData(browseEntries.map((_, index) => textures[index] || getDefaultTexture()));
        if (nextIndex >= 0) {
            jumpTo(nextIndex);
        }
        updateBrowseStripUI();
        updateBrowseMenuCounts();
        ensureTextures();
        return Math.max(0, browseEntries.length - previousLength);
    }

    const existingKeys = new Set(browseEntries.map((entry) => entry.key));
    const uniqueEntries = nextEntries.filter((entry) => {
        if (!entry?.key || existingKeys.has(entry.key)) {
            return false;
        }
        existingKeys.add(entry.key);
        return true;
    });

    if (!uniqueEntries.length) {
        return 0;
    }

    const activeKey = state.activeEntryKey || browseEntries[state.browseIndex]?.key || "";
    const existingTextures = collectTextureLookup(browseEntries, textures);
    browseEntries = sortBrowseEntriesForCurrentMode(browseEntries.concat(uniqueEntries));
    textures = buildTexturesForEntries(browseEntries, existingTextures);
    const nextIndex = activeKey ? browseEntries.findIndex((entry) => entry.key === activeKey) : -1;
    if (nextIndex >= 0) {
        state.browseIndex = nextIndex;
        state.activeEntryKey = browseEntries[nextIndex]?.key || null;
    }
    setAlbumData(browseEntries.map((_, index) => textures[index] || getDefaultTexture()));
    if (nextIndex >= 0) {
        jumpTo(nextIndex);
    }
    updateBrowseStripUI();
    updateBrowseMenuCounts();
    ensureTextures();
    return uniqueEntries.length;
}

function beginProgressiveAlbumLoad(requestId, shelfRequest, initialCount, cacheKey) {
    const maxItems = state.settings.albumLimit > 0 ? state.settings.albumLimit : Number.POSITIVE_INFINITY;
    progressiveAlbumLoad = {
        requestId,
        cacheKey,
        type: shelfRequest.type,
        extraParams: shelfRequest.extraParams || {},
        nextOffset: initialCount,
        maxItems,
        done:
            shelfRequest.type === "random" ||
            initialCount < ALBUM_PAGE_SIZE ||
            (Number.isFinite(maxItems) && initialCount >= maxItems),
    };

    if (!progressiveAlbumLoad.done) {
        void continueProgressiveAlbumLoad(progressiveAlbumLoad);
    }
}

function resumeProgressiveAlbumLoad(requestId, cachedProgressive) {
    if (!cachedProgressive || cachedProgressive.done) {
        return;
    }
    progressiveAlbumLoad = {
        requestId,
        cacheKey: activeBrowseEntryCacheKey,
        type: cachedProgressive.type,
        extraParams: { ...cachedProgressive.extraParams },
        nextOffset: cachedProgressive.nextOffset,
        maxItems: cachedProgressive.maxItems,
        done: false,
    };
    void continueProgressiveAlbumLoad(progressiveAlbumLoad);
}

async function continueProgressiveAlbumLoad(loadState) {
    while (progressiveAlbumLoad === loadState && !loadState.done) {
        const remaining = Number.isFinite(loadState.maxItems)
            ? Math.max(0, loadState.maxItems - loadState.nextOffset)
            : ALBUM_PAGE_SIZE;
        const pageSize = Number.isFinite(loadState.maxItems)
            ? Math.min(ALBUM_PAGE_SIZE, remaining)
            : ALBUM_PAGE_SIZE;

        if (pageSize <= 0) {
            loadState.done = true;
            break;
        }

        let batch = [];
        try {
            batch = await fetchAlbumShelfPage(
                loadState.type,
                loadState.nextOffset,
                pageSize,
                loadState.extraParams
            );
        } catch (error) {
            if (progressiveAlbumLoad === loadState) {
                console.error(error);
            }
            loadState.done = true;
            break;
        }

        if (progressiveAlbumLoad !== loadState || loadState.requestId !== browseLoadId) {
            return;
        }

        loadState.nextOffset += pageSize;
        appendBrowseEntries(batch);

        if (batch.length < pageSize || loadState.type === "random") {
            loadState.done = true;
            setBrowseEntryCache(loadState.cacheKey);
            break;
        }
        setBrowseEntryCache(loadState.cacheKey);

        await new Promise((resolve) => window.setTimeout(resolve, ALBUM_APPEND_YIELD_MS));
    }
    if (progressiveAlbumLoad === loadState) {
        updateBrowseMenuCounts();
    }
}

async function reloadBrowseEntries({ preferredKey = null, animate = false, resetPosition = false } = {}) {
    if (!state.connected) {
        return;
    }

    const requestId = ++browseLoadId;
    browseCountKey = "";
    browseCountFailed = false;
    updateBrowseMenuCounts();
    state.pendingBrowseIndex = null;
    progressiveAlbumLoad = null;
    let nextBrowseMode = state.browseMode;
    const nextBrowseCacheKey = getBrowseEntryCacheKey(nextBrowseMode);
    const songsSelectionChanged = () => nextBrowseMode === BROWSE_MODE.SONGS &&
        (state.browseMode !== nextBrowseMode || getBrowseEntryCacheKey(nextBrowseMode) !== nextBrowseCacheKey);
    const isLiveFavourite = typeof isLiveFavouriteBrowseMode === "function"
        ? isLiveFavouriteBrowseMode(nextBrowseMode)
        : nextBrowseMode === BROWSE_MODE.STARRED ||
            (nextBrowseMode === BROWSE_MODE.SONGS && state.settings?.songsBrowseScope === "favourite") ||
            (nextBrowseMode === BROWSE_MODE.ALBUM && state.settings?.albumBrowseScope === "favourite");
    const bypassBrowseCache = nextBrowseMode === BROWSE_MODE.RADIO || isLiveFavourite;
    let cachedBrowse = bypassBrowseCache ? null : getBrowseEntryCache(nextBrowseCacheKey);
    if (!cachedBrowse && !bypassBrowseCache) {
        cachedBrowse = await getPersistentBrowseEntryCache(nextBrowseCacheKey);
        if (requestId !== browseLoadId || songsSelectionChanged()) {
            return;
        }
        if (cachedBrowse) {
            browseEntryCache.delete(nextBrowseCacheKey);
            browseEntryCache.set(nextBrowseCacheKey, cachedBrowse);
        }
    }
    if (cachedBrowse) {
        activeBrowseEntryCacheKey = nextBrowseCacheKey;
        browseEntries = sortBrowseEntriesForCurrentMode(cachedBrowse.entries);
        browseCountKey = nextBrowseCacheKey;
        textures = buildTexturesForEntries(browseEntries);

        const currentTrackKey = keyForTrackInCurrentMode(state.currentTrack);
        const fallbackKey = resetPosition ? null :
            preferredKey ||
            currentTrackKey ||
            state.activeEntryKey ||
            cachedBrowse.activeEntryKey ||
            browseEntries[cachedBrowse.browseIndex]?.key ||
            browseEntries[0]?.key ||
            null;

        let nextIndex = fallbackKey ? browseEntries.findIndex((entry) => entry.key === fallbackKey) : -1;
        if (!resetPosition && nextIndex < 0 && browseEntries.length > 0) {
            nextIndex = clamp(cachedBrowse.browseIndex, 0, browseEntries.length - 1);
        }
        if (nextIndex < 0) {
            nextIndex = 0;
        }

        const targetIndex = browseEntries.length ? nextIndex : 0;
        state.browseIndex = targetIndex;
        state.activeEntryKey = browseEntries[targetIndex]?.key || null;
        setAlbumData(browseEntries.map((_, index) => textures[index] || getDefaultTexture()));
        state.browseIndex = targetIndex;
        state.activeEntryKey = browseEntries[targetIndex]?.key || null;
        ensureTextures(targetIndex);

        if (browseEntries.length === 0) {
            jumpTo(0);
            state.drawerContext = { key: "", title: "Songs", subtitle: "", items: [], loading: false, albumId: "", albumStarred: false };
        } else if (animate) {
            navigateTo(targetIndex);
        } else {
            jumpTo(targetIndex);
        }

        hideStatus();
        updateUI();
        positionInfoPanel();
        resumeProgressiveAlbumLoad(requestId, cachedBrowse.progressive);
        updateBrowseMenuCounts();
        return;
    }

    const previousTextures = collectTextureLookup(browseEntries, textures);

    showStatus("Loading library...");

    try {
        let progressiveShelfRequest = await getAlbumShelfRequestForMode(nextBrowseMode);
        let entries = progressiveShelfRequest
            ? await fetchAlbumShelfPage(progressiveShelfRequest.type, 0, ALBUM_PAGE_SIZE, progressiveShelfRequest.extraParams)
            : await fetchBrowseEntriesForMode(nextBrowseMode);
        let fetchedEntryCount = entries.length;

        if (!entries.length && nextBrowseMode !== BROWSE_MODE.ALBUM && shouldFallbackFromEmptyMode(nextBrowseMode)) {
            const fallbackShelfRequest = await getAlbumShelfRequestForMode(BROWSE_MODE.ALBUM);
            const albumEntries = fallbackShelfRequest
                ? await fetchAlbumShelfPage(fallbackShelfRequest.type, 0, ALBUM_PAGE_SIZE, fallbackShelfRequest.extraParams)
                : await fetchBrowseEntriesForMode(BROWSE_MODE.ALBUM);
            if (albumEntries.length) {
                nextBrowseMode = BROWSE_MODE.ALBUM;
                entries = albumEntries;
                fetchedEntryCount = albumEntries.length;
                progressiveShelfRequest = fallbackShelfRequest;
                state.browseMode = BROWSE_MODE.ALBUM;
                saveSettings();
                renderBrowseMenus();
                flashStatus("Loaded albums instead of an empty saved view.", 2200);
            }
        }

        if (requestId !== browseLoadId || songsSelectionChanged()) {
            return;
        }

        const resolvedBrowseCacheKey = getBrowseEntryCacheKey(nextBrowseMode);
        browseEntries = sortBrowseEntriesForCurrentMode(groupRawAlbumEntriesIfNeeded(entries));
        browseCountKey = resolvedBrowseCacheKey;
        textures = buildTexturesForEntries(browseEntries, previousTextures);

        const currentTrackKey = keyForTrackInCurrentMode(state.currentTrack);
        const fallbackKey = resetPosition ? null :
            preferredKey ||
            currentTrackKey ||
            state.activeEntryKey ||
            browseEntries[0]?.key ||
            null;

        let nextIndex = fallbackKey ? browseEntries.findIndex((entry) => entry.key === fallbackKey) : -1;
        if (!resetPosition && nextIndex < 0 && browseEntries.length > 0) {
            nextIndex = clamp(state.browseIndex, 0, browseEntries.length - 1);
        }
        if (nextIndex < 0) {
            nextIndex = 0;
        }

        const targetIndex = browseEntries.length ? nextIndex : 0;
        state.browseIndex = targetIndex;
        state.activeEntryKey = browseEntries[targetIndex]?.key || null;
        setAlbumData(browseEntries.map((_, index) => textures[index] || getDefaultTexture()));
        state.browseIndex = targetIndex;
        state.activeEntryKey = browseEntries[targetIndex]?.key || null;
        ensureTextures(targetIndex);

        if (browseEntries.length === 0) {
            jumpTo(0);
            state.drawerContext = { key: "", title: "Songs", subtitle: "", items: [], loading: false, albumId: "", albumStarred: false };
        } else if (animate) {
            navigateTo(targetIndex);
        } else {
            jumpTo(targetIndex);
        }

        hideStatus();
        updateUI();
        positionInfoPanel();
        if (progressiveShelfRequest && browseEntries.length && requestId === browseLoadId) {
            beginProgressiveAlbumLoad(requestId, progressiveShelfRequest, fetchedEntryCount, resolvedBrowseCacheKey);
        }
        activeBrowseEntryCacheKey = resolvedBrowseCacheKey;
        setBrowseEntryCache(resolvedBrowseCacheKey);
        updateBrowseMenuCounts();
    } catch (error) {
        if (requestId !== browseLoadId || songsSelectionChanged()) {
            return;
        }
        console.error(error);
        browseCountFailed = true;
        updateBrowseMenuCounts();
        hideStatus();
        flashStatus(error.message || "Could not load library.", 2600);
        if (!browseEntries.length) {
            state.activeEntryKey = null;
            state.drawerContext = { key: "", title: "Songs", subtitle: "", items: [], loading: false, albumId: "", albumStarred: false };
            renderSongsDrawer();
            updateUI();
        }
    }
}

function getCurrentBrowseEntry() {
    return browseEntries[state.browseIndex] || null;
}

function entryMatchesCurrentTrackInCurrentMode(entry = getCurrentBrowseEntry()) {
    const currentTrackKey = keyForTrackInCurrentMode(state.currentTrack);
    return Boolean(
        state.currentTrack &&
        entry?.key &&
        currentTrackKey &&
        entry.key === currentTrackKey
    );
}

function getEmptyBrowseLines() {
    switch (state.browseMode) {
        case BROWSE_MODE.YEAR:
            return {
                title: state.settings.selectedYear
                    ? `No albums for ${state.settings.selectedYear}`
                    : "No albums for this year",
                subtitle: "Choose another year",
            };
        case BROWSE_MODE.GENRE:
            return {
                title: state.settings.selectedGenre
                    ? `No albums in ${state.settings.selectedGenre}`
                    : "No albums in this genre",
                subtitle: "Choose another genre",
            };
        case BROWSE_MODE.PLAYLIST:
            return {
                title: "No songs in this playlist",
                subtitle: "Choose another playlist",
            };
        case BROWSE_MODE.RATING:
            return {
                title: "No top rated albums",
                subtitle: "Rate albums in Navidrome",
            };
        case BROWSE_MODE.STARRED:
            return {
                title: "No favourites",
                subtitle: "Star songs or albums in Navidrome",
            };
        case BROWSE_MODE.RADIO:
            return {
                title: "No radio stations",
                subtitle: "Add stations in Navidrome",
            };
        case BROWSE_MODE.SEARCH:
            return {
                title: "No search results",
                subtitle: "Try another search",
            };
        default:
            return {
                title: "Nothing loaded",
                subtitle: "\u00A0",
            };
    }
}

function formatInfoPanelSubtitle(...parts) {
    const seen = new Set();
    const cleanParts = parts
        .map((part) => pickText(part))
        .filter(Boolean)
        .filter((part) => {
            const key = part.toLocaleLowerCase();
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    if (!cleanParts.length) {
        return { text: "\u00A0", primary: "", year: "" };
    }
    const year = pickText(parts[parts.length - 1]);
    const visibleYear = cleanParts.length > 1 && year ? cleanParts[cleanParts.length - 1] : "";
    const primaryParts = visibleYear ? cleanParts.slice(0, -1) : cleanParts;
    return {
        text: cleanParts.join(" | "),
        primary: primaryParts.join(" | "),
        year: visibleYear,
    };
}

function getInfoPanelLines() {
    const activeEntry = getCurrentBrowseEntry();
    const currentTrack = state.currentTrack;
    const songTitle = pickText(currentTrack?.title, playbackState.title);
    const albumName = pickText(currentTrack?.album, playbackState.album);
    const trackYear = pickText(currentTrack?.year, activeEntry?.year);
    const isCenteredOnCurrentTrack = entryMatchesCurrentTrackInCurrentMode(activeEntry);
    const shouldShowNowPlaying = Boolean(songTitle || albumName) && (!activeEntry || isCenteredOnCurrentTrack);

    if (shouldShowNowPlaying) {
        if (currentTrack?.kind === "radio") {
            return getRadioInfoPanelLines(currentTrack);
        }
        return {
            title: songTitle || activeEntry?.title || "Nothing loaded",
            ...getSongInfoPanelSubtitles(currentTrack, albumName, trackYear),
        };
    }

    if (activeEntry?.kind === "radio") {
        return getRadioInfoPanelLines(activeEntry);
    }

    if (activeEntry?.kind === "song") {
        return {
            title: activeEntry.title || "Nothing loaded",
            ...getSongInfoPanelSubtitles(activeEntry, activeEntry.album, activeEntry.year),
        };
    }

    if (activeEntry) {
        return {
            title: activeEntry.title || "Nothing loaded",
            subtitle: activeEntry.kind === "album"
                ? formatInfoPanelSubtitle(activeEntry.artist, activeEntry.year)
                : formatInfoPanelSubtitle(activeEntry.subtitle, activeEntry.year),
        };
    }

    return {
        ...getEmptyBrowseLines(),
    };
}

function getRadioInfoPanelLines(station) {
    const details = formatRadioStreamDetails(station) || "Live radio";
    const nowPlaying = station === state.currentTrack && playbackState.playing && radioNowPlayingTitle;
    return {
        title: station.title,
        subtitle: nowPlaying || details,
        albumSubtitle: nowPlaying ? details : null,
    };
}

function getSongInfoPanelSubtitles(track, album, year) {
    return {
        subtitle: pickText(track?.trackArtist, track?.singer, "Unknown Artist"),
        albumSubtitle: pickText(album, year) ? formatInfoPanelSubtitle(album, year) : null,
    };
}

function getInfoActionSubject() {
    const entry = getCurrentBrowseEntry();
    if (entry?.kind === "radio") {
        return { type: "song", track: entry };
    }
    if (state.currentTrack?.id && playbackState.playing && entry && entryMatchesCurrentTrackInCurrentMode(entry)) {
        return { type: "song", track: state.currentTrack };
    }
    if (entry?.kind === "album" && (entry.id || entry.albumId || entry.groupAlbumIds?.length)) {
        return { type: "album", entry };
    }
    if (entry?.kind === "song" && entry.id) {
        return { type: "song", track: entry };
    }
    if (state.currentTrack?.id) {
        return { type: "song", track: state.currentTrack };
    }
    return null;
}

function getInfoPlaylistRemovalContext(subject) {
    if (subject?.type !== "song" || !subject.track?.id) {
        return null;
    }

    const track = subject.track;
    const trackPlaylistId = String(track.playlistId || "");
    const trackPlaylistIndex = Number(track.playlistIndex);
    if (trackPlaylistId && Number.isInteger(trackPlaylistIndex) && trackPlaylistIndex >= 0) {
        return { playlistId: trackPlaylistId, index: trackPlaylistIndex };
    }

    const drawerPlaylistId = String(state.drawerContext.playlistId || "");
    if (drawerPlaylistId) {
        const drawerItem = state.drawerContext.items.find((item) => item.track?.id === track.id);
        if (drawerItem && Number.isInteger(Number(drawerItem.index))) {
            return { playlistId: drawerPlaylistId, index: Number(drawerItem.index) };
        }
    }

    if (state.browseMode === BROWSE_MODE.PLAYLIST && state.settings.selectedPlaylistId) {
        const playlistEntry = browseEntries.find((entry) => entry?.id === track.id);
        const playlistIndex = Number(playlistEntry?.playlistIndex);
        if (Number.isInteger(playlistIndex) && playlistIndex >= 0) {
            return { playlistId: String(state.settings.selectedPlaylistId), index: playlistIndex };
        }
    }

    return null;
}

function renderActionButton({
    action,
    actionAttr,
    label,
    rowIndex = null,
    playlistId = "",
    playlistIndex = null,
    className = "",
}) {
    const rowIndexAttr = Number.isInteger(rowIndex) ? ` data-index="${rowIndex}"` : "";
    const playlistIdAttr = playlistId ? ` data-playlist-id="${escapeHtml(playlistId)}"` : "";
    const playlistIndexAttr = playlistIndex != null
        ? ` data-playlist-index="${escapeHtml(String(playlistIndex))}"`
        : "";
    const classAttr = className ? ` class="${escapeHtml(className)}"` : "";
    return `<button${classAttr} ${actionAttr}="${escapeHtml(action)}"${rowIndexAttr}${playlistIdAttr}${playlistIndexAttr}>${escapeHtml(label)}</button>`;
}

function getSubjectFavouriteLabel(subject) {
    if (subject?.type === "album") {
        return subject.entry?.starred ? "Remove Favourite" : "Favourite";
    }
    return subject?.track?.starred ? "Remove Favourite" : "Favourite";
}

function getSubjectPlaylistMemberships(subject, playlistPickerOpen) {
    if (!playlistPickerOpen || subject?.type !== "song") {
        return new Map();
    }
    return playlistMembershipCache.get(getTrackPlaylistMembershipCacheKey(subject.track)) || new Map();
}

function renderPlaylistTargetActionButtons(subject, options) {
    const memberships = getSubjectPlaylistMemberships(subject, options.playlistPickerOpen);
    return state.playlistOptions
        .map((playlist) => {
            const membership = memberships.get(String(playlist.id || ""));
            const playlistCount = formatSongCount(playlist.songCount);
            return renderActionButton({
                action: membership ? "remove-from-playlist-target" : "select-playlist-target",
                actionAttr: options.actionAttr,
                label: membership ? `Remove from ${playlist.title} (${playlistCount})` : `${playlist.title} (${playlistCount})`,
                rowIndex: options.rowIndex,
                playlistId: playlist.id,
                playlistIndex: membership?.index ?? -1,
            });
        })
        .join("");
}

function renderSharedActionMenuContent(subject, options) {
    const playlistPickerOpen = options.mode === "playlist-picker";
    const rowIndex = options.rowIndex;
    const isRadio = subject?.type === "song" && subject.track?.kind === "radio";
    if (playlistPickerOpen) {
        return `
            ${renderActionButton({ action: options.backAction, actionAttr: options.actionAttr, label: "Back", rowIndex })}
            ${renderActionButton({
                action: "create-playlist",
                actionAttr: options.actionAttr,
                label: "New Playlist",
                rowIndex,
                className: "song-menu-create",
            })}
            ${renderPlaylistTargetActionButtons(subject, { ...options, playlistPickerOpen }) || ""}
        `;
    }

    const isAlbum = subject?.type === "album";
    const canRemoveFromContext = Boolean(options.canRemoveFromContext);
    if (isRadio) {
        return `
            ${renderActionButton({
                action: "remove-radio-station",
                actionAttr: options.actionAttr,
                label: "Remove station",
                rowIndex,
            })}
            ${renderActionButton({
                action: "more-info",
                actionAttr: options.actionAttr,
                label: "More info",
                rowIndex,
            })}
        `;
    }
    return `
        ${renderActionButton({
            action: "add-to-playlist",
            actionAttr: options.actionAttr,
            label: isAlbum ? "Add album to playlist" : "Add to playlist",
            rowIndex,
        })}
        ${canRemoveFromContext
            ? renderActionButton({
                action: "remove-from-playlist",
                actionAttr: options.actionAttr,
                label: "Remove from playlist",
                rowIndex,
            })
            : ""}
        ${renderActionButton({
            action: "toggle-favourite",
            actionAttr: options.actionAttr,
            label: getSubjectFavouriteLabel(subject),
            rowIndex,
        })}
        ${renderActionButton({
            action: "more-info",
            actionAttr: options.actionAttr,
            label: "More info",
            rowIndex,
        })}
    `;
}

function renderInfoActionMenu() {
    const resolvedSubject = getInfoActionSubject();
    if (state.activeInfoMenuMode !== "closed" && !state.activeInfoMenuSubject) {
        state.activeInfoMenuSubject = resolvedSubject;
    }
    const subject = state.activeInfoMenuMode !== "closed"
        ? state.activeInfoMenuSubject || resolvedSubject
        : resolvedSubject;
    const hasSubject = Boolean(subject);
    const menuOpen = hasSubject && state.activeInfoMenuMode !== "closed";
    const playlistPickerOpen = menuOpen && state.activeInfoMenuMode === "playlist-picker";

    elements.infoPanel.classList.toggle("has-actions", hasSubject);
    elements.btnInfoMenu.classList.toggle("hidden", !hasSubject);
    elements.btnInfoMenu.classList.toggle("is-menu-open", menuOpen);
    elements.btnInfoMenu.setAttribute("aria-expanded", String(menuOpen));
    if (elements.btnInfoFavourite && elements.infoFavouriteIconPath) {
        const starred = subject?.type === "album"
            ? Boolean(subject.entry?.starred)
            : Boolean(subject?.track?.starred);
        const favLabel = getSubjectFavouriteLabel(subject);
        elements.btnInfoFavourite.classList.toggle("hidden", !hasSubject);
        elements.btnInfoFavourite.classList.toggle("is-active", starred);
        elements.btnInfoFavourite.setAttribute("aria-pressed", String(starred));
        elements.btnInfoFavourite.setAttribute("aria-label", favLabel);
        elements.btnInfoFavourite.setAttribute("title", favLabel);
        elements.infoFavouriteIconPath.setAttribute(
            "d",
            starred ? HEART_ICON_FILLED_PATH : HEART_ICON_OUTLINE_PATH
        );
    }

    if (!hasSubject || state.activeInfoMenuMode === "closed") {
        if (state.activeInfoMenuMode === "closed") {
            state.activeInfoMenuSubject = null;
        }
        elements.infoContextMenu.classList.add("hidden");
        elements.infoContextMenu.classList.remove("is-playlist-picker");
        elements.infoContextMenu.innerHTML = "";
        return;
    }

    const playlistRemovalContext = getInfoPlaylistRemovalContext(subject);

    elements.infoContextMenu.classList.toggle("is-playlist-picker", playlistPickerOpen);
    elements.infoContextMenu.innerHTML = renderSharedActionMenuContent(subject, {
        mode: state.activeInfoMenuMode,
        actionAttr: "data-info-action",
        backAction: "back-info-menu",
        canRemoveFromContext: Boolean(playlistRemovalContext),
    });
    elements.infoContextMenu.classList.remove("hidden");
}

function isContextMenuTarget(target) {
    return Boolean(target.closest?.(".song-context-menu"));
}

function renderDropdownOptions(dropdown, entries, selectedValue, datasetAttr, emptyLabel) {
    if (!dropdown) {
        return;
    }

    if (!entries.length) {
        dropdown.innerHTML = `
            <button class="browse-dropdown-item" disabled>
                <span class="browse-dropdown-label">${escapeHtml(emptyLabel)}</span>
            </button>
        `;
        return;
    }

    dropdown.innerHTML = entries
        .map(
            (entry) => `
                <button class="browse-dropdown-item ${entry.value === selectedValue || entry.id === selectedValue ? "is-selected" : ""}" ${datasetAttr}="${escapeHtml(entry.value || entry.id)}">
                    <span class="browse-dropdown-label">${escapeHtml(entry.title)}</span>
                    <span class="browse-dropdown-meta">${escapeHtml(entry.subtitle || "\u00A0")}</span>
                </button>
            `
        )
        .join("");
}

function renderDropdownCheck(checked) {
    if (!checked) {
        return `<span class="browse-dropdown-check" aria-hidden="true"></span>`;
    }
    return `<span class="browse-dropdown-check is-checked" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path fill="currentColor" d="M6.2 11.6 2.8 8.2l1.2-1.2 2.2 2.2 5.8-5.8 1.2 1.2z"/></svg></span>`;
}

function getBrowseMenuCountText(mode) {
    if (!state.connected) {
        return "—";
    }
    const optionLists = {
        [BROWSE_MODE.ARTIST]: state.artistOptions,
        [BROWSE_MODE.ALBUM_ARTIST]: state.albumArtistOptions,
        [BROWSE_MODE.COMPOSER]: state.composerOptions,
        [BROWSE_MODE.PLAYLIST]: state.playlistOptions,
    };
    if (optionLists[mode]) {
        return optionLists[mode].length.toLocaleString();
    }
    if (state.browseMode !== mode) {
        return "—";
    }
    if (browseCountKey !== getBrowseEntryCacheKey(mode)) {
        return browseCountFailed ? "Unavailable" : "Loading…";
    }
    const favouriteOnly = (mode === BROWSE_MODE.SONGS && state.settings.songsBrowseScope === "favourite")
        || (mode === BROWSE_MODE.ALBUM && state.settings.albumBrowseScope === "favourite");
    let count = 0;
    for (const entry of browseEntries) {
        if (mode === BROWSE_MODE.SONGS) {
            const tracks = Array.isArray(entry.groupTracks) ? entry.groupTracks : [entry];
            count += tracks.filter((track) => track.kind === "song" && (!favouriteOnly || track.starred)).length;
        } else if ((mode === BROWSE_MODE.RADIO ? entry.kind === "radio" : entry.kind === "album")
            && (!favouriteOnly || entry.starred)) {
            count += 1;
        }
    }
    const partial = progressiveAlbumLoad && !progressiveAlbumLoad.done ? "+" : "";
    return `${count.toLocaleString()}${partial}`;
}

function getMoreBrowseCountMode() {
    const panelMode = {
        year: BROWSE_MODE.YEAR,
        genre: BROWSE_MODE.GENRE,
        radio: BROWSE_MODE.RADIO,
    }[state.activeMorePanel] || null;
    return panelMode || ([BROWSE_MODE.YEAR, BROWSE_MODE.GENRE, BROWSE_MODE.RADIO].includes(state.browseMode)
        ? state.browseMode : null);
}

function updateBrowseMenuCounts() {
    for (const [dropdown, mode] of [
        [elements.albumDropdown, BROWSE_MODE.ALBUM],
        [elements.songsDropdown, BROWSE_MODE.SONGS],
        [elements.artistDropdown, browseModeForArtistPanel()],
        [elements.playlistDropdown, BROWSE_MODE.PLAYLIST],
        [elements.moreDropdown, getMoreBrowseCountMode()],
    ]) {
        const target = dropdown?.querySelector("[data-browse-menu-count]");
        if (target && mode) {
            target.textContent = getBrowseMenuCountText(mode);
        }
    }
}

function renderBrowseDropdownHeader(title, countText = "") {
    return `
        <div class="browse-dropdown-header">
            <div class="browse-dropdown-heading">
                <span class="browse-dropdown-title">${escapeHtml(title)}</span>
                ${countText ? `<span class="browse-dropdown-header-separator" aria-hidden="true">|</span>
                <span class="browse-dropdown-header-count" data-browse-menu-count aria-live="polite">${escapeHtml(countText)}</span>` : ""}
            </div>
            <button class="browse-dropdown-close" type="button" data-close-browse-dropdown aria-label="Close ${escapeHtml(title)} menu" title="Close">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="currentColor" d="M18.3 5.71 12 12l6.3 6.29-1.41 1.41L10.59 13.4 4.29 19.7 2.88 18.29 9.17 12 2.88 5.71 4.29 4.29l6.3 6.3 6.29-6.3z"/>
                </svg>
            </button>
        </div>
    `;
}

function finalizeBrowseDropdown(dropdown, title, countText = "") {
    const scrollContent = document.createElement("div");
    scrollContent.className = "browse-dropdown-scroll";
    while (dropdown.firstChild) {
        scrollContent.appendChild(dropdown.firstChild);
    }
    dropdown.innerHTML = renderBrowseDropdownHeader(title, countText);
    dropdown.appendChild(scrollContent);
}

const MENU_ICONS = Object.freeze({
    albums: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 8v8M12 8v8M16 8l1 8"/></svg>`,
    songs: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    heart: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
    groupAlbum: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>`,
    sortDesc: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M11 4h10"/><path d="M11 8h7"/><path d="M11 12h4"/></svg>`,
    sortAsc: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="M11 12h4"/><path d="M11 16h7"/><path d="M11 20h10"/></svg>`,
    sortAlpha: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M15 10V6.5a2.5 2.5 0 0 1 5 0V10"/><path d="M15 8h5"/><path d="M15 14h5l-5 6h5"/></svg>`,
    artists: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    artistSingle: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`,
    playlist: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/></svg>`,
    radio: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>`,
    savedStations: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/></svg>`,
    search: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg>`,
    calendar: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    tag: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1" fill="currentColor"/></svg>`,
    server: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/></svg>`,
    folder: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z"/></svg>`,
    equalizer: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>`,
    refresh: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>`,
    download: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>`
});

function renderMenuIcon(name) {
    const svg = MENU_ICONS[name];
    return svg ? `<span class="browse-menu-icon">${svg}</span>` : "";
}

function renderTrackDisplayModeOptions(mode, actionName) {
    return `
        <button class="browse-dropdown-item browse-dropdown-display-mode ${mode === TRACK_DISPLAY_MODE.ALBUM ? "is-selected" : ""}" data-display-action="${actionName}" data-display-mode="${TRACK_DISPLAY_MODE.ALBUM}">
            <span class="browse-menu-row">
                ${renderMenuIcon("groupAlbum")}
                <span class="browse-dropdown-label">Group by album</span>
                ${renderDropdownCheck(mode === TRACK_DISPLAY_MODE.ALBUM)}
            </span>
            <span class="browse-dropdown-meta">One cover per album</span>
        </button>
        <button class="browse-dropdown-item browse-dropdown-display-mode ${mode === TRACK_DISPLAY_MODE.SONG ? "is-selected" : ""}" data-display-action="${actionName}" data-display-mode="${TRACK_DISPLAY_MODE.SONG}">
            <span class="browse-menu-row">
                ${renderMenuIcon("songs")}
                <span class="browse-dropdown-label">All Songs</span>
                ${renderDropdownCheck(mode === TRACK_DISPLAY_MODE.SONG)}
            </span>
            <span class="browse-dropdown-meta">One cover per song</span>
        </button>
    `;
}

function renderSortOptions(sort, actionName) {
    const activeSort = normalizeBrowseSort(sort);
    return `
        <button class="browse-dropdown-item browse-dropdown-display-mode ${activeSort === "year-desc" ? "is-selected" : ""}" data-sort-action="${actionName}" data-sort-mode="year-desc">
            <span class="browse-menu-row">
                ${renderMenuIcon("sortDesc")}
                <span class="browse-dropdown-label">Year: High to Low</span>
                ${renderDropdownCheck(activeSort === "year-desc")}
            </span>
            <span class="browse-dropdown-meta">Newest first</span>
        </button>
        <button class="browse-dropdown-item browse-dropdown-display-mode ${activeSort === "year-asc" ? "is-selected" : ""}" data-sort-action="${actionName}" data-sort-mode="year-asc">
            <span class="browse-menu-row">
                ${renderMenuIcon("sortAsc")}
                <span class="browse-dropdown-label">Year: Low to High</span>
                ${renderDropdownCheck(activeSort === "year-asc")}
            </span>
            <span class="browse-dropdown-meta">Oldest first</span>
        </button>
        <button class="browse-dropdown-item browse-dropdown-display-mode ${activeSort === "title" ? "is-selected" : ""}" data-sort-action="${actionName}" data-sort-mode="title">
            <span class="browse-menu-row">
                ${renderMenuIcon("sortAlpha")}
                <span class="browse-dropdown-label">Title (A-Z)</span>
                ${renderDropdownCheck(activeSort === "title")}
            </span>
            <span class="browse-dropdown-meta">Sort by name</span>
        </button>
    `;
}

function renderAlbumDropdown() {
    const allSelected = state.browseMode === BROWSE_MODE.ALBUM && state.settings.albumBrowseScope !== "favourite";
    const favouriteSelected = state.browseMode === BROWSE_MODE.ALBUM && state.settings.albumBrowseScope === "favourite";
    elements.albumDropdown.innerHTML = `
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${allSelected ? "is-selected" : ""}" data-album-scope="all">
                <span class="browse-menu-row">
                    ${renderMenuIcon("albums")}
                    <span class="browse-dropdown-label">All Albums</span>
                    ${renderDropdownCheck(allSelected)}
                </span>
                <span class="browse-dropdown-meta">Browse your full library</span>
            </button>
            <button class="browse-dropdown-item ${favouriteSelected ? "is-selected" : ""}" data-album-scope="favourite">
                <span class="browse-menu-row">
                    ${renderMenuIcon("heart")}
                    <span class="browse-dropdown-label">Favourite</span>
                    ${renderDropdownCheck(favouriteSelected)}
                </span>
                <span class="browse-dropdown-meta">Browse starred albums</span>
            </button>
        </div>
        <div class="browse-dropdown-section">
            ${renderSortOptions(state.settings.albumBrowseSort, "album-sort")}
        </div>
    `;
    finalizeBrowseDropdown(elements.albumDropdown, "Albums", getBrowseMenuCountText(BROWSE_MODE.ALBUM));
}

function renderSongsDropdown() {
    const icon = typeof renderMenuIcon === "function" ? renderMenuIcon : () => "";
    const allSelected = state.browseMode === BROWSE_MODE.SONGS &&
        state.settings.songsBrowseScope === "all";
    const groupedSelected = state.browseMode === BROWSE_MODE.SONGS &&
        state.settings.songsDisplayMode === TRACK_DISPLAY_MODE.ALBUM;
    const favouriteSelected = state.browseMode === BROWSE_MODE.SONGS && state.settings.songsBrowseScope === "favourite";
    elements.songsDropdown.innerHTML = `
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${allSelected ? "is-selected" : ""}" data-songs-scope="all" aria-pressed="${allSelected}">
                <span class="browse-menu-row">
                    ${icon("songs")}
                    <span class="browse-dropdown-label">All Songs</span>
                    ${renderDropdownCheck(allSelected)}
                </span>
                <span class="browse-dropdown-meta">Browse all songs</span>
            </button>
            <button class="browse-dropdown-item browse-dropdown-display-mode ${groupedSelected ? "is-selected" : ""}" data-display-action="songs-display" aria-pressed="${groupedSelected}">
                <span class="browse-menu-row">
                    ${icon("groupAlbum")}
                    <span class="browse-dropdown-label">Group by album</span>
                    ${renderDropdownCheck(groupedSelected)}
                </span>
                <span class="browse-dropdown-meta">One cover per album</span>
            </button>
        </div>
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${favouriteSelected ? "is-selected" : ""}" data-songs-scope="favourite" aria-pressed="${favouriteSelected}">
                <span class="browse-menu-row">
                    ${icon("heart")}
                    <span class="browse-dropdown-label">Favourite</span>
                    ${renderDropdownCheck(favouriteSelected)}
                </span>
                <span class="browse-dropdown-meta">Browse starred songs</span>
            </button>
        </div>
        <div class="browse-dropdown-section">
            ${renderSortOptions(state.settings.songsBrowseSort, "songs-sort")}
        </div>
    `;
    finalizeBrowseDropdown(elements.songsDropdown, "Songs", getBrowseMenuCountText(BROWSE_MODE.SONGS));
}

function renderArtistDropdown() {
    const activePanel = normalizeArtistPanel(state.settings.artistPanel);
    const artistItems = state.artistOptions.length
        ? state.artistOptions.map((artist) => `
            <button class="browse-dropdown-item ${state.browseMode === BROWSE_MODE.ARTIST && (artist.id === state.settings.selectedArtistId || artist.title === state.settings.selectedArtistName) ? "is-selected" : ""}" data-artist-id="${escapeHtml(artist.id)}" data-artist-name="${escapeHtml(artist.title)}">
                <span class="browse-menu-row">
                    ${renderMenuIcon("artistSingle")}
                    <span class="browse-dropdown-label">${escapeHtml(artist.title)}</span>
                </span>
                <span class="browse-dropdown-meta">${escapeHtml(artist.subtitle || "\u00A0")}</span>
            </button>
        `).join("")
        : `
            <button class="browse-dropdown-item" disabled>
                <span class="browse-dropdown-label">No artists</span>
            </button>
        `;
    const albumArtistItems = state.albumArtistOptions.length
        ? state.albumArtistOptions.map((artist) => `
            <button class="browse-dropdown-item ${state.browseMode === BROWSE_MODE.ALBUM_ARTIST && artist.value === state.settings.selectedAlbumArtist ? "is-selected" : ""}" data-album-artist-name="${escapeHtml(artist.value)}">
                <span class="browse-menu-row">
                    ${renderMenuIcon("artistSingle")}
                    <span class="browse-dropdown-label">${escapeHtml(artist.title)}</span>
                </span>
                <span class="browse-dropdown-meta">${escapeHtml(artist.subtitle || "\u00A0")}</span>
            </button>
        `).join("")
        : `
            <button class="browse-dropdown-item" disabled>
                <span class="browse-dropdown-label">No album artists</span>
            </button>
        `;
    const composerItems = state.composerOptions.length
        ? state.composerOptions.map((composer) => `
            <button class="browse-dropdown-item ${state.browseMode === BROWSE_MODE.COMPOSER && composer.value === state.settings.selectedComposer ? "is-selected" : ""}" data-composer-name="${escapeHtml(composer.value)}">
                <span class="browse-menu-row">
                    ${renderMenuIcon("songs")}
                    <span class="browse-dropdown-label">${escapeHtml(composer.title)}</span>
                </span>
                <span class="browse-dropdown-meta">${escapeHtml(composer.subtitle || "\u00A0")}</span>
            </button>
        `).join("")
        : `
            <button class="browse-dropdown-item" disabled>
                <span class="browse-dropdown-label">No composers</span>
            </button>
        `;

    elements.artistDropdown.innerHTML = `
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${activePanel === "artist" ? "is-selected" : ""}" data-artist-panel="artist">
                <span class="browse-menu-row">
                    ${renderMenuIcon("artists")}
                    <span class="browse-dropdown-label">Artists</span>
                    ${renderDropdownCheck(activePanel === "artist")}
                </span>
                <span class="browse-dropdown-meta">${state.artistOptions.length ? `${state.artistOptions.length} artists` : "Browse artists"}</span>
            </button>
            <button class="browse-dropdown-item ${activePanel === "albumArtist" ? "is-selected" : ""}" data-artist-panel="albumArtist">
                <span class="browse-menu-row">
                    ${renderMenuIcon("artistSingle")}
                    <span class="browse-dropdown-label">Album Artists</span>
                    ${renderDropdownCheck(activePanel === "albumArtist")}
                </span>
                <span class="browse-dropdown-meta">${state.albumArtistOptions.length ? `${state.albumArtistOptions.length} album artists` : "Browse album artists"}</span>
            </button>
            <button class="browse-dropdown-item ${activePanel === "composer" ? "is-selected" : ""}" data-artist-panel="composer">
                <span class="browse-menu-row">
                    ${renderMenuIcon("songs")}
                    <span class="browse-dropdown-label">Composers</span>
                    ${renderDropdownCheck(activePanel === "composer")}
                </span>
                <span class="browse-dropdown-meta">${state.composerOptions.length ? `${state.composerOptions.length} composers` : "Browse composer tags"}</span>
            </button>
        </div>
        <div class="browse-dropdown-section">
            ${renderTrackDisplayModeOptions(state.settings.artistDisplayMode, "artist-display")}
        </div>
        <div class="browse-dropdown-section">
            ${renderSortOptions(state.settings.artistBrowseSort, "artist-sort")}
        </div>
        <div class="browse-dropdown-section browse-dropdown-sublist">
            ${activePanel === "composer" ? composerItems : activePanel === "albumArtist" ? albumArtistItems : artistItems}
        </div>
    `;
    const title = activePanel === "albumArtist" ? "Album Artists" : activePanel === "composer" ? "Composers" : "Artists";
    finalizeBrowseDropdown(elements.artistDropdown, title, getBrowseMenuCountText(browseModeForArtistPanel()));
}

function renderPlaylistDropdown() {
    const playlistItems = state.playlistOptions
        .map((playlist) => ({ ...playlist, value: playlist.id }));
    const playlistHtml = playlistItems.length
        ? playlistItems
            .map(
                (playlist) => `
                    <button class="browse-dropdown-item ${playlist.id === state.settings.selectedPlaylistId ? "is-selected" : ""}" data-playlist-id="${escapeHtml(playlist.id)}">
                        <span class="browse-menu-row">
                            ${renderMenuIcon("playlist")}
                            <span class="browse-dropdown-label">${escapeHtml(playlist.title)}</span>
                            <span class="browse-dropdown-count">${escapeHtml(String(playlist.songCount || 0))}</span>
                        </span>
                    </button>
                `
            )
            .join("")
        : `
            <button class="browse-dropdown-item" disabled>
                <span class="browse-dropdown-label">No playlists</span>
            </button>
        `;

    elements.playlistDropdown.innerHTML = `
        <div class="browse-dropdown-section">
            ${renderTrackDisplayModeOptions(state.settings.playlistDisplayMode, "playlist-display")}
        </div>
        <div class="browse-dropdown-section">
            ${renderSortOptions(state.settings.playlistBrowseSort, "playlist-sort")}
        </div>
        <div class="browse-dropdown-section">
            ${playlistHtml}
        </div>
    `;
    finalizeBrowseDropdown(elements.playlistDropdown, "Playlists", getBrowseMenuCountText(BROWSE_MODE.PLAYLIST));
}

function renderMoreDropdown() {
    const selectedYearTitle = state.settings.selectedYear || "Select year";
    const selectedGenreTitle = state.settings.selectedGenre || "Select genre";
    const yearItems = buildYearOptions()
        .map(
            (year) => `
                <button class="browse-dropdown-item ${state.browseMode === BROWSE_MODE.YEAR && state.settings.selectedYear === year ? "is-selected" : ""}" data-year-key="${escapeHtml(year)}">
                    <span class="browse-menu-row">
                        ${renderMenuIcon("calendar")}
                        <span class="browse-dropdown-label">${escapeHtml(year)}</span>
                    </span>
                    <span class="browse-dropdown-meta">${state.settings.selectedYear === year ? "Selected" : "\u00A0"}</span>
                </button>
            `
        )
        .join("");
    const genreItems = state.genreOptions
        .map(
            (genre) => `
                <button class="browse-dropdown-item ${state.browseMode === BROWSE_MODE.GENRE && state.settings.selectedGenre === genre.value ? "is-selected" : ""}" data-genre-key="${escapeHtml(genre.value)}">
                    <span class="browse-menu-row">
                        ${renderMenuIcon("tag")}
                        <span class="browse-dropdown-label">${escapeHtml(genre.title)}</span>
                    </span>
                    <span class="browse-dropdown-meta">${escapeHtml(genre.subtitle || "\u00A0")}</span>
                </button>
            `
        )
        .join("");

    const radioItems = state.activeMorePanel === "radio"
        ? `
            <div class="browse-dropdown-sublist">
                <button class="browse-dropdown-item ${state.browseMode === BROWSE_MODE.RADIO ? "is-selected" : ""}" data-more-mode="${BROWSE_MODE.RADIO}">
                    <span class="browse-menu-row">
                        ${renderMenuIcon("savedStations")}
                        <span class="browse-dropdown-label">Saved stations</span>
                    </span>
                    <span class="browse-dropdown-meta">Stations stored in Navidrome</span>
                </button>
                <button class="browse-dropdown-item" data-radio-search>
                    <span class="browse-menu-row">
                        ${renderMenuIcon("search")}
                        <span class="browse-dropdown-label">Search stations</span>
                    </span>
                    <span class="browse-dropdown-meta">Find community internet radio</span>
                </button>
            </div>
        `
        : "";

    elements.moreDropdown.innerHTML = `
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${state.activeMorePanel === "radio" ? "is-selected" : ""}" data-more-panel="radio">
                <span class="browse-menu-row">
                    ${renderMenuIcon("radio")}
                    <span class="browse-dropdown-label">Radio</span>
                </span>
                <span class="browse-dropdown-meta">${state.browseMode === BROWSE_MODE.RADIO ? "Saved stations" : "Listen to internet radio"}</span>
            </button>
            ${radioItems}
        </div>
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${state.activeMorePanel === "year" ? "is-selected" : ""}" data-more-panel="year">
                <span class="browse-menu-row">
                    ${renderMenuIcon("calendar")}
                    <span class="browse-dropdown-label">Years</span>
                </span>
                <span class="browse-dropdown-meta">${escapeHtml(selectedYearTitle)}</span>
            </button>
            ${
                state.activeMorePanel === "year"
                    ? `
                <div class="browse-dropdown-sublist">
                    ${yearItems}
                </div>
            `
                    : ""
            }
        </div>
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item ${state.activeMorePanel === "genre" ? "is-selected" : ""}" data-more-panel="genre">
                <span class="browse-menu-row">
                    ${renderMenuIcon("tag")}
                    <span class="browse-dropdown-label">Genres</span>
                </span>
                <span class="browse-dropdown-meta">${escapeHtml(selectedGenreTitle)}</span>
            </button>
            ${
                state.activeMorePanel === "genre"
                    ? `
                <div class="browse-dropdown-sublist">
                    ${
                        genreItems ||
                        `
                        <button class="browse-dropdown-item" disabled>
                            <span class="browse-dropdown-label">No genres</span>
                        </button>
                    `
                    }
                </div>
            `
                    : ""
            }
        </div>
    `;
    const countMode = getMoreBrowseCountMode();
    finalizeBrowseDropdown(elements.moreDropdown, "More", countMode ? getBrowseMenuCountText(countMode) : "");
}

function renderSettingsDropdown() {
    const fontPercent = Math.round(albumInfoFontScale * 100);
    const canShrink = albumInfoFontScale > MIN_FONT_SCALE + 0.01;
    const canGrow = albumInfoFontScale < MAX_FONT_SCALE - 0.01;
    const canReset = Math.abs(albumInfoFontScale - DEFAULT_FONT_SCALE) > 0.01;

    const activeCaptionSizes = getEffectiveCaptionFontSizes();
    const isCaptionAuto = captionFontMode === "auto";

    elements.settingsDropdown.innerHTML = `
        <div class="browse-dropdown-section">
            <div class="settings-stack">
                <div class="settings-summary">
                    <span class="browse-dropdown-label">Album Info Font</span>
                    <button class="settings-step-btn ${isCaptionAuto ? "is-active" : ""}" data-settings-action="caption-font-auto" aria-pressed="${isCaptionAuto}">${isCaptionAuto ? "Auto" : "Auto (Reset)"}</button>
                </div>
                ${[
                    ["title", "Title", activeCaptionSizes.title],
                    ["artist", "Artist / singer", activeCaptionSizes.artist],
                    ["album", "Album", activeCaptionSizes.album],
                ].map(([key, label, px]) => `
                    <div class="settings-summary">
                        <span class="browse-dropdown-meta">${label}</span>
                        <div class="settings-stepper">
                            <button class="settings-step-btn" data-settings-action="caption-font-down" data-line="${key}" ${px <= 10 ? "disabled" : ""}>-</button>
                            <span class="browse-dropdown-meta" style="min-width:44px;text-align:center;">${px} px</span>
                            <button class="settings-step-btn" data-settings-action="caption-font-up" data-line="${key}" ${px >= 80 ? "disabled" : ""}>+</button>
                        </div>
                    </div>
                `).join("")}
            </div>
        </div>
        <div class="browse-dropdown-section">
            <button class="browse-dropdown-item" data-settings-action="connect">
                <span class="browse-menu-row">
                    ${renderMenuIcon("server")}
                    <span class="browse-dropdown-label">Connect</span>
                </span>
                <span class="browse-dropdown-meta">${escapeHtml(getConnectionSummaryText())}</span>
            </button>
            <button class="browse-dropdown-item" data-settings-action="manage-server">
                <span class="browse-menu-row">
                    ${renderMenuIcon("folder")}
                    <span class="browse-dropdown-label">Music source &amp; Backup</span>
                </span>
            </button>
            <div class="settings-action-row">
                <button class="browse-dropdown-item" data-settings-action="equalizer">
                    <span class="browse-menu-row">
                        ${renderMenuIcon("equalizer")}
                        <span class="browse-dropdown-label">Equalizer</span>
                    </span>
                </button>
                <button class="settings-step-btn equalizer-quick-toggle ${equalizer.settings.enabled ? "is-active" : ""}" data-settings-action="equalizer-toggle" type="button" aria-label="Toggle equalizer" aria-pressed="${equalizer.settings.enabled}" ${equalizer.engine.supported ? "" : "disabled"}>${equalizer.settings.enabled ? "On" : "Off"}</button>
            </div>
            <button class="browse-dropdown-item" data-settings-action="refresh" ${state.connected ? "" : "disabled"}>
                <span class="browse-menu-row">
                    ${renderMenuIcon("refresh")}
                    <span class="browse-dropdown-label">Refresh library</span>
                </span>
                <span class="browse-dropdown-meta">Reload albums, songs, and playlists</span>
            </button>
            <button class="browse-dropdown-item" data-settings-action="export" ${state.connected ? "" : "disabled"}>
                <span class="browse-menu-row">
                    ${renderMenuIcon("download")}
                    <span class="browse-dropdown-label">Export music lists</span>
                </span>
                <span class="browse-dropdown-meta">Favourite songs, albums, and playlists</span>
            </button>
        </div>
    `;
    const outputSection = document.createElement("div");
    outputSection.className = "browse-dropdown-section";
    outputSection.append(audioOutputSettings);
    elements.settingsDropdown.append(outputSection);
    finalizeBrowseDropdown(elements.settingsDropdown, "Settings");
}

function getConnectionSummaryText() {
    if (!state.connected) {
        return "Enter Navidrome details";
    }
    const username = pickText(state.settings.username, "user");
    return `${username}  ·  ${state.settings.serverUrl}`;
}

const BROWSE_DROPDOWN_ANCHORS = {
    album: "browseAlbum",
    songs: "browseSongs",
    artist: "browseArtist",
    playlist: "browsePlaylist",
    more: "browseMore",
    settings: "browseSettings",
};

function portalBrowseDropdowns() {
    const dropdowns = [
        elements.albumDropdown,
        elements.songsDropdown,
        elements.artistDropdown,
        elements.playlistDropdown,
        elements.moreDropdown,
        elements.settingsDropdown,
    ];
    for (const el of dropdowns) {
        if (el && el.parentElement !== document.body) {
            document.body.appendChild(el);
            el.classList.add("browse-dropdown-floating");
        }
    }
    syncVolumePopoverHost();
    let floatingPositionTimer = 0;
    const scheduleFloatingPosition = () => {
        if (floatingPositionTimer) {
            window.clearTimeout(floatingPositionTimer);
        }
        floatingPositionTimer = window.setTimeout(() => {
            floatingPositionTimer = 0;
            if (state.activeDropdown) {
                positionActiveDropdown();
            }
            if (elements.volumePopover?.classList.contains("is-open")) {
                positionVolumePopover();
            }
        }, 120);
    };
    window.addEventListener("resize", scheduleFloatingPosition);
    window.addEventListener("orientationchange", scheduleFloatingPosition);
}

function positionVolumePopover() {
    const popover = elements.volumePopover;
    const anchor = elements.btnVolume;
    if (!popover || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const offset = 6;
    const sidePad = 8;
    // Measure popover
    popover.style.left = "0px";
    popover.style.right = "auto";
    popover.style.top = "auto";
    const popRect = popover.getBoundingClientRect();
    const popWidth = popRect.width || 56;
    // Anchor right edge of popover to right edge of button (existing UX)
    const right = Math.max(sidePad, viewportW - rect.right);
    popover.style.right = `${right}px`;
    popover.style.left = "auto";
    popover.style.top = `${Math.min(viewportH - sidePad, rect.bottom + offset)}px`;
    popover.style.bottom = "auto";
    void popWidth;
}

function positionActiveDropdown() {
    const key = state.activeDropdown;
    if (!key) return;
    const map = {
        album: elements.albumDropdown,
        songs: elements.songsDropdown,
        artist: elements.artistDropdown,
        playlist: elements.playlistDropdown,
        more: elements.moreDropdown,
        settings: elements.settingsDropdown,
    };
    const dropdownEl = map[key];
    const anchorEl = elements[BROWSE_DROPDOWN_ANCHORS[key]];
    if (!dropdownEl || !anchorEl) return;

    const rect = anchorEl.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const offset = 8;
    const sidePad = 8;

    // Measure the dropdown to clamp within viewport
    dropdownEl.style.left = "0px";
    dropdownEl.style.right = "auto";
    const dropdownRect = dropdownEl.getBoundingClientRect();
    const dropdownWidth = dropdownRect.width || 260;

    // Prefer anchoring to right edge for settings (rightmost button)
    if (key === "settings") {
        let right = Math.max(sidePad, viewportW - rect.right);
        if (viewportW - right - dropdownWidth < sidePad) {
            right = Math.max(sidePad, viewportW - dropdownWidth - sidePad);
        }
        dropdownEl.style.right = `${right}px`;
        dropdownEl.style.left = "auto";
    } else {
        let left = rect.left;
        // Clamp right edge into viewport
        if (left + dropdownWidth > viewportW - sidePad) {
            left = Math.max(sidePad, viewportW - dropdownWidth - sidePad);
        }
        if (left < sidePad) left = sidePad;
        dropdownEl.style.left = `${left}px`;
        dropdownEl.style.right = "auto";
    }
    dropdownEl.style.bottom = `${Math.max(sidePad, viewportH - rect.top + offset)}px`;
    dropdownEl.style.top = "auto";
}

function renderBrowseMenus() {
    const activeMenu = getActiveBrowseMenu();
    browseButtons.forEach((button) => {
        if (!button) {
            return;
        }
        const menuName = button.dataset.browseMenu;
        button.classList.toggle(
            "is-active",
            state.activeDropdown ? menuName === state.activeDropdown : menuName === activeMenu
        );
    });

    switch (state.activeDropdown) {
        case "album":
            renderAlbumDropdown();
            break;
        case "artist":
            renderArtistDropdown();
            break;
        case "songs":
            renderSongsDropdown();
            break;
        case "playlist":
            renderPlaylistDropdown();
            break;
        case "more":
            renderMoreDropdown();
            break;
        case "settings":
            renderSettingsDropdown();
            break;
        default:
            break;
    }

    elements.albumDropdown.classList.toggle("is-open", state.activeDropdown === "album");
    elements.albumDropdown.setAttribute("aria-hidden", String(state.activeDropdown !== "album"));
    elements.artistDropdown.classList.toggle("is-open", state.activeDropdown === "artist");
    elements.artistDropdown.setAttribute("aria-hidden", String(state.activeDropdown !== "artist"));
    elements.songsDropdown.classList.toggle("is-open", state.activeDropdown === "songs");
    elements.songsDropdown.setAttribute("aria-hidden", String(state.activeDropdown !== "songs"));
    elements.playlistDropdown.classList.toggle("is-open", state.activeDropdown === "playlist");
    elements.playlistDropdown.setAttribute("aria-hidden", String(state.activeDropdown !== "playlist"));
    elements.moreDropdown.classList.toggle("is-open", state.activeDropdown === "more");
    elements.moreDropdown.setAttribute("aria-hidden", String(state.activeDropdown !== "more"));
    elements.settingsDropdown.classList.toggle("is-open", state.activeDropdown === "settings");
    elements.settingsDropdown.setAttribute("aria-hidden", String(state.activeDropdown !== "settings"));

    if (state.activeDropdown) {
        positionActiveDropdown();
    }
}

function getActiveBrowseMenu() {
    const mode = searchBase?.mode ?? state.browseMode;
    if (mode === BROWSE_MODE.PLAYLIST) {
        return BROWSE_MODE.PLAYLIST;
    }
    if (mode === BROWSE_MODE.ALBUM_ARTIST || mode === BROWSE_MODE.COMPOSER) {
        return BROWSE_MODE.ARTIST;
    }
    if ([
        BROWSE_MODE.YEAR,
        BROWSE_MODE.GENRE,
        BROWSE_MODE.RATING,
        BROWSE_MODE.STARRED,
        BROWSE_MODE.RADIO,
    ].includes(mode)) {
        return "more";
    }
    return mode;
}

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function formatClock(seconds, forceHours = false) {
    const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(safeSeconds / 3600);
    const minutes = Math.floor((safeSeconds % 3600) / 60);
    const remainder = safeSeconds % 60;

    if (forceHours || hours > 0) {
        return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
    }

    return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function formatCount(count, label) {
    return `${count} ${label}${count === 1 ? "" : "s"}`;
}

function formatBitrate(value) {
    const numeric = Number(value || 0);
    if (!numeric) {
        return "Unknown";
    }
    return `${Math.round(numeric)} kbps`;
}

function formatRadioStreamDetails(station) {
    return [
        station.suffix,
        station.bitRate > 0 ? formatBitrate(station.bitRate) : "",
    ].filter(Boolean).join(" · ");
}

function browseSortText(entry) {
    return pickText(entry?.title, entry?.album, entry?.artist, "").trim();
}

function compareUnknownAlbumsLast(left, right) {
    const leftUnknown = left?.kind === "album" && isUnknownAlbumTitle(left.title);
    const rightUnknown = right?.kind === "album" && isUnknownAlbumTitle(right.title);
    if (leftUnknown === rightUnknown) {
        return 0;
    }
    return leftUnknown ? 1 : -1;
}

function compareBrowseEntriesAtoZ(left, right) {
    const unknownOrder = compareUnknownAlbumsLast(left, right);
    if (unknownOrder !== 0) {
        return unknownOrder;
    }
    const primary = alphaCollator.compare(browseSortText(left), browseSortText(right));
    if (primary !== 0) {
        return primary;
    }
    const secondary = alphaCollator.compare(pickText(left?.artist, left?.subtitle), pickText(right?.artist, right?.subtitle));
    if (secondary !== 0) {
        return secondary;
    }
    return alphaCollator.compare(String(left?.key || ""), String(right?.key || ""));
}

function sortBrowseEntriesAtoZ(entries) {
    return [...entries].sort(compareBrowseEntriesAtoZ);
}

function parseYearForSort(value) {
    const match = String(value || "").match(/\d{4}/);
    return match ? Number(match[0]) : null;
}

function compareBrowseEntriesByYear(left, right, direction = 1) {
    const unknownOrder = compareUnknownAlbumsLast(left, right);
    if (unknownOrder !== 0) {
        return unknownOrder;
    }
    const leftYear = parseYearForSort(left?.year);
    const rightYear = parseYearForSort(right?.year);
    if (leftYear == null && rightYear == null) {
        return compareBrowseEntriesAtoZ(left, right);
    }
    if (leftYear == null) {
        return 1;
    }
    if (rightYear == null) {
        return -1;
    }
    if (leftYear !== rightYear) {
        return (leftYear - rightYear) * direction;
    }
    return compareBrowseEntriesAtoZ(left, right);
}

function sortBrowseEntriesForCurrentMode(entries) {
    const sortKey =
        state.browseMode === BROWSE_MODE.SONGS
            ? normalizeBrowseSort(state.settings.songsBrowseSort)
            : state.browseMode === BROWSE_MODE.ALBUM
                ? normalizeBrowseSort(state.settings.albumBrowseSort)
                : isArtistBrowseMode(state.browseMode)
                    ? normalizeBrowseSort(state.settings.artistBrowseSort)
                    : state.browseMode === BROWSE_MODE.PLAYLIST
                        ? normalizeBrowseSort(state.settings.playlistBrowseSort)
                        : "title";

    if (sortKey === "year-asc") {
        return [...entries].sort((left, right) => compareBrowseEntriesByYear(left, right, 1));
    }
    if (sortKey === "year-desc") {
        return [...entries].sort((left, right) => compareBrowseEntriesByYear(left, right, -1));
    }
    return [...entries].sort(compareBrowseEntriesAtoZ);
}

function sortDrawerItemsAtoZ(items) {
    return [...items].sort((left, right) => {
        const primary = compareBrowseEntriesAtoZ(left?.track, right?.track);
        if (primary !== 0) {
            return primary;
        }
        return Number(left?.index || 0) - Number(right?.index || 0);
    });
}

function sortDrawerItemsByTrackNumber(items) {
    return [...items].sort((left, right) => {
        const leftTrackNo = Number(left?.track?.trackNo || 0);
        const rightTrackNo = Number(right?.track?.trackNo || 0);
        const leftOrder = leftTrackNo > 0 ? leftTrackNo : Number(left?.index || 0) + 1;
        const rightOrder = rightTrackNo > 0 ? rightTrackNo : Number(right?.index || 0) + 1;
        if (leftOrder !== rightOrder) {
            return leftOrder - rightOrder;
        }
        return Number(left?.index || 0) - Number(right?.index || 0);
    });
}

function normalizeSearchText(value) {
    return normalizeIdentityText(value).normalize("NFC")
        .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

function filterLocalSearchEntries(entries, query) {
    const match = normalizeSearchText(query);
    return entries.filter((entry) => {
        const groupText = Array.isArray(entry.groupTracks)
            ? entry.groupTracks.flatMap((track) => [track?.title, track?.artist]).filter(Boolean)
            : [];
        const text = [entry.title, entry.artist, entry.album, entry.subtitle, entry.genre, entry.year, ...groupText]
            .filter(Boolean).join(" ");
        return match ? normalizeSearchText(text).includes(match)
            : normalizeIdentityText(text).includes(normalizeIdentityText(query));
    });
}

function sortSearchEntries(entries, query) {
    const match = normalizeSearchText(query);
    if (!match) {
        return sortBrowseEntriesAtoZ(entries);
    }
    const rank = (entry) => {
        const title = normalizeSearchText(entry.title);
        if (title === match) return 0;
        if (title.startsWith(match)) return 1;
        if (title.includes(` ${match}`)) return 2;
        return title.includes(match) ? 3 : 4;
    };
    return entries
        .map((entry) => ({ entry, rank: rank(entry) }))
        .sort((left, right) => left.rank - right.rank || compareBrowseEntriesAtoZ(left.entry, right.entry))
        .map(({ entry }) => entry);
}

function mergeRadioSearchResults(directory, saved, query) {
    const stations = [];
    for (const station of directory) {
        if (!stations.some((entry) => radioStationsMatch(entry, station))) stations.push(station);
    }
    for (const station of saved) {
        if (!matchesRadioQuery(query, station.title, station.tags, station.genre, station.language)) continue;
        const index = stations.findIndex((entry) => radioStationsMatch(entry, station));
        if (index < 0) stations.push(station);
        else stations[index] = { ...stations[index], title: station.title };
    }
    return sortSearchEntries(stations, query);
}

function applyCoverEntries(entries, previousTextures = new Map(), preferredKey = null) {
    browseEntries = entries;
    textures = buildTexturesForEntries(browseEntries, previousTextures);
    const index = Math.max(0, browseEntries.findIndex((entry) => entry.key === preferredKey));
    state.pendingBrowseIndex = null;
    state.browseIndex = index;
    state.activeEntryKey = browseEntries[index]?.key || null;
    setAlbumData(browseEntries.map((_, index) => textures[index] || getDefaultTexture()));
    ensureTextures(index);
    jumpTo(index);
    updateUI();
    renderBrowseMenus();
    renderSearchPanel();
    positionInfoPanel();
}

function presentRadioPreview(entry) {
    if (!entry) {
        return;
    }
    progressiveAlbumLoad = null;
    ++browseLoadId;
    activeBrowseEntryCacheKey = "";
    state.browseMode = BROWSE_MODE.RADIO;
    state.activeMorePanel = "radio";
    hideStatus();
    applyCoverEntries([entry]);
    saveSettings();
}

function getSearchEntryIdentity(entry) {
    if (!entry) {
        return "";
    }
    const kind = entry.kind || "entry";
    return `${kind}:${entry.id || entry.key || entry.title || ""}`;
}

function mergeSearchEntries(entries, albumsOnly, query) {
    const seen = new Set();
    const unique = entries.filter((entry) => {
        const identity = albumsOnly ? entry.key : getSearchEntryIdentity(entry);
        if (!identity || seen.has(identity)) {
            return false;
        }
        seen.add(identity);
        return true;
    });
    return sortSearchEntries(unique, query);
}

function captureSearchBase() {
    if (searchBase) {
        return;
    }
    const mode = state.browseMode;
    const hasCurrentShelf = !activeBrowseEntryCacheKey || activeBrowseEntryCacheKey === getBrowseEntryCacheKey(mode);
    searchBase = {
        mode,
        entries: hasCurrentShelf ? browseEntries.filter((entry) => entryMatchesBrowseCacheMode(mode, entry)) : [],
        textures: hasCurrentShelf ? collectTextureLookup(browseEntries, textures) : new Map(),
        selectedKey: state.activeEntryKey || browseEntries[state.browseIndex]?.key,
        selectedResultKey: null,
        progressive: hasCurrentShelf ? progressiveAlbumLoad : null,
    };
    progressiveAlbumLoad = null;
    ++browseLoadId;
}

function restoreSearchBaseEntries() {
    if (!searchBase) {
        return;
    }
    const base = searchBase;
    searchBase = null;
    state.browseMode = base.mode;
    applyCoverEntries(base.entries, base.textures, base.selectedKey);
    if (base.entries.length) {
        resumeProgressiveAlbumLoad(browseLoadId, base.progressive);
    } else {
        void reloadBrowseEntries();
    }
}

function getDisplayedTimeline() {
    const audio = elements.audioPlayer;
    const duration = getSeekDuration();
    const elapsed = seekPointerActive ? playbackState.elapsed
        : pendingSeek ? pendingSeek.target
        : streamElapsed(audio.currentTime, playbackStreamOffset);
    return {
        elapsed: Math.max(0, elapsed || 0),
        duration: Math.max(0, duration || 0),
    };
}

function getVolumeIconPath(volume) {
    if (volume <= 0) {
        return "M16.5 12c0-1.14-.66-2.12-1.62-2.59v5.18A2.99 2.99 0 0 0 16.5 12zm-9-3H3v6h4.5l4.5 4.5V4.5zm7.88-3.12-1.41 1.41A6.96 6.96 0 0 1 18 12a6.96 6.96 0 0 1-4.03 6.29l1.41 1.41A8.97 8.97 0 0 0 20 12a8.97 8.97 0 0 0-4.62-6.12z";
    }

    if (volume < 45) {
        return "M3 9v6h4l5 5V4L7 9H3zm11.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z";
    }

    return "M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z";
}

function updatePlaybackStripUI() {
    const { elapsed, duration } = getDisplayedTimeline();
    const safeDuration = Math.max(0, Math.floor(duration || 0));
    const safeElapsed = Math.max(0, Math.floor(elapsed || 0));
    const progressPercent = safeDuration > 0 ? clamp((safeElapsed / safeDuration) * 100, 0, 100) : 0;
    const safeVolume = clamp(Math.round(playbackState.volume || 0), 0, 100);
    const usesHours = safeDuration >= 3600;
    const elapsedLabel = formatClock(safeElapsed, usesHours);
    const durationLabel = safeDuration > 0 ? formatClock(safeDuration, usesHours) : "--:--";

    elements.seekTime.textContent = `${elapsedLabel} / ${durationLabel}`;
    elements.seekFill.style.width = `${progressPercent}%`;
    elements.seekHandle.style.left = `${progressPercent}%`;
    elements.seekTrack.setAttribute("aria-valuenow", String(Math.round(progressPercent)));
    elements.seekTrack.setAttribute("aria-valuetext", `${elapsedLabel} of ${safeDuration > 0 ? durationLabel : "0:00"}`);
    elements.volumeIconPath.setAttribute("d", getVolumeIconPath(safeVolume));
    elements.btnVolume.classList.toggle("is-muted", safeVolume <= 0);
    elements.volumeSlider.value = String(safeVolume);
    elements.volumeSlider.style.setProperty("--volume-progress", `${safeVolume}%`);
}

function updateBrowseSummary() {
    const infoLines = getInfoPanelLines();
    const showAlbum = Boolean(infoLines.albumSubtitle);
    const albumVisibilityChanged = elements.trackAlbum.hidden === showAlbum;
    elements.trackTitle.textContent = infoLines.title;
    renderInfoPanelSubtitle(elements.trackArtist, infoLines.subtitle);
    elements.trackAlbum.hidden = !showAlbum;
    if (showAlbum || albumVisibilityChanged) renderInfoPanelSubtitle(elements.trackAlbum, infoLines.albumSubtitle);
    renderInfoActionMenu();
    updateBrowseStripUI();
    if (albumVisibilityChanged) positionInfoPanel();
}

function renderInfoPanelSubtitle(target, subtitle) {
    target.textContent = "";
    if (!subtitle || typeof subtitle !== "object") {
        subtitle = { primary: subtitle };
    }
    const primary = pickText(subtitle.primary);
    const year = pickText(subtitle.year);
    if (!primary && !year) {
        target.textContent = pickText(subtitle.text) || "\u00A0";
        return;
    }
    if (primary) {
        const primaryElement = document.createElement("span");
        primaryElement.className = "info-subtitle-primary";
        primaryElement.textContent = primary;
        target.appendChild(primaryElement);
    }
    if (primary && year) {
        const separatorSpan = document.createElement("span");
        separatorSpan.className = "info-subtitle-separator";
        separatorSpan.textContent = " | ";
        target.appendChild(separatorSpan);
    }
    if (year) {
        const yearSpan = document.createElement("span");
        yearSpan.className = "info-subtitle-year";
        yearSpan.textContent = year;
        target.appendChild(yearSpan);
    }
}

function updatePlaybackSummary() {
    elements.btnDrawer.setAttribute("aria-expanded", String(state.drawerOpen));
    elements.iconPlay.classList.toggle("hidden", playbackState.playing);
    elements.iconPause.classList.toggle("hidden", !playbackState.playing);
    elements.iconFsPlay.classList.toggle("hidden", playbackState.playing);
    elements.iconFsPause.classList.toggle("hidden", !playbackState.playing);
    const hasQueue = state.playbackQueue.length > 0;
    const canPrevWithinQueue = playbackStep(state.playbackOrder, state.playbackIndex, -1, state.settings.repeatMode) !== null;
    const canNextWithinQueue = playbackStep(state.playbackOrder, state.playbackIndex, 1, state.settings.repeatMode) !== null;
    const canBrowseAdjacent = !state.settings.shuffle && state.settings.repeatMode !== "all";
    elements.btnPrev.disabled = !hasQueue || (!canPrevWithinQueue && !(canBrowseAdjacent && hasAdjacentBrowseEntry(state.currentTrack, -1)));
    elements.btnNext.disabled = !hasQueue || (!canNextWithinQueue && !(canBrowseAdjacent && hasAdjacentBrowseEntry(state.currentTrack, 1)));
    elements.btnFsPrev.disabled = elements.btnPrev.disabled;
    elements.btnFsNext.disabled = elements.btnNext.disabled;
    updatePlaybackStripUI();
}

function updateBrowseStripUI() {
    const maxIndex = Math.max(0, browseEntries.length - 1);
    const nextValue = clamp(state.browseIndex, 0, maxIndex);
    const activeEntry = browseEntries[nextValue] || null;
    const hasEntries = browseEntries.length > 0;
    const hasMultipleEntries = browseEntries.length > 1;

    elements.browseStrip.max = String(maxIndex);
    elements.browseStrip.value = String(nextValue);
    elements.browseStrip.disabled = !hasMultipleEntries;
    elements.btnBrowsePrev.disabled = !hasEntries || nextValue <= 0;
    elements.btnBrowseNext.disabled = !hasEntries || nextValue >= maxIndex;
    elements.btnDrawer.disabled = !hasEntries;
    elements.browseStrip.setAttribute(
        "aria-valuetext",
        activeEntry?.title
            ? `${nextValue + 1} of ${browseEntries.length}: ${activeEntry.title}`
            : `${hasEntries ? nextValue + 1 : 0} of ${browseEntries.length}`
    );
}

function renderSearchPanel() {
    elements.searchPanel.classList.toggle("hidden", !state.searchOpen);
    elements.searchPanel.setAttribute("aria-hidden", String(!state.searchOpen));
    elements.btnSearch.setAttribute("aria-expanded", String(state.searchOpen));
    elements.btnSearch.classList.toggle("is-active", state.searchOpen);

    if (!state.searchOpen) {
        return;
    }

    const query = state.searchQuery.trim();
    elements.btnSearchClear.classList.toggle("hidden", !query);
    const searchLabel = state.radioInternetSearch
        ? "Search community radio"
        : (searchBase?.mode ?? state.browseMode) === BROWSE_MODE.ALBUM
            ? "Search albums"
            : "Search albums and songs";
    elements.searchInput.placeholder = searchLabel;
    elements.searchInput.setAttribute("aria-label", searchLabel);

    if (state.radioInternetSearch) {
        const scrollTop = elements.searchResults.scrollTop;
        const focusedButton = elements.searchResults.contains(document.activeElement)
            ? document.activeElement : null;
        const focusedKey = focusedButton?.closest(".radio-search-result")?.dataset.radioKey;
        if (state.searchLoading) {
            elements.searchMeta.textContent = "Searching community radio...";
        } else if (!query) {
            elements.searchMeta.textContent = "";
        } else if (state.radioSearchError) {
            elements.searchMeta.textContent = state.radioSearchError;
        } else {
            elements.searchMeta.textContent = state.radioSearchResults.length
                ? `${state.radioSearchResults.length} ${state.radioSearchResults.length === 1 ? "station" : "stations"} for "${query}"`
                : `No stations for "${query}"`;
        }
        elements.searchMeta.classList.toggle("hidden", !elements.searchMeta.textContent);
        elements.searchResults.innerHTML = query && (state.radioSearchResults.length || state.radioSearchHasMore)
            ? `
                ${state.radioSearchResults.map((entry, index) => renderRadioSearchResult(entry, index)).join("")}
                ${
                    state.radioSearchHasMore
                        ? `<button class="radio-search-load-more" data-radio-action="load-more" type="button" ${state.radioSearchLoadingMore ? "disabled" : ""}>${state.radioSearchLoadingMore ? "Loading stations..." : "Load more stations"}</button>`
                        : ""
                }
            `
            : "";
        elements.searchResults.scrollTop = scrollTop;
        const focusedIndex = focusedKey
            ? state.radioSearchResults.findIndex((entry) => entry.key === focusedKey) : -1;
        if (focusedIndex >= 0) {
            elements.searchResults.querySelector(
                `button[data-radio-action="${focusedButton.dataset.radioAction}"][data-radio-index="${focusedIndex}"]`
            )?.focus({ preventScroll: true });
        }
        return;
    }

    if (state.searchLoading) {
        elements.searchMeta.textContent = "Searching...";
    } else if (!query) {
        elements.searchMeta.textContent = "";
    } else {
        elements.searchMeta.textContent = browseEntries.length
            ? `${browseEntries.length} ${browseEntries.length === 1 ? "result" : "results"} for "${query}"`
            : `No results for "${query}"`;
    }
    elements.searchMeta.classList.toggle("hidden", !elements.searchMeta.textContent);

    elements.searchResults.innerHTML = query && browseEntries.length
        ? browseEntries
            .slice(0, 80)
            .map((entry, index) => {
                const type = entry.kind === "album" ? "Album" : "Song";
                const meta = entry.kind === "album"
                    ? pickText(entry.artist, entry.subtitle, "Unknown Artist")
                    : pickText(entry.artist, entry.album, "Unknown Artist");
                return `
                    <button class="search-result-item ${index === state.browseIndex ? "is-active" : ""}" data-search-index="${index}">
                        <span class="search-result-type">${escapeHtml(type)}</span>
                        <span class="search-result-title">${escapeHtml(entry.title || "Untitled")}</span>
                        <span class="search-result-meta">${escapeHtml(meta || "\u00A0")}</span>
                    </button>
                `;
            })
            .join("")
        : "";
}

function renderRadioSearchResult(entry, index) {
    const saved = Boolean(getSavedRadioStation(entry));
    const saving = pendingFavouriteMutations.has(radioStationMutationKey(entry));
    const menuOpen = state.activeRadioSearchMenuIndex === index;
    const detail = [
        entry.country,
        formatRadioStreamDetails(entry),
    ].filter(Boolean).join(" · ");
    const favicon = `
        <span class="radio-search-logo-wrap" aria-hidden="true">
            <span class="radio-search-logo radio-search-logo-fallback">${escapeHtml(stationInitials(entry.title))}</span>
            ${
                entry.iconUrl
                    ? `<img class="radio-search-logo radio-search-logo-image" src="${escapeHtml(entry.iconUrl)}" alt="" loading="lazy" onerror="this.remove()">`
                    : ""
            }
        </span>
    `;

    return `
        <div class="search-result-item radio-search-result ${menuOpen ? "is-menu-open" : ""}" data-radio-index="${index}" data-radio-key="${escapeHtml(entry.key)}">
            ${favicon}
            <button class="radio-search-main" data-radio-action="play" data-radio-index="${index}" type="button">
                <span class="search-result-title">${escapeHtml(entry.title || "Untitled Station")}</span>
                <span class="search-result-meta">${escapeHtml(entry.tags || entry.language || "Internet radio")}</span>
                <span class="radio-search-detail">${escapeHtml(detail || "\u00A0")}</span>
            </button>
            <button class="song-menu-btn radio-search-play" data-radio-action="play" data-radio-index="${index}" type="button"
                    aria-label="${escapeHtml(`Play ${entry.title}`)}" title="Play station">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path fill="currentColor" d="M8 5v14l11-7z"/>
                </svg>
            </button>
            <button class="song-fav-btn radio-search-fav-btn ${saved ? "is-active" : ""}" data-radio-action="toggle-saved" data-radio-index="${index}" type="button"
                    aria-label="${escapeHtml(`Save ${entry.title} to Navidrome`)}" aria-pressed="${saved}" aria-disabled="${saving}"
                    title="${saved ? "Remove from Navidrome" : "Save to Navidrome"}">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path fill="currentColor" d="${saved ? HEART_ICON_FILLED_PATH : HEART_ICON_OUTLINE_PATH}"/>
                </svg>
            </button>
            <button class="song-menu-btn radio-search-menu-btn" data-radio-action="toggle-menu" data-radio-index="${index}" type="button" aria-label="Station actions" aria-expanded="${menuOpen}">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path fill="currentColor" d="M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>
                </svg>
            </button>
            ${
                menuOpen
                    ? `
                        <div class="song-context-menu radio-search-context-menu">
                            <button data-radio-action="play" data-radio-index="${index}">Play</button>
                            <button data-radio-action="add" data-radio-index="${index}" ${saved || saving ? "disabled" : ""}>${saved ? "Already in Navidrome" : "Add to Navidrome"}</button>
                            <button data-radio-action="more-info" data-radio-index="${index}">More info</button>
                        </div>
                    `
                    : ""
            }
        </div>
    `;
}

function selectSearchResult(index) {
    if (!Number.isFinite(index) || !browseEntries[index]) {
        return false;
    }
    state.browseIndex = index;
    state.activeEntryKey = browseEntries[index]?.key || null;
    if (searchBase) {
        searchBase.selectedResultKey = state.activeEntryKey;
    }
    ensureTextures(index);
    navigateTo(index);
    updateUI();
    renderSearchPanel();
    positionInfoPanel();
    return true;
}

async function playSearchResult(index) {
    if (!selectSearchResult(index)) {
        return;
    }
    const entry = browseEntries[index];
    const context = await getPlaybackContextForEntry(entry);
    if (!context.tracks.length) {
        flashStatus("No tracks available for this item.", 2200);
        return;
    }
    await playTrackList(context.tracks, context.startIndex, context.key);
    setSearchOpen(false);
    if (state.drawerOpen) {
        setSongsDrawerOpen(false);
    }
}

function setSearchOpen(open) {
    state.searchOpen = open;
    state.activeDropdown = null;
    lastSearchClickIndex = -1;
    lastSearchClickAt = 0;
    if (open) {
        clearSnapBackTimer();
        setVolumePopoverOpen(false);
        setSongsDrawerOpen(false);
        state.searchQuery = elements.searchInput.value.trim();
    } else {
        cancelPendingSearch();
        elements.searchInput.value = "";
        elements.searchResults.replaceChildren();
        state.searchQuery = "";
        state.searchLoading = false;
        state.radioInternetSearch = false;
        state.radioSearchResults = [];
        state.radioSearchError = "";
        state.radioSearchHasMore = false;
        state.radioSearchLoadingMore = false;
        state.radioSearchOffset = 0;
        state.activeRadioSearchMenuIndex = null;
        restoreSearchBaseEntries();
    }
    renderBrowseMenus();
    renderSearchPanel();
    if (open) {
        requestAnimationFrame(() => elements.searchInput.focus());
    }
}

function cancelPendingSearch() {
    ++searchLoadId;
    if (searchTimerId) {
        window.clearTimeout(searchTimerId);
        searchTimerId = 0;
    }
}

function scheduleSearch() {
    if (!state.searchOpen) {
        return;
    }
    cancelPendingSearch();
    const query = elements.searchInput.value.trim();
    const queryChanged = query !== state.searchQuery;
    state.searchQuery = query;
    state.searchLoading = Boolean(query);

    if (state.radioInternetSearch) {
        state.radioSearchError = "";
        state.activeRadioSearchMenuIndex = null;
        state.radioSearchLoadingMore = false;
        if (queryChanged) {
            state.radioSearchResults = [];
            state.radioSearchHasMore = false;
            state.radioSearchOffset = 0;
            elements.searchResults.scrollTop = 0;
        }
        if (!query) {
            state.radioSearchResults = [];
            state.radioSearchHasMore = false;
            state.radioSearchOffset = 0;
        }
        renderSearchPanel();
    } else if (query) {
        captureSearchBase();
        hideStatus();
        const localMatches = filterLocalSearchEntries(searchBase.entries, query);
        if (queryChanged) {
            searchBase.selectedResultKey = null;
        }
        const entries = sortSearchEntries(localMatches, query);
        state.browseMode = BROWSE_MODE.SEARCH;
        applyCoverEntries(entries, searchBase.textures, searchBase.selectedResultKey);
    } else {
        restoreSearchBaseEntries();
        renderSearchPanel();
    }

    if (!query) {
        return;
    }
    searchTimerId = window.setTimeout(() => {
        searchTimerId = 0;
        runSearch();
    }, 280);
}

async function runSearch() {
    const query = elements.searchInput.value.trim();
    if (!state.searchOpen || !query) {
        return;
    }
    state.searchQuery = query;
    const requestId = ++searchLoadId;

    if (state.radioInternetSearch) {
        if (query.length < 2) {
            state.radioSearchResults = [];
            state.radioSearchError = query ? "Type at least two characters" : "";
            state.searchLoading = false;
            renderSearchPanel();
            return;
        }
        state.searchLoading = true;
        state.radioSearchError = "";
        renderSearchPanel();
        try {
            const [directory, saved] = await Promise.allSettled([
                fetchCommunityRadioStations(query),
                state.connected ? fetchRadioStations() : Promise.resolve([]),
            ]);
            if (requestId !== searchLoadId) {
                return;
            }
            const result = directory.status === "fulfilled" ? directory.value : null;
            const savedStations = saved.status === "fulfilled" ? saved.value : state.savedRadioStations;
            state.radioSearchResults = mergeRadioSearchResults(result?.stations || [], savedStations, query);
            state.radioSearchHasMore = Boolean(result?.hasMore);
            state.radioSearchOffset = result?.nextOffset || 0;
            if (directory.status === "rejected" && !state.radioSearchResults.length) {
                state.radioSearchError = directory.reason?.message || "Community radio search failed";
            }
        } finally {
            if (requestId === searchLoadId) {
                state.searchLoading = false;
                renderSearchPanel();
            }
        }
        return;
    }

    if (!state.connected) {
        setSearchOpen(false);
        setConnectModalOpen(true);
        return;
    }

    state.searchLoading = true;
    renderSearchPanel();

    try {
        captureSearchBase();
        const base = searchBase;
        const albumsOnly = base.mode === BROWSE_MODE.ALBUM;
        const localMatches = filterLocalSearchEntries(base.entries, query);
        let remoteEntries = await fetchSearchEntries(query, albumsOnly);
        if (requestId !== searchLoadId) {
            return;
        }
        if (albumsOnly) {
            if (state.settings.albumBrowseScope === "favourite") {
                remoteEntries = remoteEntries.filter((album) => album.starred);
            }
            remoteEntries = groupRawAlbumEntriesIfNeeded(remoteEntries);
        }
        state.searchLoading = false;
        state.browseMode = BROWSE_MODE.SEARCH;
        const entries = mergeSearchEntries([...localMatches, ...remoteEntries], albumsOnly, query);
        applyCoverEntries(entries, base.textures, base.selectedResultKey);
    } catch (error) {
        if (requestId !== searchLoadId) {
            return;
        }
        console.error(error);
        state.searchLoading = false;
        elements.searchMeta.textContent = error.message || "Search failed";
        renderSearchPanel();
    }
}

async function loadMoreRadioSearchResults() {
    if (!state.radioInternetSearch || state.radioSearchLoadingMore || !state.radioSearchHasMore) {
        return;
    }
    const query = state.searchQuery.trim();
    if (query.length < 2) {
        return;
    }
    const requestId = searchLoadId;
    const previousScrollTop = elements.searchResults.scrollTop;
    state.radioSearchLoadingMore = true;
    renderSearchPanel();
    elements.searchResults.scrollTop = previousScrollTop;
    try {
        const result = await fetchCommunityRadioStations(query, "", {
            offset: state.radioSearchOffset,
        });
        if (requestId !== searchLoadId || !state.radioInternetSearch) {
            return;
        }
        const menuEntry = state.radioSearchResults[state.activeRadioSearchMenuIndex];
        // Directory results carry stream details and logos. Keep the richer
        // directory entry if a later page discovers an already saved station.
        state.radioSearchResults = mergeRadioSearchResults([
            ...state.radioSearchResults.filter((station) => station.source === "radio-browser"),
            ...result.stations,
        ], state.savedRadioStations, query);
        if (menuEntry) {
            state.activeRadioSearchMenuIndex = state.radioSearchResults.findIndex((station) =>
                radioStationsMatch(station, menuEntry));
        }
        state.radioSearchHasMore = result.hasMore;
        state.radioSearchOffset = result.nextOffset;
    } catch (error) {
        console.error(error);
        flashStatus(`Could not load more stations: ${error.message || error}`, 2600);
    } finally {
        if (requestId === searchLoadId) {
            state.radioSearchLoadingMore = false;
            renderSearchPanel();
            elements.searchResults.scrollTop = previousScrollTop;
        }
    }
}

function showStatus(message) {
    clearTimeout(statusHideTimer);
    elements.statusText.textContent = message;
    elements.statusOverlay.classList.remove("hidden");
}

function hideStatus() {
    elements.statusOverlay.classList.add("hidden");
}

function flashStatus(message, duration = 1800) {
    clearTimeout(statusHideTimer);
    showStatus(message);
    statusHideTimer = window.setTimeout(() => {
        statusHideTimer = null;
        hideStatus();
    }, duration);
}

function setVolumePopoverOpen(open) {
    syncVolumePopoverHost();
    elements.volumePopover.classList.toggle("is-open", open);
    elements.volumePopover.setAttribute("aria-hidden", String(!open));
    elements.btnVolume.setAttribute("aria-expanded", String(open));
    if (open) {
        positionVolumePopover();
    }
}

function syncVolumePopoverHost() {
    // A body portal is outside #app's native fullscreen top layer and becomes invisible.
    const host = getFullscreenElement() || (state.playerFullscreen ? elements.app : document.body);
    if (elements.volumePopover.parentElement !== host) {
        host.appendChild(elements.volumePopover);
    }
    elements.volumePopover.classList.add("volume-popover-floating");
    if (elements.volumePopover.classList.contains("is-open")) positionVolumePopover();
}

function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function getFullscreenRequestTarget() {
    return elements.app || document.documentElement;
}

function requestAppFullscreen() {
    const target = getFullscreenRequestTarget();
    try {
        if (document.fullscreenEnabled !== false && typeof target.requestFullscreen === "function") {
            return Promise.resolve(target.requestFullscreen({ navigationUI: "hide" }))
                .catch(() => target.requestFullscreen())
                .then(() => true);
        }
        if (document.webkitFullscreenEnabled !== false && typeof target.webkitRequestFullscreen === "function") {
            return Promise.resolve(target.webkitRequestFullscreen()).then(() => true);
        }
    } catch (error) {
        return Promise.reject(error);
    }
    return Promise.resolve(false);
}

function exitAppFullscreen() {
    try {
        if (typeof document.exitFullscreen === "function") {
            return Promise.resolve(document.exitFullscreen());
        }
        if (typeof document.webkitExitFullscreen === "function") {
            return Promise.resolve(document.webkitExitFullscreen());
        }
    } catch (error) {
        return Promise.reject(error);
    }
    return Promise.resolve();
}

function syncPlayerFullscreenState() {
    const active = Boolean(getFullscreenElement()) || state.playerFullscreen;
    syncVolumePopoverHost();
    document.documentElement.classList.toggle("is-player-fullscreen", active);
    document.body.classList.toggle("is-player-fullscreen", active);
    elements.btnPlayerFullscreen.classList.toggle("is-active", active);
    elements.btnPlayerFullscreen.setAttribute("aria-pressed", String(active));
    elements.btnPlayerFullscreen.setAttribute(
        "aria-label",
        active ? "Exit fullscreen player" : "Enter fullscreen player"
    );
    elements.btnPlayerFullscreen.title = active ? "Exit fullscreen player" : "Fullscreen player";
    elements.btnPlayerFullscreen
        .querySelector(".icon-fullscreen-enter")
        ?.classList.toggle("hidden", active);
    elements.btnPlayerFullscreen
        .querySelector(".icon-fullscreen-exit")
        ?.classList.toggle("hidden", !active);
    elements.fullscreenTransport.setAttribute("aria-hidden", String(!active));
    scheduleResizeLayout();
}

async function setPlayerFullscreen(open) {
    state.playerFullscreen = open;
    if (open) {
        state.activeDropdown = null;
        state.activeSongMenuIndex = null;
        state.activeInfoMenuMode = "closed";
        if (state.searchOpen) {
            setSearchOpen(false);
        }
        if (state.drawerOpen) {
            setSongsDrawerOpen(false);
        }
        setVolumePopoverOpen(false);
        renderBrowseMenus();
        renderInfoActionMenu();
        syncPlayerFullscreenState();

        const nativeOpened = await requestAppFullscreen().catch((error) => {
            console.warn("Fullscreen request failed", error);
            return false;
        });
        if (!nativeOpened) {
            flashStatus("Fullscreen view opened.", 1400);
        }
    } else {
        const exitPromise = getFullscreenElement()
            ? exitAppFullscreen().catch((error) => console.warn("Fullscreen exit failed", error))
            : Promise.resolve();
        await exitPromise;
        state.playerFullscreen = false;
        syncPlayerFullscreenState();
    }
}

function togglePlayerFullscreen() {
    setPlayerFullscreen(!state.playerFullscreen && !getFullscreenElement());
}

function updateUI({ playbackOnly = false } = {}) {
    updateBrowseSummary();
    updatePlaybackSummary();
    if (playbackOnly) {
        updateSongsDrawerPlaybackState();
        return;
    }
    renderBrowseMenus();
    renderSongsDrawer();
}

function ensureTextures(centerIndex = state.browseIndex) {
    const center = clamp(centerIndex, 0, Math.max(0, browseEntries.length - 1));
    const sideCount = clamp(
        getSideCount() + TEXTURE_PRELOAD_EXTRA_COVERS,
        1,
        TEXTURE_PRELOAD_MAX_RADIUS
    );
    const lo = Math.max(0, center - sideCount);
    const hi = Math.min(browseEntries.length - 1, center + sideCount);

    for (const index of getTexturePreloadOrder(center, lo, hi)) {
        ensureTextureAtIndex(index);
    }
    scheduleDrawerDetailPrefetch(center);
}

function getTexturePreloadOrder(center, lo, hi) {
    const order = [];
    for (let offset = 0; offset <= Math.max(center - lo, hi - center); offset += 1) {
        const left = center - offset;
        const right = center + offset;
        if (left >= lo) {
            order.push(left);
        }
        if (offset > 0 && right <= hi) {
            order.push(right);
        }
    }
    return order;
}

function ensureTextureAtIndex(index) {
    if (index < 0 || index >= browseEntries.length) {
        return Promise.resolve(null);
    }
    if (textures[index]) {
        return Promise.resolve(textures[index]);
    }
    const entry = browseEntries[index];
    const entryKey = entry?.key || `index:${index}`;
    const hotTexture = getHotTextureForEntry(entry);
    if (hotTexture) {
        textures[index] = hotTexture;
        rememberTextureForEntry(entry, hotTexture);
        setTextureAtIndex(index, hotTexture);
        return Promise.resolve(hotTexture);
    }
    const coverKey = getEntryCoverCacheKey(entry);
    const textureKey = coverKey || entryKey;
    let loadPromise = textureLoadPromises.get(textureKey);
    if (!loadPromise) {
        loadPromise = loadArtworkTexture(entry, coverKey, index)
            .then((texture) => {
                if (texture === ARTWORK_SKIPPED_SENTINEL) {
                    return ARTWORK_SKIPPED_SENTINEL;
                }
                return texture && texture !== getDefaultTexture()
                    ? texture
                    : entry?.kind === "radio"
                        ? createRadioCoverTexture(entry)
                        : createGeneratedCoverTexture(entry);
            })
            .catch(() =>
                entry?.kind === "radio"
                    ? createRadioCoverTexture(entry)
                    : createGeneratedCoverTexture(entry)
            )
            .finally(() => {
                if (textureLoadPromises.get(textureKey) === loadPromise) {
                    textureLoadPromises.delete(textureKey);
                }
            });
        textureLoadPromises.set(textureKey, loadPromise);
    }

    return loadPromise.then((texture) => {
        if (!texture || texture === ARTWORK_SKIPPED_SENTINEL) {
            return null;
        }
        rememberTextureForEntry(entry, texture);
        if (browseEntries[index]?.key !== entryKey) {
            return null;
        }
        textures[index] = texture;
        setTextureAtIndex(index, texture);
        renderOnce();
        return texture;
    });
}

function fitInfoPanelTypography(coverWidthPx, availableHeightPx, captionSizes) {
    const safeWidth = Math.max(120, coverWidthPx || 0);
    const safeHeight = Math.max(10, Math.floor(availableHeightPx || 0));
    let lineHeight = 1.15;
    let { title: titleSize, artist: artistSize, album: albumLineSize } = captionSizes;
    const basePadX = clamp(Math.round(safeWidth * 0.02), 4, 12);
    const actionsInset =
        elements.infoPanel.classList.contains("has-actions") &&
        elements.infoPanel.classList.contains("actions-inset");
    const actionSizePx = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--info-action-size")
    ) || 34;
    const padX = actionsInset ? Math.max(basePadX, Math.ceil(actionSizePx) + 6) : basePadX;
    const padTop = 0;
    let gap = clamp(Math.round(titleSize * 0.06), 1, 5);

    // Always budget all 3 lines (title + artist + album) like PiTunes-Native so
    // starting playback never shifts the cover row or resizes the caption text.
    const contentHeight = () =>
        Math.ceil(titleSize * lineHeight) +
        Math.ceil(artistSize * lineHeight) +
        Math.ceil(albumLineSize * lineHeight) +
        gap * 2 +
        padTop;

    if (availableHeightPx != null && contentHeight() > safeHeight) {
        const ratio = safeHeight / contentHeight();
        titleSize = Math.max(8, Math.floor(titleSize * ratio));
        artistSize = Math.max(8, Math.floor(artistSize * ratio));
        albumLineSize = Math.max(8, Math.floor(albumLineSize * ratio));
        gap = Math.max(0, Math.floor(gap * ratio));
        for (let step = 0; step < 32 && contentHeight() > safeHeight; step += 1) {
            let changed = false;
            if (titleSize > 8 && contentHeight() > safeHeight) { titleSize -= 1; changed = true; }
            if (artistSize > 8 && contentHeight() > safeHeight) { artistSize -= 1; changed = true; }
            if (albumLineSize > 8 && contentHeight() > safeHeight) { albumLineSize -= 1; changed = true; }
            if (gap > 0 && contentHeight() > safeHeight) { gap -= 1; changed = true; }
            if (!changed && lineHeight > 0.96 && contentHeight() > safeHeight) {
                lineHeight = Math.max(0.96, Number((lineHeight - 0.03).toFixed(2)));
                changed = true;
            }
            if (!changed) break;
        }
    }

    const panelStyle = elements.infoPanel.style;
    panelStyle.setProperty("--info-title-size", `${titleSize}px`);
    panelStyle.setProperty("--info-artist-size", `${artistSize}px`);
    panelStyle.setProperty("--info-album-size", `${albumLineSize}px`);
    panelStyle.setProperty("--info-gap", `${gap}px`);
    panelStyle.padding = `${padTop}px ${padX}px 0`;
    elements.trackTitle.style.lineHeight = String(lineHeight);
    elements.trackArtist.style.lineHeight = String(lineHeight);
    elements.trackAlbum.style.lineHeight = String(lineHeight);

    return {
        titleSize,
        artistSize,
        albumSize: albumLineSize,
        height: contentHeight(),
    };
}

function getControlsSurfaceTop() {
    const validTops = [
        elements.transport,
        elements.browseBarShell,
        elements.browseBar,
        elements.controlsMain,
        elements.controls,
    ]
        .map((element) => element?.getBoundingClientRect())
        .filter((rect) => rect && rect.width > 0 && rect.height > 0)
        .map((rect) => rect.top)
        .filter(Number.isFinite);
    return validTops.length ? Math.min(...validTops) : window.innerHeight;
}

function getProjectedCenterCoverBounds() {
    const metrics = getCenterCoverMetrics();
    const halfWidth = metrics.width / 2;
    const halfHeight = metrics.height / 2;
    const left = worldToScreenX(-halfWidth);
    const right = worldToScreenX(halfWidth);
    const top = worldToScreenY(metrics.offsetY + halfHeight);
    const bottom = worldToScreenY(metrics.offsetY - halfHeight);

    if (![left, right, top, bottom].every((value) => Number.isFinite(value))) {
        return null;
    }

    const normalizedLeft = Math.min(left, right);
    const normalizedRight = Math.max(left, right);
    const normalizedTop = Math.min(top, bottom);
    const normalizedBottom = Math.max(top, bottom);

    return {
        left: normalizedLeft,
        right: normalizedRight,
        top: normalizedTop,
        bottom: normalizedBottom,
        width: normalizedRight - normalizedLeft,
        height: normalizedBottom - normalizedTop,
        centerX: (normalizedLeft + normalizedRight) / 2,
        centerY: (normalizedTop + normalizedBottom) / 2,
    };
}

function fitControlsLayout() {
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 480;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 800;
    const t = clamp((viewportHeight - 360) / 140, 0, 1);
    const controlsWidthT = clamp((viewportWidth - 620) / 420, 0, 1);
    const browseHeightT = clamp((viewportHeight - 300) / 220, 0, 1);
    const browseWidthT = clamp((viewportWidth - 420) / 320, 0, 1);
    const browseT = (browseHeightT + browseWidthT) / 2;
    const volumeT = clamp((viewportHeight - 280) / 220, 0, 1);
    const dialogWidthT = clamp((viewportWidth - 320) / 520, 0, 1);
    const dialogHeightT = clamp((viewportHeight - 260) / 260, 0, 1);
    const controlsT = (t + controlsWidthT) / 2;
    const dialogT = Math.min(dialogWidthT, dialogHeightT);
    const mix = (min, max) => min + (max - min) * t;
    const mixControls = (min, max) => min + (max - min) * controlsT;
    const mixBrowse = (min, max) => min + (max - min) * browseT;
    const mixVolume = (min, max) => min + (max - min) * volumeT;
    const mixDialog = (min, max) => min + (max - min) * dialogT;
    const rootStyle = document.documentElement.style;
    const coverStyle = elements.container.style;

    elements.controls.style.setProperty("--controls-shell-width", `${Math.round(mixControls(320, 560))}px`);
    elements.controls.style.setProperty("--controls-gap", `${Math.round(mix(0, 2))}px`);
    elements.controls.style.setProperty("--controls-padding-top", `${Math.round(mix(0, 2))}px`);
    elements.controls.style.setProperty("--controls-padding-side", `${Math.round(mixControls(4, 12))}px`);
    elements.controls.style.setProperty("--controls-padding-bottom", `${Math.round(mix(0, 2))}px`);
    elements.controls.style.setProperty("--controls-main-gap", `${Math.round(mixControls(2, 10))}px`);
    elements.controls.style.setProperty("--transport-gap", `${Math.round(mixControls(1, 8))}px`);
    const ctrlBtnSize = Math.round(mixControls(22, 32));
    const ctrlBtnIconSize = Math.round(mixControls(12, 18));
    const ctrlPlaySize = Math.round(mixControls(26, 36));
    const ctrlPlayIconSize = Math.round(mixControls(16, 24));
    const transportClusterGap = Math.round(mixControls(1, 6));
    const transportClusterPadY = Math.round(mixControls(0, 2));
    const transportClusterPadX = Math.round(mixControls(3, 8));
    const transportClusterHeight = Math.max(
        Math.round(mixControls(18, 30)),
        ctrlPlaySize + transportClusterPadY * 2 + 2
    );
    elements.controls.style.setProperty("--ctrl-btn-size", `${ctrlBtnSize}px`);
    elements.controls.style.setProperty("--ctrl-btn-icon-size", `${ctrlBtnIconSize}px`);
    elements.controls.style.setProperty("--ctrl-play-size", `${ctrlPlaySize}px`);
    elements.controls.style.setProperty("--ctrl-play-icon-size", `${ctrlPlayIconSize}px`);
    elements.controls.style.setProperty("--browse-strip-shell-height", `${Math.round(mixControls(16, 24))}px`);
    elements.controls.style.setProperty("--browse-strip-track-height", `${Math.round(mixControls(10, 16))}px`);
    elements.controls.style.setProperty("--browse-strip-thumb-height", `${Math.round(mixControls(10, 16))}px`);
    elements.controls.style.setProperty("--browse-strip-thumb-width", `${Math.round(mixControls(16, 30))}px`);
    elements.controls.style.setProperty("--browse-strip-cap-width", `${Math.round(mixControls(18, 26))}px`);
    elements.controls.style.setProperty("--transport-cluster-height", `${transportClusterHeight}px`);
    elements.controls.style.setProperty("--transport-cluster-gap", `${transportClusterGap}px`);
    elements.controls.style.setProperty("--transport-cluster-pad-y", `${transportClusterPadY}px`);
    elements.controls.style.setProperty("--transport-cluster-pad-x", `${transportClusterPadX}px`);
    rootStyle.setProperty("--browse-bar-gap", `${Math.round(mixBrowse(1, 5))}px`);
    rootStyle.setProperty("--menu-popover-offset", `${Math.round(mix(8, 10))}px`);
    rootStyle.setProperty("--menu-popover-padding", `${Math.round(mix(6, 8))}px`);
    rootStyle.setProperty("--menu-popover-radius", `${Math.round(mix(4, 5))}px`);
    rootStyle.setProperty("--menu-popover-min-width", `${Math.round(mix(140, 184))}px`);
    rootStyle.setProperty("--menu-popover-max-width", `${Math.round(mix(184, 240))}px`);
    rootStyle.setProperty("--menu-popover-max-height", `${Math.round(mix(160, 250))}px`);
    rootStyle.setProperty("--menu-item-gap", `${Math.round(mix(0, 2))}px`);
    rootStyle.setProperty("--menu-item-pad-y", `${Math.round(mix(5, 10))}px`);
    rootStyle.setProperty("--menu-item-pad-x", `${Math.round(mix(7, 12))}px`);
    rootStyle.setProperty("--menu-item-label-size", `${mix(9.5, 13).toFixed(1)}px`);
    rootStyle.setProperty("--menu-item-meta-size", `${mix(8, 11).toFixed(1)}px`);
    rootStyle.setProperty("--menu-section-gap", `${Math.round(mix(4, 8))}px`);
    rootStyle.setProperty("--menu-sublist-margin-top", `${Math.round(mix(3, 6))}px`);
    rootStyle.setProperty("--menu-sublist-padding-left", `${Math.round(mix(4, 8))}px`);
    rootStyle.setProperty("--menu-sublist-gap", `${Math.round(mix(2, 4))}px`);
    rootStyle.setProperty("--menu-sublist-item-padding-left", `${Math.round(mix(8, 14))}px`);
    rootStyle.setProperty("--settings-step-min-width", `${Math.round(mixBrowse(28, 38))}px`);
    rootStyle.setProperty("--settings-step-font-size", `${mixBrowse(8.5, 13).toFixed(1)}px`);
    rootStyle.setProperty("--settings-step-pad-y", `${Math.round(mixBrowse(4, 8))}px`);
    rootStyle.setProperty("--settings-step-pad-x", `${Math.round(mixBrowse(6, 11))}px`);
    rootStyle.setProperty("--context-menu-offset", `${Math.round(mix(4, 6))}px`);
    rootStyle.setProperty("--context-menu-min-width", `${Math.round(mix(136, 160))}px`);
    rootStyle.setProperty("--context-menu-padding", `${Math.round(mix(6, 8))}px`);
    rootStyle.setProperty("--context-menu-item-radius", `${Math.round(mix(7, 10))}px`);
    rootStyle.setProperty("--volume-popover-width", `${Math.round(mixVolume(28, 56))}px`);
    rootStyle.setProperty("--volume-popover-height", `${Math.round(mixVolume(96, 176))}px`);
    rootStyle.setProperty("--volume-popover-pad-y", `${Math.round(mixVolume(2, 14))}px`);
    rootStyle.setProperty("--volume-popover-pad-x", `${Math.round(mixVolume(0, 10))}px`);
    rootStyle.setProperty("--volume-popover-radius", `${Math.round(mixVolume(0, 14))}px`);
    rootStyle.setProperty("--volume-slider-shell-length", `${Math.round(mixVolume(76, 132))}px`);
    rootStyle.setProperty("--volume-slider-shell-cross", `${Math.round(mixVolume(12, 24))}px`);
    rootStyle.setProperty("--volume-slider-track-height", `${Math.round(mixVolume(2, 4))}px`);
    rootStyle.setProperty("--volume-slider-thumb-size", `${Math.round(mixVolume(10, 18))}px`);
    rootStyle.setProperty("--status-top", `${Math.round(mix(8, 10))}px`);
    rootStyle.setProperty("--status-pad-y", `${Math.round(mix(4, 5))}px`);
    rootStyle.setProperty("--status-pad-x", `${Math.round(mix(12, 16))}px`);
    rootStyle.setProperty("--status-font-size", `${mix(10.5, 12).toFixed(1)}px`);
    rootStyle.setProperty("--status-radius", `${Math.round(mix(5, 6))}px`);
    rootStyle.setProperty("--connect-modal-pad", `${Math.round(mixDialog(8, 20))}px`);
    rootStyle.setProperty("--connect-card-max-width", `${Math.round(mixDialog(280, 440))}px`);
    rootStyle.setProperty("--connect-header-gap", `${Math.round(mixDialog(6, 12))}px`);
    rootStyle.setProperty("--connect-header-pad-top", `${Math.round(mixDialog(10, 14))}px`);
    rootStyle.setProperty("--connect-header-pad-side", `${Math.round(mixDialog(10, 14))}px`);
    rootStyle.setProperty("--connect-header-pad-bottom", `${Math.round(mixDialog(8, 10))}px`);
    rootStyle.setProperty("--connect-title-size", `${mixDialog(12.5, 16).toFixed(1)}px`);
    rootStyle.setProperty("--connect-subtitle-size", `${mixDialog(9.5, 12).toFixed(1)}px`);
    rootStyle.setProperty("--connect-content-pad", `${Math.round(mixDialog(10, 14))}px`);
    rootStyle.setProperty("--connect-content-gap", `${Math.round(mixDialog(7, 10))}px`);
    rootStyle.setProperty("--connect-label-size", `${mixDialog(10, 12).toFixed(1)}px`);
    rootStyle.setProperty("--connect-input-font-size", `${mixDialog(11.5, 14).toFixed(1)}px`);
    rootStyle.setProperty("--connect-input-pad-y", `${Math.round(mixDialog(7, 10))}px`);
    rootStyle.setProperty("--connect-input-pad-x", `${Math.round(mixDialog(9, 12))}px`);
    rootStyle.setProperty("--connect-helper-size", `${mixDialog(9.5, 12).toFixed(1)}px`);
    rootStyle.setProperty("--connect-actions-gap", `${Math.round(mixDialog(5, 8))}px`);
    rootStyle.setProperty("--connect-btn-font-size", `${mixDialog(10.5, 13).toFixed(1)}px`);
    rootStyle.setProperty("--connect-btn-pad-y", `${Math.round(mixDialog(6, 8))}px`);
    rootStyle.setProperty("--connect-btn-pad-x", `${Math.round(mixDialog(8, 12))}px`);
    rootStyle.setProperty("--connect-btn-min-width", `${Math.round(mixDialog(64, 84))}px`);
    elements.controls.style.setProperty("--browse-btn-min-height", `${Math.round(mixBrowse(18, 34))}px`);
    elements.controls.style.setProperty("--browse-btn-radius", "4px");
    elements.controls.style.setProperty("--browse-btn-padding-y", `${Math.round(mixBrowse(0, 3))}px`);
    elements.controls.style.setProperty("--browse-btn-padding-x", `${Math.round(mixBrowse(1, 4))}px`);
    elements.controls.style.setProperty("--browse-btn-gap", `${Math.round(mixBrowse(0, 1))}px`);
    elements.controls.style.setProperty("--browse-bar-gap", `${Math.round(mixBrowse(1, 3))}px`);
    elements.controls.style.setProperty("--browse-btn-font-size", `${mixBrowse(5.8, 8.8).toFixed(1)}px`);
    elements.controls.style.setProperty("--browse-btn-icon-size", `${Math.round(mixBrowse(8, 16))}px`);
}

function fitPlaybackStripLayout(coverWidthPx, coverHeightPx) {
    const safeCoverWidth = Math.max(140, coverWidthPx || 0);
    const safeCoverHeight = Math.max(140, coverHeightPx || 0);
    const scaleT = clamp((Math.min(safeCoverWidth, safeCoverHeight) - 150) / 170, 0, 1);
    const mix = (min, max) => min + (max - min) * scaleT;
    const coverStyle = elements.container.style;

    coverStyle.setProperty("--playback-strip-gap", `${Math.round(mix(4, 10))}px`);
    coverStyle.setProperty("--seek-time-min-width", `${Math.round(Math.min(safeCoverWidth * 0.24, mix(44, 84)))}px`);
    coverStyle.setProperty("--seek-time-font-size", `${mix(9, 13).toFixed(1)}px`);
    coverStyle.setProperty("--seek-track-height", `${Math.round(mix(3, 5))}px`);
    coverStyle.setProperty("--seek-hit-height", `${Math.round(mix(26, 34))}px`);
    coverStyle.setProperty("--seek-handle-size", `${Math.round(mix(10, 14))}px`);
    coverStyle.setProperty("--top-volume-button-size", `${Math.round(mix(18, 24))}px`);
    coverStyle.setProperty("--top-volume-icon-size", `${Math.round(mix(11, 16))}px`);
    coverStyle.setProperty("--volume-popover-pad-y", `${Math.round(mix(6, 10))}px`);
    coverStyle.setProperty("--volume-popover-pad-x", `${Math.round(mix(6, 8))}px`);
    coverStyle.setProperty("--volume-popover-radius", `${Math.round(mix(8, 10))}px`);
    coverStyle.setProperty("--volume-slider-shell-length", `${Math.round(mix(72, 112))}px`);
    coverStyle.setProperty("--volume-slider-shell-cross", `${Math.round(mix(18, 32))}px`);
    coverStyle.setProperty("--volume-slider-track-height", `${Math.round(mix(3, 5))}px`);
    coverStyle.setProperty("--volume-slider-thumb-size", `${Math.round(mix(10, 12))}px`);
}

function fitDrawerTypography(drawerWidthPx, drawerHeightPx) {
    const safeWidth = Math.max(120, drawerWidthPx || 0);
    const safeHeight = Math.max(120, drawerHeightPx || 0);
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 480;
    const coverT = clamp((Math.min(safeWidth, safeHeight) - 120) / 240, 0, 1);
    const viewportT = clamp((viewportHeight - 320) / 200, 0, 1);
    const t = Math.min(coverT, viewportT);
    const mix = (min, max) => min + (max - min) * t;

    elements.container.style.setProperty("--drawer-header-min-height", `${Math.round(mix(28, 42))}px`);
    elements.container.style.setProperty("--drawer-header-pad-y", `${Math.round(mix(3, 8))}px`);
    elements.container.style.setProperty("--drawer-header-pad-x", `${Math.round(mix(4, 12))}px`);
    elements.container.style.setProperty("--drawer-header-gap", `${Math.round(mix(6, 12))}px`);
    elements.container.style.setProperty("--drawer-header-actions-gap", `${Math.round(mix(5, 10))}px`);
    elements.container.style.setProperty("--drawer-title-size", `${mix(10.5, 15).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-count-size", `${mix(8, 11).toFixed(1)}px`);
    const closeSize = Math.round(mix(20, 30));
    const cellPadX = Math.round(mix(3, 8));
    const actionColWidth = (closeSize + 2) * 2 + 4 + cellPadX * 2 + 4;
    elements.container.style.setProperty("--drawer-close-size", `${closeSize}px`);
    elements.container.style.setProperty("--drawer-close-radius", `${Math.round(mix(3, 4))}px`);
    elements.container.style.setProperty("--drawer-close-icon-size", `${Math.round(mix(13, 20))}px`);
    elements.container.style.setProperty("--drawer-table-head-size", `${mix(8, 11).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-cell-pad-y", `${Math.round(mix(3, 9))}px`);
    elements.container.style.setProperty("--drawer-cell-pad-x", `${cellPadX}px`);
    elements.container.style.setProperty("--drawer-col-nr-width", `${Math.round(mix(16, 30))}px`);
    elements.container.style.setProperty("--drawer-col-duration-width", `${Math.round(mix(40, 58))}px`);
    elements.container.style.setProperty("--drawer-col-actions-width", `${actionColWidth}px`);
    elements.container.style.setProperty("--drawer-title-min-width", `${Math.round(mix(72, 156))}px`);
    elements.container.style.setProperty("--drawer-meta-size", `${mix(9.5, 13).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-row-title-size", `${mix(9.5, 14).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-row-subtitle-size", `${mix(8.5, 12).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-row-subtitle-gap", `${Math.round(mix(1, 2))}px`);
    elements.container.style.setProperty("--drawer-menu-font-size", `${mix(9.5, 14).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-menu-pad-y", `${Math.round(mix(5, 10))}px`);
    elements.container.style.setProperty("--drawer-menu-pad-x", `${Math.round(mix(6, 12))}px`);
    elements.container.style.setProperty("--drawer-empty-pad-y", `${Math.round(mix(14, 24))}px`);
    elements.container.style.setProperty("--drawer-empty-pad-x", `${Math.round(mix(8, 12))}px`);
    elements.container.style.setProperty("--drawer-info-label-size", `${mix(10, 12).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-info-value-size", `${mix(12, 14).toFixed(1)}px`);
    elements.container.style.setProperty("--drawer-info-grid-label-min", `${Math.round(mix(58, 74))}px`);
    elements.container.style.setProperty("--drawer-info-grid-gap-y", `${Math.round(mix(8, 10))}px`);
    elements.container.style.setProperty("--drawer-info-grid-gap-x", `${Math.round(mix(10, 14))}px`);
}

function applyAlbumInfoLayoutPreference() {
    return;
}

function isStandalonePortraitPhoneLayout() {
    const standalone =
        window.navigator?.standalone === true ||
        window.matchMedia?.("(display-mode: standalone)")?.matches;
    const portraitPhone = window.matchMedia?.("(max-width: 767px) and (orientation: portrait)")?.matches;
    return Boolean(standalone && portraitPhone);
}

function getStandalonePlaybackMinTop() {
    if (!isStandalonePortraitPhoneLayout()) {
        return 6;
    }
    const rawTop = getComputedStyle(document.documentElement)
        .getPropertyValue("--top-playback-top")
        .trim();
    const firstLength = Number.parseFloat(rawTop.match(/-?\d+(\.\d+)?/)?.[0] || "");
    return Number.isFinite(firstLength) ? Math.max(48, firstLength) : 62;
}

function positionInfoPanel() {
    fitControlsLayout();
    applyAlbumInfoLayoutPreference();

    const containerRect = elements.container.getBoundingClientRect();
    const containerWidth = elements.container.clientWidth || window.innerWidth || 0;
    const containerHeight = elements.container.clientHeight || window.innerHeight || 0;
    const isPortraitMobile = Boolean(containerWidth <= 767 && containerHeight > containerWidth);
    const fullscreenActive = Boolean(getFullscreenElement()) || state.playerFullscreen;
    const controlsTop = getControlsSurfaceTop();
    const controlsTopLocal = controlsTop - containerRect.top;
    const fullscreenBottomMargin = fullscreenActive ? Math.max(10, Math.round(containerHeight * 0.025)) : 2;
    const bottomFloorLocal = fullscreenActive
        ? Math.max(120, containerHeight - fullscreenBottomMargin)
        : controlsTopLocal;
    const infoPanelGap = 6;
    const infoBottomMargin = fullscreenActive ? fullscreenBottomMargin : 2;
    const effectiveCaptionSizes = getEffectiveCaptionFontSizes(containerWidth, containerHeight);
    const captionScale = fullscreenActive && containerHeight >= 600 ? 1.06 : 1;
    const fullscreenAuto = fullscreenActive && captionFontMode === "auto";
    const minimumSizes = fullscreenAuto ? windowedAutoCaptionSizes : null;
    const captionSize = (line) => clamp(Math.max(
        Math.round(effectiveCaptionSizes[line] * captionScale), minimumSizes?.[line] ?? 0
    ), 10, 80);
    const captionSizes = { title: captionSize("title"), artist: captionSize("artist"), album: captionSize("album") };
    const captionBudget = Math.max(35, Math.floor(bottomFloorLocal * 0.34));
    const rawGap = clamp(Math.round(captionSizes.title * 0.06), 1, 5);
    const rawCaptionHeight =
        Math.ceil(captionSizes.title * 1.15) +
        Math.ceil(captionSizes.artist * 1.15) +
        Math.ceil(captionSizes.album * 1.15) +
        rawGap * 2;
    const targetCaptionHeight = fullscreenAuto ? rawCaptionHeight : Math.min(rawCaptionHeight, captionBudget);
    // The renderer measures the full fullscreen viewport, including the space below the caption floor.
    const fullscreenInset = fullscreenActive ? containerHeight - bottomFloorLocal + 2 : 0;

    // Match PiTunes-Native: shrinking the caption font increases the vertical cover
    // height (keeping the top seek strip pinned near the top), and growing the font
    // scales the cover down cleanly to make room for the 3-line caption band — in
    // BOTH windowed and fullscreen modes so album info never clips off the bottom.
    setCaptionReserveHeight(targetCaptionHeight + infoPanelGap + infoBottomMargin + fullscreenInset);

    const coverMetrics = getCenterCoverMetrics();
    if (Math.abs(coverMetrics.offsetY - coverMetrics.defaultOffsetY) > 0.01) {
        setNaviGlassPlayerOffsetY(coverMetrics.defaultOffsetY);
    }

    let projectedBounds = getProjectedCenterCoverBounds();
    let measuredBounds = getActiveCoverBounds();
    let coverBounds = projectedBounds || measuredBounds;

    if (!coverBounds) {
        elements.playbackStrip.style.removeProperty("left");
        elements.playbackStrip.style.removeProperty("top");
        elements.playbackStrip.style.removeProperty("width");
        elements.playbackStrip.style.removeProperty("max-width");
        elements.searchPanel.style.removeProperty("left");
        elements.searchPanel.style.removeProperty("width");
        elements.searchPanel.style.removeProperty("max-width");
        activeCoverHitBox = null;
        elements.songsDrawer.style.width = "0px";
        elements.songsDrawer.style.height = "0px";
        elements.songsDrawerBackdrop.style.width = "0px";
        elements.songsDrawerBackdrop.style.height = "0px";
        elements.songInfoModal.style.width = "0px";
        elements.songInfoModal.style.height = "0px";
        return;
    }

    let coverWidthPx = 0;
    let coverHeightPx = 0;

    const getPlaybackGapPx = (heightPx) => (
        isPortraitMobile
            ? clamp(Math.round(heightPx * 0.035), 10, 18)
            : clamp(Math.round(heightPx * 0.015), 2, 6)
    );

    const getDesiredTopMarginPx = (heightPx) => Math.max(
        getStandalonePlaybackMinTop(),
        isPortraitMobile ? 16 : clamp(Math.round(heightPx * 0.015), 4, 10)
    );

    const syncCoverChrome = () => {
        coverWidthPx = Math.min(
            elements.container.clientWidth * 0.9,
            Math.max(0, Math.round(coverBounds.width))
        );
        coverHeightPx = Math.max(0, Math.round(coverBounds.height));
        fitPlaybackStripLayout(coverWidthPx, coverHeightPx);

        const playbackWidthPx = coverWidthPx;
        elements.playbackStrip.style.left = `${Math.round(coverBounds.centerX)}px`;
        elements.playbackStrip.style.width = `${playbackWidthPx}px`;
        elements.playbackStrip.style.maxWidth = `${playbackWidthPx}px`;
        elements.searchPanel.style.left = `${Math.round(coverBounds.centerX)}px`;
        elements.searchPanel.style.width = `${coverWidthPx}px`;
        elements.searchPanel.style.maxWidth = `${coverWidthPx}px`;

        const playbackGap = getPlaybackGapPx(coverHeightPx);
        const playbackHeightPx = Math.max(
            0,
            Math.round(elements.playbackStrip.getBoundingClientRect().height || elements.playbackStrip.offsetHeight || 0)
        );
        let playbackTop = Math.max(
            getDesiredTopMarginPx(coverHeightPx),
            Math.round(coverBounds.top - playbackHeightPx - playbackGap)
        );
        // Never allow the top playback strip to overlap the center album cover
        const maxNonOverlappingTop = Math.round(coverBounds.top - playbackHeightPx - Math.min(playbackGap, 6));
        if (playbackTop > maxNonOverlappingTop) {
            playbackTop = Math.max(4, maxNonOverlappingTop);
        }
        elements.playbackStrip.style.top = `${playbackTop}px`;
        elements.infoPanel.style.bottom = "auto";
        elements.infoPanel.style.width = `${coverWidthPx}px`;
        elements.infoPanel.style.maxWidth = `${coverWidthPx}px`;
        return playbackTop;
    };

    let playbackTop = syncCoverChrome();

    const showAlbum = !elements.trackAlbum.hidden;

    {
        const desiredTopMargin = getDesiredTopMarginPx(coverHeightPx);
        const playbackGap = getPlaybackGapPx(coverHeightPx);
        const playbackHeightPx = Math.max(
            0,
            Math.round(elements.playbackStrip.getBoundingClientRect().height || elements.playbackStrip.offsetHeight || 0)
        );
        const minCoverTop = desiredTopMargin + playbackHeightPx + playbackGap;
        const maxCoverBottom = bottomFloorLocal - infoBottomMargin - targetCaptionHeight - infoPanelGap;

        for (let pass = 0; pass < 3; pass += 1) {
            const freeVertical = (maxCoverBottom - coverHeightPx) - minCoverTop;
            // On desktop/landscape, keep the top seek strip pinned near the top so
            // reducing font size grows cover height instead of adding dead top space.
            // On portrait mobile (width-capped cover), center the cover nicely below the strip.
            const extraTopOffset = isPortraitMobile && freeVertical > 0
                ? Math.round(freeVertical * 0.42)
                : 0;
            const targetCoverTop = minCoverTop + extraTopOffset;
            const targetCoverBottom = targetCoverTop + coverHeightPx;
            const deltaPx = coverBounds.bottom - targetCoverBottom;
            if (Math.abs(deltaPx) <= 1.5) break;
            const curOffset = getCenterCoverMetrics().offsetY;
            const probe = 0.1;
            const y1 = worldToScreenY(curOffset);
            const y2 = worldToScreenY(curOffset + probe);
            if (y1 == null || y2 == null || Math.abs(y1 - y2) < 0.01) break;
            // world +Y moves screen Y upward (smaller screenY)
            const pxPerUnit = (y1 - y2) / probe;
            if (Math.abs(pxPerUnit) < 0.01) break;
            const worldShift = deltaPx / pxPerUnit;
            if (!setNaviGlassPlayerOffsetY(curOffset + worldShift)) break;
            projectedBounds = getProjectedCenterCoverBounds();
            measuredBounds = getActiveCoverBounds();
            coverBounds = projectedBounds || measuredBounds || coverBounds;
            playbackTop = syncCoverChrome();
        }
    }

    const actionSizePx = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--info-action-size")
    ) || 34;
    const rightMarginOutsideCover = (containerWidth - coverWidthPx) / 2;
    const shouldInsetActions = rightMarginOutsideCover < actionSizePx + 12;
    elements.infoPanel.classList.toggle("actions-inset", shouldInsetActions);

    const minInfoTop = Math.round(coverBounds.bottom + infoPanelGap);
    const availableInfoHeight = Math.max(
        24,
        Math.floor(bottomFloorLocal - minInfoTop - infoBottomMargin)
    );

    if (!fullscreenActive && !showAlbum && availableInfoHeight < 10) {
        elements.infoPanel.style.display = "none";
    } else {
        elements.infoPanel.style.display = "";
        const infoLayout = fitInfoPanelTypography(coverWidthPx, availableInfoHeight, captionSizes);
        if (!fullscreenActive && captionFontMode === "auto") {
            windowedAutoCaptionSizes = {
                title: infoLayout.titleSize,
                artist: infoLayout.artistSize,
                album: infoLayout.albumSize,
            };
        }
        // Reserve full 3-line height for positioning so line 1 & line 2 stay rock-steady when line 3 appears
        const renderedInfoHeight = Math.max(
            infoLayout.height,
            Math.ceil(elements.infoPanel.getBoundingClientRect().height || 0)
        );
        const isPortraitTouchLayout = Boolean(
            window.matchMedia?.("(hover: none) and (pointer: coarse) and (max-width: 767px) and (orientation: portrait)")?.matches
        );
        const isTabletPortraitTouchLayout = Boolean(
            window.matchMedia?.("(min-width: 700px) and (max-width: 1180px) and (orientation: portrait)")?.matches
        );
        const isLandscapeTouchLayout = Boolean(
            window.matchMedia?.("(hover: none) and (pointer: coarse) and (max-width: 960px) and (orientation: landscape)")?.matches
        );
        const maxInfoTop = Math.max(
            0,
            Math.floor(bottomFloorLocal - infoBottomMargin - renderedInfoHeight)
        );
        let infoTop;
        if (fullscreenActive) {
            const nearCoverGap = clamp(Math.round(coverHeightPx * 0.015), 2, 10);
            infoTop = Math.min(minInfoTop + nearCoverGap, maxInfoTop);
        } else if (isPortraitTouchLayout || isTabletPortraitTouchLayout || isLandscapeTouchLayout) {
            infoTop = Math.min(maxInfoTop, minInfoTop);
        } else {
            const centeredOffset = Math.max(0, Math.min(12, Math.floor((maxInfoTop - minInfoTop) * 0.6)));
            infoTop = Math.min(maxInfoTop, minInfoTop + centeredOffset);
        }
        elements.infoPanel.style.top = `${Math.max(0, infoTop)}px`;
    }

    activeCoverHitBox = {
        left: Math.round(coverBounds.left),
        right: Math.round(coverBounds.right),
        top: Math.round(coverBounds.top),
        bottom: Math.round(coverBounds.bottom),
    };

    const rawDrawerLeft = Math.round(activeCoverHitBox.left);
    const rawDrawerTop = Math.round(activeCoverHitBox.top);
    const rawDrawerWidth = Math.max(0, Math.round(activeCoverHitBox.right - activeCoverHitBox.left));
    const rawDrawerHeight = Math.max(0, Math.round(activeCoverHitBox.bottom - activeCoverHitBox.top));
    const expandLandscapeDrawer = containerHeight <= 520 && containerWidth > containerHeight && rawDrawerWidth < 400;
    elements.songsDrawer.classList.toggle("is-landscape-expanded", expandLandscapeDrawer);
    const drawerWidth = expandLandscapeDrawer
        ? Math.min(Math.max(rawDrawerWidth, Math.round(containerWidth * 0.66)), Math.max(rawDrawerWidth, 480), containerWidth - 24)
        : rawDrawerWidth;
    const drawerHeight = expandLandscapeDrawer
        ? Math.min(Math.max(rawDrawerHeight, Math.round(containerHeight * 0.78)), containerHeight - 24)
        : rawDrawerHeight;
    const drawerLeft = expandLandscapeDrawer
        ? Math.round((containerWidth - drawerWidth) / 2)
        : rawDrawerLeft;
    const drawerTop = expandLandscapeDrawer
        ? Math.round((containerHeight - drawerHeight) / 2)
        : rawDrawerTop;
    fitDrawerTypography(drawerWidth, drawerHeight);

    elements.songsDrawer.style.left = `${drawerLeft}px`;
    elements.songsDrawer.style.top = `${drawerTop}px`;
    elements.songsDrawer.style.width = `${drawerWidth}px`;
    elements.songsDrawer.style.height = `${drawerHeight}px`;
    elements.songsDrawer.style.maxWidth = `${drawerWidth}px`;
    elements.songsDrawer.style.maxHeight = `${drawerHeight}px`;

    elements.songsDrawerBackdrop.style.left = `${drawerLeft}px`;
    elements.songsDrawerBackdrop.style.top = `${drawerTop}px`;
    elements.songsDrawerBackdrop.style.width = `${drawerWidth}px`;
    elements.songsDrawerBackdrop.style.height = `${drawerHeight}px`;

    elements.songInfoModal.style.left = `${drawerLeft}px`;
    elements.songInfoModal.style.top = `${drawerTop}px`;
    elements.songInfoModal.style.width = `${drawerWidth}px`;
    elements.songInfoModal.style.height = `${drawerHeight}px`;
    elements.songInfoCard.style.width = `${drawerWidth}px`;
    elements.songInfoCard.style.height = `${drawerHeight}px`;
}

function getCurrentDrawerTrackIndex(items = state.drawerContext.items || []) {
    if (!state.currentTrack) return -1;
    return items.findIndex(({ track }) => Boolean(
        (track?.id && track.id === state.currentTrack.id) ||
        (track?.file && track.file === state.currentTrack.file)
    ));
}

function ensureDrawerSelectionIndex(items = state.drawerContext.items || []) {
    if (!items.length) {
        state.drawerSelectionIndex = null;
        return -1;
    }
    if (
        Number.isInteger(state.drawerSelectionIndex) &&
        state.drawerSelectionIndex >= 0 &&
        state.drawerSelectionIndex < items.length
    ) {
        return state.drawerSelectionIndex;
    }
    const currentIndex = getCurrentDrawerTrackIndex(items);
    state.drawerSelectionIndex = currentIndex >= 0 ? currentIndex : 0;
    return state.drawerSelectionIndex;
}

function scrollDrawerSelectionIntoView() {
    if (!Number.isInteger(state.drawerSelectionIndex)) return;
    const row = elements.songsTableBody.querySelector(
        `tr[data-song-index="${state.drawerSelectionIndex}"]`
    );
    row?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function setDrawerSelectionIndex(index, { scroll = true } = {}) {
    const itemCount = state.drawerContext.items?.length || 0;
    if (!itemCount) {
        state.drawerSelectionIndex = null;
        return;
    }
    state.drawerSelectionIndex = clamp(Number(index) || 0, 0, itemCount - 1);
    state.activeSongMenuIndex = null;
    state.activeSongMenuMode = "actions";
    renderSongsDrawer();
    if (scroll) window.requestAnimationFrame(scrollDrawerSelectionIntoView);
}

function moveDrawerSelection(delta) {
    const nextIndex = stepDrawerSelectionIndex(
        state.drawerSelectionIndex,
        delta,
        state.drawerContext.items?.length || 0
    );
    if (nextIndex >= 0) setDrawerSelectionIndex(nextIndex);
}

function updateSongsDrawerPlaybackState() {
    const context = state.drawerContext;
    if (!context.items?.length || context.loading) return;
    const oldRows = elements.songsTableBody.querySelectorAll("tr.is-current, tr.is-keyboard-selected");
    const currentIndexes = new Set();
    context.items.forEach(({ track }, index) => {
        if (track?.id && track.id === state.currentTrack?.id) currentIndexes.add(index);
    });
    const selectionIndex = state.drawerOpen ? ensureDrawerSelectionIndex(context.items) : -1;
    const currentRows = [...currentIndexes].map((index) =>
        elements.songsTableBody.querySelector(`tr[data-song-index="${index}"]`)
    );
    const selectionRow = elements.songsTableBody.querySelector(`tr[data-song-index="${selectionIndex}"]`);
    const rows = new Set([...oldRows, ...currentRows, selectionRow].filter(Boolean));
    for (const row of rows) {
        const rowIndex = Number(row.dataset.songIndex);
        const isCurrent = currentIndexes.has(rowIndex);
        const isSelected = rowIndex === selectionIndex;
        row.classList.toggle("is-current", isCurrent);
        row.classList.toggle("is-keyboard-selected", isSelected);
        row.setAttribute("aria-selected", String(isSelected));
        if (isCurrent) row.setAttribute("aria-current", "true");
        else row.removeAttribute("aria-current");
        const numberCell = row.querySelector(".song-row-nr");
        if (isCurrent) {
            const label = playbackState.playing ? "Now playing" : "Current track";
            let marker = numberCell.querySelector(".song-current-marker");
            if (!marker) {
                numberCell.innerHTML = '<span class="song-current-marker"><span></span><span></span><span></span></span>';
                marker = numberCell.firstElementChild;
            }
            marker.classList.toggle("is-playing", playbackState.playing);
            marker.classList.toggle("is-paused", !playbackState.playing);
            marker.setAttribute("aria-label", label);
            marker.title = label;
        } else {
            numberCell.textContent = String(resolveDrawerDisplayNumber({
                trackNo: context.items[rowIndex]?.track?.trackNo,
                rowIndex,
                forceRowOrder: Boolean(context.playlistId),
            }));
        }
    }
}

function renderSongsDrawer() {
    const context = state.drawerContext;
    const items = context.items || [];
    const menu = elements.songDrawerContextMenu;
    menu.classList.add("hidden");
    menu.innerHTML = "";
    elements.songsDrawerEyebrow.textContent = context.loading ? "Loading..." : "Tracks";
    const drawerTitle = albumTitleWithYear(context.title, context.albumYear);
    const drawerYear = drawerTitle.match(/\((?:19|20)\d{2}\)$/)?.[0] || "";
    const drawerName = drawerYear ? drawerTitle.slice(0, -drawerYear.length).trimEnd() : drawerTitle;
    elements.songsDrawerTitle.innerHTML = `<span class="songs-drawer-title-name">${escapeHtml(drawerName)}</span>`
        + (drawerYear ? `<span class="songs-drawer-title-year">${escapeHtml(drawerYear)}</span>` : "");
    elements.songsDrawerTitle.title = drawerTitle;
    elements.songsDrawerTitle.setAttribute("aria-label", drawerTitle);
    elements.songsDrawerSubtitle.textContent = context.subtitle || "\u00A0";
    elements.songsDrawerCount.textContent = context.loading ? "..." : formatCount(items.length, "song");
    const hasAlbumContext = Boolean(context.albumId);
    const albumFavouritePending = hasAlbumContext && pendingFavouriteMutations.has(`album:${context.albumId}`);
    elements.btnDrawerFavourite.classList.toggle("hidden", !hasAlbumContext);
    elements.btnDrawerFavourite.classList.toggle("is-active", hasAlbumContext && Boolean(context.albumStarred));
    elements.btnDrawerFavourite.disabled = albumFavouritePending;
    elements.btnDrawerFavourite.setAttribute(
        "aria-label",
        hasAlbumContext && context.albumStarred ? "Remove album favourite" : "Favourite album"
    );
    elements.btnDrawerFavourite.setAttribute(
        "title",
        hasAlbumContext && context.albumStarred ? "Remove album favourite" : "Favourite album"
    );
    elements.drawerFavouriteIconPath.setAttribute(
        "d",
        hasAlbumContext && context.albumStarred ? HEART_ICON_FILLED_PATH : HEART_ICON_OUTLINE_PATH
    );

    if (state.infoTrackIndex != null && !items[state.infoTrackIndex]) {
        hideSongInfo();
    }
    if (state.activeSongMenuIndex != null && !items[state.activeSongMenuIndex]) {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
    }

    if (context.loading) {
        state.drawerSelectionIndex = null;
        elements.songsTableBody.innerHTML = `
            <tr class="songs-empty-row">
                <td colspan="4">Loading songs…</td>
            </tr>
        `;
        return;
    }

    if (!items.length) {
        state.drawerSelectionIndex = null;
        elements.songsTableBody.innerHTML = `
            <tr class="songs-empty-row">
                <td colspan="4">${escapeHtml(context.error || "No songs available for this view yet.")}</td>
            </tr>
        `;
        return;
    }

    if (state.drawerOpen) {
        ensureDrawerSelectionIndex(items);
    } else {
        state.drawerSelectionIndex = null;
    }

    elements.songsTableBody.innerHTML = items
        .map(({ track, index }, rowIndex) => {
            const title = track?.title || "Unknown Title";
            const rowAlbumMatchesHeader = normalizeIdentityText(track?.album) &&
                normalizeIdentityText(track?.album) === normalizeIdentityText(context.title);
            const subtitle = escapeHtml(track?.kind === "radio"
                ? formatRadioStreamDetails(track) || "Live radio"
                : [track?.artist, rowAlbumMatchesHeader || !track?.album ? "" : albumTitleWithYear(track.album, track.year)]
                    .filter(Boolean).join("  ·  "));
            const isCurrent = track?.id && state.currentTrack?.id === track.id;
            const isSelected = state.drawerSelectionIndex === rowIndex;
            const menuOpen = state.activeSongMenuIndex === rowIndex;
            const displayNr = resolveDrawerDisplayNumber({
                trackNo: track?.trackNo,
                rowIndex,
                forceRowOrder: Boolean(context.playlistId),
            });
            const currentStatusLabel = playbackState.playing ? "Now playing" : "Current track";
            const rowNumberHtml = isCurrent
                ? `
                    <span class="song-current-marker ${playbackState.playing ? "is-playing" : "is-paused"}"
                          aria-label="${currentStatusLabel}"
                          title="${currentStatusLabel}">
                        <span></span>
                        <span></span>
                        <span></span>
                    </span>
                `
                : escapeHtml(String(displayNr));
            return `
                <tr class="${[isCurrent ? "is-current" : "", isSelected ? "is-keyboard-selected" : ""].filter(Boolean).join(" ")}" data-song-index="${rowIndex}" aria-selected="${isSelected}" ${isCurrent ? 'aria-current="true"' : ""}>
                    <td class="song-row-nr">${rowNumberHtml}</td>
                    <td class="song-row-title-cell">
                        <button class="song-row-title-wrap" data-action="play-song" data-index="${rowIndex}">
                            <span class="song-row-title">${escapeHtml(title)}</span>
                            <span class="song-row-subtitle">${subtitle || "&nbsp;"}</span>
                        </button>
                    </td>
                    <td class="song-row-duration">${track?.duration ? formatClock(track.duration) : "--:--"}</td>
                    <td class="song-row-actions">
                        <div class="song-row-actions-inner">
                            <button class="song-fav-btn ${track?.starred ? "is-active" : ""}" data-action="toggle-favourite" data-index="${rowIndex}" aria-label="${track?.starred ? "Remove song favourite" : "Favourite song"}" aria-pressed="${track?.starred ? "true" : "false"}" title="${track?.starred ? "Remove song favourite" : "Favourite song"}">
                                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                                    <path fill="currentColor" d="${track?.starred ? HEART_ICON_FILLED_PATH : HEART_ICON_OUTLINE_PATH}"/>
                                </svg>
                            </button>
                            <button class="song-menu-btn" data-action="toggle-song-menu" data-index="${rowIndex}" aria-label="Song actions" aria-controls="song-drawer-context-menu" aria-expanded="${menuOpen}">
                                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                                    <path fill="currentColor" d="M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>
                                </svg>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        })
        .join("");

    const activeItem = items[state.activeSongMenuIndex];
    if (state.drawerOpen && activeItem) {
        menu.classList.toggle("is-playlist-picker", state.activeSongMenuMode === "playlist-picker");
        menu.innerHTML = renderSharedActionMenuContent({ type: "song", track: activeItem.track }, {
            mode: state.activeSongMenuMode,
            actionAttr: "data-action",
            backAction: "back-song-menu",
            rowIndex: state.activeSongMenuIndex,
            canRemoveFromContext: Boolean(context.playlistId),
        });
        menu.style.visibility = "hidden";
        menu.classList.remove("hidden");
        scheduleActiveSongMenuPosition();
    }
}

function scheduleActiveSongMenuPosition() {
    if (songMenuPositionFrameId) {
        window.cancelAnimationFrame(songMenuPositionFrameId);
    }
    songMenuPositionFrameId = window.requestAnimationFrame(() => {
        songMenuPositionFrameId = 0;
        positionActiveSongMenu();
    });
}

function positionActiveSongMenu() {
    const menu = elements.songDrawerContextMenu;
    if (menu.classList.contains("hidden")) {
        return;
    }
    const anchor = elements.songsTableBody.querySelector(
        `[data-song-index="${state.activeSongMenuIndex}"] .song-row-actions`
    );
    const hostRect = elements.songsTableWrap.getBoundingClientRect();
    const anchorRect = anchor?.getBoundingClientRect();
    if (!anchorRect || anchorRect.bottom <= hostRect.top || anchorRect.top >= hostRect.bottom) {
        menu.style.visibility = "hidden";
        return;
    }

    menu.style.removeProperty("max-height");
    const style = window.getComputedStyle(menu);
    const padding = 8;
    const gap = Number.parseFloat(style.getPropertyValue("--context-menu-offset")) || 6;
    const menuHeight = menu.getBoundingClientRect().height;
    const placement = resolveVerticalMenuPlacement({
        hostTop: hostRect.top,
        hostBottom: hostRect.bottom,
        anchorTop: Math.max(anchorRect.top, hostRect.top + padding),
        anchorBottom: Math.min(anchorRect.bottom, hostRect.bottom - padding),
        menuHeight,
        padding,
    });
    menu.style.maxHeight = `${Math.min(menuHeight, placement.availableHeight)}px`;
    const menuRect = menu.getBoundingClientRect();
    const drawer = elements.songsDrawer;
    const drawerRect = drawer.getBoundingClientRect();
    const left = clamp(anchorRect.left - menuRect.width - gap,
        hostRect.left + padding, hostRect.right - menuRect.width - padding);
    const top = placement.opensUp
        ? Math.min(anchorRect.bottom, hostRect.bottom - padding) - menuRect.height
        : Math.max(anchorRect.top, hostRect.top + padding);
    menu.style.left = `${left - drawerRect.left - drawer.clientLeft}px`;
    menu.style.top = `${top - drawerRect.top - drawer.clientTop}px`;
    menu.style.visibility = "visible";
}

function buildSongInfoRows(track, index) {
    if (track?.kind === "radio") {
        const rows = [
            ["Nr", index + 1],
            ["Station", track?.title || "Untitled Station"],
            ["Type", "Internet radio"],
            ["Format", track?.suffix || "Unknown"],
            ["Bitrate", track?.bitRate ? formatBitrate(track.bitRate) : "Unknown"],
            ["Genre", track?.genre || "Unknown"],
            ["Home page", track?.homePageUrl || "Unavailable"],
            ["Stream", track?.streamUrl || track?.file || "Unavailable"],
            ["ID", track?.id || "Unavailable"],
        ];
        return rows
            .filter(([, value]) => value !== "" && value != null)
            .map(
                ([label, value]) => `
                    <div class="song-info-label">${escapeHtml(label)}</div>
                    <div class="song-info-value">${escapeHtml(value)}</div>
                `
            )
            .join("");
    }

    const fileExt = String(track?.suffix || (track?.file ? String(track.file).split(".").pop() : "") || "").trim().replace(/^\./, "").toUpperCase();
    const codecMap = {
        WAV: "PCM",
        WAVE: "PCM",
        AIFF: "PCM",
        AIF: "PCM",
        FLAC: "FLAC",
        MP3: "MPEG-1 Layer 3",
        M4A: "AAC",
        AAC: "AAC",
        ALAC: "ALAC",
        OGG: "Vorbis",
        OPUS: "Opus",
    };
    const rawCodec = String(track?.codec || "").trim();
    const codecDisplay = (rawCodec && !/^audio\//i.test(rawCodec))
        ? rawCodec
        : (codecMap[fileExt] || fileExt || "Unknown");
    const playCount = Number.isFinite(Number(track?.playCount)) ? Number(track.playCount) : 0;

    const rows = [
        ["Nr", index + 1],
        ["Title", track?.title || "Unknown Title"],
        ["Artist", track?.artist || "Unknown Artist"],
        ["Album Artists", track?.albumArtist || "Unknown"],
        ["Singer", track?.singer
            ? `${track.singer}${track.singerSource === "artist" ? " (Artist)" : ""}` : "Unknown"],
        ["Composer", track?.composer
            ? `${track.composer}${track.composerSource === "albumArtist" ? " (Album Artist)" : ""}` : "Unknown"],
        ["Album", track?.album || "Unknown Album"],
        ["Duration", track?.duration ? formatClock(track.duration) : "Unknown"],
        ["Genres", track?.genre || "Unknown"],
        ["File", fileExt || "Unknown"],
        ["Codec", codecDisplay],
        ["Bitrate", track?.bitRate ? formatBitrate(track.bitRate) : "Unknown"],
        ["Play count", String(playCount)],
        ["Date", track?.year || "Unknown"],
        ["Path", track?.file || "Unavailable"],
    ];

    return rows
        .filter(([, value]) => value !== "" && value != null)
        .map(
            ([label, value]) => `
                <div class="song-info-label">${escapeHtml(label)}</div>
                <div class="song-info-value">${escapeHtml(value)}</div>
            `
        )
        .join("");
}

function buildAlbumInfoRows(album) {
    const tracks = ensureArray(album?.tracks);
    const taggedComposers = tracks.filter((track) => track.composerSource !== "albumArtist")
        .map((track) => track.composer).filter(Boolean);
    const composers = metadataText([...new Set(taggedComposers)],
        album?.composerSource !== "albumArtist" ? album?.composer : "");
    const albumArtist = metadataText(album?.albumArtist, tracks.map((track) => track.albumArtist));
    const artists = metadataText([...new Set(tracks.map((track) => metadataText(track.artist)).filter(Boolean))], album?.artist);
    const singerDisplay = (track) => track?.singer
        ? `${track.singer}${track.singerSource === "artist" ? " (Artist)" : ""}` : "";
    const singers = metadataText([...new Set(tracks.map(singerDisplay).filter(Boolean))], singerDisplay(album));
    const composerDisplay = composers || (albumArtist ? `${albumArtist} (Album Artist)` : "Unknown");
    const rows = [
        ["Title", album?.title || "Untitled Album"],
        ["Album Artists", albumArtist || "Unknown"],
        ["Artist", artists || "Unknown Artist"],
        ["Singer", singers || "Unknown"],
        ["Composer", composerDisplay],
        ["Songs", album?.tracks?.length || album?.songCount || "Unknown"],
        ["Duration", album?.duration ? formatClock(album.duration, album.duration >= 3600) : "Unknown"],
        ["Genre", album?.genre || "Unknown"],
        ["Date", album?.year || "Unknown"],
    ];

    return rows
        .filter(([, value]) => value !== "" && value != null)
        .map(
            ([label, value]) => `
                <div class="song-info-label">${escapeHtml(label)}</div>
                <div class="song-info-value">${escapeHtml(value)}</div>
            `
        )
        .join("");
}

async function resolveAlbumInfoDetails(albumEntry) {
    const albumIds = Array.isArray(albumEntry?.groupAlbumIds)
        ? albumEntry.groupAlbumIds.filter(Boolean)
        : [];

    if (albumIds.length) {
        const albums = (await Promise.all(
            albumIds.map((albumId) => ensureAlbumDetails(albumId).catch(() => null))
        )).filter(Boolean);
        const tracks = albums.flatMap((album) => album.tracks || []);
        const years = [...new Set(albums.map((album) => album.year).filter(Boolean))];
        const genres = [...new Set(albums.map((album) => album.genre).filter(Boolean))];
        return {
            ...albumEntry,
            title: albumEntry.title || albums[0]?.title || "Album Info",
            artist: albumEntry.artist || albums[0]?.artist || "",
            albumArtist: metadataText(albums.map((album) => album.albumArtist), albumEntry.albumArtist),
            year: years.length > 1 ? `${years[0]}-${years[years.length - 1]}` : years[0] || albumEntry.year || "",
            genre: genres.join(", ") || albumEntry.genre || "",
            duration: albums.reduce((total, album) => total + Number(album.duration || 0), 0),
            songCount: tracks.length || albumEntry.songCount,
            tracks,
        };
    }

    if (Array.isArray(albumEntry?.groupTracks)) {
        return {
            ...albumEntry,
            tracks: albumEntry.groupTracks,
            songCount: albumEntry.groupTracks.length,
            duration: albumEntry.groupTracks.reduce((total, track) => total + Number(track.duration || 0), 0),
        };
    }

    const albumId = albumEntry?.id || albumEntry?.albumId;
    if (albumId) {
        try {
            return await ensureAlbumDetails(albumId);
        } catch (error) {
            console.warn("Unable to load album details", error);
        }
    }

    return albumEntry || { title: "Album Info" };
}

function hideSongInfo() {
    state.infoTrackIndex = null;
    elements.songInfoModal.classList.add("hidden");
    elements.songInfoModal.setAttribute("aria-hidden", "true");
}

function openSharedInfoModal({ eyebrow, title, contentHtml, infoTrackIndex = null }) {
    if (state.searchOpen) {
        setSearchOpen(false);
    }
    state.activeDropdown = null;
    state.activeRadioSearchMenuIndex = null;
    state.infoTrackIndex = infoTrackIndex;
    state.activeSongMenuIndex = null;
    state.activeInfoMenuMode = "closed";
    state.activeInfoMenuSubject = null;
    elements.songInfoEyebrow.textContent = eyebrow;
    elements.songInfoTitle.textContent = title;
    elements.songInfoContent.innerHTML = `<div class="song-info-grid">${contentHtml}</div>`;
    elements.songInfoModal.classList.remove("hidden");
    elements.songInfoModal.setAttribute("aria-hidden", "false");
    positionInfoPanel();
    requestAnimationFrame(positionInfoPanel);
    renderSongsDrawer();
    renderInfoActionMenu();
}

function showSongInfoForTrack(track, index = 0) {
    if (!track) {
        return;
    }
    openSharedInfoModal({
        eyebrow: "Track Details",
        title: "More Info",
        contentHtml: buildSongInfoRows(track, index),
        infoTrackIndex: index,
    });
}

function showSongInfo(index) {
    const item = state.drawerContext.items[index];
    showSongInfoForTrack(item?.track, index);
}

async function showAlbumInfo(albumEntry) {
    const album = await resolveAlbumInfoDetails(albumEntry);
    openSharedInfoModal({
        eyebrow: "Album Details",
        title: album.title || "Album Info",
        contentHtml: buildAlbumInfoRows(album),
    });
}

async function showMoreInfoForSubject(subject, index = 0) {
    if (!subject) {
        return;
    }
    if (subject.type === "album") {
        await showAlbumInfo(subject.entry);
        return;
    }
    showSongInfoForTrack(subject.track, Math.max(0, index));
}

async function setSongsDrawerOpen(open) {
    state.drawerOpen = open;
    elements.songsDrawer.classList.toggle("is-open", open);
    elements.songsDrawerBackdrop.classList.toggle("is-open", open);
    elements.songsDrawer.setAttribute("aria-hidden", String(!open));
    if (open) {
        state.activeDropdown = null;
        renderBrowseMenus();
        renderSongsDrawer();
        elements.songsDrawer.focus({ preventScroll: true });
        await ensureDrawerContext();
        ensureDrawerSelectionIndex();
        renderSongsDrawer();
        window.requestAnimationFrame(scrollDrawerSelectionIntoView);
    } else {
        state.drawerSelectionIndex = null;
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        hideSongInfo();
    }
    renderBrowseMenus();
    renderSongsDrawer();
}

function canWheelScrollElement(element, deltaY) {
    if (!element || Math.abs(deltaY) < 0.5) {
        return false;
    }
    const maxScrollTop = element.scrollHeight - element.clientHeight;
    if (maxScrollTop <= 1) {
        return false;
    }
    if (deltaY < 0) {
        return element.scrollTop > 1;
    }
    return element.scrollTop < maxScrollTop - 1;
}

function canWheelScrollElementX(element, deltaX) {
    if (!element || Math.abs(deltaX) < 0.5) {
        return false;
    }
    const maxScrollLeft = element.scrollWidth - element.clientWidth;
    if (maxScrollLeft <= 1) {
        return false;
    }
    if (deltaX < 0) {
        return element.scrollLeft > 1;
    }
    return element.scrollLeft < maxScrollLeft - 1;
}

function normalizedWheelStep(event) {
    const dominantDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!Number.isFinite(dominantDelta) || dominantDelta === 0) {
        return 0;
    }

    let scale = 0.018;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        scale = 0.12;
    } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        scale = 1.2;
    }

    return clamp(dominantDelta * scale, -1.2, 1.2);
}

function isCoverCanvasTarget(target) {
    return target?.tagName === "CANVAS";
}

function hasTextSelectionWithin(element) {
    const selection = window.getSelection?.();
    if (!element || !selection || selection.isCollapsed || !selection.toString().trim()) {
        return false;
    }
    const anchorElement = selection.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode
        : selection.anchorNode?.parentElement;
    const focusElement = selection.focusNode?.nodeType === Node.ELEMENT_NODE
        ? selection.focusNode
        : selection.focusNode?.parentElement;
    return Boolean(
        (anchorElement && element.contains(anchorElement)) ||
        (focusElement && element.contains(focusElement))
    );
}

function isInteractiveTouchTarget(target) {
    return Boolean(
        target?.closest?.(
            [
                "#songs-drawer",
                "#songs-drawer-backdrop",
                "#song-info-modal",
                "#connect-modal",
                "#equalizer-modal",
                "#export-modal",
                "#search-panel",
                "#controls",
                "#playback-strip",
                "#browse-bar",
                ".browse-dropdown",
                ".volume-popover",
                "button",
                "input",
                "select",
                "textarea",
                "a",
                "[data-action]"
            ].join(",")
        )
    );
}

function isCoverGestureTarget(target) {
    return isCoverCanvasTarget(target) && !isInteractiveTouchTarget(target);
}

function isPointInsideActiveCover(clientX, clientY) {
    if (!activeCoverHitBox) {
        return false;
    }
    const rect = elements.container.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    return (
        localX >= activeCoverHitBox.left &&
        localX <= activeCoverHitBox.right &&
        localY >= activeCoverHitBox.top &&
        localY <= activeCoverHitBox.bottom
    );
}

function tryOpenDrawerFromCover(target, clientX, clientY) {
    if (state.drawerOpen) {
        return false;
    }
    if (!isCoverCanvasTarget(target)) {
        return false;
    }
    if (!isPointInsideActiveCover(clientX, clientY)) {
        return false;
    }
    setSongsDrawerOpen(true);
    return true;
}

function handleCoverSurfaceTap(target, clientX, clientY) {
    if (!isCoverGestureTarget(target) || !activeCoverHitBox) {
        return false;
    }

    const rect = elements.container.getBoundingClientRect();
    const localX = clientX - rect.left;
    const coverWidth = Math.max(1, activeCoverHitBox.right - activeCoverHitBox.left);
    const coverCenterX = (activeCoverHitBox.left + activeCoverHitBox.right) / 2;
    const centerZoneHalf = coverWidth * 0.55;
    const isCenterZone = Math.abs(localX - coverCenterX) <= centerZoneHalf;

    if (isCenterZone) {
        setSongsDrawerOpen(!state.drawerOpen);
        return true;
    }

    if (state.drawerOpen) {
        return true;
    }

    navigateBrowseBy(localX < coverCenterX ? -1 : 1);
    return true;
}

function coverTouchReferenceSpan() {
    const viewportWidth = Math.max(
        1,
        elements.container.clientWidth || window.innerWidth || document.documentElement.clientWidth || 1
    );
    const viewportHeight = Math.max(
        1,
        elements.container.clientHeight || window.innerHeight || document.documentElement.clientHeight || 1
    );
    // Normalize touch travel by the shorter viewport axis (consistent physical thumb
    // distance between mobile portrait and mobile landscape instead of 2.3x slower in landscape).
    return Math.min(viewportWidth, Math.max(360, viewportHeight));
}

function coverSwipeStepCount(dx, dt) {
    const refSpan = coverTouchReferenceSpan();
    const distance = Math.abs(dx);
    const duration = Math.max(1, dt || 1);
    const velocity = distance / duration;
    const distanceSteps = Math.max(1, Math.round(distance / Math.max(34, refSpan * 0.13)));
    const velocityBoost = velocity > 1.8 ? 4 : velocity > 1.2 ? 2 : velocity > 0.75 ? 1 : 0;
    return clamp(distanceSteps + velocityBoost, 1, 10);
}

function handleCoverSurfaceSwipe(dx, dt) {
    const direction = dx > 0 ? -1 : 1;
    navigateBrowseBy(direction * coverSwipeStepCount(dx, dt));
}

function coverDragStepThreshold() {
    const refSpan = coverTouchReferenceSpan();
    return clamp(Math.round(refSpan * 0.1), 30, 48);
}

function resetDialogPosition(card) {
    card.style.removeProperty("--dialog-offset-x");
    card.style.removeProperty("--dialog-offset-y");
}

function enableDialogDragging(card) {
    const header = card.querySelector(".connect-header");
    let drag = null;
    function finish(event) {
        if (!drag || event.pointerId !== drag.id) return;
        drag = null;
        header.classList.remove("is-dragging");
        if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId);
    }
    header.addEventListener("pointerdown", event => {
        if (!event.isPrimary || event.button !== 0 || event.target.closest("button, input, select, a")) return;
        const bounds = card.getBoundingClientRect();
        drag = {
            id: event.pointerId, x: event.clientX, y: event.clientY, bounds,
            offsetX: Number.parseFloat(card.style.getPropertyValue("--dialog-offset-x")) || 0,
            offsetY: Number.parseFloat(card.style.getPropertyValue("--dialog-offset-y")) || 0,
        };
        header.setPointerCapture(event.pointerId);
        header.classList.add("is-dragging");
        event.preventDefault();
    });
    header.addEventListener("pointermove", event => {
        if (!drag || event.pointerId !== drag.id) return;
        const { bounds, offsetX, offsetY, x, y } = drag;
        const dx = clamp(event.clientX - x, -bounds.left, innerWidth - bounds.right);
        const dy = clamp(event.clientY - y, -bounds.top, innerHeight - bounds.bottom);
        card.style.setProperty("--dialog-offset-x", `${offsetX + dx}px`);
        card.style.setProperty("--dialog-offset-y", `${offsetY + dy}px`);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) header.addEventListener(type, finish);
    window.addEventListener("resize", () => {
        if (drag) finish({ pointerId: drag.id });
        resetDialogPosition(card);
    });
}

function setEqualizerModalOpen(open) {
    if (!elements.equalizerModal) return;
    if (open && elements.equalizerModal.classList.contains("hidden")) {
        resetDialogPosition(elements.equalizerModal.querySelector(".connect-card"));
    }
    elements.equalizerModal.classList.toggle("hidden", !open);
    elements.equalizerModal.setAttribute("aria-hidden", String(!open));
    if (open) {
        requestAnimationFrame(() => elements.equalizerModal.querySelector(".equalizer-toggle")?.focus());
    }
}

function setConnectModalOpen(open) {
    if (open && elements.connectModal.classList.contains("hidden")) resetDialogPosition(elements.connectModal.querySelector(".connect-card"));
    elements.connectModal.classList.toggle("hidden", !open);
    elements.connectModal.setAttribute("aria-hidden", String(!open));
    setConnectPasswordVisible(false);
    if (!open) {
        return;
    }
    elements.connectUrlInput.value = state.settings.serverUrl;
    elements.connectUsernameInput.value = state.settings.username;
    elements.connectPasswordInput.value = state.settings.password;
    elements.connectHelper.textContent =
        "The app connects through the local proxy and uses your Navidrome app credentials.";
    requestAnimationFrame(() => elements.connectUrlInput.focus());
}

function setConnectPasswordVisible(visible) {
    const passwordVisible = Boolean(visible);
    elements.connectPasswordInput.type = passwordVisible ? "text" : "password";
    elements.btnConnectPasswordToggle.textContent = passwordVisible ? "Hide" : "Show";
    elements.btnConnectPasswordToggle.setAttribute(
        "aria-label",
        passwordVisible ? "Hide password" : "Show password"
    );
    elements.btnConnectPasswordToggle.setAttribute("aria-pressed", String(passwordVisible));
}

function showConnectError(message) {
    hideStatus();
    setConnectModalOpen(true);
    elements.connectHelper.textContent = message;
}

async function handleConnectAction() {
    state.settings.serverUrl = normalizeServerUrl(elements.connectUrlInput.value);
    state.settings.username = elements.connectUsernameInput.value.trim();
    state.settings.password = elements.connectPasswordInput.value;
    saveSettings();
    elements.connectHelper.textContent = `Connecting to ${state.settings.serverUrl}…`;
    try {
        await connect({ onAuthenticated: () => setConnectModalOpen(false) });
    } catch (error) {
        console.error(error);
        showConnectError(error.message || "Could not connect to Navidrome.");
    }
}

class ExportCancelledError extends Error {
    constructor() {
        super("Export cancelled.");
        this.name = "ExportCancelledError";
    }
}

function assertExportActive(runId) {
    if (runId !== exportRunId) {
        throw new ExportCancelledError();
    }
}

function setExportStatus(message, { error = false } = {}) {
    elements.exportStatus.textContent = message;
    elements.exportStatus.classList.toggle("is-error", error);
}

function setExportProgress(completed, total) {
    const hasProgress = Number(total) > 0;
    const percent = hasProgress ? clamp((Number(completed) / Number(total)) * 100, 0, 100) : 0;
    elements.exportProgress.classList.toggle("hidden", !hasProgress);
    elements.exportProgress.setAttribute("aria-hidden", String(!hasProgress));
    elements.exportProgressBar.style.width = `${percent}%`;
}

function setExportRunning(running) {
    exportRunning = Boolean(running);
    elements.exportCard.classList.toggle("is-running", exportRunning);
    elements.exportFavouriteSongs.disabled = exportRunning;
    elements.exportFavouriteAlbums.disabled = exportRunning;
    elements.exportPlaylists.disabled = exportRunning;
    elements.btnExportSelectAll.disabled = exportRunning;
    elements.btnExportSelectNone.disabled = exportRunning;
    elements.btnExportDownload.disabled = exportRunning;
    elements.btnExportDownload.textContent = exportRunning ? "Exporting..." : "Export CSV";
    elements.btnExportCancel.textContent = exportRunning ? "Cancel export" : "Cancel";
    updateExportPlaylistSelection();
}

function updateExportPlaylistSelection() {
    const enabled = elements.exportPlaylists.checked;
    const checkboxes = [...elements.exportPlaylistList.querySelectorAll(".export-playlist-checkbox")];
    const selected = checkboxes.filter((checkbox) => checkbox.checked).length;
    checkboxes.forEach((checkbox) => {
        checkbox.disabled = !enabled || exportRunning;
    });
    elements.btnExportSelectAll.disabled = !enabled || exportRunning || !checkboxes.length;
    elements.btnExportSelectNone.disabled = !enabled || exportRunning || !checkboxes.length;
    elements.exportPlaylistsPanel.classList.toggle("is-disabled", !enabled);
    elements.exportPlaylistsSummary.textContent = exportPlaylistOptions.length
        ? `${selected} of ${exportPlaylistOptions.length} playlists selected`
        : "No playlists found";
}

function renderExportPlaylists() {
    elements.exportPlaylistList.innerHTML = exportPlaylistOptions.length
        ? exportPlaylistOptions
              .map(
                  (playlist) => `
                    <label class="export-playlist-option" title="${escapeHtml(playlist.title)}">
                        <input class="export-playlist-checkbox" type="checkbox" value="${escapeHtml(playlist.id)}" checked>
                        <span>${escapeHtml(playlist.title)}</span>
                    </label>
                `
              )
              .join("")
        : '<div class="connect-helper">No playlists are available.</div>';
    updateExportPlaylistSelection();
}

async function loadExportPlaylistOptions(loadId) {
    elements.exportPlaylistsSummary.textContent = "Loading playlists...";
    elements.exportPlaylistList.innerHTML = "";
    try {
        const payload = await fetchJson("/rest/getPlaylists.view");
        assertExportActive(loadId);
        exportPlaylistOptions = ensureArray(payload.playlists?.playlist)
            .map((playlist) => ({
                id: String(playlist.id || ""),
                title: pickText(playlist.name, "Playlist"),
            }))
            .filter((playlist) => playlist.id)
            .sort((left, right) =>
                left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: "base" })
            );
        renderExportPlaylists();
    } catch (error) {
        if (error instanceof ExportCancelledError) {
            return;
        }
        exportPlaylistOptions = [];
        renderExportPlaylists();
        setExportStatus(`Could not load playlists: ${error.message}`, { error: true });
    }
}

async function setExportModalOpen(open) {
    if (!open) {
        exportRunId += 1;
        setExportRunning(false);
        elements.exportModal.classList.add("hidden");
        elements.exportModal.setAttribute("aria-hidden", "true");
        return;
    }

    if (!state.connected) {
        flashStatus("Connect to Navidrome before exporting.", 2200);
        return;
    }

    const loadId = ++exportRunId;
    exportPlaylistOptions = [];
    elements.exportFavouriteSongs.checked = true;
    elements.exportFavouriteAlbums.checked = true;
    elements.exportPlaylists.checked = true;
    setExportRunning(false);
    setExportProgress(0, 0);
    setExportStatus("The CSV includes blank Keep and Notes columns for curation.");
    elements.exportModal.classList.remove("hidden");
    elements.exportModal.setAttribute("aria-hidden", "false");
    updateExportPlaylistSelection();
    requestAnimationFrame(() => elements.btnExportDownload.focus());
    await loadExportPlaylistOptions(loadId);
}

function cancelMusicListExport({ close = false } = {}) {
    const wasRunning = exportRunning;
    if (wasRunning) {
        exportRunId += 1;
        setExportRunning(false);
        setExportProgress(0, 0);
        setExportStatus("Export cancelled.");
    }
    if (close || !wasRunning) {
        elements.exportModal.classList.add("hidden");
        elements.exportModal.setAttribute("aria-hidden", "true");
    }
}

async function runExportTasks(items, limit, worker, onComplete, runId) {
    let cursor = 0;
    let completed = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            assertExportActive(runId);
            const index = cursor;
            cursor += 1;
            await worker(items[index], index);
            assertExportActive(runId);
            completed += 1;
            onComplete(completed, items.length);
        }
    });
    await Promise.all(workers);
}

function exportTrackKey(track) {
    if (track.id) {
        return `id:${track.id}`;
    }
    return [track.title, track.artist, track.album, track.duration]
        .map((value) => String(value || "").trim().toLocaleLowerCase())
        .join("|");
}

function mergeExportTrack(target, source) {
    for (const key of [
        "id",
        "title",
        "artist",
        "albumArtist",
        "album",
        "albumId",
        "duration",
        "trackNo",
        "bitRate",
        "suffix",
        "year",
        "genre",
        "composer",
        "file",
    ]) {
        if (!target[key] && source[key]) {
            target[key] = source[key];
        }
    }
}

function addExportTrack(records, track, details = {}) {
    const key = exportTrackKey(track);
    let record = records.get(key);
    if (!record) {
        record = {
            track: { ...track },
            favouriteSong: false,
            favouriteAlbums: new Set(),
            playlists: new Map(),
            sources: new Set(),
        };
        records.set(key, record);
    } else {
        mergeExportTrack(record.track, track);
    }

    if (details.favouriteSong) {
        record.favouriteSong = true;
        record.sources.add("Favourite song");
    }
    if (details.favouriteAlbum) {
        record.favouriteAlbums.add(details.favouriteAlbum);
        record.sources.add("Favourite album");
    }
    if (details.playlistName) {
        if (!record.playlists.has(details.playlistName)) {
            record.playlists.set(details.playlistName, new Set());
        }
        record.playlists.get(details.playlistName).add(Number(details.playlistPosition || 0));
        record.sources.add("Playlist");
    }
}

function spreadsheetSafeValue(value) {
    const text = String(value ?? "");
    return /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
}

function csvCell(value) {
    return `"${spreadsheetSafeValue(value).replaceAll('"', '""')}"`;
}

function exportFileDetails(track) {
    const relativePath = String(track.file || "").trim();
    const fileName = relativePath.split(/[\\/]/).pop() || "";
    const extensionIndex = fileName.lastIndexOf(".");
    const fileExtension =
        extensionIndex > 0 && extensionIndex < fileName.length - 1
            ? fileName.slice(extensionIndex + 1)
            : String(track.suffix || "").trim();
    return { relativePath, fileName, fileExtension };
}

function buildMusicListCsv(records) {
    const headers = [
        "keep",
        "notes",
        "title",
        "artist",
        "album_artist",
        "album",
        "year",
        "genre",
        "composer",
        "track_number",
        "duration",
        "format",
        "bitrate_kbps",
        "file_name",
        "file_extension",
        "relative_path",
        "favourite_song",
        "favourite_album",
        "favourite_albums",
        "playlists",
        "playlist_positions",
        "selection_sources",
        "navidrome_song_id",
    ];
    const sorted = [...records.values()].sort((left, right) => {
        for (const field of ["artist", "album", "trackNo", "title"]) {
            const comparison = String(left.track[field] || "").localeCompare(
                String(right.track[field] || ""),
                undefined,
                { numeric: true, sensitivity: "base" }
            );
            if (comparison) {
                return comparison;
            }
        }
        return 0;
    });
    const rows = sorted.map((record) => {
        const track = record.track;
        const file = exportFileDetails(track);
        const playlistNames = [...record.playlists.keys()];
        const playlistPositions = [...record.playlists.entries()].map(([name, positions]) => {
            const values = [...positions].filter(Boolean).sort((left, right) => left - right);
            return `${name}: ${values.join(", ")}`;
        });
        return [
            "",
            "",
            track.title,
            track.artist,
            track.albumArtist,
            track.album,
            track.year,
            track.genre,
            track.composer,
            track.trackNo || "",
            track.duration ? formatClock(track.duration) : "",
            String(track.suffix || "").toUpperCase(),
            track.bitRate || "",
            file.fileName,
            file.fileExtension,
            file.relativePath,
            record.favouriteSong ? "Yes" : "",
            record.favouriteAlbums.size ? "Yes" : "",
            [...record.favouriteAlbums].join(" | "),
            playlistNames.join(" | "),
            playlistPositions.join(" | "),
            [...record.sources].join(" | "),
            track.id,
        ];
    });
    return `\ufeff${[headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
}

function downloadMusicListCsv(records) {
    const csv = buildMusicListCsv(records);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const date = new Date();
    const dateText = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, "0")))
        .join("-");
    const link = document.createElement("a");
    link.href = url;
    link.download = `naviglassplayer-curation-${dateText}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportMusicLists() {
    const includeFavouriteSongs = elements.exportFavouriteSongs.checked;
    const includeFavouriteAlbums = elements.exportFavouriteAlbums.checked;
    const selectedPlaylistIds = new Set(
        [...elements.exportPlaylistList.querySelectorAll(".export-playlist-checkbox:checked")].map(
            (checkbox) => checkbox.value
        )
    );
    const selectedPlaylists = elements.exportPlaylists.checked
        ? exportPlaylistOptions.filter((playlist) => selectedPlaylistIds.has(playlist.id))
        : [];

    if (!includeFavouriteSongs && !includeFavouriteAlbums && !selectedPlaylists.length) {
        setExportStatus("Select at least one source to export.", { error: true });
        return;
    }

    const runId = ++exportRunId;
    const records = new Map();
    setExportRunning(true);
    setExportProgress(0, 1);

    try {
        let starred = { song: [], album: [] };
        if (includeFavouriteSongs || includeFavouriteAlbums) {
            setExportStatus("Loading favourites...");
            const payload = await fetchJson("/rest/getStarred2.view");
            assertExportActive(runId);
            starred = payload.starred2 || starred;
        }

        if (includeFavouriteSongs) {
            ensureArray(starred.song).forEach((song, index) => {
                addExportTrack(
                    records,
                    normalizeTrack(song, {
                        source: BROWSE_MODE.STARRED,
                        contextId: BROWSE_MODE.STARRED,
                        index,
                    }),
                    { favouriteSong: true }
                );
            });
        }

        const favouriteAlbums = includeFavouriteAlbums
            ? [...new Map(ensureArray(starred.album).map((album) => [String(album.id || ""), album])).values()].filter(
                  (album) => album.id
              )
            : [];
        const totalDetails = favouriteAlbums.length + selectedPlaylists.length;
        let completedDetails = 0;
        setExportProgress(0, Math.max(1, totalDetails));

        await runExportTasks(
            favouriteAlbums,
            4,
            async (album) => {
                const albumTitle = pickText(album.name, "Untitled Album");
                setExportStatus(`Loading favourite album: ${albumTitle}`);
                let payload;
                try {
                    payload = await fetchJson("/rest/getAlbum.view", { id: album.id });
                } catch (error) {
                    throw new Error(`Could not load album "${albumTitle}": ${error.message}`);
                }
                assertExportActive(runId);
                const details = payload.album || album;
                const detailsTitle = pickText(details.name, albumTitle);
                ensureArray(details.song).forEach((song, index) => {
                    addExportTrack(
                        records,
                        normalizeTrack(song, {
                            source: BROWSE_MODE.ALBUM,
                            contextId: String(details.id || album.id),
                            albumId: String(details.id || album.id),
                            albumTitle: detailsTitle,
                            artist: pickText(details.artist, album.artist),
                            albumArtist: pickText(details.artist, album.artist),
                            coverArt: details.coverArt || album.coverArt,
                            year: details.year || album.year,
                            index,
                        }),
                        { favouriteAlbum: detailsTitle }
                    );
                });
            },
            (completed) => {
                completedDetails += 1;
                setExportProgress(completedDetails, Math.max(1, totalDetails));
                setExportStatus(`Loaded ${completed} of ${favouriteAlbums.length} favourite albums.`);
            },
            runId
        );

        await runExportTasks(
            selectedPlaylists,
            4,
            async (playlist) => {
                setExportStatus(`Loading playlist: ${playlist.title}`);
                let payload;
                try {
                    payload = await fetchJson("/rest/getPlaylist.view", { id: playlist.id });
                } catch (error) {
                    throw new Error(`Could not load playlist "${playlist.title}": ${error.message}`);
                }
                assertExportActive(runId);
                const details = payload.playlist || {};
                const playlistName = pickText(details.name, playlist.title);
                ensureArray(details.entry).forEach((song, index) => {
                    addExportTrack(
                        records,
                        normalizeTrack(song, {
                            source: BROWSE_MODE.PLAYLIST,
                            contextId: playlist.id,
                            playlistId: playlist.id,
                            playlistName,
                            index,
                        }),
                        { playlistName, playlistPosition: index + 1 }
                    );
                });
            },
            (completed) => {
                completedDetails += 1;
                setExportProgress(completedDetails, Math.max(1, totalDetails));
                setExportStatus(`Loaded ${completed} of ${selectedPlaylists.length} playlists.`);
            },
            runId
        );

        assertExportActive(runId);
        if (!records.size) {
            setExportStatus("The selected lists do not contain any songs.", { error: true });
            return;
        }
        downloadMusicListCsv(records);
        setExportProgress(1, 1);
        setExportStatus(`Exported ${records.size} unique song${records.size === 1 ? "" : "s"}.`);
    } catch (error) {
        if (error instanceof ExportCancelledError) {
            setExportStatus("Export cancelled.");
            setExportProgress(0, 0);
        } else {
            exportRunId += 1;
            setExportRunning(false);
            console.error(error);
            setExportStatus(error.message || "Could not export the selected music lists.", { error: true });
            setExportProgress(0, 0);
        }
    } finally {
        if (runId === exportRunId) {
            setExportRunning(false);
        }
    }
}

function selectedArtistOption() {
    const selectedName = String(state.settings.selectedArtistName || "").toLocaleLowerCase();
    return state.artistOptions.find((artist) => artist.id === state.settings.selectedArtistId) ||
        (selectedName ? state.artistOptions.find((artist) => artist.title.toLocaleLowerCase() === selectedName) : null) ||
        null;
}

function selectedPlaylistOption() {
    return state.playlistOptions.find((playlist) => playlist.id === state.settings.selectedPlaylistId) || null;
}

function trackIdentityMatches(left, right) {
    if (!left || !right) {
        return false;
    }
    const leftId = pickText(left.id);
    const rightId = pickText(right.id);
    if (leftId && rightId && leftId === rightId) {
        return true;
    }
    const leftStream = pickText(left.streamUrl, left.previewUrl);
    const rightStream = pickText(right.streamUrl, right.previewUrl);
    return Boolean(leftStream && rightStream && leftStream === rightStream);
}

function albumIdentityMatches(entry, track) {
    if (!entry || !track) {
        return false;
    }
    const trackAlbumId = pickText(track.albumId, track.drawerAlbumId);
    if (trackAlbumId) {
        if (pickText(entry.id) === trackAlbumId) {
            return true;
        }
        if (Array.isArray(entry.groupAlbumIds) && entry.groupAlbumIds.map(String).includes(trackAlbumId)) {
            return true;
        }
    }

    const entryAlbumTitle = normalizeAlbumGroupTitle(entry.title || entry.album);
    const trackAlbumTitle = normalizeAlbumGroupTitle(track.album);
    if (
        entryAlbumTitle &&
        trackAlbumTitle &&
        entryAlbumTitle === trackAlbumTitle &&
        albumReleaseYearsMatch(entry.year, track.year)
    ) {
        return true;
    }

    const entryCoverArt = pickText(entry.coverArt);
    const trackCoverArt = pickText(track.coverArt);
    return Boolean(entryCoverArt && trackCoverArt && entryCoverArt === trackCoverArt);
}

function entryContainsPlaybackTrack(entry, track) {
    if (!entry || !track) {
        return false;
    }
    if (entry.kind === "radio" || track.kind === "radio") {
        return entry.kind === "radio" && track.kind === "radio" && radioStationsMatch(entry, track);
    }
    if (Array.isArray(entry.groupTracks)) {
        // A grouped selection contains only its listed songs. Album metadata can
        // overlap across groups, so falling back to it can restart a finished group.
        return entry.groupTracks.some((groupTrack) => trackIdentityMatches(groupTrack, track));
    }
    if (entry.kind === "song") {
        return trackIdentityMatches(entry, track);
    }
    if (entry.kind === "album") {
        return albumIdentityMatches(entry, track);
    }
    return false;
}

function keyForTrackInCurrentMode(track) {
    if (!track) {
        return null;
    }

    switch (state.browseMode) {
        case BROWSE_MODE.SONGS:
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        case BROWSE_MODE.ARTIST: {
            const selectedArtist = selectedArtistOption();
            if (!selectedArtist || selectedArtist.value !== track.artist) {
                return null;
            }
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        }
        case BROWSE_MODE.ALBUM_ARTIST:
            if (!state.settings.selectedAlbumArtist ||
                String(track.albumArtist || track.artist || "").toLocaleLowerCase() !== state.settings.selectedAlbumArtist.toLocaleLowerCase()) {
                return null;
            }
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        case BROWSE_MODE.COMPOSER:
            if (!state.settings.selectedComposer || !String(track.composer || "")
                .split(/[;,]/)
                .map((name) => name.trim().toLocaleLowerCase())
                .includes(state.settings.selectedComposer.toLocaleLowerCase())) {
                return null;
            }
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        case BROWSE_MODE.PLAYLIST:
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        case BROWSE_MODE.SEARCH:
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        case BROWSE_MODE.STARRED:
        case BROWSE_MODE.RADIO:
            return browseEntries.find((entry) => entryContainsPlaybackTrack(entry, track))?.key || null;
        case BROWSE_MODE.YEAR:
        case BROWSE_MODE.GENRE:
        case BROWSE_MODE.RATING:
        case BROWSE_MODE.ALBUM:
        default:
            return browseEntries.find((entry) => entry.kind === "album" && albumIdentityMatches(entry, track))?.key || null;
    }
}

function currentBrowseIndexForPlaybackTrack(track) {
    const entryKey = keyForTrackInCurrentMode(track);
    if (entryKey) {
        const keyedIndex = browseEntries.findIndex((entry) => entry.key === entryKey);
        if (keyedIndex >= 0) {
            return keyedIndex;
        }
    }
    if (track?.kind === "radio") return -1;

    if (state.activeEntryKey) {
        const activeIndex = browseEntries.findIndex((entry) => entry.key === state.activeEntryKey);
        if (activeIndex >= 0) {
            return activeIndex;
        }
    }

    if (browseEntries[state.browseIndex]) {
        return state.browseIndex;
    }

    return -1;
}

function hasAdjacentBrowseEntry(track, direction) {
    if (!track || !browseEntries.length) {
        return false;
    }

    const currentIndex = currentBrowseIndexForPlaybackTrack(track);
    if (currentIndex < 0) {
        return false;
    }

    const step = direction < 0 ? -1 : 1;
    for (
        let nextIndex = currentIndex + step;
        nextIndex >= 0 && nextIndex < browseEntries.length;
        nextIndex += step
    ) {
        if (browseEntries[nextIndex]) {
            return true;
        }
    }

    return false;
}

async function playAdjacentBrowseEntry(track, direction) {
    if (!track || !browseEntries.length) {
        return false;
    }

    const currentIndex = currentBrowseIndexForPlaybackTrack(track);
    if (currentIndex < 0) {
        return false;
    }

    const step = direction < 0 ? -1 : 1;

    for (
        let nextIndex = currentIndex + step;
        nextIndex >= 0 && nextIndex < browseEntries.length;
        nextIndex += step
    ) {
        const nextEntry = browseEntries[nextIndex];
        if (!nextEntry) {
            continue;
        }
        await ensureTextureAtIndex(nextIndex);
        const context = await getPlaybackContextForEntry(nextEntry);
        if (!context.tracks.length) {
            continue;
        }
        const targetIndex = direction < 0
            ? Math.max(0, context.tracks.length - 1)
            : clamp(context.startIndex, 0, Math.max(0, context.tracks.length - 1));
        await playTrackList(context.tracks, targetIndex, context.key);
        return true;
    }

    return false;
}

function syncBrowseToTrack(track) {
    const entryKey = keyForTrackInCurrentMode(track);
    if (!entryKey) {
        return;
    }
    const nextIndex = browseEntries.findIndex((entry) => entry.key === entryKey);
    if (nextIndex < 0) {
        return;
    }
    state.pendingBrowseIndex = null;

    // Let the naviglassplayer finish scrolling before we commit the new centered
    // entry in app state. Otherwise the info panel/slider jump early and the
    // art change feels like a teleport instead of a proper glide.
    ensureTextures(nextIndex);

    if (nextIndex === state.browseIndex) {
        state.activeEntryKey = browseEntries[nextIndex]?.key || null;
        updateUI({ playbackOnly: true });
        positionInfoPanel();
        return;
    }

    navigateTo(nextIndex);
}

function animateBrowseBackToTrack(track) {
    const entryKey = keyForTrackInCurrentMode(track);
    if (!entryKey) {
        return;
    }
    const targetIndex = browseEntries.findIndex((entry) => entry.key === entryKey);
    if (targetIndex < 0) {
        return;
    }
    state.browseIndex = targetIndex;
    state.pendingBrowseIndex = targetIndex;
    state.activeEntryKey = browseEntries[targetIndex]?.key || null;
    state.activeInfoMenuMode = "closed";
    updateBrowseSummary();
    ensureTextures(targetIndex);
    navigateTo(targetIndex);
    if (state.drawerOpen) {
        ensureDrawerContext();
    }
}

function updateNowPlayingMeta(track) {
    if (!track) {
        playbackState.title = "";
        playbackState.artist = "";
        playbackState.album = "";
        playbackState.qualityPrimary = "Streaming from Navidrome";
        playbackState.qualitySecondary = "Browser playback";
        return;
    }

    playbackState.title = track.title;
    playbackState.artist = track.artist;
    playbackState.album = track.album;
    if (track.kind === "radio") {
        playbackState.qualityPrimary = formatRadioStreamDetails(track) || "Live radio";
        playbackState.qualitySecondary = "Live stream";
        return;
    }
    const primaryParts = [];
    if (track.suffix) {
        primaryParts.push(String(track.suffix).toUpperCase());
    }
    if (track.bitRate) {
        primaryParts.push(formatBitrate(track.bitRate));
    }
    if (track.duration) {
        primaryParts.push(formatClock(track.duration));
    }
    playbackState.qualityPrimary = primaryParts.join("  ·  ") || "Streaming from Navidrome";
    playbackState.qualitySecondary = [track.album, track.year].filter(Boolean).join("  ·  ") || "Browser playback";
}

async function getPlaybackContextForEntry(entry) {
    if (!entry) {
        return { key: "", tracks: [], startIndex: 0 };
    }

    if (entry.kind === "radio") {
        const stations = state.browseMode === BROWSE_MODE.RADIO
            ? browseEntries.filter((station) => station.kind === "radio" && station.streamUrl)
            : [];
        const startIndex = stations.findIndex((station) => radioStationsMatch(station, entry));
        return startIndex >= 0
            ? { key: "radio:shelf", tracks: stations, startIndex }
            : { key: entry.key, tracks: [entry], startIndex: 0 };
    }

    const context = await getDrawerContextForEntry(entry);
    const tracks = context.items.map((item) => item.track).filter((track) => Boolean(track?.id || track?.streamUrl));

    let startIndex = 0;
    if (entry.kind === "song" && entry.id) {
        const locatedIndex = tracks.findIndex((track) => track.id === entry.id);
        startIndex = locatedIndex >= 0 ? locatedIndex : 0;
    }

    return {
        key: context.key || entry.key,
        tracks,
        startIndex,
    };
}

async function playTrackList(tracks, index, queueKey) {
    const validTracks = tracks.filter((track) => Boolean(track?.id || track?.streamUrl));
    if (!validTracks.length) {
        flashStatus("No playable tracks found.", 2200);
        return;
    }

    if (state.currentTrack?.kind === "radio") {
        stopRadioNowPlaying();
    }
    const loadId = ++playbackLoadId;
    elements.audioPlayer.pause();
    elements.audioPlayer.removeAttribute("src");
    elements.audioPlayer.load();
    playbackDecision = null;
    playbackStreamOffset = 0;
    playbackCompatibility = false;
    playbackFallback = null;
    const nextQueueKey = queueKey || validTracks[0].albumId || validTracks[0].id;
    const nextIndex = clamp(index, 0, validTracks.length - 1);
    if (state.playbackQueueKey !== nextQueueKey || !samePlaybackQueue(state.playbackQueue, validTracks)
        || state.playbackOrder.length !== validTracks.length) {
        state.playbackOrder = buildPlaybackOrder(validTracks.length, nextIndex, state.settings.shuffle);
    }
    state.playbackQueue = validTracks;
    state.playbackQueueKey = nextQueueKey;
    state.playbackIndex = nextIndex;
    state.currentTrack = validTracks[state.playbackIndex];
    state.currentAlbumId = state.currentTrack.albumId || "";
    updateNowPlayingMeta(state.currentTrack);
    if (state.currentTrack.kind === "radio" && state.currentTrack.source !== "radio-browser" &&
        (!state.currentTrack.metadataUrl || !state.currentTrack.bitRate || !state.currentTrack.suffix)) {
        void enrichRadioStation(state.currentTrack);
    }
    playbackState.elapsed = 0;
    playbackState.duration = state.currentTrack.duration || 0;
    playbackState.timelineUpdatedAt = Date.now();
    streamRecoveryTrackKey = getTrackRecoveryKey(state.currentTrack);
    streamRecoveryAttempts = 0;
    window.clearTimeout(seekRetryTimerId);
    seekRetryTimerId = 0;
    clearStreamCacheHandoffTimer();
    seekPrepareId += 1;
    pendingSeek = null;

    playbackIntentPlaying = true;
    playbackState.playing = false;
    if (state.currentTrack.kind === "radio") syncBrowseToTrack(state.currentTrack);
    updateUI({ playbackOnly: true });

    let sourceAtPlay = "";
    try {
        if (isServerCachedTrack(state.currentTrack)) {
            const decision = playbackDecisions.peek(state.currentTrack.id)
                || await playbackDecisions.resolve(state.currentTrack.id);
            if (loadId !== playbackLoadId) return;
            playbackDecision = decision;
        }
        if (loadId !== playbackLoadId) return;
        elements.audioPlayer.preload = "auto";
        elements.audioPlayer.src = playbackUrl(state.currentTrack);
        sourceAtPlay = elements.audioPlayer.src;
        elements.audioPlayer.load();
        scheduleStreamCacheHandoff(state.currentTrack);
        prefetchUpcomingPlaybackTracks();
        if (pendingSeek?.trackKey === getTrackRecoveryKey()) {
            const prepareId = seekPrepareId;
            await waitForAudioReady(3200);
            if (loadId !== playbackLoadId) return;
            if (pendingSeek && prepareId === seekPrepareId) {
                setAudioCurrentTime(pendingSeek.target);
                scheduleSeekCommitCheck(pendingSeek.target);
            }
        }
        if (!playbackIntentPlaying) return;
        await elements.audioPlayer.play();
        if (loadId !== playbackLoadId) return;
    } catch (error) {
        if (loadId !== playbackLoadId || (sourceAtPlay && sourceAtPlay !== elements.audioPlayer.src)) return;
        if (error?.name === "NotSupportedError" && await fallbackToCompatibleStream(error)) return;
        if (error?.name === "AbortError") {
            // Benign: play() was superseded by a newer pause()/load(), e.g. user clicked another track quickly.
        } else {
            playbackIntentPlaying = false;
            reportPlaybackFailure(error);
        }
    }

    if (state.currentTrack.kind !== "radio") syncBrowseToTrack(state.currentTrack);
    updateUI({ playbackOnly: true });
}

function prefetchUpcomingPlaybackTracks() {
    const upcoming = [];
    const visited = new Set([state.playbackIndex]);
    let index = state.playbackIndex;
    for (let count = 0; count < 3; count += 1) {
        index = playbackStep(state.playbackOrder, index, 1, state.settings.repeatMode, true);
        if (index === null || visited.has(index)) break;
        visited.add(index);
        const track = state.playbackQueue[index];
        if (isServerCachedTrack(track)) upcoming.push(track.id);
    }
    playbackDecisions.prefetch(upcoming);
}

async function cmdPlayPause() {
    // If a track is already loaded, toggle audio play/pause regardless of
    // what's currently centered in the naviglassplayer. This prevents the button
    // from accidentally starting a new track when the user browsed away.
    if (state.currentTrack && elements.audioPlayer.src) {
        const loadId = playbackLoadId;
        const source = elements.audioPlayer.src;
        if (elements.audioPlayer.paused) {
            playbackIntentPlaying = true;
            await elements.audioPlayer.play().catch(async (error) => {
                if (loadId !== playbackLoadId || source !== elements.audioPlayer.src) return;
                if (error?.name === "NotSupportedError" && await fallbackToCompatibleStream(error)) return;
                if (error?.name !== "AbortError") {
                    playbackIntentPlaying = false;
                    reportPlaybackFailure(error);
                }
            });
        } else {
            playbackIntentPlaying = false;
            clearStreamCacheHandoffTimer();
            elements.audioPlayer.pause();
        }
        return;
    }

    // Nothing playing yet — start playback of the currently centered entry.
    const entry = getCurrentBrowseEntry();
    if (!entry) {
        return;
    }
    const context = await getPlaybackContextForEntry(entry);
    if (!context.tracks.length) {
        flashStatus("No tracks available for this item.", 2200);
        return;
    }

    await playTrackList(context.tracks, context.startIndex, context.key);
    if (state.drawerOpen) {
        setSongsDrawerOpen(false);
    }
}

async function cmdPlaySelectedEntry() {
    const requestId = ++browsePlayRequestId;
    const context = await getPlaybackContextForEntry(getCurrentBrowseEntry());
    if (requestId !== browsePlayRequestId) return;
    if (!context.tracks.length) {
        flashStatus("No tracks available for this item.", 2200);
        return;
    }
    await playTrackList(context.tracks, context.startIndex, context.key);
}

function isEntryCurrentlyPlaying(entry) {
    if (!entry || !state.currentTrack) {
        return false;
    }

    if (entry.kind === "album") {
        return entry.id === state.currentTrack.albumId;
    }

    if (entry.kind === "radio") {
        return entry.id === state.currentTrack.id || entry.streamUrl === state.currentTrack.streamUrl;
    }

    return entry.id === state.currentTrack.id;
}

function updatePlaybackModeControls() {
    const repeatMode = state.settings.repeatMode;
    const repeatLabel = `Repeat ${repeatMode === "song" ? "Song" : repeatMode === "all" ? "All" : "Off"}`;
    elements.btnRepeat.title = repeatLabel;
    elements.btnRepeat.setAttribute("aria-label", repeatLabel);
    elements.btnRepeat.setAttribute("aria-pressed", String(repeatMode !== "off"));
    elements.btnRepeat.classList.toggle("is-active", repeatMode !== "off");
    elements.repeatSongMark.classList.toggle("hidden", repeatMode !== "song");
    const shuffleLabel = `Shuffle ${state.settings.shuffle ? "On" : "Off"}`;
    elements.btnShuffle.title = shuffleLabel;
    elements.btnShuffle.setAttribute("aria-label", shuffleLabel);
    elements.btnShuffle.setAttribute("aria-pressed", String(state.settings.shuffle));
    elements.btnShuffle.classList.toggle("is-active", state.settings.shuffle);
}

function cycleRepeatMode() {
    state.settings.repeatMode = nextRepeatMode(state.settings.repeatMode);
    saveSettings();
    updatePlaybackModeControls();
    updatePlaybackSummary();
    prefetchUpcomingPlaybackTracks();
}

function toggleShuffleMode() {
    state.settings.shuffle = !state.settings.shuffle;
    state.playbackOrder = buildPlaybackOrder(state.playbackQueue.length, state.playbackIndex, state.settings.shuffle);
    saveSettings();
    updatePlaybackModeControls();
    updatePlaybackSummary();
    prefetchUpcomingPlaybackTracks();
}

async function cmdPrev() {
    if (state.playbackQueue.length === 0) {
        return;
    }
    const previousIndex = playbackStep(state.playbackOrder, state.playbackIndex, -1, state.settings.repeatMode);
    if (previousIndex !== null) {
        await playTrackList(state.playbackQueue, previousIndex, state.playbackQueueKey);
    } else {
        if (!state.settings.shuffle && await playAdjacentBrowseEntry(state.currentTrack, -1)) {
            return;
        }
        await cmdSeek(0);
        updatePlaybackStripUI();
    }
}

async function cmdNext({ automatic = false } = {}) {
    if (state.playbackQueue.length === 0) {
        return;
    }
    const nextIndex = playbackStep(state.playbackOrder, state.playbackIndex, 1, state.settings.repeatMode, automatic);
    if (nextIndex !== null) {
        await playTrackList(state.playbackQueue, nextIndex, state.playbackQueueKey);
    } else {
        if (!state.settings.shuffle && await playAdjacentBrowseEntry(state.currentTrack, 1)) {
            return;
        }
        playbackIntentPlaying = false;
        clearStreamCacheHandoffTimer();
        elements.audioPlayer.pause();
        await cmdSeek(0);
        playbackState.playing = false;
        updatePlaybackStripUI();
        updateUI();
    }
}

function previewSeekFromClientX(clientX) {
    const rect = elements.seekTrack.getBoundingClientRect();
    if (rect.width <= 0) {
        return 0;
    }
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const nextElapsed = getSeekDuration() * ratio;
    playbackState.elapsed = nextElapsed;
    playbackState.timelineUpdatedAt = Date.now();
    updatePlaybackStripUI();
    return nextElapsed;
}

function getSeekDuration() {
    return streamDuration(elements.audioPlayer.duration,
        Number(state.currentTrack?.duration || playbackState.duration || 0), playbackStreamOffset);
}

function didAudioEndEarly() {
    if (!state.currentTrack || state.currentTrack.kind === "radio") {
        return false;
    }
    const expectedDuration = Number(state.currentTrack.duration || playbackState.duration || 0);
    const elapsed = streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
    return expectedDuration > 30 && elapsed > 0 && elapsed < expectedDuration - 8;
}

function getTrackRecoveryKey(track = state.currentTrack) {
    return pickText(track?.id, track?.streamUrl, track?.previewUrl, track?.key);
}

function reportPlaybackFailure(error) {
    if (error?.name === "AbortError") return;
    playbackIntentPlaying = false;
    playbackState.playing = false;
    pendingSeek = null;
    window.clearTimeout(seekRetryTimerId);
    clearStreamCacheHandoffTimer();
    elements.audioPlayer.pause();
    updateUI();
    if (error?.name === "NotAllowedError") {
        flashStatus("Browser playback was blocked.", 2200);
    } else if (error?.name === "NotSupportedError") {
        flashStatus("This audio format is not supported here.", 2400);
    } else {
        flashStatus("Could not load this song.", 2200);
    }
    console.error(error);
}

function setAudioCurrentTime(seconds) {
    if (!Number.isFinite(seconds)) {
        return streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
    }
    const duration = getSeekDuration();
    const target = duration > 0 ? clamp(seconds, 0, duration) : Math.max(0, seconds);
    try {
        elements.audioPlayer.currentTime = Math.max(0, target - playbackStreamOffset);
    } catch {
        return streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
    }
    playbackState.elapsed = target;
    playbackState.timelineUpdatedAt = Date.now();
    updatePlaybackStripUI();
    return target;
}

function waitForAudioReady(timeoutMs = 1800) {
    if (elements.audioPlayer.readyState >= 1) return Promise.resolve();
    return new Promise((resolve) => {
        let settled = false;
        const done = () => {
            if (settled) {
                return;
            }
            settled = true;
            window.clearTimeout(timeoutId);
            elements.audioPlayer.removeEventListener("loadedmetadata", done);
            elements.audioPlayer.removeEventListener("canplay", done);
            resolve();
        };
        const timeoutId = window.setTimeout(done, timeoutMs);
        elements.audioPlayer.addEventListener("loadedmetadata", done, { once: true });
        elements.audioPlayer.addEventListener("canplay", done, { once: true });
    });
}

function scheduleSeekCommitCheck(target) {
    const trackKey = getTrackRecoveryKey();
    if (!trackKey || state.currentTrack?.kind === "radio") {
        return;
    }
    const prepareId = seekPrepareId;
    window.clearTimeout(seekRetryTimerId);
    seekRetryTimerId = window.setTimeout(async () => {
        seekRetryTimerId = 0;
        if (prepareId !== seekPrepareId || !pendingSeek || getTrackRecoveryKey() !== trackKey) {
            return;
        }
        if (!needsSeekRecovery(elements.audioPlayer, target - playbackStreamOffset)
            && (!hasPlaybackDecision() || elements.audioPlayer.readyState >= 3)) {
            pendingSeek = null;
            updatePlaybackStripUI();
            scheduleStreamCacheHandoff();
            return;
        }
        if (hasPlaybackDecision()) {
            if (!playbackDecision.canDirectPlay) await restartTranscodedAt(target, prepareId);
            return;
        }
        // An original file can fetch the requested range directly; reloading it
        // would cancel that request and throw away its progressive buffer.
        if (serverStreamParams(state.currentTrack).format === "raw") return;
        flashStatus("Seeking...", 1800);
        if (isServerCachedTrack(state.currentTrack)) {
            const ready = await waitForServerStreamCacheReady(state.currentTrack, prepareId);
            if (!ready || prepareId !== seekPrepareId || !pendingSeek || getTrackRecoveryKey() !== trackKey) {
                if (!ready && prepareId === seekPrepareId && pendingSeek) {
                    pendingSeek = null;
                    updatePlaybackStripUI();
                    flashStatus("Could not prepare this seek. Please try again.", 2200);
                }
                return;
            }
        }
        if (!pendingSeek || !needsSeekRecovery(elements.audioPlayer, target)) return;
        elements.audioPlayer.preload = "auto";
        elements.audioPlayer.src = isServerCachedTrack(state.currentTrack)
            ? cacheReadyPlaybackUrl(state.currentTrack) : playbackUrl(state.currentTrack);
        elements.audioPlayer.load();
        await waitForAudioReady(3200);
        if (prepareId !== seekPrepareId || !pendingSeek || getTrackRecoveryKey() !== trackKey) {
            return;
        }
        setAudioCurrentTime(target);
        if (playbackIntentPlaying) {
            await elements.audioPlayer.play().catch((error) => {
                if (error?.name !== "AbortError") {
                    reportPlaybackFailure(error);
                }
            });
        }
    }, 1200);
}

async function recoverInterruptedTrackPlayback() {
    const track = state.currentTrack;
    const loadId = playbackLoadId;
    if (!track || track.kind === "radio") {
        return false;
    }
    const trackKey = getTrackRecoveryKey(track);
    if (!trackKey) {
        return false;
    }
    if (streamRecoveryTrackKey !== trackKey) {
        streamRecoveryTrackKey = trackKey;
        streamRecoveryAttempts = 0;
    }
    if (streamRecoveryAttempts >= (hasPlaybackDecision() ? 1 : 2)) {
        return false;
    }
    streamRecoveryAttempts += 1;

    const resumeAt = Math.max(
        0,
        Number(pendingSeek?.target ?? streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset))
    );
    try {
        if (hasPlaybackDecision()) {
            playbackDecisions.invalidate(track.id);
            const decision = await playbackDecisions.resolve(track.id, playbackCompatibility);
            if (loadId !== playbackLoadId) return true;
            playbackDecision = decision;
            playbackStreamOffset = decision?.canTranscode && !decision.canDirectPlay ? Math.floor(resumeAt) : 0;
        }
        if (loadId !== playbackLoadId) return true;
        elements.audioPlayer.preload = "auto";
        elements.audioPlayer.src = playbackUrl(track);
        elements.audioPlayer.load();
        if (resumeAt > 0) {
            await waitForAudioReady();
            if (loadId !== playbackLoadId) return true;
            setAudioCurrentTime(resumeAt);
        }
        if (playbackIntentPlaying) await elements.audioPlayer.play();
        return true;
    } catch (error) {
        if (loadId !== playbackLoadId) return true;
        if (error?.name !== "AbortError") {
            console.error(error);
        }
        return false;
    }
}

async function fallbackToCompatibleStream(error = elements.audioPlayer.error) {
    const track = state.currentTrack;
    const trackKey = getTrackRecoveryKey(track);
    const loadId = playbackLoadId;
    if (playbackFallback?.loadId === loadId) return playbackFallback.promise;
    if (!isServerCachedTrack(track) || playbackCompatibility
        || !(error?.name === "NotSupportedError" || [3, 4].includes(error?.code))) return false;
    const resumeAt = pendingSeek?.target ?? streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
    playbackCompatibility = true;
    const promise = (async () => {
        try {
            const decision = await playbackDecisions.resolve(track.id, true);
            if (loadId !== playbackLoadId || getTrackRecoveryKey() !== trackKey) return true;
            playbackDecision = decision;
            playbackStreamOffset = decision?.canTranscode && !decision.canDirectPlay ? Math.floor(resumeAt) : 0;
            nativeStreamFallbackKeys.add(`${state.settings.serverUrl}|${track.id}`);
            elements.audioPlayer.src = playbackUrl(track);
            elements.audioPlayer.load();
            if (resumeAt > 0) {
                await waitForAudioReady(3200);
                if (loadId !== playbackLoadId) return true;
                setAudioCurrentTime(resumeAt);
            }
            if (playbackIntentPlaying) await elements.audioPlayer.play();
            return true;
        } catch (fallbackError) {
            if (loadId === playbackLoadId) reportPlaybackFailure(fallbackError);
            return true;
        } finally {
            if (playbackFallback?.loadId === loadId) playbackFallback = null;
        }
    })();
    playbackFallback = { loadId, promise };
    return promise;
}

async function restartTranscodedAt(target, prepareId) {
    const track = state.currentTrack;
    const loadId = playbackLoadId;
    try {
        const decision = await playbackDecisions.resolve(track.id, playbackCompatibility);
        if (loadId !== playbackLoadId || prepareId !== seekPrepareId) return;
        if (!decision?.canTranscode || decision.canDirectPlay) return;
        elements.audioPlayer.pause();
        playbackDecision = decision;
        playbackStreamOffset = Math.floor(target);
        pendingSeek = { target, prepareId, trackKey: getTrackRecoveryKey(track), serverOffset: true };
        elements.audioPlayer.src = playbackUrl(track);
        const source = elements.audioPlayer.src;
        elements.audioPlayer.load();
        playbackState.elapsed = target;
        updatePlaybackStripUI();
        flashStatus("Seeking...", 1400);
        // Metadata applies the sub-second remainder; do not seek through all
        // the preceding audio in the newly opened, offset-relative stream.
        if (playbackIntentPlaying) {
            await elements.audioPlayer.play().catch(async (error) => {
                if (loadId !== playbackLoadId || prepareId !== seekPrepareId || source !== elements.audioPlayer.src) return;
                if (error?.name === "NotSupportedError" && await fallbackToCompatibleStream(error)) return;
                reportPlaybackFailure(error);
            });
        }
    } catch (error) {
        if (loadId === playbackLoadId && prepareId === seekPrepareId) reportPlaybackFailure(error);
    }
}

function completePendingSeek() {
    if (!pendingSeek || pendingSeek.serverOffset || elements.audioPlayer.seeking || elements.audioPlayer.readyState < 3
        || pendingSeek.prepareId !== seekPrepareId || pendingSeek.trackKey !== getTrackRecoveryKey()
        || Math.abs(streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset) - pendingSeek.target) > 2) return;
    pendingSeek = null;
    window.clearTimeout(seekRetryTimerId);
    playbackState.elapsed = streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
    updatePlaybackStripUI();
    scheduleStreamCacheHandoff();
}

async function cmdSeek(seconds) {
    if (!Number.isFinite(seconds)) {
        return;
    }
    const duration = getSeekDuration();
    if (duration <= 0) {
        return;
    }
    const trackAtSeek = state.currentTrack;
    const trackKey = getTrackRecoveryKey(trackAtSeek);
    const prepareId = seekPrepareId + 1;
    seekPrepareId = prepareId;
    window.clearTimeout(seekRetryTimerId);
    clearStreamCacheHandoffTimer();
    const shouldResume = !elements.audioPlayer.paused || playbackIntentPlaying;
    playbackIntentPlaying = shouldResume;
    const target = clamp(seconds, 0, duration);
    pendingSeek = { target, prepareId, trackKey };
    playbackState.elapsed = target;
    playbackState.timelineUpdatedAt = Date.now();
    updatePlaybackStripUI();

    if (hasPlaybackDecision() && needsServerOffsetSeek(playbackDecision, elements.audioPlayer, target, playbackStreamOffset)) {
        await restartTranscodedAt(target, prepareId);
        return;
    }

    if (usesCachedPlaybackRoute(trackAtSeek) && serverStreamParams(trackAtSeek).format !== "raw"
        && !isTimeInRanges(elements.audioPlayer.buffered, target)
        && streamCacheReadyKeys.has(serverStreamCacheKey(trackAtSeek))) {
        elements.audioPlayer.src = cacheReadyPlaybackUrl(trackAtSeek);
        elements.audioPlayer.load();
        await waitForAudioReady(3200);
        if (prepareId !== seekPrepareId || getTrackRecoveryKey() !== trackKey) return;
        streamCacheHandoffDoneKeys.add(trackKey);
    }
    setAudioCurrentTime(target);
    scheduleSeekCommitCheck(target);
    if (shouldResume && playbackIntentPlaying) {
        const source = elements.audioPlayer.src;
        await elements.audioPlayer.play().catch(async (error) => {
            if (prepareId !== seekPrepareId || getTrackRecoveryKey() !== trackKey || source !== elements.audioPlayer.src) return;
            if (error?.name === "NotSupportedError" && await fallbackToCompatibleStream(error)) return;
            if (error?.name !== "AbortError") {
                playbackIntentPlaying = false;
                reportPlaybackFailure(error);
            }
        });
    }
}

function syncVolumeFromSlider() {
    const nextVolume = clamp(Number(elements.volumeSlider.value || 0), 0, 100);
    playbackState.volume = nextVolume;
    elements.audioPlayer.volume = nextVolume / 100;
    elements.audioPlayer.muted = nextVolume <= 0;
    updatePlaybackStripUI();
}

function mutateTrackCollection(collection, trackId, mutator) {
    for (const track of collection) {
        if (track?.id === trackId) {
            mutator(track);
        }
    }
}

function updateTrackEverywhere(trackId, mutator) {
    mutateTrackCollection(browseEntries, trackId, mutator);
    for (const entry of browseEntries) {
        if (Array.isArray(entry?.groupTracks)) {
            mutateTrackCollection(entry.groupTracks, trackId, mutator);
        }
    }
    mutateTrackCollection(state.playbackQueue, trackId, mutator);
    if (Array.isArray(state.drawerContext?.items)) {
        for (const item of state.drawerContext.items) {
            if (item?.track?.id === trackId) {
                mutator(item.track);
            }
        }
    }
    if (state.currentTrack?.id === trackId) {
        mutator(state.currentTrack);
    }
    for (const cached of state.detailsCache.values()) {
        if (Array.isArray(cached?.tracks)) {
            mutateTrackCollection(cached.tracks, trackId, mutator);
        }
    }
}

function updateAlbumEverywhere(albumId, mutator) {
    const normalizedId = String(albumId || "");
    if (!normalizedId) {
        return;
    }
    for (const entry of browseEntries) {
        if (
            entry?.kind === "album" &&
            (String(entry.id || "") === normalizedId ||
                (Array.isArray(entry.groupAlbumIds) && entry.groupAlbumIds.map(String).includes(normalizedId)))
        ) {
            mutator(entry);
        }
    }
    if (String(state.drawerContext?.albumId || "") === normalizedId) {
        mutator(state.drawerContext);
    }
    const albumKey = `album:${normalizedId}`;
    const cachedAlbum = state.detailsCache.get(albumKey);
    if (cachedAlbum) {
        mutator(cachedAlbum);
    }
}

function resolveAlbumIdsForFavouriteMutation(albumId, entry = null) {
    const normalizedId = String(albumId || "");
    const ids = new Set();
    if (normalizedId) {
        ids.add(normalizedId);
    }
    const candidates = [entry, getCurrentBrowseEntry()].filter(Boolean);
    for (const item of candidates) {
        if (
            Array.isArray(item.groupAlbumIds) &&
            (item === entry ||
                String(item.id || "") === normalizedId ||
                item.groupAlbumIds.map(String).includes(normalizedId))
        ) {
            for (const id of item.groupAlbumIds) {
                if (id) {
                    ids.add(String(id));
                }
            }
        }
    }
    return [...ids];
}

function trackFavouriteMutationPromise(mutationKey, work) {
    const promise = Promise.resolve().then(work).finally(() => {
        if (pendingFavouriteMutationPromises.get(mutationKey) === promise) {
            pendingFavouriteMutationPromises.delete(mutationKey);
        }
    });
    pendingFavouriteMutationPromises.set(mutationKey, promise);
    return promise;
}

async function toggleTrackFavourite(track) {
    if (!track?.id) {
        return;
    }
    const trackId = String(track.id);
    const mutationKey = `track:${trackId}`;
    if (pendingFavouriteMutations.has(mutationKey)) {
        return;
    }
    const nextStarred = !track.starred;
    const albumId = String(track.albumId || track.drawerAlbumId || state.drawerContext?.albumId || "");
    pendingFavouriteMutations.add(mutationKey);
    if (liveStarredTrackIds) {
        if (nextStarred) liveStarredTrackIds.add(trackId);
        else liveStarredTrackIds.delete(trackId);
    }
    if (albumId) {
        mutatedFavouriteAlbumIds.add(albumId);
    }
    invalidateBrowseEntryCache();
    updateTrackEverywhere(trackId, (item) => {
        item.starred = nextStarred;
    });
    updateBrowseMenuCounts();
    renderSongsDrawer();
    updateBrowseSummary();
    try {
        await trackFavouriteMutationPromise(mutationKey, () =>
            fetchJson(nextStarred ? "/rest/star.view" : "/rest/unstar.view", { id: trackId })
        );
        invalidateBrowseEntryCache();
        if (isLiveFavouriteBrowseMode(state.browseMode)) {
            await reloadBrowseEntries({ animate: false });
        }
        flashStatus(nextStarred ? `Starred ${track.title}` : `Removed star from ${track.title}`);
    } catch (error) {
        if (liveStarredTrackIds) {
            if (nextStarred) liveStarredTrackIds.delete(trackId);
            else liveStarredTrackIds.add(trackId);
        }
        updateTrackEverywhere(trackId, (item) => {
            item.starred = !nextStarred;
        });
        updateBrowseMenuCounts();
        renderSongsDrawer();
        updateBrowseSummary();
        flashStatus(`Could not update favourite: ${error?.message || error}`, 2600);
    } finally {
        pendingFavouriteMutations.delete(mutationKey);
    }
}

async function toggleAlbumFavourite(albumEntry) {
    const albumId = String(albumEntry?.id || albumEntry?.albumId || "");
    if (!albumId) {
        return;
    }
    const mutationKey = `album:${albumId}`;
    if (pendingFavouriteMutations.has(mutationKey)) {
        return;
    }
    const nextStarred = !albumEntry.starred;
    const albumIds = resolveAlbumIdsForFavouriteMutation(albumId, albumEntry);
    pendingFavouriteMutations.add(mutationKey);
    for (const id of albumIds) {
        mutatedFavouriteAlbumIds.add(id);
        if (liveStarredAlbumIds) {
            if (nextStarred) liveStarredAlbumIds.add(id);
            else liveStarredAlbumIds.delete(id);
        }
        updateAlbumEverywhere(id, (item) => {
            item.starred = nextStarred;
            item.albumStarred = nextStarred;
        });
    }
    invalidateBrowseEntryCache();
    updateBrowseMenuCounts();
    renderSongsDrawer();
    updateBrowseSummary();
    try {
        await trackFavouriteMutationPromise(mutationKey, () =>
            Promise.all(albumIds.map((id) =>
                fetchJson(nextStarred ? "/rest/star.view" : "/rest/unstar.view", { albumId: id })
            ))
        );
        invalidateBrowseEntryCache();
        if (isLiveFavouriteBrowseMode(state.browseMode)) {
            await reloadBrowseEntries({ animate: false });
        }
        flashStatus(nextStarred ? `Favourited album ${albumEntry.title}` : `Removed favourite from album ${albumEntry.title}`);
    } catch (error) {
        for (const id of albumIds) {
            if (liveStarredAlbumIds) {
                if (nextStarred) liveStarredAlbumIds.delete(id);
                else liveStarredAlbumIds.add(id);
            }
            updateAlbumEverywhere(id, (item) => {
                item.starred = !nextStarred;
                item.albumStarred = !nextStarred;
            });
        }
        updateBrowseMenuCounts();
        renderSongsDrawer();
        updateBrowseSummary();
        flashStatus(`Could not update favourite: ${error?.message || error}`, 2600);
    } finally {
        pendingFavouriteMutations.delete(mutationKey);
        renderSongsDrawer();
    }
}

async function toggleDrawerAlbumFavourite() {
    const albumId = String(state.drawerContext?.albumId || "");
    if (!albumId) {
        return;
    }
    const mutationKey = `album:${albumId}`;
    if (pendingFavouriteMutations.has(mutationKey)) {
        return;
    }
    const nextStarred = !state.drawerContext.albumStarred;
    const title = state.drawerContext.title;
    const albumIds = resolveAlbumIdsForFavouriteMutation(albumId);
    pendingFavouriteMutations.add(mutationKey);
    for (const id of albumIds) {
        mutatedFavouriteAlbumIds.add(id);
        if (liveStarredAlbumIds) {
            if (nextStarred) liveStarredAlbumIds.add(id);
            else liveStarredAlbumIds.delete(id);
        }
        updateAlbumEverywhere(id, (item) => {
            item.starred = nextStarred;
            item.albumStarred = nextStarred;
        });
    }
    invalidateBrowseEntryCache();
    updateBrowseMenuCounts();
    renderSongsDrawer();
    updateBrowseSummary();
    try {
        await trackFavouriteMutationPromise(mutationKey, () =>
            Promise.all(albumIds.map((id) =>
                fetchJson(nextStarred ? "/rest/star.view" : "/rest/unstar.view", { albumId: id })
            ))
        );
        invalidateBrowseEntryCache();
        if (isLiveFavouriteBrowseMode(state.browseMode)) {
            await reloadBrowseEntries({ animate: false });
        }
        flashStatus(nextStarred ? `Favourited album ${title}` : `Removed favourite from album ${title}`);
    } catch (error) {
        for (const id of albumIds) {
            if (liveStarredAlbumIds) {
                if (nextStarred) liveStarredAlbumIds.delete(id);
                else liveStarredAlbumIds.add(id);
            }
            updateAlbumEverywhere(id, (item) => {
                item.starred = !nextStarred;
                item.albumStarred = !nextStarred;
            });
        }
        updateBrowseMenuCounts();
        renderSongsDrawer();
        updateBrowseSummary();
        flashStatus(`Could not update favourite: ${error?.message || error}`, 2600);
    } finally {
        pendingFavouriteMutations.delete(mutationKey);
        renderSongsDrawer();
    }
}

async function getAlbumTracks(albumEntry) {
    const albumId = String(albumEntry?.id || albumEntry?.albumId || "");
    if (!albumId) {
        return [];
    }
    const album = await ensureAlbumDetails(albumId);
    return album.tracks || [];
}

async function createPlaylistWithTrack(track) {
    if (!track?.id) {
        return;
    }
    const name = window.prompt("New playlist name:", "");
    if (!name || !name.trim()) {
        return;
    }
    const trimmed = name.trim();
    try {
        await fetchJson("/rest/createPlaylist.view", {
            name: trimmed,
            songId: track.id,
        });
    } catch (error) {
        flashStatus(`Failed to create playlist: ${error?.message || error}`);
        return;
    }
    invalidateBrowseEntryCache(BROWSE_MODE.PLAYLIST);
    await ensurePlaylistOptions(true);
    renderBrowseMenus();
    flashStatus(`Created playlist "${trimmed}" and added ${track.title}`);
}

async function createPlaylistWithAlbum(albumEntry) {
    const tracks = await getAlbumTracks(albumEntry);
    if (!tracks.length) {
        flashStatus("No album songs available to add");
        return;
    }
    const name = window.prompt("New playlist name:", albumEntry?.title || "");
    if (!name || !name.trim()) {
        return;
    }
    const trimmed = name.trim();
    try {
        await fetchJson("/rest/createPlaylist.view", {
            name: trimmed,
            songId: tracks[0].id,
        });
        await ensurePlaylistOptions(true);
        const playlist = state.playlistOptions.find((item) => item.title === trimmed);
        if (playlist) {
            for (const track of tracks.slice(1)) {
                await fetchJson("/rest/updatePlaylist.view", {
                    playlistId: playlist.id,
                    songIdToAdd: track.id,
                });
            }
        }
    } catch (error) {
        flashStatus(`Failed to create playlist: ${error?.message || error}`);
        return;
    }
    invalidateBrowseEntryCache(BROWSE_MODE.PLAYLIST);
    await ensurePlaylistOptions(true);
    renderBrowseMenus();
    flashStatus(`Created playlist "${trimmed}" and added ${albumEntry?.title || "album"}`);
}

async function addTrackToPlaylist(track, playlistId) {
    if (!track?.id || !playlistId) {
        return;
    }
    const playlistKey = String(playlistId);
    const playlist = await ensurePlaylistDetails(playlistKey);
    if (playlist.tracks.some((playlistTrack) => tracksReferToSameSong(playlistTrack, track))) {
        flashStatus(`${track.title} is already in ${playlist.title || "playlist"}`);
        return;
    }
    showStatus(`Adding ${track.title}...`);
    try {
        await fetchJson("/rest/updatePlaylist.view", {
            playlistId: playlistKey,
            songIdToAdd: track.id,
        });
    } catch (error) {
        hideStatus();
        flashStatus(`Could not add song: ${error?.message || error}`, 2600);
        return;
    }
    invalidateBrowseEntryCache(BROWSE_MODE.PLAYLIST);
    const playlistTrack = {
        ...track,
        playlistId: playlistKey,
        playlistName: playlist.title,
        playlistIndex: playlist.tracks.length,
    };
    playlist.tracks.push(playlistTrack);
    const playlistOption = state.playlistOptions.find((option) => option.id === playlistKey);
    if (playlistOption) {
        playlistOption.songCount = playlist.tracks.length;
        playlistOption.subtitle = formatSongCount(playlist.tracks.length);
    }
    const membershipKey = getTrackPlaylistMembershipCacheKey(track);
    const memberships = new Map(playlistMembershipCache.get(membershipKey) || []);
    memberships.set(playlistKey, {
        playlistId: playlistKey,
        index: playlist.tracks.length - 1,
        title: playlist.title || playlistOption?.title || "playlist",
    });
    playlistMembershipCache.set(membershipKey, memberships);
    renderBrowseMenus();
    flashStatus(`Added ${track.title} to ${playlist.title || "playlist"}`);
}

async function addAlbumToPlaylist(albumEntry, playlistId) {
    if (!playlistId) {
        return;
    }
    const tracks = await getAlbumTracks(albumEntry);
    if (!tracks.length) {
        flashStatus("No album songs available to add");
        return;
    }
    const playlistKey = String(playlistId);
    state.detailsCache.delete(`playlist:${playlistKey}`);
    const playlist = await ensurePlaylistDetails(playlistKey);
    const tracksToAdd = [];
    const knownTracks = [...playlist.tracks];
    for (const track of tracks) {
        if (!track.id || knownTracks.some((knownTrack) => tracksReferToSameSong(knownTrack, track))) {
            continue;
        }
        tracksToAdd.push(track);
        knownTracks.push(track);
    }
    if (!tracksToAdd.length) {
        flashStatus(`${albumEntry?.title || "Album"} is already in ${playlist.title || "playlist"}`);
        return;
    }
    for (const track of tracksToAdd) {
        await fetchJson("/rest/updatePlaylist.view", {
            playlistId: playlistKey,
            songIdToAdd: track.id,
        });
    }
    invalidateBrowseEntryCache(BROWSE_MODE.PLAYLIST);
    state.detailsCache.delete(`playlist:${playlistKey}`);
    for (const track of tracks) {
        clearTrackPlaylistMembershipCache(track);
    }
    await ensurePlaylistOptions(true);
    const skippedCount = tracks.length - tracksToAdd.length;
    flashStatus(
        skippedCount > 0
            ? `Added ${tracksToAdd.length} new songs to ${playlist.title || "playlist"}`
            : `Added ${albumEntry?.title || "album"} to ${playlist.title || "playlist"}`
    );
}

async function removeTrackFromPlaylist(track, playlistId, songIndex) {
    const playlistKey = String(playlistId || "");
    const removeIndex = Number(songIndex);
    if (!track?.id || !playlistKey || !Number.isInteger(removeIndex) || removeIndex < 0) {
        return;
    }
    const playlist = state.playlistOptions.find((item) => item.id === playlistKey);
    await fetchJson("/rest/updatePlaylist.view", {
        playlistId: playlistKey,
        songIndexToRemove: removeIndex,
    });
    invalidateBrowseEntryCache(BROWSE_MODE.PLAYLIST);
    state.detailsCache.delete(`playlist:${playlistKey}`);
    clearTrackPlaylistMembershipCache(track);
    const refreshedPlaylist = await ensurePlaylistDetails(playlistKey);
    if (String(state.drawerContext.playlistId || "") === playlistKey) {
        state.drawerContext = {
            ...state.drawerContext,
            title: refreshedPlaylist.title,
            subtitle: `${refreshedPlaylist.tracks.length} ${refreshedPlaylist.tracks.length === 1 ? "song" : "songs"}`,
            playlistId: refreshedPlaylist.id,
            playlistName: refreshedPlaylist.title,
            items: sortDrawerItemsAtoZ(
                refreshedPlaylist.tracks.map((playlistTrack, index) => ({ track: playlistTrack, index }))
            ),
            loading: false,
        };
    }
    if (state.browseMode === BROWSE_MODE.PLAYLIST && String(state.settings.selectedPlaylistId) === playlistKey) {
        await reloadBrowseEntries({ preferredKey: state.activeEntryKey });
    }
    await ensurePlaylistOptions(true);
    renderBrowseMenus();
    renderSongsDrawer();
    updateUI();
    flashStatus(`Removed ${track.title} from ${playlist?.title || "playlist"}`);
}

async function handleSongAction(action, index, extra = {}) {
    const item = state.drawerContext.items[index];
    const track = item?.track;
    if (!track) {
        return;
    }

    if (action === "play-song") {
        if (track.kind === "radio") {
            const context = await getPlaybackContextForEntry(track);
            await playTrackList(context.tracks, context.startIndex, context.key);
            return;
        }
        await playTrackList(
            state.drawerContext.items.map((drawerItem) => drawerItem.track),
            index,
            state.drawerContext.key
        );
        return;
    }

    if (action === "toggle-song-menu") {
        state.activeSongMenuIndex = state.activeSongMenuIndex === index ? null : index;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        return;
    }

    if (action === "add-to-playlist") {
        await ensurePlaylistOptions();
        state.activeSongMenuIndex = index;
        state.activeSongMenuMode = "playlist-picker";
        renderSongsDrawer();
        loadTrackPlaylistMemberships(track).then(() => {
            if (state.activeSongMenuIndex === index && state.activeSongMenuMode === "playlist-picker") {
                renderSongsDrawer();
            }
        }).catch((error) => console.warn("Could not check playlist memberships", error));
        return;
    }

    if (action === "back-song-menu") {
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        return;
    }

    if (action === "select-playlist-target") {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        await addTrackToPlaylist(track, extra.playlistId);
        return;
    }

    if (action === "remove-from-playlist-target") {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        await removeTrackFromPlaylist(track, extra.playlistId, Number(extra.playlistIndex));
        return;
    }

    if (action === "remove-from-playlist") {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        await removeTrackFromPlaylist(track, state.drawerContext.playlistId, item.index);
        return;
    }

    if (action === "remove-radio-station") {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        await removeSavedRadioStation(track);
        return;
    }

    if (action === "create-playlist") {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        await createPlaylistWithTrack(track);
        return;
    }

    if (action === "toggle-favourite") {
        state.activeSongMenuIndex = null;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
        await toggleTrackFavourite(track);
        return;
    }

    if (action === "more-info") {
        state.activeSongMenuMode = "actions";
        await showMoreInfoForSubject({ type: "song", track }, index);
    }
}

async function handleInfoAction(action, extra = {}) {
    const subject = state.activeInfoMenuSubject || getInfoActionSubject();
    if (!subject) {
        state.activeInfoMenuMode = "closed";
        state.activeInfoMenuSubject = null;
        renderInfoActionMenu();
        return;
    }

    if (action === "toggle-info-menu") {
        const opening = state.activeInfoMenuMode === "closed";
        state.activeInfoMenuMode = opening ? "actions" : "closed";
        state.activeInfoMenuSubject = opening ? getInfoActionSubject() : null;
        renderInfoActionMenu();
        return;
    }

    if (action === "add-to-playlist") {
        await ensurePlaylistOptions();
        state.activeInfoMenuMode = "playlist-picker";
        renderInfoActionMenu();
        if (subject.type === "song") {
            const membershipKey = getTrackPlaylistMembershipCacheKey(subject.track);
            loadTrackPlaylistMemberships(subject.track).then(() => {
                const activeKey = state.activeInfoMenuSubject?.type === "song"
                    ? getTrackPlaylistMembershipCacheKey(state.activeInfoMenuSubject.track)
                    : "";
                if (state.activeInfoMenuMode === "playlist-picker" && activeKey === membershipKey) {
                    renderInfoActionMenu();
                }
            }).catch((error) => console.warn("Could not check playlist memberships", error));
        }
        return;
    }

    if (action === "back-info-menu") {
        state.activeInfoMenuMode = "actions";
        renderInfoActionMenu();
        return;
    }

    if (action === "select-playlist-target") {
        state.activeInfoMenuMode = "closed";
        renderInfoActionMenu();
        if (subject.type === "album") {
            await addAlbumToPlaylist(subject.entry, extra.playlistId);
        } else {
            await addTrackToPlaylist(subject.track, extra.playlistId);
        }
        return;
    }

    if (action === "remove-from-playlist-target") {
        state.activeInfoMenuMode = "closed";
        renderInfoActionMenu();
        if (subject.type === "song") {
            await removeTrackFromPlaylist(subject.track, extra.playlistId, Number(extra.playlistIndex));
        }
        return;
    }

    if (action === "remove-from-playlist") {
        const playlistRemovalContext = getInfoPlaylistRemovalContext(subject);
        state.activeInfoMenuMode = "closed";
        renderInfoActionMenu();
        if (playlistRemovalContext) {
            await removeTrackFromPlaylist(
                subject.track,
                playlistRemovalContext.playlistId,
                playlistRemovalContext.index
            );
        }
        return;
    }

    if (action === "remove-radio-station") {
        state.activeInfoMenuMode = "closed";
        state.activeInfoMenuSubject = null;
        renderInfoActionMenu();
        if (subject.type === "song" && subject.track?.kind === "radio") {
            await removeSavedRadioStation(subject.track);
        }
        return;
    }

    if (action === "create-playlist") {
        state.activeInfoMenuMode = "closed";
        renderInfoActionMenu();
        if (subject.type === "album") {
            await createPlaylistWithAlbum(subject.entry);
        } else {
            await createPlaylistWithTrack(subject.track);
        }
        return;
    }

    if (action === "toggle-favourite") {
        state.activeInfoMenuMode = "closed";
        renderInfoActionMenu();
        if (subject.type === "album") {
            await toggleAlbumFavourite(subject.entry);
        } else {
            await toggleTrackFavourite(subject.track);
        }
        return;
    }

    if (action === "more-info") {
        state.activeInfoMenuMode = "closed";
        state.activeInfoMenuSubject = null;
        await showMoreInfoForSubject(subject, browseEntries.indexOf(subject.track));
        renderInfoActionMenu();
    }
}

function handleSnap(index) {
    if (!browseEntries.length) {
        return;
    }
    if (state.pendingBrowseIndex != null && index !== state.pendingBrowseIndex) return;
    state.pendingBrowseIndex = null;
    state.browseIndex = clamp(index, 0, browseEntries.length - 1);
    state.activeEntryKey = browseEntries[state.browseIndex]?.key || null;
    state.activeInfoMenuMode = "closed";
    if (state.drawerOpen) {
        ensureDrawerContext();
    }
    ensureTextures();
    updateUI();
    positionInfoPanel();
    scheduleSnapBackToPlaying();
}

let snapBackTimerId = 0;

function clearSnapBackTimer() {
    if (snapBackTimerId) {
        window.clearTimeout(snapBackTimerId);
        snapBackTimerId = 0;
    }
}

function waitForNextPaint() {
    return new Promise((resolve) => {
        window.requestAnimationFrame(() => resolve());
    });
}

function isUserInspectingLibraryItem({ ignoreDropdown = false } = {}) {
    const infoPanelOpen = !elements.songInfoModal.classList.contains("hidden");
    return Boolean(
        infoPanelOpen ||
        state.infoTrackIndex != null ||
        state.activeInfoMenuMode !== "closed" ||
        state.drawerOpen ||
        (!ignoreDropdown && state.activeDropdown) ||
        state.searchOpen
    );
}

function scheduleSnapBackToPlaying() {
    clearSnapBackTimer();
    const currentTrackIsRadio = state.currentTrack?.kind === "radio";
    const shouldReturnToRadio = currentTrackIsRadio && state.browseMode !== BROWSE_MODE.RADIO;
    const ignoreDropdownForRadioReturn = shouldReturnToRadio;
    if (
        isUserInspectingLibraryItem({ ignoreDropdown: ignoreDropdownForRadioReturn }) ||
        state.browseMode === BROWSE_MODE.SEARCH ||
        !state.currentTrack ||
        !elements.audioPlayer ||
        elements.audioPlayer.paused
    ) {
        return;
    }
    if (shouldReturnToRadio) {
        snapBackTimerId = window.setTimeout(async () => {
            snapBackTimerId = 0;
            if (
                !state.currentTrack ||
                state.currentTrack.kind !== "radio" ||
                elements.audioPlayer.paused ||
                isUserInspectingLibraryItem({ ignoreDropdown: true })
            ) {
                return;
            }
            await setBrowseMode(BROWSE_MODE.RADIO, { animate: true, activeDropdown: null });
        }, 5000);
        return;
    }
    const playingKey = keyForTrackInCurrentMode(state.currentTrack);
    if (!playingKey) {
        return;
    }
    const currentKey = browseEntries[state.browseIndex]?.key || null;
    if (playingKey === currentKey) {
        return;
    }
    snapBackTimerId = window.setTimeout(() => {
        snapBackTimerId = 0;
        if (!state.currentTrack || elements.audioPlayer.paused || isUserInspectingLibraryItem()) {
            return;
        }
        const target = keyForTrackInCurrentMode(state.currentTrack);
        if (!target) {
            return;
        }
        const targetIndex = browseEntries.findIndex((entry) => entry.key === target);
        if (targetIndex < 0 || targetIndex === state.browseIndex) {
            return;
        }
        animateBrowseBackToTrack(state.currentTrack);
    }, 5000);
}

async function setBrowseMode(mode, { animate = false, activeDropdown = null } = {}) {
    if (state.searchOpen) {
        setSearchOpen(false);
    }
    if (state.connected && browseEntries.length) {
        setBrowseEntryCache(activeBrowseEntryCacheKey);
    }
    state.browseMode = mode;
    state.activeDropdown = activeDropdown;
    renderSearchPanel();
    renderBrowseMenus();
    await waitForNextPaint();
    if (!state.connected) {
        return;
    }
    saveSettings();
    await reloadBrowseEntries({ animate });
    renderBrowseMenus();
}

function navigateBrowseBy(delta) {
    if (!browseEntries.length) {
        return;
    }
    const nextIndex = clamp(state.browseIndex + delta, 0, browseEntries.length - 1);
    if (nextIndex === state.browseIndex) {
        return;
    }
    navigateBrowseToIndex(nextIndex);
}

function navigateBrowseToIndex(nextIndex) {
    if (!browseEntries.length) {
        return;
    }

    const clampedIndex = clamp(nextIndex, 0, browseEntries.length - 1);
    if (clampedIndex === state.browseIndex) {
        updateBrowseStripUI();
        return;
    }

    state.browseIndex = clampedIndex;
    state.pendingBrowseIndex = clampedIndex;
    state.activeEntryKey = browseEntries[clampedIndex]?.key || null;
    if (searchBase) {
        searchBase.selectedResultKey = state.activeEntryKey;
    }
    updateBrowseSummary();
    navigateTo(clampedIndex);
    ensureTextures(clampedIndex);
    if (state.drawerOpen) {
        ensureDrawerContext();
    }
}

function handleBrowseStripInput() {
    if (!browseEntries.length) {
        updateBrowseStripUI();
        return;
    }

    navigateBrowseToIndex(Math.round(Number(elements.browseStrip.value) || 0));
}

function setupBrowseHoldButton(button, direction) {
    let holdTimer = null;
    let repeatTimer = null;
    let pointerId = null;
    let suppressClick = false;
    let holdActive = false;

    const clearHold = () => {
        if (holdTimer != null) {
            window.clearTimeout(holdTimer);
            holdTimer = null;
        }
        if (repeatTimer != null) {
            window.clearInterval(repeatTimer);
            repeatTimer = null;
        }
        pointerId = null;
        holdActive = false;
    };

    const startHold = () => {
        clearHold();
        suppressClick = false;
        holdActive = true;
        holdTimer = window.setTimeout(() => {
            if (!holdActive) {
                return;
            }
            suppressClick = true;
            navigateBrowseBy(direction);
            repeatTimer = window.setInterval(() => navigateBrowseBy(direction), 130);
        }, 260);
    };

    button.addEventListener("pointerdown", (event) => {
        if (event.button != null && event.button !== 0) {
            return;
        }
        if (!browseEntries.length || button.disabled) {
            return;
        }
        startHold();
        pointerId = event.pointerId;
        if (typeof button.setPointerCapture === "function") {
            button.setPointerCapture(event.pointerId);
        }
    });

    button.addEventListener("pointerup", (event) => {
        if (pointerId != null && typeof button.releasePointerCapture === "function") {
            try {
                button.releasePointerCapture(pointerId);
            } catch {
                /* ignore */
            }
        }
        clearHold();
        if (suppressClick) {
            event.preventDefault();
            window.setTimeout(() => {
                suppressClick = false;
            }, 350);
        }
    });

    button.addEventListener("pointercancel", clearHold);
    button.addEventListener("mousedown", (event) => {
        if (window.PointerEvent || event.button !== 0) {
            return;
        }
        if (!browseEntries.length || button.disabled) {
            return;
        }
        startHold();
    });
    window.addEventListener("mouseup", () => {
        if (!window.PointerEvent) {
            clearHold();
        }
    });
    button.addEventListener("mouseleave", () => {
        if (!window.PointerEvent) {
            clearHold();
        }
    });
    button.addEventListener("click", (event) => {
        if (suppressClick) {
            event.preventDefault();
            event.stopPropagation();
            suppressClick = false;
            return;
        }
        navigateBrowseBy(direction);
    });
}

let radioPreviewReconnectTimer = 0;

function stopRadioNowPlaying() {
    window.clearTimeout(radioNowPlayingTimer);
    radioNowPlayingTimer = 0;
    radioNowPlayingRequest?.abort();
    radioNowPlayingRequest = null;
    radioNowPlayingTitle = "";
}

async function startRadioNowPlaying() {
    const station = state.currentTrack;
    if (station?.kind !== "radio" || !station.metadataUrl || !playbackState.playing ||
        elements.audioPlayer.paused || radioNowPlayingTimer || radioNowPlayingRequest) {
        return;
    }
    const controller = new AbortController();
    radioNowPlayingRequest = controller;
    let pollAgain = true;
    try {
        const response = await fetch(station.metadataUrl, { signal: controller.signal });
        const result = await response.json();
        pollAgain = response.ok && result.supported;
        if (state.currentTrack === station && radioNowPlayingRequest === controller) {
            const title = typeof result.title === "string" ? result.title : "";
            if (radioNowPlayingTitle !== title) {
                radioNowPlayingTitle = title;
                updateBrowseSummary();
            }
        }
    } catch {
        // Temporary metadata errors leave playback running and can be retried.
    } finally {
        if (radioNowPlayingRequest === controller) {
            radioNowPlayingRequest = null;
            if (pollAgain) {
                radioNowPlayingTimer = window.setTimeout(() => {
                    radioNowPlayingTimer = 0;
                    void startRadioNowPlaying();
                }, 20000);
            }
        }
    }
}

function scheduleRadioPreviewReconnect() {
    const track = state.currentTrack;
    if (!track?.previewUrl) {
        return false;
    }
    window.clearTimeout(radioPreviewReconnectTimer);
    const trackKey = track.key || track.id || track.previewUrl;
    radioPreviewReconnectTimer = window.setTimeout(() => {
        radioPreviewReconnectTimer = 0;
        const currentKey = state.currentTrack?.key || state.currentTrack?.id || state.currentTrack?.previewUrl;
        if (!state.currentTrack?.previewUrl || currentKey !== trackKey) {
            return;
        }
        elements.audioPlayer.src = playbackUrl(state.currentTrack);
        elements.audioPlayer.load();
        elements.audioPlayer.play().catch(() => {
            flashStatus("Radio preview disconnected. Press play to reconnect.", 2600);
        });
    }, 900);
    flashStatus("Radio preview reconnecting...", 1400);
    return true;
}

function setupAudio() {
    elements.audioPlayer.preload = "auto";
    elements.audioPlayer.volume = 1;

    elements.audioPlayer.addEventListener("play", () => {
        window.clearTimeout(radioPreviewReconnectTimer);
        radioPreviewReconnectTimer = 0;
        playbackIntentPlaying = true;
        playbackState.playing = false;
        playbackState.timelineUpdatedAt = Date.now();
        updateUI({ playbackOnly: true });
    });

    elements.audioPlayer.addEventListener("playing", () => {
        playbackState.playing = true;
        completePendingSeek();
        playbackState.timelineUpdatedAt = Date.now();
        updateUI({ playbackOnly: true });
        if (state.currentTrack?.kind === "radio") {
            void startRadioNowPlaying();
        }
        scheduleSnapBackToPlaying();
        scheduleStreamCacheHandoff(state.currentTrack);
    });

    elements.audioPlayer.addEventListener("waiting", () => {
        playbackState.elapsed = streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
        playbackState.playing = false;
        playbackState.timelineUpdatedAt = Date.now();
        updatePlaybackStripUI();
    });

    elements.audioPlayer.addEventListener("pause", () => {
        playbackState.playing = false;
        if (state.currentTrack?.kind === "radio") {
            stopRadioNowPlaying();
        }
        playbackState.timelineUpdatedAt = Date.now();
        updateUI({ playbackOnly: true });
        clearSnapBackTimer();
    });

    elements.audioPlayer.addEventListener("timeupdate", () => {
        completePendingSeek();
        if (seekPointerActive || pendingSeek) return;
        playbackState.elapsed = streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset);
        playbackState.timelineUpdatedAt = Date.now();
        updatePlaybackStripUI();
    });

    elements.audioPlayer.addEventListener("seeked", () => {
        completePendingSeek();
    });

    elements.audioPlayer.addEventListener("loadedmetadata", () => {
        playbackState.duration = getSeekDuration();
        if (pendingSeek?.serverOffset && pendingSeek.prepareId === seekPrepareId
            && pendingSeek.trackKey === getTrackRecoveryKey()) {
            pendingSeek.serverOffset = false;
            setAudioCurrentTime(pendingSeek.target);
        }
        updatePlaybackStripUI();
        positionInfoPanel();
    });

    elements.audioPlayer.addEventListener("durationchange", () => {
        playbackState.duration = getSeekDuration();
        updatePlaybackStripUI();
    });

    elements.audioPlayer.addEventListener("ended", async () => {
        const loadId = playbackLoadId;
        if (state.currentTrack?.kind === "radio") {
            playbackState.playing = false;
            stopRadioNowPlaying();
            updateBrowseSummary();
        }
        if (scheduleRadioPreviewReconnect()) {
            return;
        }
        if (didAudioEndEarly()) {
            if (await recoverInterruptedTrackPlayback()) {
                return;
            }
            if (loadId !== playbackLoadId) return;
            playbackIntentPlaying = false;
            playbackState.playing = false;
            updatePlaybackStripUI();
            flashStatus("Stream ended early. Press play to resume this track.", 2400);
            return;
        }
        await cmdNext({ automatic: true });
    });

    elements.audioPlayer.addEventListener("error", async () => {
        const error = elements.audioPlayer.error;
        const loadId = playbackLoadId;
        if (!error) return;
        playbackState.playing = false;
        if (state.currentTrack?.kind === "radio") {
            stopRadioNowPlaying();
            updateBrowseSummary();
        }
        updatePlaybackStripUI();
        if (await fallbackToCompatibleStream(error)) return;
        if (loadId !== playbackLoadId) return;
        if (scheduleRadioPreviewReconnect()) {
            return;
        }
        if (error.code === 2 && await recoverInterruptedTrackPlayback()) {
            return;
        }
        if (loadId !== playbackLoadId) return;
        reportPlaybackFailure(new DOMException(error.message || "Could not stream the selected track.",
            [3, 4].includes(error.code) ? "NotSupportedError" : "NetworkError"));
    });
}

function setupInput() {
    const preventBrowserZoom = (event) => {
        event.preventDefault();
    };
    let lastTouchEndAt = 0;
    let lastTouchEndTarget = null;

    document.addEventListener(
        "touchstart",
        (event) => {
            if (event.touches.length > 1) {
                event.preventDefault();
            }
        },
        { passive: false }
    );
    document.addEventListener(
        "touchend",
        (event) => {
            const now = Date.now();
            if (event.target === lastTouchEndTarget && now - lastTouchEndAt < 320) {
                event.preventDefault();
            }
            lastTouchEndAt = now;
            lastTouchEndTarget = event.target;
        },
        { passive: false }
    );
    document.addEventListener("gesturestart", preventBrowserZoom, { passive: false });
    document.addEventListener("gesturechange", preventBrowserZoom, { passive: false });
    document.addEventListener("gestureend", preventBrowserZoom, { passive: false });
    document.addEventListener(
        "touchmove",
        (event) => {
            if (event.touches.length > 1) {
                event.preventDefault();
            }
        },
        { passive: false }
    );
    document.addEventListener(
        "wheel",
        (event) => {
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
            }
        },
        { passive: false }
    );

    elements.btnDrawer.addEventListener("click", () => setSongsDrawerOpen(!state.drawerOpen));
    elements.btnPrev.addEventListener("click", () => {
        cmdPrev();
    });
    elements.btnPlay.addEventListener("click", () => {
        cmdPlayPause();
    });
    elements.btnFsPrev.addEventListener("click", () => {
        cmdPrev();
    });
    elements.btnFsPlay.addEventListener("click", () => {
        cmdPlayPause();
    });
    elements.btnFsNext.addEventListener("click", () => {
        cmdNext();
    });
    setupBrowseHoldButton(elements.btnBrowsePrev, -1);
    elements.btnNext.addEventListener("click", () => {
        cmdNext();
    });
    setupBrowseHoldButton(elements.btnBrowseNext, 1);
    elements.browseStrip.addEventListener("input", handleBrowseStripInput);
    elements.btnSearch.addEventListener("click", (event) => {
        event.stopPropagation();
        setSearchOpen(!state.searchOpen);
    });
    elements.btnPlayerFullscreen.addEventListener("click", (event) => {
        event.stopPropagation();
        togglePlayerFullscreen();
    });
    elements.btnSearchClose.addEventListener("click", () => setSearchOpen(false));
    elements.searchInput.addEventListener("input", scheduleSearch);
    elements.searchInput.addEventListener("search", scheduleSearch);
    elements.btnSearchClear.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        elements.searchInput.value = "";
        scheduleSearch();
        elements.searchInput.focus();
    });
    elements.searchInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            if (searchTimerId) {
                window.clearTimeout(searchTimerId);
                searchTimerId = 0;
            }
            runSearch();
        }
    });
    elements.searchResults.addEventListener(
        "wheel",
        (event) => {
            event.stopPropagation();
            if (!canWheelScrollElement(elements.searchResults, event.deltaY)) {
                event.preventDefault();
            }
        },
        { passive: false }
    );
    elements.searchResults.addEventListener(
        "touchmove",
        (event) => {
            event.stopPropagation();
        },
        { passive: true }
    );
    elements.searchResults.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const radioAction = event.target.closest("button[data-radio-action]");
        if (radioAction && state.radioInternetSearch) {
            const action = radioAction.dataset.radioAction;
            if (action === "load-more") {
                await loadMoreRadioSearchResults();
                return;
            }
            const index = Number.parseInt(radioAction.dataset.radioIndex || "", 10);
            const entry = state.radioSearchResults[index];
            if (!entry) {
                return;
            }
            if (action === "toggle-menu") {
                state.activeRadioSearchMenuIndex = state.activeRadioSearchMenuIndex === index ? null : index;
                renderSearchPanel();
                return;
            }
            state.activeRadioSearchMenuIndex = null;
            if (action === "play") {
                setSearchOpen(false);
                const saved = getSavedRadioStation(entry);
                if (saved) await setBrowseMode(BROWSE_MODE.RADIO);
                else presentRadioPreview(entry);
                const context = await getPlaybackContextForEntry(saved || entry);
                if (saved && entry.previewUrl) {
                    const station = context.tracks[context.startIndex];
                    context.tracks[context.startIndex] = {
                        ...entry,
                        ...station,
                        previewUrl: entry.previewUrl,
                        metadataUrl: entry.metadataUrl,
                        iconUrl: station.iconUrl || entry.iconUrl,
                        bitRate: station.bitRate || entry.bitRate,
                        suffix: station.suffix || entry.suffix,
                    };
                }
                await playTrackList(context.tracks, context.startIndex, context.key);
            } else if (action === "toggle-saved" || action === "add") {
                await changeRadioSearchSave(entry, action === "toggle-saved");
            } else if (action === "more-info") {
                await showMoreInfoForSubject({ type: "song", track: entry }, index);
            }
            return;
        }
        const resultButton = event.target.closest("button[data-search-index]");
        if (!resultButton) {
            return;
        }
        const index = Number.parseInt(resultButton.dataset.searchIndex || "", 10);
        const now = Date.now();
        const repeatedClick = index === lastSearchClickIndex && now - lastSearchClickAt <= 550;
        lastSearchClickIndex = index;
        lastSearchClickAt = now;
        if (event.detail >= 2 || repeatedClick) {
            playSearchResult(index);
            return;
        }
        selectSearchResult(index);
    });
    elements.container.addEventListener("dblclick", (event) => {
        if (state.browseMode !== BROWSE_MODE.SEARCH) {
            return;
        }
        if (!isCoverCanvasTarget(event.target) || !isPointInsideActiveCover(event.clientX, event.clientY)) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        playSearchResult(state.browseIndex);
    });
    elements.btnVolume.addEventListener("click", (event) => {
        event.stopPropagation();
        setVolumePopoverOpen(!elements.volumePopover.classList.contains("is-open"));
    });
    elements.btnRepeat.addEventListener("click", (event) => {
        event.stopPropagation();
        cycleRepeatMode();
    });
    elements.btnShuffle.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleShuffleMode();
    });
    elements.volumeSlider.addEventListener("input", syncVolumeFromSlider);
    elements.browseAlbum.addEventListener("click", async (event) => {
        event.stopPropagation();
        const nextDropdown = state.activeDropdown === "album" ? null : "album";
        if (state.browseMode !== BROWSE_MODE.ALBUM) {
            await setBrowseMode(BROWSE_MODE.ALBUM, { activeDropdown: nextDropdown });
            return;
        }
        state.activeDropdown = nextDropdown;
        renderBrowseMenus();
    });
    elements.browseSongs.addEventListener("click", async (event) => {
        event.stopPropagation();
        const nextDropdown = state.activeDropdown === "songs" ? null : "songs";
        if (state.browseMode !== BROWSE_MODE.SONGS) {
            await setBrowseMode(BROWSE_MODE.SONGS, { activeDropdown: nextDropdown });
            return;
        }
        state.activeDropdown = nextDropdown;
        renderBrowseMenus();
    });
    elements.browseArtist.addEventListener("click", async (event) => {
        event.stopPropagation();
        const switchingToArtistMode = !isArtistBrowseMode(state.browseMode);
        const nextDropdown = switchingToArtistMode && shouldUsePhoneSeekCache()
            ? null
            : state.activeDropdown === "artist" ? null : "artist";
        state.activeDropdown = nextDropdown;
        renderBrowseMenus();
        if (switchingToArtistMode) {
            await setBrowseMode(browseModeForArtistPanel(), { activeDropdown: nextDropdown });
        }
        if (state.connected) {
            Promise.allSettled([
                state.artistOptions.length ? Promise.resolve() : ensureArtistOptions(),
                state.settings.artistPanel === "albumArtist" && !state.albumArtistOptions.length
                    ? ensureAlbumArtistOptions()
                    : Promise.resolve(),
                state.settings.artistPanel === "composer" && !state.composerOptions.length
                    ? ensureComposerOptions()
                    : Promise.resolve(),
            ]).then(() => {
                if (state.activeDropdown === "artist") {
                    renderBrowseMenus();
                }
            });
        }
    });
    elements.browsePlaylist.addEventListener("click", async (event) => {
        event.stopPropagation();
        const nextDropdown = state.activeDropdown === "playlist" ? null : "playlist";
        state.activeDropdown = nextDropdown;
        renderBrowseMenus();
        if (state.connected) {
            await ensurePlaylistOptions(true);
        }
        if (state.browseMode !== BROWSE_MODE.PLAYLIST) {
            await setBrowseMode(BROWSE_MODE.PLAYLIST, { activeDropdown: nextDropdown });
            return;
        }
        renderBrowseMenus();
    });
    elements.browseMore.addEventListener("click", async (event) => {
        event.stopPropagation();
        const nextDropdown = state.activeDropdown === "more" ? null : "more";
        if (state.activeDropdown !== "more") {
            state.activeMorePanel = null;
        }
        state.activeDropdown = nextDropdown;
        renderBrowseMenus();
        if (!state.genreOptions.length && state.connected) {
            await ensureGenreOptions();
        }
        renderBrowseMenus();
    });
    elements.browseSettings.addEventListener("click", (event) => {
        event.stopPropagation();
        state.activeDropdown = state.activeDropdown === "settings" ? null : "settings";
        renderBrowseMenus();
    });
    elements.artistDropdown.addEventListener("click", async (event) => {
        event.stopPropagation();
        const panelOption = event.target.closest("button[data-artist-panel]");
        if (panelOption) {
            state.settings.artistPanel = normalizeArtistPanel(panelOption.dataset.artistPanel);
            saveSettings();
            if (state.settings.artistPanel === "albumArtist" && state.connected && !state.albumArtistOptions.length) {
                await ensureAlbumArtistOptions();
            }
            if (state.settings.artistPanel === "composer" && state.connected && !state.composerOptions.length) {
                await ensureComposerOptions();
            }
            renderBrowseMenus();
            return;
        }
        const displayOption = event.target.closest("button[data-display-action='artist-display']");
        if (displayOption) {
            state.settings.artistDisplayMode = normalizeTrackDisplayMode(displayOption.dataset.displayMode);
            saveSettings();
            if (isArtistBrowseMode()) {
                await reloadBrowseEntries({ animate: false });
            }
            renderBrowseMenus();
            return;
        }
        const sortOption = event.target.closest("button[data-sort-action='artist-sort']");
        if (sortOption) {
            state.settings.artistBrowseSort = normalizeBrowseSort(sortOption.dataset.sortMode);
            saveSettings();
            if (isArtistBrowseMode()) {
                await reloadBrowseEntries({ animate: false, resetPosition: true });
            }
            renderBrowseMenus();
            return;
        }
        const composerOption = event.target.closest("button[data-composer-name]");
        if (composerOption) {
            state.settings.selectedComposer = composerOption.dataset.composerName || "";
            state.settings.artistPanel = "composer";
            saveSettings();
            await setBrowseMode(BROWSE_MODE.COMPOSER);
            return;
        }
        const albumArtistOption = event.target.closest("button[data-album-artist-name]");
        if (albumArtistOption) {
            state.settings.selectedAlbumArtist = albumArtistOption.dataset.albumArtistName || "";
            state.settings.artistPanel = "albumArtist";
            saveSettings();
            await setBrowseMode(BROWSE_MODE.ALBUM_ARTIST);
            return;
        }
        const option = event.target.closest("button[data-artist-id]");
        if (!option) {
            return;
        }
        state.settings.selectedArtistId = option.dataset.artistId || "";
        state.settings.selectedArtistName = option.dataset.artistName || "";
        state.settings.artistPanel = "artist";
        saveSettings();
        await setBrowseMode(BROWSE_MODE.ARTIST);
    });
    elements.albumDropdown.addEventListener("click", async (event) => {
        event.stopPropagation();
        const scopeOption = event.target.closest("button[data-album-scope]");
        if (scopeOption) {
            state.settings.albumBrowseScope = scopeOption.dataset.albumScope === "favourite" ? "favourite" : "all";
            saveSettings();
            await setBrowseMode(BROWSE_MODE.ALBUM);
            return;
        }
        const sortOption = event.target.closest("button[data-sort-action='album-sort']");
        if (sortOption) {
            state.settings.albumBrowseSort = normalizeBrowseSort(sortOption.dataset.sortMode);
            saveSettings();
            if (state.browseMode === BROWSE_MODE.ALBUM) {
                await reloadBrowseEntries({ animate: false, resetPosition: true });
            }
            renderBrowseMenus();
        }
    });
    elements.playlistDropdown.addEventListener("click", async (event) => {
        event.stopPropagation();
        const displayOption = event.target.closest("button[data-display-action='playlist-display']");
        if (displayOption) {
            state.settings.playlistDisplayMode = normalizeTrackDisplayMode(displayOption.dataset.displayMode);
            saveSettings();
            if (state.browseMode === BROWSE_MODE.PLAYLIST) {
                await reloadBrowseEntries({ animate: false });
            }
            renderBrowseMenus();
            return;
        }
        const sortOption = event.target.closest("button[data-sort-action='playlist-sort']");
        if (sortOption) {
            state.settings.playlistBrowseSort = normalizeBrowseSort(sortOption.dataset.sortMode);
            saveSettings();
            if (state.browseMode === BROWSE_MODE.PLAYLIST) {
                await reloadBrowseEntries({ animate: false, resetPosition: true });
            }
            renderBrowseMenus();
            return;
        }
        const option = event.target.closest("button[data-playlist-id]");
        if (!option) {
            return;
        }
        state.settings.selectedPlaylistId = option.dataset.playlistId || "";
        saveSettings();
        await setBrowseMode(BROWSE_MODE.PLAYLIST);
    });
    elements.songsDropdown.addEventListener("click", async (event) => {
        event.stopPropagation();
        const scopeOption = event.target.closest("button[data-songs-scope]");
        if (scopeOption) {
            const requestedScope = scopeOption.dataset.songsScope === "favourite" ? "favourite" : "all";
            state.settings.songsBrowseScope = requestedScope;
            saveSettings();
            await setBrowseMode(BROWSE_MODE.SONGS);
            return;
        }
        const sortOption = event.target.closest("button[data-sort-action='songs-sort']");
        if (sortOption) {
            state.settings.songsBrowseSort = normalizeBrowseSort(sortOption.dataset.sortMode);
            saveSettings();
            if (state.browseMode === BROWSE_MODE.SONGS) {
                await reloadBrowseEntries({ animate: false, resetPosition: true });
            }
            renderBrowseMenus();
            return;
        }
        const displayOption = event.target.closest("button[data-display-action='songs-display']");
        if (!displayOption) {
            return;
        }
        state.settings.songsDisplayMode = state.settings.songsDisplayMode === TRACK_DISPLAY_MODE.ALBUM
            ? TRACK_DISPLAY_MODE.SONG
            : TRACK_DISPLAY_MODE.ALBUM;
        saveSettings();
        if (state.browseMode === BROWSE_MODE.SONGS) {
            renderBrowseMenus();
            await reloadBrowseEntries({ animate: false });
        } else {
            await setBrowseMode(BROWSE_MODE.SONGS, { activeDropdown: "songs" });
        }
        renderBrowseMenus();
    });
    elements.moreDropdown.addEventListener("click", async (event) => {
        event.stopPropagation();
        const radioSearchOption = event.target.closest("button[data-radio-search]");
        if (radioSearchOption) {
            state.radioInternetSearch = true;
            state.radioSearchResults = [];
            state.radioSearchError = "";
            state.radioSearchHasMore = false;
            state.radioSearchLoadingMore = false;
            state.radioSearchOffset = 0;
            state.activeRadioSearchMenuIndex = null;
            elements.searchInput.value = "";
            state.searchQuery = "";
            setSearchOpen(true);
            return;
        }
        const panelOption = event.target.closest("button[data-more-panel]");
        if (panelOption) {
            const nextPanel = panelOption.dataset.morePanel || "";
            state.activeMorePanel =
                state.activeMorePanel === nextPanel ? null : nextPanel;
            renderMoreDropdown();
            return;
        }
        const option = event.target.closest("button[data-more-mode]");
        if (option) {
            await setBrowseMode(option.dataset.moreMode);
            if (option.dataset.moreMode === BROWSE_MODE.RADIO && !state.connected) {
                setConnectModalOpen(true);
            }
            return;
        }
        const yearOption = event.target.closest("button[data-year-key]");
        if (yearOption) {
            state.settings.selectedYear = yearOption.dataset.yearKey || "";
            state.activeMorePanel = "year";
            saveSettings();
            await setBrowseMode(BROWSE_MODE.YEAR);
            return;
        }
        const genreOption = event.target.closest("button[data-genre-key]");
        if (genreOption) {
            state.settings.selectedGenre = genreOption.dataset.genreKey || "";
            state.activeMorePanel = "genre";
            saveSettings();
            await setBrowseMode(BROWSE_MODE.GENRE);
        }
    });
    elements.settingsDropdown.addEventListener("click", async (event) => {
        event.stopPropagation();
        const option = event.target.closest("button[data-settings-action]");
        if (!option) {
            return;
        }
        const action = option.dataset.settingsAction;
        if (action === "caption-font-down" || action === "caption-font-up") {
            const line = option.dataset.line;
            if (["title", "artist", "album"].includes(line)) {
                const delta = action === "caption-font-up" ? 2 : -2;
                const base = getEffectiveCaptionFontSizes();
                captionFontMode = "custom";
                captionFontSizes = {
                    ...base,
                    [line]: clampNumber((Number(base[line]) || 25) + delta, 10, 80),
                };
                window.localStorage.setItem(
                    "naviglassplayer-caption-font-sizes",
                    JSON.stringify({ mode: "custom", ...captionFontSizes })
                );
                renderBrowseMenus();
                positionInfoPanel();
            }
            return;
        }
        if (action === "caption-font-auto" || action === "caption-font-reset") {
            captionFontMode = "auto";
            captionFontSizes = { ...DEFAULT_CAPTION_FONT_SIZES };
            window.localStorage.setItem(
                "naviglassplayer-caption-font-sizes",
                JSON.stringify({ mode: "auto", ...DEFAULT_CAPTION_FONT_SIZES })
            );
            renderBrowseMenus();
            positionInfoPanel();
            return;
        }
        if (action === "font-down") {
            albumInfoFontScale = clampNumber(albumInfoFontScale - 0.1, MIN_FONT_SCALE, MAX_FONT_SCALE);
            saveSettings();
            renderBrowseMenus();
            positionInfoPanel();
            return;
        }
        if (action === "font-reset") {
            albumInfoFontScale = DEFAULT_FONT_SCALE;
            saveSettings();
            renderBrowseMenus();
            positionInfoPanel();
            return;
        }
        if (action === "font-up") {
            albumInfoFontScale = clampNumber(albumInfoFontScale + 0.1, MIN_FONT_SCALE, MAX_FONT_SCALE);
            saveSettings();
            renderBrowseMenus();
            positionInfoPanel();
            return;
        }
        if (action === "connect") {
            setConnectModalOpen(true);
            state.activeDropdown = null;
            renderBrowseMenus();
            return;
        }
        if (action === "manage-server") {
            state.activeDropdown = null;
            renderBrowseMenus();
            const dialog = document.getElementById("manage-dialog");
            const frame = document.getElementById("manage-frame");
            if (!frame.getAttribute("src")) frame.src = "/management.html?embedded=1&v=management-help-6";
            resetDialogPosition(dialog);
            dialog.showModal();
            void checkManagedLibrary();
            return;
        }
        if (action === "equalizer-toggle") {
            equalizer.toggle();
            return;
        }
        if (action === "equalizer") {
            state.activeDropdown = null;
            renderBrowseMenus();
            setEqualizerModalOpen(true);
            return;
        }
        if (action === "export") {
            state.activeDropdown = null;
            renderBrowseMenus();
            await setExportModalOpen(true);
            return;
        }
        if (action === "refresh") {
            invalidateLibraryCaches();
            renderBrowseMenus();
            await reloadBrowseEntries({ animate: false });
            warmMenus();
        }
    });
    elements.btnDrawerFavourite.addEventListener("click", async () => {
        await toggleDrawerAlbumFavourite();
    });
    elements.btnDrawerClose.addEventListener("click", () => setSongsDrawerOpen(false));
    elements.songsDrawerBackdrop.addEventListener("click", () => setSongsDrawerOpen(false));
    elements.btnSongInfoClose.addEventListener("click", hideSongInfo);
    const manageDialog = document.getElementById("manage-dialog");
    enableDialogDragging(manageDialog);
    enableDialogDragging(elements.connectModal.querySelector(".connect-card"));
    enableDialogDragging(elements.equalizerModal?.querySelector(".connect-card"));
    elements.btnEqualizerClose?.addEventListener("click", () => setEqualizerModalOpen(false));
    elements.equalizerModal?.addEventListener("click", (event) => {
        if (event.target === elements.equalizerModal) {
            setEqualizerModalOpen(false);
        }
    });
    document.getElementById("btn-manage-close").addEventListener("click", () => manageDialog.close());
    manageDialog.addEventListener("click", event => { if (event.target === manageDialog) manageDialog.close(); });
    manageDialog.addEventListener("close", () => { void checkManagedLibrary(); });
    window.addEventListener("message", event => {
        if (event.origin !== location.origin || event.source !== document.getElementById("manage-frame").contentWindow) return;
        if (event.data === "naviglass-close-management") manageDialog.close();
        else if (["naviglass-import-started", "naviglass-library-changed"].includes(event.data)) void checkManagedLibrary();
    });
    elements.btnConnectClose.addEventListener("click", () => setConnectModalOpen(false));
    elements.btnConnectCancel.addEventListener("click", () => setConnectModalOpen(false));
    elements.btnConnectPasswordToggle.addEventListener("click", () => {
        setConnectPasswordVisible(elements.connectPasswordInput.type === "password");
    });
    elements.connectForm.addEventListener("submit", (event) => {
        event.preventDefault();
        handleConnectAction();
    });
    elements.connectPasswordInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            handleConnectAction();
        }
    });
    elements.connectModal.addEventListener("click", (event) => {
        if (event.target === elements.connectModal) {
            setConnectModalOpen(false);
        }
    });
    elements.btnExportClose.addEventListener("click", () => cancelMusicListExport({ close: true }));
    elements.btnExportCancel.addEventListener("click", () => cancelMusicListExport({ close: !exportRunning }));
    elements.btnExportDownload.addEventListener("click", exportMusicLists);
    elements.exportPlaylists.addEventListener("change", updateExportPlaylistSelection);
    elements.exportPlaylistList.addEventListener("change", updateExportPlaylistSelection);
    elements.btnExportSelectAll.addEventListener("click", () => {
        elements.exportPlaylistList
            .querySelectorAll(".export-playlist-checkbox")
            .forEach((checkbox) => {
                checkbox.checked = true;
            });
        updateExportPlaylistSelection();
    });
    elements.btnExportSelectNone.addEventListener("click", () => {
        elements.exportPlaylistList
            .querySelectorAll(".export-playlist-checkbox")
            .forEach((checkbox) => {
                checkbox.checked = false;
            });
        updateExportPlaylistSelection();
    });
    elements.exportModal.addEventListener("click", (event) => {
        if (event.target === elements.exportModal) {
            cancelMusicListExport({ close: true });
        }
    });
    elements.songInfoModal.addEventListener("click", (event) => {
        if (event.target === elements.songInfoModal) {
            hideSongInfo();
        }
    });
    elements.songsDrawer.addEventListener("click", (event) => {
        const actionButton = event.target.closest("button[data-action]");
        if (!actionButton) {
            return;
        }
        if (actionButton.dataset.action === "play-song" && hasTextSelectionWithin(actionButton)) {
            return;
        }
        event.stopPropagation();
        const action = actionButton.dataset.action;
        const index = Number.parseInt(actionButton.dataset.index || "", 10);
        if (Number.isInteger(index) && state.drawerContext.items[index]) {
            state.drawerSelectionIndex = index;
        }
        if (action === "play-song" && state.activeSongMenuIndex !== null) {
            state.activeSongMenuIndex = null;
            state.activeSongMenuMode = "actions";
            renderSongsDrawer();
        }
        handleSongAction(action, index, {
            playlistId: actionButton.dataset.playlistId || "",
            playlistIndex: actionButton.dataset.playlistIndex || "",
        });
    });
    elements.songsDrawer.addEventListener("contextmenu", (event) => {
        const row = event.target.closest("tr[data-song-index]");
        if (!row || event.target.closest(".song-context-menu") || hasTextSelectionWithin(row)) {
            return;
        }
        const index = Number.parseInt(row.dataset.songIndex || "", 10);
        if (!Number.isInteger(index) || !state.drawerContext.items[index]) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        state.drawerSelectionIndex = index;
        state.activeSongMenuIndex = index;
        state.activeSongMenuMode = "actions";
        renderSongsDrawer();
    });
    elements.songsTableWrap.addEventListener("scroll", scheduleActiveSongMenuPosition, { passive: true });
    elements.infoPanel.addEventListener("click", (event) => {
        const actionButton = event.target.closest("button[data-info-action]");
        if (!actionButton) {
            return;
        }
        event.stopPropagation();
        const action = actionButton.dataset.infoAction;
        handleInfoAction(action, {
            playlistId: actionButton.dataset.playlistId || "",
            playlistIndex: actionButton.dataset.playlistIndex || "",
        });
    });

    let activeSeekPointerId = null;
    let lastSeekInteractionAt = 0;

    const beginSeekDrag = (event) => {
        const duration = getSeekDuration();
        if (duration <= 0) {
            return;
        }
        if (event.target.closest?.("button, input, #volume-wrap, #btn-search")) {
            return;
        }
        seekPointerActive = true;
        seekPrepareId += 1;
        pendingSeek = null;
        window.clearTimeout(seekRetryTimerId);
        clearStreamCacheHandoffTimer();
        activeSeekPointerId = event.pointerId;
        lastSeekInteractionAt = Date.now();
        elements.seekTrack.classList.add("is-seeking");
        if (typeof elements.seekTrack.setPointerCapture === "function") {
            elements.seekTrack.setPointerCapture(event.pointerId);
        }
        previewSeekFromClientX(event.clientX);
        event.preventDefault();
        event.stopPropagation();
    };

    elements.seekTrack.addEventListener("pointerdown", beginSeekDrag);
    elements.playbackStrip.addEventListener("pointerdown", (event) => {
        if (event.target === elements.seekTrack || event.target.closest?.("#seek-track")) {
            return;
        }
        const seekRect = elements.seekTrack.getBoundingClientRect();
        const stripRect = elements.playbackStrip.getBoundingClientRect();
        const withinSeekColumn = event.clientX >= seekRect.left && event.clientX <= seekRect.right;
        const withinSeekRow = event.clientY >= stripRect.top - 6 && event.clientY <= stripRect.bottom + 6;
        if (withinSeekColumn && withinSeekRow) {
            beginSeekDrag(event);
        }
    });

    window.addEventListener("pointermove", (event) => {
        if (!seekPointerActive) {
            return;
        }
        previewSeekFromClientX(event.clientX);
    });

    window.addEventListener("pointerup", async (event) => {
        if (!seekPointerActive) {
            return;
        }
        seekPointerActive = false;
        lastSeekInteractionAt = Date.now();
        elements.seekTrack.classList.remove("is-seeking");
        const seekValue = previewSeekFromClientX(event.clientX);
        if (activeSeekPointerId != null && typeof elements.seekTrack.releasePointerCapture === "function") {
            try {
                elements.seekTrack.releasePointerCapture(activeSeekPointerId);
            } catch {
                /* ignore */
            }
        }
        activeSeekPointerId = null;
        await cmdSeek(seekValue);
    });

    window.addEventListener("pointercancel", () => {
        if (!seekPointerActive) {
            return;
        }
        seekPointerActive = false;
        activeSeekPointerId = null;
        lastSeekInteractionAt = Date.now();
        elements.seekTrack.classList.remove("is-seeking");
        updatePlaybackStripUI();
    });

    elements.seekTrack.addEventListener("keydown", async (event) => {
        const duration = getSeekDuration();
        if (duration <= 0) {
            return;
        }
        if (event.key === "ArrowLeft") {
            event.preventDefault();
            event.stopPropagation();
            await cmdSeek(streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset) - 5);
        } else if (event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            await cmdSeek(streamElapsed(elements.audioPlayer.currentTime, playbackStreamOffset) + 5);
        }
    });

    let touchStartX = 0;
    let touchStartY = 0;
    let touchLastStepX = 0;
    let touchStartTime = 0;
    let touchStartTarget = null;
    let touchCanNavigateAlbums = false;
    let touchStartedInsideDrawer = false;
    let touchMovedAsSwipe = false;
    let activeCoverPointerId = null;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let pointerLastStepX = 0;
    let pointerStartTime = 0;
    let pointerStartTarget = null;
    let pointerStartedInsideDrawer = false;
    let pointerCanNavigateAlbums = false;
    let pointerMovedAsSwipe = false;
    let lastTouchPointerHandledAt = 0;

    if (window.PointerEvent) {
        elements.container.addEventListener("pointerdown", (event) => {
            if (event.pointerType !== "pen") {
                return;
            }
            if (activeCoverPointerId != null) {
                return;
            }
            if (!isCoverGestureTarget(event.target)) {
                return;
            }
            const insideSongInfo = Boolean(event.target.closest?.("#song-info-modal"));
            pointerStartedInsideDrawer = Boolean(event.target.closest?.("#songs-drawer, #songs-drawer-backdrop"));
            pointerCanNavigateAlbums = !insideSongInfo;
            if (!pointerCanNavigateAlbums) {
                return;
            }
            activeCoverPointerId = event.pointerId;
            pointerStartX = event.clientX;
            pointerStartY = event.clientY;
            pointerLastStepX = event.clientX;
            pointerStartTime = Date.now();
            pointerStartTarget = event.target;
            pointerMovedAsSwipe = false;
            if (typeof elements.container.setPointerCapture === "function") {
                elements.container.setPointerCapture(event.pointerId);
            }
            event.preventDefault();
        });

        elements.container.addEventListener("pointermove", (event) => {
            if (!pointerCanNavigateAlbums || event.pointerId !== activeCoverPointerId) {
                return;
            }
            if (state.drawerOpen && !pointerStartedInsideDrawer) {
                event.preventDefault();
                return;
            }
            const dx = event.clientX - pointerStartX;
            const dy = event.clientY - pointerStartY;
            const horizontalGesture = Math.abs(dx) >= 12 && Math.abs(dx) > Math.abs(dy);
            if (state.drawerOpen && horizontalGesture) {
                pointerStartedInsideDrawer = false;
                setSongsDrawerOpen(false);
            } else if (!state.drawerOpen && horizontalGesture) {
                const threshold = coverDragStepThreshold();
                const stepDx = event.clientX - pointerLastStepX;
                const steps = Math.trunc(Math.abs(stepDx) / threshold);
                if (steps > 0) {
                    navigateBrowseBy((stepDx > 0 ? -1 : 1) * Math.min(steps, 4));
                    pointerLastStepX += Math.sign(stepDx) * threshold * steps;
                    pointerMovedAsSwipe = true;
                    lastTouchPointerHandledAt = Date.now();
                }
            }
            event.preventDefault();
        });

        elements.container.addEventListener("pointerup", (event) => {
            if (!pointerCanNavigateAlbums || event.pointerId !== activeCoverPointerId) {
                return;
            }
            const dx = event.clientX - pointerStartX;
            const dy = event.clientY - pointerStartY;
            const dt = Date.now() - pointerStartTime;
            const isSwipe = !pointerMovedAsSwipe && Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy) * 1.15;
            const isTap = dt <= 420 && Math.abs(dx) < 14 && Math.abs(dy) < 14;

            if (isSwipe) {
                handleCoverSurfaceSwipe(dx, dt);
            } else if (isTap) {
                handleCoverSurfaceTap(pointerStartTarget, event.clientX, event.clientY);
            }

            lastTouchPointerHandledAt = Date.now();
            if (typeof elements.container.releasePointerCapture === "function") {
                try {
                    elements.container.releasePointerCapture(activeCoverPointerId);
                } catch {
                    /* ignore */
                }
            }
            activeCoverPointerId = null;
            pointerStartTarget = null;
            pointerCanNavigateAlbums = false;
            pointerStartedInsideDrawer = false;
            pointerMovedAsSwipe = false;
            event.preventDefault();
        });

        elements.container.addEventListener("pointercancel", () => {
            activeCoverPointerId = null;
            pointerStartTarget = null;
            pointerCanNavigateAlbums = false;
            pointerStartedInsideDrawer = false;
            pointerMovedAsSwipe = false;
        });
    }

        let touchRecentSamples = [];
        const recordTouchSample = (x, now) => {
            touchRecentSamples.push({ x, t: now });
            const cutoff = now - 110;
            while (touchRecentSamples.length > 2 && touchRecentSamples[0].t < cutoff) {
                touchRecentSamples.shift();
            }
        };
        const computeReleaseVelocityPxPerMs = (endX, endTime) => {
            if (touchRecentSamples.length < 2) return 0;
            const first = touchRecentSamples[0];
            const dt = endTime - first.t;
            if (dt < 8 || dt > 180) return 0;
            return (endX - first.x) / dt;
        };

        elements.container.addEventListener(
            "touchstart",
            (event) => {
                if (event.touches.length !== 1) {
                    return;
                }
                if (!isCoverGestureTarget(event.target)) {
                    return;
                }
                const insideSongInfo = Boolean(event.target.closest?.("#song-info-modal"));
                touchStartedInsideDrawer = Boolean(event.target.closest?.("#songs-drawer, #songs-drawer-backdrop"));
                touchCanNavigateAlbums = !insideSongInfo && !isContextMenuTarget(event.target);
                if (!touchCanNavigateAlbums) {
                    return;
                }
                const now = Date.now();
                touchStartX = event.touches[0].clientX;
                touchStartY = event.touches[0].clientY;
                touchLastStepX = event.touches[0].clientX;
                touchStartTime = now;
                touchStartTarget = event.target;
                touchMovedAsSwipe = false;
                touchRecentSamples = [{ x: touchStartX, t: now }];
            },
            { passive: false }
        );

        elements.container.addEventListener(
            "touchmove",
            (event) => {
                if (!touchCanNavigateAlbums || event.touches.length !== 1) {
                    return;
                }
                if (state.drawerOpen && !touchStartedInsideDrawer) {
                    event.preventDefault();
                    return;
                }
                const now = Date.now();
                const currentX = event.touches[0].clientX;
                recordTouchSample(currentX, now);
                const dx = currentX - touchStartX;
                const dy = event.touches[0].clientY - touchStartY;
                const horizontalGesture = Math.abs(dx) >= 12 && Math.abs(dx) > Math.abs(dy);
                if (state.drawerOpen && horizontalGesture) {
                    touchStartedInsideDrawer = false;
                    setSongsDrawerOpen(false);
                } else if (!state.drawerOpen && horizontalGesture) {
                    const threshold = coverDragStepThreshold();
                    const stepDx = currentX - touchLastStepX;
                    const steps = Math.trunc(Math.abs(stepDx) / threshold);
                    if (steps > 0) {
                        navigateBrowseBy((stepDx > 0 ? -1 : 1) * Math.min(steps, 6));
                        touchLastStepX += Math.sign(stepDx) * threshold * steps;
                        touchMovedAsSwipe = true;
                        lastTouchPointerHandledAt = now;
                    }
                }
                if (horizontalGesture) {
                    event.preventDefault();
                }
            },
            { passive: false }
        );

        elements.container.addEventListener(
            "touchend",
            (event) => {
                if (!touchCanNavigateAlbums || event.changedTouches.length !== 1) {
                    touchCanNavigateAlbums = false;
                    touchStartedInsideDrawer = false;
                    touchMovedAsSwipe = false;
                    touchStartTarget = null;
                    touchRecentSamples = [];
                    return;
                }

                const now = Date.now();
                const endX = event.changedTouches[0].clientX;
                const dx = endX - touchStartX;
                const dy = event.changedTouches[0].clientY - touchStartY;
                const dt = now - touchStartTime;
                const isSwipe = !touchMovedAsSwipe && Math.abs(dx) >= 24 && Math.abs(dx) > Math.abs(dy) * 1.15;
                const isTap = dt <= 420 && Math.abs(dx) < 14 && Math.abs(dy) < 14;

                if (isSwipe) {
                    handleCoverSurfaceSwipe(dx, dt);
                } else if (touchMovedAsSwipe && !state.drawerOpen) {
                    // Apply fast-flick momentum coast matching touchpad feel in both landscape & portrait
                    const releaseV = computeReleaseVelocityPxPerMs(endX, now);
                    const absV = Math.abs(releaseV);
                    if (absV >= 0.65) {
                        const momentumSteps = clamp(Math.round((absV - 0.5) * 3.6), 1, 10);
                        navigateBrowseBy((releaseV > 0 ? -1 : 1) * momentumSteps);
                    }
                } else if (isTap) {
                    handleCoverSurfaceTap(
                        touchStartTarget,
                        endX,
                        event.changedTouches[0].clientY
                    );
                }

                lastTouchPointerHandledAt = now;
                touchStartTarget = null;
                touchCanNavigateAlbums = false;
                touchStartedInsideDrawer = false;
                touchMovedAsSwipe = false;
                touchRecentSamples = [];
                event.preventDefault();
            },
            { passive: false }
        );

    elements.container.addEventListener("click", (event) => {
        if (Date.now() - lastTouchPointerHandledAt < 700) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (!isCoverCanvasTarget(event.target)) {
            return;
        }
        if (handleCoverSurfaceTap(event.target, event.clientX, event.clientY)) {
            event.stopPropagation();
        }
    });

    let wheelAccum = 0;
    let wheelTimer = null;
    elements.container.addEventListener(
        "wheel",
        (event) => {
            if (event.target.closest?.("#song-info-modal")) {
                return;
            }
            const insideSearch = Boolean(event.target.closest?.("#search-panel"));
            const searchScrollHost = event.target.closest?.("#search-results");
            const searchHorizontalIntent = Math.abs(event.deltaX) > Math.abs(event.deltaY);
            if (insideSearch) {
                if (!searchHorizontalIntent && searchScrollHost && canWheelScrollElement(searchScrollHost, event.deltaY)) {
                    return;
                }
                event.preventDefault();
                return;
            }
            const contextMenu = event.target.closest?.(".song-context-menu");
            if (contextMenu) {
                const horizontalIntent = Math.abs(event.deltaX) > Math.abs(event.deltaY);
                if (!horizontalIntent && canWheelScrollElement(contextMenu, event.deltaY)) {
                    return;
                }
                if (horizontalIntent && canWheelScrollElementX(contextMenu, event.deltaX)) {
                    return;
                }
                event.preventDefault();
                return;
            }
            const insideDrawer = Boolean(event.target.closest?.("#songs-drawer"));
            const drawerScrollHost = event.target.closest?.(".songs-table-wrap");
            const horizontalIntent = Math.abs(event.deltaX) > Math.abs(event.deltaY);

            if (state.drawerOpen && insideDrawer) {
                if (!horizontalIntent) {
                    if (drawerScrollHost && canWheelScrollElement(drawerScrollHost, event.deltaY)) {
                        return;
                    }
                    event.preventDefault();
                    return;
                }
                if (drawerScrollHost && canWheelScrollElementX(drawerScrollHost, event.deltaX)) {
                    return;
                }
                event.preventDefault();
                return;
            } else if (state.drawerOpen) {
                setSongsDrawerOpen(false);
            }

            event.preventDefault();
            wheelAccum += normalizedWheelStep(event);

            const wholeSteps = wheelAccum > 0 ? Math.floor(wheelAccum) : Math.ceil(wheelAccum);
            if (wholeSteps !== 0) {
                navigateBrowseBy(wholeSteps);
                wheelAccum -= wholeSteps;
            }

            clearTimeout(wheelTimer);
            wheelTimer = window.setTimeout(() => {
                wheelAccum = 0;
            }, 140);
        },
        { passive: false }
    );

    window.addEventListener("click", (event) => {
        if (event.target.closest?.("[data-close-browse-dropdown]")) {
            state.activeDropdown = null;
            renderBrowseMenus();
            return;
        }
        const clickedActiveCover =
            isCoverCanvasTarget(event.target) && isPointInsideActiveCover(event.clientX, event.clientY);
        const insideDrawer = Boolean(event.target.closest?.("#songs-drawer"));
        const insideSongInfo = Boolean(event.target.closest?.("#song-info-modal"));
        const insideConnectModal = Boolean(event.target.closest?.("#connect-modal"));
        const insideEqualizerModal = Boolean(event.target.closest?.("#equalizer-modal"));
        const insideExportModal = Boolean(event.target.closest?.("#export-modal"));
        const insideInfoPanel = Boolean(event.target.closest?.("#info-panel"));
        const insideSearch = Boolean(event.target.closest?.("#search-panel, #btn-search"));
        const insidePlaybackStrip = Boolean(event.target.closest?.("#playback-strip, #seek-track"));
        const clickedDrawerToggle = Boolean(event.target.closest?.("#btn-drawer"));
        const recentSeekInteraction = Date.now() - lastSeekInteractionAt < 700;
        const insideBrowseMenu = Boolean(
            event.target.closest?.(".browse-menu-wrap") ||
                event.target.closest?.(".browse-dropdown")
        );
        const insideVolumeWrap = Boolean(
            event.target.closest?.("#volume-wrap") ||
                event.target.closest?.("#volume-popover")
        );

        if (
            state.drawerOpen &&
            !insideDrawer &&
            !insideSongInfo &&
            !insideEqualizerModal &&
            !insideExportModal &&
            !clickedDrawerToggle &&
            !clickedActiveCover &&
            !insidePlaybackStrip &&
            !recentSeekInteraction &&
            !insideVolumeWrap
        ) {
            setSongsDrawerOpen(false);
        }

        if (state.activeSongMenuIndex !== null && !event.target.closest?.(".song-row-actions, .song-drawer-context-menu, #songs-drawer [data-action='play-song']")) {
            state.activeSongMenuIndex = null;
            state.activeSongMenuMode = "actions";
            renderSongsDrawer();
        }

        if (state.activeInfoMenuMode !== "closed" && !insideInfoPanel) {
            state.activeInfoMenuMode = "closed";
            renderInfoActionMenu();
        }

        if (state.searchOpen && !insideSearch) {
            setSearchOpen(false);
        }

        if (state.activeDropdown && !insideBrowseMenu) {
            state.activeDropdown = null;
            renderBrowseMenus();
        }

        if (elements.volumePopover.classList.contains("is-open") && !insideVolumeWrap) {
            setVolumePopoverOpen(false);
        }

        if (!elements.connectModal.classList.contains("hidden") && !insideConnectModal) {
            setConnectModalOpen(false);
        }

        if (elements.equalizerModal && !elements.equalizerModal.classList.contains("hidden") && !insideEqualizerModal) {
            setEqualizerModalOpen(false);
        }
    }, true);

    window.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            if (manageDialog.open) { manageDialog.close(); return; }
            if (state.playerFullscreen || getFullscreenElement()) {
                setPlayerFullscreen(false);
            } else if (!elements.exportModal.classList.contains("hidden")) {
                cancelMusicListExport({ close: true });
            } else if (elements.equalizerModal && !elements.equalizerModal.classList.contains("hidden")) {
                setEqualizerModalOpen(false);
            } else if (!elements.connectModal.classList.contains("hidden")) {
                setConnectModalOpen(false);
            } else if (elements.volumePopover.classList.contains("is-open")) {
                setVolumePopoverOpen(false);
            } else if (state.searchOpen) {
                setSearchOpen(false);
            } else if (state.activeInfoMenuMode !== "closed") {
                state.activeInfoMenuMode = "closed";
                renderInfoActionMenu();
            } else if (state.infoTrackIndex != null) {
                hideSongInfo();
            } else if (state.drawerOpen) {
                setSongsDrawerOpen(false);
            }
            return;
        }

        if (isTextEntryTarget(event.target)) {
            return;
        }
        if (event.target.closest?.("#btn-repeat, #btn-shuffle")) {
            return;
        }
        if (!elements.connectModal.classList.contains("hidden")
            || (elements.equalizerModal && !elements.equalizerModal.classList.contains("hidden"))
            || !elements.exportModal.classList.contains("hidden") || state.infoTrackIndex != null) return;

        if (state.drawerOpen) {
            if (state.infoTrackIndex != null || !elements.exportModal.classList.contains("hidden")) {
                return;
            }
            if (event.key === "ArrowDown") {
                event.preventDefault();
                moveDrawerSelection(1);
            } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveDrawerSelection(-1);
            } else if (event.key === " ") {
                event.preventDefault();
                if (!event.repeat) cmdPlayPause();
            } else if (event.key === "Enter") {
                const focusedButton = event.target instanceof HTMLElement
                    ? event.target.closest("button")
                    : null;
                if (focusedButton && elements.songsDrawer.contains(focusedButton)) {
                    return;
                }
                event.preventDefault();
                if (!event.repeat && Number.isInteger(state.drawerSelectionIndex)) {
                    handleSongAction("play-song", state.drawerSelectionIndex).catch((error) => {
                        console.error(error);
                        flashStatus("Could not play this song.", 2200);
                    });
                }
            }
            return;
        }

        if (event.key === "ArrowDown") {
            event.preventDefault();
            setSongsDrawerOpen(true);
        } else if (event.key === "ArrowLeft") {
            navigateBrowseBy(-1);
        } else if (event.key === "ArrowRight") {
            navigateBrowseBy(1);
        } else if (event.key === " ") {
            event.preventDefault();
            cmdPlayPause();
        } else if (event.key === "Enter") {
            event.preventDefault();
            if (!event.repeat) cmdPlaySelectedEntry().catch((error) => {
                console.error(error);
                flashStatus("Could not play this item.", 2200);
            });
        }
    });
}

function md5Utf8(value) {
    const bytes = new TextEncoder().encode(value);
    const stateMd5 = [1732584193, -271733879, -1732584194, 271733878];
    let offset;

    for (offset = 64; offset <= bytes.length; offset += 64) {
        md5cycle(stateMd5, md5Block(bytes.subarray(offset - 64, offset)));
    }

    const tail = new Uint8Array(64);
    tail.set(bytes.subarray(offset - 64));
    tail[bytes.length % 64] = 0x80;

    if (bytes.length % 64 > 55) {
        md5cycle(stateMd5, md5Block(tail));
        tail.fill(0);
    }

    const bitLength = bytes.length * 8;
    tail[56] = bitLength & 0xff;
    tail[57] = (bitLength >>> 8) & 0xff;
    tail[58] = (bitLength >>> 16) & 0xff;
    tail[59] = (bitLength >>> 24) & 0xff;
    md5cycle(stateMd5, md5Block(tail));

    return stateMd5.map(hex32).join("");
}

function md5Block(bytes) {
    const block = new Array(16);
    for (let index = 0; index < 16; index += 1) {
        const offset = index * 4;
        block[index] =
            (bytes[offset] || 0) |
            ((bytes[offset + 1] || 0) << 8) |
            ((bytes[offset + 2] || 0) << 16) |
            ((bytes[offset + 3] || 0) << 24);
    }
    return block;
}

function md5cycle(stateMd5, block) {
    let [a, b, c, d] = stateMd5;

    a = ff(a, b, c, d, block[0], 7, -680876936);
    d = ff(d, a, b, c, block[1], 12, -389564586);
    c = ff(c, d, a, b, block[2], 17, 606105819);
    b = ff(b, c, d, a, block[3], 22, -1044525330);
    a = ff(a, b, c, d, block[4], 7, -176418897);
    d = ff(d, a, b, c, block[5], 12, 1200080426);
    c = ff(c, d, a, b, block[6], 17, -1473231341);
    b = ff(b, c, d, a, block[7], 22, -45705983);
    a = ff(a, b, c, d, block[8], 7, 1770035416);
    d = ff(d, a, b, c, block[9], 12, -1958414417);
    c = ff(c, d, a, b, block[10], 17, -42063);
    b = ff(b, c, d, a, block[11], 22, -1990404162);
    a = ff(a, b, c, d, block[12], 7, 1804603682);
    d = ff(d, a, b, c, block[13], 12, -40341101);
    c = ff(c, d, a, b, block[14], 17, -1502002290);
    b = ff(b, c, d, a, block[15], 22, 1236535329);

    a = gg(a, b, c, d, block[1], 5, -165796510);
    d = gg(d, a, b, c, block[6], 9, -1069501632);
    c = gg(c, d, a, b, block[11], 14, 643717713);
    b = gg(b, c, d, a, block[0], 20, -373897302);
    a = gg(a, b, c, d, block[5], 5, -701558691);
    d = gg(d, a, b, c, block[10], 9, 38016083);
    c = gg(c, d, a, b, block[15], 14, -660478335);
    b = gg(b, c, d, a, block[4], 20, -405537848);
    a = gg(a, b, c, d, block[9], 5, 568446438);
    d = gg(d, a, b, c, block[14], 9, -1019803690);
    c = gg(c, d, a, b, block[3], 14, -187363961);
    b = gg(b, c, d, a, block[8], 20, 1163531501);
    a = gg(a, b, c, d, block[13], 5, -1444681467);
    d = gg(d, a, b, c, block[2], 9, -51403784);
    c = gg(c, d, a, b, block[7], 14, 1735328473);
    b = gg(b, c, d, a, block[12], 20, -1926607734);

    a = hh(a, b, c, d, block[5], 4, -378558);
    d = hh(d, a, b, c, block[8], 11, -2022574463);
    c = hh(c, d, a, b, block[11], 16, 1839030562);
    b = hh(b, c, d, a, block[14], 23, -35309556);
    a = hh(a, b, c, d, block[1], 4, -1530992060);
    d = hh(d, a, b, c, block[4], 11, 1272893353);
    c = hh(c, d, a, b, block[7], 16, -155497632);
    b = hh(b, c, d, a, block[10], 23, -1094730640);
    a = hh(a, b, c, d, block[13], 4, 681279174);
    d = hh(d, a, b, c, block[0], 11, -358537222);
    c = hh(c, d, a, b, block[3], 16, -722521979);
    b = hh(b, c, d, a, block[6], 23, 76029189);
    a = hh(a, b, c, d, block[9], 4, -640364487);
    d = hh(d, a, b, c, block[12], 11, -421815835);
    c = hh(c, d, a, b, block[15], 16, 530742520);
    b = hh(b, c, d, a, block[2], 23, -995338651);

    a = ii(a, b, c, d, block[0], 6, -198630844);
    d = ii(d, a, b, c, block[7], 10, 1126891415);
    c = ii(c, d, a, b, block[14], 15, -1416354905);
    b = ii(b, c, d, a, block[5], 21, -57434055);
    a = ii(a, b, c, d, block[12], 6, 1700485571);
    d = ii(d, a, b, c, block[3], 10, -1894986606);
    c = ii(c, d, a, b, block[10], 15, -1051523);
    b = ii(b, c, d, a, block[1], 21, -2054922799);
    a = ii(a, b, c, d, block[8], 6, 1873313359);
    d = ii(d, a, b, c, block[15], 10, -30611744);
    c = ii(c, d, a, b, block[6], 15, -1560198380);
    b = ii(b, c, d, a, block[13], 21, 1309151649);
    a = ii(a, b, c, d, block[4], 6, -145523070);
    d = ii(d, a, b, c, block[11], 10, -1120210379);
    c = ii(c, d, a, b, block[2], 15, 718787259);
    b = ii(b, c, d, a, block[9], 21, -343485551);

    stateMd5[0] = add32(a, stateMd5[0]);
    stateMd5[1] = add32(b, stateMd5[1]);
    stateMd5[2] = add32(c, stateMd5[2]);
    stateMd5[3] = add32(d, stateMd5[3]);
}

function cmn(q, a, b, x, s, t) {
    a = add32(add32(a, q), add32(x, t));
    return add32((a << s) | (a >>> (32 - s)), b);
}

function ff(a, b, c, d, x, s, t) {
    return cmn((b & c) | (~b & d), a, b, x, s, t);
}

function gg(a, b, c, d, x, s, t) {
    return cmn((b & d) | (c & ~d), a, b, x, s, t);
}

function hh(a, b, c, d, x, s, t) {
    return cmn(b ^ c ^ d, a, b, x, s, t);
}

function ii(a, b, c, d, x, s, t) {
    return cmn(c ^ (b | ~d), a, b, x, s, t);
}

function add32(a, b) {
    return (a + b) | 0;
}

function hex32(value) {
    const normalized = value >>> 0;
    return (
        hexByte(normalized & 0xff) +
        hexByte((normalized >>> 8) & 0xff) +
        hexByte((normalized >>> 16) & 0xff) +
        hexByte((normalized >>> 24) & 0xff)
    );
}

function hexByte(value) {
    return value.toString(16).padStart(2, "0");
}
