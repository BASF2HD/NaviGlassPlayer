import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createManagementHandler } from "../management/manager.mjs";

test("cloud sign-in ignores autofilled credentials unless advanced setup is explicitly selected", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "naviglass-cloud-test-"));
    const clientId = "12345678-1234-4234-8234-123456789abc";
    const environment = {
        NAVIGLASS_MICROSOFT_CLIENT_ID: clientId,
        NAVIGLASS_MICROSOFT_CLIENT_SECRET: "registered-application-test-secret",
    };
    const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
    Object.assign(process.env, environment);
    let server;
    try {
        const manager = createManagementHandler({
            dataDir, storageDir: dataDir, database: join(dataDir, "fixture.db"),
            navidromeOrigin: "http://navidrome.example", publicOrigin: "https://music.example.com",
            fetchImpl: async () => Response.json({ isAdmin: true, id: "fixture", token: "fixture-token", username: "fixtureadmin" }),
        });
        server = createServer((req, res) => manager(req, res, new URL(req.url, "http://localhost")));
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const base = `http://127.0.0.1:${server.address().port}/api/manage/`;
        const login = await fetch(base + "login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "fixtureadmin", password: "fixturepassword" }) });
        const { token } = await login.json();
        const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
        const form = { provider: "onedrive", name: "Music", clientId: "fixtureadmin", clientSecret: "fixturepassword" };
        const request = data => fetch(base + "oauth/start", { method: "POST", headers, body: JSON.stringify(data) });
        const normal = await request(form);
        assert.equal(normal.status, 200);
        const { url } = await normal.json();
        const authorization = new URL(url);
        assert.equal(authorization.searchParams.get("client_id"), clientId);
        assert.equal(authorization.searchParams.get("scope"), "Files.Read offline_access");
        assert.equal(authorization.searchParams.get("prompt"), "select_account");
        const invalid = await request({ ...form, mode: "advanced" });
        assert.equal(invalid.status, 400);
        assert.match((await invalid.json()).error, /registered application client ID/);
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        if (server) await new Promise(resolve => server.close(resolve));
        await rm(dataDir, { recursive: true, force: true });
    }
});


test("an unused OneDrive source resolves the account's main drive before browsing", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "naviglass-main-drive-test-"));
    const oldPath = process.env.PATH;
    let server;
    try {
        const bin = join(dataDir, "bin");
        await mkdir(bin);
        await writeFile(join(bin, "rclone"), "#!/bin/sh\nprintf '%s' '[{\"Name\":\"Music\",\"IsDir\":true},{\"Name\":\"song.m4a\",\"Size\":1234,\"IsDir\":false},{\"Name\":\"notes.txt\",\"Size\":12,\"IsDir\":false}]'\n", { mode: 0o700 });
        process.env.PATH = bin + ":" + oldPath;
        const source = { id: "source", provider: "onedrive", name: "Music", localPath: join(dataDir, "music"), status: "ready" };
        await writeFile(join(dataDir, "remotes.json"), JSON.stringify({ source }));
        const config = join(dataDir, "source.conf");
        await writeFile(config, '[music]\ntype = onedrive\nverification = keep-me\ndrive_id = wrong-drive\ndrive_type = business\ntoken = {"access_token":"test-token"}\n', { mode: 0o600 });
        const manager = createManagementHandler({
            dataDir, storageDir: dataDir, database: join(dataDir, "fixture.db"), navidromeOrigin: "http://navidrome.example",
            fetchImpl: async (url, options) => {
                if (url.startsWith("https://graph.microsoft.com/")) {
                    assert.equal(options.headers.authorization, "Bearer test-token");
                    return Response.json({ id: "main-drive", driveType: "business" });
                }
                return Response.json({ isAdmin: true, id: "fixture", token: "fixture-token", username: "fixtureadmin" });
            },
        });
        server = createServer((req, res) => manager(req, res, new URL(req.url, "http://localhost")));
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const base = `http://127.0.0.1:${server.address().port}/api/manage/`;
        const login = await fetch(base + "login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "fixtureadmin", password: "fixturepassword" }) });
        const { token } = await login.json();
        const response = await fetch(base + "remote-contents?id=source&path=", { headers: { authorization: "Bearer " + token } });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { directories: ["Music"], music: [{ name: "song.m4a", size: 1234 }] });
        const updated = await readFile(config, "utf8");
        assert.match(updated, /drive_id = main-drive/);
        assert.match(updated, /verification = keep-me/);
        assert.equal(JSON.parse(await readFile(join(dataDir, "remotes.json"), "utf8")).source.mainDriveVerified, true);
    } finally {
        process.env.PATH = oldPath;
        if (server) await new Promise(resolve => server.close(resolve));
        await rm(dataDir, { recursive: true, force: true });
    }
});

