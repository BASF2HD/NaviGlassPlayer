# NaviGlassPlayer

![NaviGlassPlayer Cover Flow interface](docs/assets/naviglassplayer-app-preview.png)

NaviGlassPlayer is a standalone, browser-based Navidrome player built around a reflective Cover Flow library. This repository also includes fresh-install deployment scripts for Rocky Linux, Ubuntu, Synology DSM, and Raspberry Pi OS.

## Mobile downloads

**[NaviGlass for Android — 0.2.9 APK](https://github.com/BASF2HD/NaviGlass-Mobile/releases/tag/v0.2.9)** · [Mobile website](https://basf2hd.github.io/NaviGlass-Mobile/) · [Source, screenshots and installation guide](https://github.com/BASF2HD/NaviGlass-Mobile)

Android 10+; local music, optional Navidrome and internet radio, portrait/landscape Cover Flow. This is an early, development-signed release, not a Play Store release. No login is preloaded. Please report Android issues in the mobile repository. The APK is hosted/versioned there while this main repository remains the shared NaviGlass discovery hub; existing desktop downloads are unchanged.

**iOS:** planned, not available yet. Android APKs do not run on iPhone. A future iOS beta will be linked here through TestFlight or another supported Apple distribution route.

## App

The client runs from the repo root.

Run locally:

```bash
npm start
```

Default local URL:

```text
http://127.0.0.1:8787
```

Project site (GitHub Pages):

```text
https://basf2hd.github.io/NaviGlassPlayer/
```

## Features

- Reflective WebGL Cover Flow for albums, songs, artists, playlists, years, genres, favourites, and radio
- Responsive desktop, phone, tablet, and Raspberry Pi layouts
- Browser IndexedDB caching plus server-side album and stream caches
- Album song drawer, track information, ratings, favourites, search, seeking, and playback controls
- Navidrome playlists and internet radio browsing
- Repeat All, Repeat Song, Repeat Off, and shuffle controls beside the song seek bar
- CSV export for favourite songs, favourite albums, and selected playlists
- Local Node proxy so Navidrome credentials and media stay on the configured server path

## Library sorting

Choosing a sort order starts at the first result: **Year: High to Low** opens at the newest album and **Year: Low to High** at the oldest. Cached views and additional album pages retain the selected order. Albums without a year appear last, with titles breaking ties between matching years. Ordinary library reloads retain the selected album, and changing the browse order does not interrupt playback.

Sorting regressions cover both year directions with fresh and cached results, unknown-year handling, selection preservation, and ordering across an additional 220-album page.

## Album artists, composers and drawer loading

Song and album **More Info** shows **Album Artists**, **Artist**, **Singer** and **Composer** separately. NaviGlass reads Navidrome's display fields, structured album-artist arrays and composer/vocal contributors as well as legacy tags. Singer uses explicit singer/vocalist credits when available, otherwise the track Artist with an **(Artist)** source label. The album-level Artist and Singer rows collect credits from its songs. Explicit composer tags take precedence. When Composer is missing, a known Album Artist supplies the value and More Info labels the fallback **(Album Artist)**. Missing singer credits are never inferred from the album artist, and server tags are never changed.

Album drawer headings include their release year, for example **Album (1991)**. Long album names truncate with an ellipsis while the year stays visible; the full title remains available to assistive technology and on hover. Grouped albums use their album year or a consistent year from their songs. Missing or conflicting years are omitted, and playlist and individual-song headings retain their names. Album names shown within drawer rows also include the year where available.

The song drawer shares pending requests for the same selection and reuses loaded rows when reopened. Failed requests leave the loading state with retry guidance. Background artwork and album-detail prefetching each use at most two concurrent requests, while the selected cover and foreground metadata receive priority. Album Artist and Composer library scans run when those menus are selected instead of on every connection. Older normalized browse caches are rebuilt once to read the new metadata fields; saved login settings and artwork caches are retained.

Validation: all 106 Node tests pass. Synthetic browser checks confirmed separate Artist, Album Artists, Singer and Composer rows, **Album (1991)** drawer headings, the labelled credit fallbacks, immediate cached drawer rows, a two-request artwork maximum, no full-song scan at startup and one selected-album metadata request across drawer reopening.

## Audio Playback And Keyboard Controls

With Navidrome 0.62.0 or newer, playback uses the same codec-specific browser profile and OpenSubsonic transcode-decision API as [Navidrome's web player](https://github.com/navidrome/navidrome/blob/v0.62.0/ui/src/transcode/browserProfile.js). Supported codecs play directly, including WAV and FLAC when the browser supports them. Otherwise, Navidrome chooses a supported conversion: lossless FLAC first, then Opus or MP3. Safari uses MP3 for converted streams, matching Navidrome's compatibility policy. MP3/Opus conversions are lossy; direct playback and lossless FLAC conversion do not intentionally reduce audio quality. A decoder failure retries once with an MP3 compatibility profile.

Decisions for the next three songs are prefetched and cached until their signed stream tokens approach expiry. Playback uses Navidrome's progressive streaming and transcode cache, without NaviGlassPlayer's extra mid-song cache handoff. Native files and seekable cached conversions use browser seeking. For unbuffered, non-seekable conversions, NaviGlassPlayer requests Navidrome's time-offset stream, starting conversion at the requested position rather than waiting for all preceding audio. The displayed position and duration remain relative to the full song. Network speed and browser decoding still affect startup and seeking. Older servers retain the legacy progressive cache route, conservatively converting MP4 containers whose codec support cannot be established. Original library files are never modified.

Press Down to open the song drawer, then Up or Down to select a song and Enter to play it. Space toggles playback with the drawer open or closed. With the drawer closed, Enter plays the centered album's first song or the centered song. Drawer numbers use album track metadata when available, or the visible row number when it is missing; playlists use their row order.

The repeat button at the cover's left edge, before the timer, cycles **Repeat Off → Repeat All → Repeat Song**. Repeat All loops the current playback queue (album, playlist, or song list); Repeat Song restarts the current track when it finishes, while manual Next still skips it. Shuffle, at the cover's right edge, keeps the current song playing and randomizes the remaining queue without changing library or playlist order. Turning shuffle off restores normal order. The official Lucide icons are gray when off and white when on, with no circular background. Play/Pause, Previous, and Next retain their original styling. These preferences are saved in this browser. Radio streams retain their existing reconnect behavior. The volume popup also works in fullscreen.

Song switches reuse prepared playback decisions synchronously and update the drawer's playing markers in place rather than rebuilding every row and browse menu. Upcoming decisions prepare while the current song buffers; network and decoding time can still affect playback startup.

## USB and audio output selection

Open **Settings → Audio output / USB DAC** to choose an output connected to the device running the browser. The current song, queue and playback position are retained. **System default** returns routing to the operating system. A saved DAC falls back to the default when disconnected and restores when it becomes available again; revoked browser permissions may require choosing it again.

Output switching requires HTTPS or localhost and a compatible browser. **Choose output** uses the browser's device picker when available. Otherwise **Allow device discovery** may request microphone permission to expose the output list; capture is stopped immediately and no audio is recorded or transmitted. Discovery never runs automatically. Unsupported browsers show guidance to use system sound settings. This selects system audio routing; it does not provide exclusive or bit-perfect playback, or control a DAC attached to a different server.

USB output regression checks cover saved-device reconnection, switching without resetting playback, permission failure, explicit-only discovery, capture cleanup, racing selections and unsupported-browser fallback. The real Settings UI and refresh/default controls were reviewed locally. Physical USB DAC routing still requires testing with the user's hardware.

## Equalizer

Open **Settings → Equalizer** to open the built-in 10-band graphic EQ dialog (31 Hz – 16 kHz, ±12 dB per band, plus a −12 to +6 dB preamp). It processes the player's own audio element with the browser's Web Audio engine, so no virtual audio drivers or extra tabs are involved.

- **On/Off** crossfades between processed and original audio in about 40 ms; the current song keeps playing without a reload, pop or restart.
- **Presets:** Flat, Bass Boost, Treble Boost, Vocal, Rock, Electronic and Classical. Moving a slider shows *Custom (unsaved)*; **Save preset…** stores your own curve (saving with an existing name updates it) and **Delete preset** removes the selected custom preset. **Reset to Flat** zeroes every band.
- **Clipping protection:** a transparent brick-wall limiter at 0 dBFS prevents clipping on strong boosts without lowering overall volume or coloring normal playback; use the **Preamp** slider when you want manual headroom.
- Settings and custom presets are saved in this browser.
- The EQ is inactive until first switched on, so playback is unchanged for anyone who never uses it. While it is in use, saved Navidrome radio stations play through the player's server (`/api/radio/saved-stream`, limited to stations listed by the signed-in account) because browsers block Web Audio processing of other sites' streams. If the EQ is switched on during an external stream, it starts with the next song or station.
- With a USB DAC selected, processed audio follows that output in Chromium-based browsers. Browsers that cannot route Web Audio to a chosen output keep the EQ bypassed and explain why.

## Export Music Lists

Open **Settings → Export music lists** to create a UTF-8 CSV for filtering and curating saved music.

The export can include:

- songs marked as favourites
- every song inside albums marked as favourites
- all playlists or individually selected playlists

Songs appearing in more than one source are deduplicated by Navidrome song ID while preserving every album and playlist membership. The CSV includes blank `keep` and `notes` columns plus title, artist, album, year, genre, composer, track number, duration, format, bitrate, exact `file_name`, `file_extension`, `relative_path`, favourite-song and favourite-album flags, playlist names and positions, selection sources, and the Navidrome song ID.

`file_name` contains the exact basename and extension reported by Navidrome, making the exported list suitable for matching files in Finder, Windows Explorer, or another library-management tool.

## Recommended Private Access

For tablet and remote use, the current recommended deployment is Tailscale-only
HTTPS with no public router ports:

```text
https://<machine>.<tailnet>.ts.net/
```

opens the NaviGlassPlayer client, and:

```text
https://<machine>.<tailnet>.ts.net/navidrome/
```

opens the original Navidrome UI.

In this mode:

- Tailscale Serve terminates HTTPS on port `443` inside the tailnet only
- `/` proxies to the NaviGlassPlayer client on `127.0.0.1:8787`
- `/navidrome` proxies to Navidrome on `127.0.0.1:4533/navidrome`
- Navidrome is configured with `BaseUrl = "/navidrome"`
- both services bind to `127.0.0.1`, not `0.0.0.0`
- direct `http://tailscale-ip:4533` and `http://tailscale-ip:8787` access is disabled

Useful verification commands on a server:

```bash
tailscale serve status
ss -ltnp | grep -E ':(443|4533|8787)'
curl -fsS -o /dev/null -w 'naviglassplayer HTTP:%{http_code}\n' https://<machine>.<tailnet>.ts.net/
curl -fsS -o /dev/null -w 'navidrome HTTP:%{http_code}\n' https://<machine>.<tailnet>.ts.net/navidrome/app/
```

## Fresh Install Bootstrap

This repo now includes one-shot deployment helpers similar to the `slims-analytics` deploy flow:

- [deploy-rocky.sh](scripts/deploy-rocky.sh)
- [deploy-ubuntu.sh](scripts/deploy-ubuntu.sh)
- [deploy-synology.sh](scripts/deploy-synology.sh)
- [deploy-raspberry-pi.sh](scripts/deploy-raspberry-pi.sh)

They install the full local stack:

- install Node.js 20 LTS and base OS packages
- install `ffmpeg`
- install a local Navidrome server from the official `navidrome/navidrome` releases
- update or use this repo checkout
- clean up a conflicting Docker Navidrome container when installing the native service
- register `systemd` services for Navidrome and the NaviGlassPlayer client
- open the Navidrome and app ports in the host firewall

Quick start on Rocky:

```bash
git clone https://github.com/BASF2HD/NaviGlassPlayer.git ~/NaviGlassPlayer
cd ~/NaviGlassPlayer
bash scripts/deploy-rocky.sh --auto --music-folder /mnt/music --upload-user "$USER"
```

For a private repo, use a read-only deploy key on the server and keep the private
key at `~/.ssh/naviglassplayer_deploy`. The Rocky and Ubuntu deploy helpers use that
path by default for SSH clones.

Quick start on Ubuntu:

```bash
git clone https://github.com/BASF2HD/NaviGlassPlayer.git ~/NaviGlassPlayer
cd ~/NaviGlassPlayer
bash scripts/deploy-ubuntu.sh --auto --music-folder /mnt/music --upload-user "$USER"
```

Quick start on Synology DSM 7 ARM64:

```bash
RUN_USER="$USER" MUSIC_FOLDER="/volume1/Music" sh scripts/deploy-synology.sh
```

Quick start on Raspberry Pi OS:

```bash
MUSIC_FOLDER="/mnt/music" bash scripts/deploy-raspberry-pi.sh
```

By default the scripts:

- install Navidrome on `0.0.0.0:4533`
- install the NaviGlassPlayer client on `0.0.0.0:8787`
- point the client at `http://127.0.0.1:4533`
- use the music library path you pass with `--music-folder`; use `/mnt/music` for an external mounted disk
- store Navidrome data at `/var/lib/navidrome`
- remove a Docker Navidrome container that is already publishing port `4533`, while preserving host data folders
- copy the bundled `.nsp` smart playlist templates into `Smart Playlists` under the music folder

Those defaults are useful during bootstrap and LAN testing. For the hardened
Tailscale-only HTTPS layout, bind both services to localhost after deploy and
use Tailscale Serve as shown in [docs/deployment.md](docs/deployment.md).

If you want to use an existing remote Navidrome instead of installing a local one, use:

```bash
bash scripts/deploy-rocky.sh --auto --skip-navidrome --navidrome-origin http://your-navidrome-host:4533
```

or:

```bash
bash scripts/deploy-ubuntu.sh --auto --skip-navidrome --navidrome-origin http://your-navidrome-host:4533
```

Full deployment notes are in [docs/deployment.md](docs/deployment.md).

## Notes

- The app is a simple Node server with no extra npm dependencies.
- The front-end proxy target defaults to `http://127.0.0.1:4533`.
- Override the target server with `NAVIDROME_ORIGIN=http://your-server:4533`.
- Client-side proxy origin overrides are disabled by default. Set `ALLOW_CLIENT_ORIGIN_OVERRIDE=true` only for trusted local development.
- Tailscale Serve with `--bg` persists across reboot and Tailscale restarts.
- For mounted libraries, set `--music-folder` to the real library root, for example `/mnt/music`, not an empty child such as `/mnt/music/Music`.
- Navidrome upstream project: [navidrome/navidrome](https://github.com/navidrome/navidrome)
- Smart playlist templates are in [smart-playlists](smart-playlists).

## Manage a music server and move your collection

Open **Settings → Music source & Backup** in the player dialog (or `/management.html`) on a managed NaviGlass server. Sign in with a Navidrome administrator account. The same responsive screen is accessible from NaviGlass Mobile Settings through the phone's HTTPS browser, including cloud sign-in and backup downloads.

- **Music libraries:** browse server-mounted folders, add a library, and request a library scan. Additional libraries can be removed with a collection backup first. The original library folder is controlled by the server; existing library locations can be remapped during a restore to preserve song and album IDs.
- **Accounts:** create accounts, edit names and roles, and grant access to particular libraries.
- **Music sources:** browse a NAS via SMB or authorize Google Drive or OneDrive through the provider’s sign-in page. For a remote server, set the Google or Microsoft application credentials once in the server environment (`NAVIGLASS_GOOGLE_CLIENT_ID`, `NAVIGLASS_GOOGLE_CLIENT_SECRET`, `NAVIGLASS_MICROSOFT_CLIENT_ID`, and `NAVIGLASS_MICROSOFT_CLIENT_SECRET`) and register the displayed redirect URI. For a trusted local desktop installation, enable `NAVIGLASS_LOCAL_CLOUD_AUTH=1` to use rclone’s local browser authorization. Import the desired folder into the server's persistent source storage. The player displays copy and indexing progress and refreshes progressively as songs become available. Refresh the copy when music changes, or enable daily refresh. Copies never delete remote music; the server needs sufficient local disk space. An already mounted NAS is also usable directly as an allowed library root.
- **Backup:** download a `.ngbackup` archive. It contains a consistent SQLite snapshot of accounts, favourites, playlists (including smart playlist definitions), ratings, radio, library records and indexed metadata. The archive includes a checksum and record counts and, when configured, the original Navidrome configuration. Keep it private and store a second copy separately. Music files themselves need to be retained or backed up independently.
- **Restore:** on a managed installation, upload the archive (or a Navidrome `.db` backup), check the displayed counts, map each music folder, enter the original password encryption key if one was configured, and type `RESTORE`. Restore validates that every previously available song file exists at its mapped location. It makes a backup of the target before replacing the database and retains the previous database for rollback. Sign in with the restored account after completion.

### Single-installation deployment

With Docker and Compose installed, clone the repository and run:

```sh
./scripts/install-managed.sh /absolute/path/to/music
```

The installer creates persistent service and cloud-copy directories, generates a private first-administrator setup code, and starts the packaged NaviGlass and Navidrome 0.62.0 service. Open `http://127.0.0.1:8787/management.html` to create the first administrator. For remote access, configure an HTTPS reverse proxy to the published local port and set `NAVIGLASS_PUBLIC_ORIGIN` to that HTTPS origin in `.env.managed`; the mobile player connects to `<origin>/navidrome`. Restart with the same `docker compose --env-file .env.managed -f compose.managed.yaml up -d` command. Retain `.env.managed`, the `managed-data` directory, the cloud-copy directory and the original music separately for upgrades. The Docker compose service mounts original music read-only.

### Existing Navidrome installations

An existing NaviGlass proxy can enable the management page without replacing Navidrome by setting `NAVIGLASS_MANAGEMENT_DATA_DIR` (private writable state), `NAVIGLASS_NAVIDROME_DB` (readable live database), `NAVIGLASS_NAVIDROME_CONFIG` (optional readable configuration), `NAVIDROME_ORIGIN`, and `NAVIGLASS_MUSIC_ROOTS` (colon-separated allowed folders). Set `NAVIGLASS_STORAGE_DIR` (writable by NaviGlass and readable by Navidrome), `NAVIGLASS_PUBLIC_ORIGIN` and install `python3`/`rclone` for copying cloud/NAS sources. In-place database restore is available through the single-installation supervisor, which owns and safely stops its own Navidrome process.
