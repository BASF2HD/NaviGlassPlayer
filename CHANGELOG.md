# Changelog

## Unreleased

- Add a built-in 10-band graphic equalizer under Settings with an On/Off switch, Reset to Flat, seven built-in presets, and saved custom presets.
- Apply EQ changes in real time with smoothed parameters, a click-free bypass crossfade, a manual preamp slider, and a transparent brick-wall limiter to prevent clipping without dropping volume.
- Keep the selected USB DAC when the equalizer is active, and relay saved radio stations through the player server while it is in use.

## 0.1.13

- Open server management in a draggable player dialog, with compact tabs and contextual help for account, source and backup controls.
- Reuse connected OneDrive accounts and select the account’s main drive, with folder browsing and full source paths.
- Show import progress and automatically index and refresh the player as copied songs become available.
- Create library names from folder locations and support removal of additional libraries with a collection backup first.
- Review saved or uploaded backups before restoring to a managed installation.

## 0.1.12

- Add administrator management for server libraries, accounts and library permissions.
- Add portable database backups, daily backups, and validated collection restore in the managed installation.
- Add read-only Google Drive, OneDrive and SMB source connections with server-side music copies.
- Add the combined NaviGlass and Navidrome Docker installation.

## 0.1.1 — 2026-10-11

- Fix favourite song playback grouped by album restarting a finished album
  when groups share album metadata. Group matching now uses exact song
  membership so playback advances in the selected browse order.
- Add numeric totals beside the Albums, Songs, Artists, Album Artists,
  Composers, Playlists and More filter headers, separated by a vertical line.
- Update totals for full-library and favourite selections. Song totals remain
  accurate when songs are grouped by album, and artist totals follow the
  selected artist panel. No redundant labels follow the numbers.
- Refresh frontend asset versions so browsers load the updated UI.
- Remove secondary descriptions from dropdown choices to keep every menu compact.
- Validate with 72 automated tests and local browser checks.