test("music import indexes progressively and completes independently of the management browser", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "naviglass-sync-test-"));
    const previousPath = process.env.PATH;
    let server;
    try {
        const bin = join(dataDir, "bin"), music = join(dataDir, "music");
        await mkdir(bin); await mkdir(music);
        await writeFile(join(bin, "rclone"), `#!/bin/sh
case "$3" in
  size) printf '{"count":2,"bytes":8}' ;;
  copy) printf 'one' > "$5/one.m4a"; sleep 5; printf 'two' > "$5/two.flac" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
        process.env.PATH = bin + ":" + previousPath;
        await writeFile(join(dataDir, "remotes.json"), JSON.stringify({ source: { id: "source", name: "NAS", provider: "smb", status: "ready", localPath: music } }));
        let library;
        const account = { isAdmin: true, id: "fixture", token: "fixture-token", username: "fixtureadmin", subsonicSalt: "salt", subsonicToken: "token" };
        const manager = createManagementHandler({
            dataDir, storageDir: dataDir, database: join(dataDir, "fixture.db"), navidromeOrigin: "http://navidrome.example",
            fetchImpl: async (url, options) => {
                const path = new URL(url).pathname;
                if (path === "/api/library" && options.method === "POST") {
                    library = { ...JSON.parse(options.body), id: 2, totalSongs: 0 };
                    return Response.json(library);
                }
                if (path === "/api/library") return Response.json(library ? [library] : []);
                if (path === "/api/library/2") return Response.json(library);
                if (path === "/rest/startScan.view") {
                    library.totalSongs = (await readdir(music)).length;
                    return Response.json({ "subsonic-response": { status: "ok", scanStatus: { scanning: false } } });
                }
                if (path === "/rest/getScanStatus.view") return Response.json({ "subsonic-response": { status: "ok", scanStatus: { scanning: false } } });
                return Response.json(account);
            },
        });
        server = createServer((req, res) => manager(req, res, new URL(req.url, "http://localhost")));
        server.listen(0, "127.0.0.1"); await once(server, "listening");
        const base = `http://127.0.0.1:${server.address().port}/api/manage/`;
        let token;
        const api = async (route, data) => {
            const response = await fetch(base + route, { method: data === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: data === undefined ? undefined : JSON.stringify(data) });
            assert.equal(response.status, 200);
            return response.json();
        };
        token = (await api("login", { username: "fixtureadmin", password: "fixturepassword" })).token;
        const before = (await api("status")).libraryRevision;
        await api("sync", { id: "source", folder: "Album", autoSync: true });
        await api("logout", {});
        await new Promise(resolve => setTimeout(resolve, 3300));
        token = (await api("login", { username: "fixtureadmin", password: "fixturepassword" })).token;
        const partial = (await api("sources"))[0];
        assert.equal(partial.job.status, "running");
        assert.equal(partial.job.copied, 1);
        assert.equal(partial.job.indexed, 1);
        assert((await api("status")).libraryRevision > before, "player refreshes before transfer completion");
        let imported;
        for (let attempt = 0; attempt < 50; attempt++) {
            imported = (await api("sources"))[0];
            if (imported.status === "complete" || imported.status === "failed") break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.equal(imported.status, "complete");
        assert.deepEqual(imported.progress, { total: 2, copied: 2, indexed: 2 });
        assert.equal(library.path, music);
        assert((await api("status")).libraryRevision > before);
    } finally {
        process.env.PATH = previousPath;
        if (server) await new Promise(resolve => server.close(resolve));
        await rm(dataDir, { recursive: true, force: true });
    }
});
