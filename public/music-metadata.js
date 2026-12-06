import { normalizeAlbumReleaseYear } from "./album-identity.js?v=1";

export function metadataText(...values) {
    for (const value of values) {
        const items = Array.isArray(value) ? value : [value];
        const names = items.map((item) => {
            if (item && typeof item === "object") {
                return metadataText(item.name, item.value, item.title);
            }
            const text = String(item ?? "").trim();
            return /^(unknown(?: album artist| artist| composer| singer| vocalist)?|\[unknown\])$/i.test(text) ? "" : text;
        }).filter(Boolean);
        if (names.length) return [...new Set(names)].join(", ");
    }
    return "";
}

export function readMusicMetadata(record = {}, options = {}) {
    const albumArtist = metadataText(
        record.displayAlbumArtist, record.albumArtist, record.albumArtistName, record.albumArtists,
        options.albumArtist,
        options.isAlbum ? metadataText(record.displayArtist, record.artists, record.artist) : ""
    );
    const contributors = Array.isArray(record.contributors) ? record.contributors : [];
    const taggedSinger = metadataText(
        record.displaySinger, record.singer, record.singers,
        record.displayVocalist, record.vocalist, record.vocalists,
        contributors.filter((item) => {
            const role = String(item?.role || "").trim().toLowerCase();
            const subRole = String(item?.subRole || "").trim().toLowerCase();
            return ["singer", "vocalist", "vocal", "vocals"].includes(role)
                || (role === "performer" && ["singer", "vocalist", "vocal", "vocals"].includes(subRole));
        }).map((item) => item.artist)
    );
    const taggedArtist = options.isAlbum ? "" : metadataText(
        record.displayArtist, record.artist, record.artistName, record.artists
    );
    const taggedComposer = metadataText(
        record.displayComposer, record.composer, record.composers,
        contributors.filter((item) => String(item?.role || "").toLowerCase() === "composer")
            .map((item) => item.artist),
        options.composer
    );
    return {
        trackArtist: taggedArtist,
        albumArtist,
        composer: taggedComposer || albumArtist,
        composerSource: taggedComposer ? "tag" : albumArtist ? "albumArtist" : "",
        singer: taggedSinger || taggedArtist,
        singerSource: taggedSinger ? "tag" : taggedArtist ? "artist" : "",
    };
}

export function commonAlbumYear(values = []) {
    const years = [...new Set(values.map(normalizeAlbumReleaseYear).filter(Boolean))];
    return years.length === 1 ? years[0] : "";
}

export function albumTitleWithYear(title, year) {
    const text = String(title || "Songs");
    const releaseYear = normalizeAlbumReleaseYear(year);
    return releaseYear && !text.trimEnd().endsWith(`(${releaseYear})`)
        ? `${text} (${releaseYear})` : text;
}

const RADIO_FORMATS = new Map(Object.entries({
    mp3: "MP3", mpeg: "MP3", "x-mpeg": "MP3", mp2: "MP2",
    aac: "AAC", aacp: "AAC+", "aac+": "AAC+", "he-aac": "HE-AAC",
    ogg: "OGG", vorbis: "Vorbis", opus: "Opus", flac: "FLAC",
    wav: "WAV", wave: "WAV", m4a: "M4A", mp4: "MP4", wma: "WMA", alac: "ALAC",
    m3u8: "HLS", hls: "HLS", "vnd.apple.mpegurl": "HLS", "x-mpegurl": "HLS",
}));

function radioFormat(value) {
    const type = String(value ?? "").split(";")[0].trim().toLowerCase()
        .replace(/^(?:audio|application)\//, "");
    return RADIO_FORMATS.get(type) || "";
}

function radioBitrate(value) {
    const rate = Number(String(value ?? "").trim().replace(/\s*(?:kbit\/s|kb\/s|kbps|k)$/i, ""));
    return Number.isFinite(rate) && rate > 0 ? rate : 0;
}

function readRadioTitle(title) {
    const suffix = title.match(/\s*(?:\(([^()]*)\)|\[([^\[\]]*)\]|\s[-–—]\s+([^()[\]]+))$/u);
    const name = suffix ? title.slice(0, suffix.index).trimEnd() : "";
    if (!name) {
        return { title, format: "", bitRate: 0 };
    }
    const detail = suffix[1] ?? suffix[2] ?? suffix[3];
    const rateText = detail.match(/\b\d+(?:\.\d+)?\s*(?:kbit\/s|kb\/s|kbps|k)\b/i)?.[0];
    const bitRate = radioBitrate(rateText);
    const formatText = rateText ? detail.replace(rateText, "") : detail;
    const format = radioFormat(formatText.replace(/^[\s·,/-]+|[\s·,/-]+$/g, ""));
    if ((!format && formatText.trim()) || (!format && !bitRate)) {
        return { title, format: "", bitRate: 0 };
    }
    return { title: name, format, bitRate };
}

export function readRadioStreamMetadata(station, title) {
    const label = readRadioTitle(title);
    let extension = "";
    try {
        extension = new URL(station.streamUrl).pathname.match(/\.([a-z0-9]+)$/i)?.[1] || "";
    } catch {
        // The station can still provide its format in its directory entry or title.
    }
    return {
        title: label.title,
        suffix: radioFormat(station.codec) || radioFormat(station.suffix) || radioFormat(station.contentType) ||
            label.format || radioFormat(extension),
        bitRate: radioBitrate(station.bitRate) || radioBitrate(station.bitrate) ||
            radioBitrate(station.bitRateKbps) || label.bitRate,
    };
}
