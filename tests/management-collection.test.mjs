import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("../management/collection.py", import.meta.url));
const fixture = `
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.executescript("""
CREATE TABLE user(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE annotation(item_type TEXT, item_id TEXT, starred INT);
CREATE TABLE playlist(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE playlist_tracks(playlist_id TEXT, media_file_id TEXT);
CREATE TABLE library(id INTEGER PRIMARY KEY, name TEXT, path TEXT);
CREATE TABLE media_file(id TEXT PRIMARY KEY, path TEXT, library_id INT, missing INT);
CREATE TABLE album(id TEXT PRIMARY KEY);
CREATE TABLE radio(id TEXT PRIMARY KEY);
INSERT INTO user VALUES('listener','Listener');
INSERT INTO annotation VALUES('media_file','song-id',1),('album','album-id',1);
INSERT INTO playlist VALUES('playlist-id','Favourite mix');
INSERT INTO playlist_tracks VALUES('playlist-id','song-id');
INSERT INTO media_file VALUES('song-id','song.flac',1,0);
INSERT INTO album VALUES('album-id');
INSERT INTO radio VALUES('radio-id');
""")
c.execute('INSERT INTO library VALUES(1,?,?)', ('Music',sys.argv[2]))
c.commit()
c.close()
`;

function run(...args) {
    return JSON.parse(execFileSync("python3", [helper, ...args], { encoding: "utf8" }));
}

test("collection backup preserves favourite and playlist IDs and checks relocated files", async () => {
    const temporary = await mkdtemp(join(tmpdir(), "naviglass-collection-test-"));
    try {
        const source = join(temporary, "old");
        const target = join(temporary, "new");
        const db = join(temporary, "original.db");
        const archive = join(temporary, "backup.ngbackup");
        const restored = join(temporary, "restored.db");
        await mkdir(source); await mkdir(target);
        execFileSync("python3", ["-c", fixture, db, source]);
        const before = await readFile(db);
        const manifest = run("backup", "--database", db, "--output", archive);
        assert.deepEqual(manifest.counts.favourites, { album: 1, media_file: 1 });
        assert.equal(manifest.counts.playlist, 1);
        assert.equal(manifest.counts.playlist_tracks, 1);
        assert.deepEqual(run("inspect", "--database", archive, "--output", restored).counts, manifest.counts);
        const args = [helper, "prepare", "--database", archive, "--output", restored, "--mapping", JSON.stringify({ 1: target }), "--verify-music"];
        assert.notEqual(spawnSync("python3", args).status, 0, "missing music must prevent restore");
        await rm(restored, { force: true });
        await writeFile(join(target, "song.flac"), "fixture");
        const result = JSON.parse(execFileSync("python3", args, { encoding: "utf8" }));
        assert.equal(result.libraries[0].path, target);
        assert.deepEqual(result.counts, manifest.counts);
        const identities = execFileSync("python3", ["-c", "import sqlite3,sys,json; c=sqlite3.connect(sys.argv[1]); print(json.dumps(c.execute('SELECT item_id FROM annotation ORDER BY item_id').fetchall()+c.execute('SELECT playlist_id,media_file_id FROM playlist_tracks').fetchall()))", restored], { encoding: "utf8" });
        assert.deepEqual(JSON.parse(identities), [["album-id"], ["song-id"], ["playlist-id", "song-id"]]);
        assert.deepEqual(await readFile(db), before);
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
});
