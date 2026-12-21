import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

const helper = fileURLToPath(new URL("./collection.py", import.meta.url));
const apiPrefix = "/api/manage/";
const sessionTTL = 30 * 60 * 1000;
const maxUpload = 2 * 1024 ** 3;
const providers = {
    drive: {
        authorize: "https://accounts.google.com/o/oauth2/v2/auth",
        token: "https://oauth2.googleapis.com/token",
        scope: "https://www.googleapis.com/auth/drive.readonly",
    },
    onedrive: {
        authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        scope: "Files.Read offline_access",
    },
};

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function required(value, label, max = 512, trim = true) {
    if (typeof value !== "string" || !value.trim() || value.length > max || /[\r\n\0]/.test(value)) {
        throw new HttpError(400, "Invalid " + label);
    }
    return trim ? value.trim() : value;
}

function within(root, path) {
    const sub = relative(root, path);
    return sub === "" || (!sub.startsWith(".." + sep) && sub !== ".." && !isAbsolute(sub));
}

function identifier(value) {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new HttpError(400, "Invalid identifier");
    return value;
}

function json(res, status, data) {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(data));
}

async function body(req) {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
        length += chunk.length;
        if (length > 65536) throw new HttpError(413, "Request too large");
        chunks.push(chunk);
    }
    try {
        const value = JSON.parse(Buffer.concat(chunks).toString());
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
        return value;
    } catch {
        throw new HttpError(400, "Invalid JSON");
    }
}

function command(binary, args, { input, timeout = 120000, maxOutput = 2 * 1024 ** 2, reportValidation = false } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(binary, args, { stdio: ["pipe", "pipe", reportValidation ? "pipe" : "ignore"] });
        const chunks = [];
        let length = 0, validation = "";
        child.stderr?.on("data", chunk => { if (validation.length < 4096) validation += chunk.toString(); });
        const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
        child.stdout.on("data", (chunk) => {
            length += chunk.length;
            if (length > maxOutput) child.kill("SIGTERM");
            else chunks.push(chunk);
        });
        child.on("error", () => { clearTimeout(timer); reject(new HttpError(503, "Required server tool is unavailable")); });
        child.on("close", (code) => {
            clearTimeout(timer);
            if (code !== 0) {
                const message = reportValidation && validation.match(/^VALIDATION: ([^\r\n]{1,300})/m)?.[1];
                reject(new HttpError(message ? 400 : 502, message || "Server operation failed. Check the source connection and available disk space."));
            }
            else resolve(Buffer.concat(chunks).toString());
        });
        child.stdin.on("error", () => {});
        child.stdin.end(input);
    });
}

async function atomicJson(path, value) {
    const temporary = path + "." + randomBytes(6).toString("hex");
    await writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
}

export function createManagementHandler({
    dataDir = process.env.NAVIGLASS_MANAGEMENT_DATA_DIR,
    navidromeOrigin = process.env.NAVIDROME_ORIGIN,
    database = process.env.NAVIGLASS_NAVIDROME_DB,
    navidromeConfig = process.env.NAVIGLASS_NAVIDROME_CONFIG,
    roots = (process.env.NAVIGLASS_MUSIC_ROOTS || "").split(sep === "/" ? ":" : ";").filter(Boolean),
    publicOrigin = process.env.NAVIGLASS_PUBLIC_ORIGIN,
    setupCode = process.env.NAVIGLASS_SETUP_CODE,
    storageDir = process.env.NAVIGLASS_STORAGE_DIR,
    restoreRuntime = null,
    fetchImpl = fetch,
} = {}) {
    if (!dataDir || !navidromeOrigin || !database) return null;
    const base = navidromeOrigin.replace(/\/$/, "");
    const backups = join(dataDir, "backups");
    const remotesFile = join(dataDir, "remotes.json");
    const sessions = new Map();
    const pendingOAuth = new Map();
    const attempts = new Map();
    const jobs = new Map();
    const uploads = new Map();
    let exclusiveOperation = false;
    let remoteUpdates = Promise.resolve();
    let backupInProgress;
    const ready = mkdir(backups, { recursive: true, mode: 0o700 });
    const allowedRoots = [...roots, ...(storageDir ? [storageDir] : [])];

    async function nav(path, session, method = "GET", data) {
        const headers = { accept: "application/json" };
        if (session?.jwt) headers["X-ND-Authorization"] = "Bearer " + session.jwt;
        if (data !== undefined) headers["content-type"] = "application/json";
        let response;
        try {
            response = await fetchImpl(base + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(20000) });
        } catch {
            throw new HttpError(502, "Navidrome is unavailable");
        }
        if (!response.ok) throw new HttpError(response.status === 401 ? 401 : response.status === 403 ? 403 : 502, "Navidrome rejected the request");
        const newToken = response.headers.get("X-ND-Authorization");
        if (session && newToken) session.jwt = newToken.replace(/^Bearer /, "");
        const text = await response.text();
        return text ? JSON.parse(text) : {};
    }

    async function requireAdmin(req) {
        const token = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
        const session = sessions.get(token);
        if (!session || session.expires < Date.now()) {
            sessions.delete(token);
            throw new HttpError(401, "Sign in as a Navidrome administrator");
        }
        const user = await nav("/api/user/" + encodeURIComponent(session.userId), session);
        if (!user.isAdmin) throw new HttpError(403, "Administrator access required");
        session.expires = Date.now() + sessionTTL;
        return session;
    }

    async function signIn(req, setup) {
        const address = req.socket.remoteAddress || "";
        const now = Date.now();
        for (const [key, attempt] of attempts) if (now > attempt.until) attempts.delete(key);
        const attempt = attempts.get(address) || { count: 0, until: now + 60000 };
        if (++attempt.count > 12) throw new HttpError(429, "Too many sign-in attempts. Try again in one minute.");
        attempts.set(address, attempt);
        const data = await body(req);
        if (setup && (!setupCode || typeof data.setupCode !== "string" ||
            Buffer.byteLength(data.setupCode) !== Buffer.byteLength(setupCode) ||
            !timingSafeEqual(Buffer.from(data.setupCode), Buffer.from(setupCode)))) {
            throw new HttpError(403, "A valid setup code is required");
        }
        const credentials = { username: required(data.username, "username", 128), password: required(data.password, "password", 512, false) };
        const result = await nav(setup ? "/auth/createAdmin" : "/auth/login", null, "POST", credentials);
        if (!result.isAdmin || !result.token || !result.id) throw new HttpError(403, "Administrator access required");
        for (const [key, session] of sessions) if (session.expires < now) sessions.delete(key);
        const token = randomBytes(32).toString("hex");
        sessions.set(token, { jwt: result.token, userId: result.id, username: result.username,
            subsonicSalt: result.subsonicSalt, subsonicToken: result.subsonicToken, expires: now + sessionTTL });
        return { token, username: result.username };
    }

    async function checkedPath(path) {
        const actual = await realpath(required(path, "folder path", 4096)).catch(() => { throw new HttpError(400, "Folder is unavailable"); });
        const permitted = await Promise.all(allowedRoots.map(root => realpath(root).catch(() => null)));
        if (!permitted.some(root => root && within(root, actual))) throw new HttpError(403, "Select a folder inside an allowed music root");
        if (!(await stat(actual)).isDirectory()) throw new HttpError(400, "Select a directory");
        return actual;
    }

    async function folderList(path) {
        if (!path) return { path: "", directories: allowedRoots };
        const actual = await checkedPath(path);
        const children = await readdir(actual, { withFileTypes: true });
        return { path: actual, directories: children.filter(item => item.isDirectory() && !item.name.startsWith(".")).map(item => join(actual, item.name)).sort() };
    }

    function createBackup() {
        if (backupInProgress) return backupInProgress;
        backupInProgress = buildBackup().finally(() => { backupInProgress = undefined; });
        return backupInProgress;
    }

    async function buildBackup() {
        await ready;
        const name = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomBytes(3).toString("hex") + ".ngbackup";
        const args = [helper, "backup", "--database", database, "--output", join(backups, name)];
        if (navidromeConfig) args.push("--config", navidromeConfig);
        const manifest = JSON.parse(await command("python3", args));
        return { name, ...manifest };
    }

    async function readRemotes() {
        try { return JSON.parse(await readFile(remotesFile, "utf8")); }
        catch (error) { if (error.code === "ENOENT") return {}; throw error; }
    }

    function updateRemote(id, changes) {
        const operation = remoteUpdates.then(async () => {
            const remotes = await readRemotes();
            remotes[id] = { ...remotes[id], ...changes };
            await atomicJson(remotesFile, remotes);
            return remotes[id];
        });
        remoteUpdates = operation.catch(() => {});
        return operation;
    }

    async function saveRemote(id, record, config) {
        if (!storageDir) throw new HttpError(503, "Cloud storage is not configured on this server");
        await mkdir(join(storageDir, id), { recursive: true, mode: 0o755 });
        const file = join(dataDir, id + ".conf");
        const contents = "[music]\n" + Object.entries(config).map(([key, value]) => key + " = " + required(value, key, 16384)).join("\n") + "\n";
        await writeFile(file, contents, { mode: 0o600, flag: "wx" });
        return updateRemote(id, { ...record, id, localPath: join(storageDir, id), status: "ready" });
    }

    async function startOAuth(data, session) {
        const provider = providers[data.provider];
        if (!provider || !publicOrigin || !storageDir) throw new HttpError(400, "Cloud connection needs a configured server HTTPS address and storage directory");
        const redirect = new URL("/api/manage/oauth/callback", publicOrigin).href;
        const clientId = required(data.clientId, "OAuth client ID");
        const clientSecret = required(data.clientSecret, "OAuth client secret");
        const state = randomBytes(32).toString("hex");
        const verifier = randomBytes(48).toString("base64url");
        for (const [key, value] of pendingOAuth) if (value.expires < Date.now()) pendingOAuth.delete(key);
        pendingOAuth.set(state, { provider: data.provider, clientId, clientSecret, redirect, verifier, session, expires: Date.now() + 600000, name: required(data.name, "source name") });
        const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: provider.scope, state,
            code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
        if (data.provider === "drive") { query.set("access_type", "offline"); query.set("prompt", "consent"); }
        return { url: provider.authorize + "?" + query, redirect };
    }

    async function finishOAuth(url) {
        const key = url.searchParams.get("state");
        const pending = pendingOAuth.get(key);
        pendingOAuth.delete(key);
        if (!pending || pending.expires < Date.now() || pending.session.expires < Date.now() || ![...sessions.values()].includes(pending.session)) throw new HttpError(403, "Cloud authorisation expired");
        if (url.searchParams.has("error")) throw new HttpError(400, "Cloud authorisation was cancelled");
        const admin = await nav("/api/user/" + encodeURIComponent(pending.session.userId), pending.session);
        if (!admin.isAdmin) throw new HttpError(403, "Administrator access required");
        const provider = providers[pending.provider];
        const params = new URLSearchParams({ client_id: pending.clientId, client_secret: pending.clientSecret, redirect_uri: pending.redirect,
            code: required(url.searchParams.get("code"), "authorisation code", 4096), code_verifier: pending.verifier, grant_type: "authorization_code" });
        const response = await fetchImpl(provider.token, { method: "POST", body: params, signal: AbortSignal.timeout(20000), redirect: "error" });
        if (!response.ok) throw new HttpError(502, "Cloud provider rejected authorisation");
        const credentials = await response.json();
        if (!credentials.refresh_token) throw new HttpError(400, "Provider did not grant persistent access");
        const token = JSON.stringify({ access_token: credentials.access_token, token_type: credentials.token_type, refresh_token: credentials.refresh_token,
            expiry: new Date(Date.now() + Number(credentials.expires_in) * 1000).toISOString() });
        const config = { type: pending.provider, client_id: pending.clientId, client_secret: pending.clientSecret, token };
        if (pending.provider === "drive") config.scope = "drive.readonly";
        else {
            const driveResponse = await fetchImpl("https://graph.microsoft.com/v1.0/me/drive", { headers: { authorization: "Bearer " + credentials.access_token }, signal: AbortSignal.timeout(15000), redirect: "error" });
            if (!driveResponse.ok) throw new HttpError(502, "OneDrive is unavailable");
            const drive = await driveResponse.json();
            config.drive_id = drive.id;
            config.drive_type = drive.driveType;
            config.access_scopes = provider.scope;
        }
        await saveRemote(randomBytes(12).toString("hex"), { name: pending.name, provider: pending.provider }, config);
    }

    function remotePath(value = "") {
        if (typeof value !== "string" || value.length > 2048 || value.startsWith("/") || value.split("/").includes("..") || /[\r\n\0]/.test(value)) throw new HttpError(400, "Invalid remote folder");
        return value;
    }

    async function remoteFor(id) {
        const entry = (await readRemotes())[identifier(id)];
        if (!entry) throw new HttpError(404, "Unknown music source");
        return entry;
    }

    function rcloneArgs(entry, args) {
        return ["--config", join(dataDir, entry.id + ".conf"), ...args];
    }

    async function synchronize(id, folder, autoSync = false) {
        const entry = await remoteFor(id);
        if (jobs.get(id)?.status === "running") throw new HttpError(409, "A copy is already running");
        const existingFolder = entry.folder;
        if (existingFolder !== undefined && existingFolder !== folder) throw new HttpError(409, "Create a separate source for a different remote folder");
        jobs.set(id, { status: "running" });
        try { await updateRemote(id, { folder, autoSync, status: "running", lastAttemptAt: new Date().toISOString() }); }
        catch (error) { jobs.delete(id); throw error; }
        command("rclone", rcloneArgs(entry, ["copy", "music:" + folder, entry.localPath, "--create-empty-src-dirs", "--transfers", "3"]), { timeout: 24 * 60 * 60 * 1000 })
            .then(() => "complete", () => "failed").then(async status => {
                jobs.set(id, { status });
                await updateRemote(id, { status, ...(status === "complete" ? { lastSyncedAt: new Date().toISOString() } : {}) });
            }).catch(() => {});
        return { status: "running" };
    }

    async function upload(req, session) {
        for (const [id, item] of uploads) if (item.expires < Date.now()) {
            uploads.delete(id);
            await rm(item.file, { force: true });
        }
        if (uploads.size >= 4) throw new HttpError(429, "Too many pending restore uploads");
        const name = identifier(req.headers["x-backup-format"] === "db" ? "db" : "ngbackup");
        const id = randomBytes(16).toString("hex");
        const file = join(dataDir, "upload-" + id + "." + name);
        let size = 0;
        try {
            await pipeline(req, new Transform({
                transform(chunk, _, next) {
                    size += chunk.length;
                    next(size > maxUpload ? new HttpError(413, "Backup exceeds size limit") : null, chunk);
                },
            }), createWriteStream(file, { flags: "wx", mode: 0o600 }));
            const manifest = JSON.parse(await command("python3", [helper, "inspect", "--database", file, "--output", file], { reportValidation: true }));
            uploads.set(id, { file, manifest, owner: session.userId, expires: Date.now() + 3600000 });
            return { id, ...manifest };
        } catch (error) {
            await rm(file, { force: true });
            throw error;
        }
    }

    async function restore(data, session) {
        if (!restoreRuntime) throw new HttpError(503, "Restore is available on a managed NaviGlass installation");
        const item = uploads.get(identifier(data.id));
        if (!item || item.owner !== session.userId || item.expires < Date.now() || data.confirm !== "RESTORE") throw new HttpError(400, "Review the backup and confirm RESTORE");
        if (exclusiveOperation) throw new HttpError(409, "A collection operation is already running");
        exclusiveOperation = true;
        let prepared;
        try {
            const mapping = {};
            for (const library of item.manifest.libraries) {
                const path = await checkedPath(data.paths?.[library.id] || library.path);
                // Empty or unavailable mounts must never be scanned on restore.
                if (!(await readdir(path)).length) throw new HttpError(400, "A restored library folder is empty");
                mapping[library.id] = path;
            }
            if (!mapping[1]) throw new HttpError(400, "The backup has no initial music library");
            const encryptionKey = data.encryptionKey ? required(data.encryptionKey, "password encryption key", 4096, false) : "";
            prepared = join(dirname(database), ".restore-" + data.id + ".db");
            await command("python3", [helper, "prepare", "--database", item.file, "--output", prepared, "--mapping", JSON.stringify(mapping), "--verify-music"], { input: JSON.stringify(encryptionKey), reportValidation: true });
            await createBackup();
            await restoreRuntime.replace(prepared, mapping[1], encryptionKey);
            uploads.delete(data.id);
            await rm(item.file, { force: true });
            sessions.clear();
            return { restored: true, counts: item.manifest.counts };
        } finally {
            if (prepared) await rm(prepared, { force: true });
            exclusiveOperation = false;
        }
    }

    async function dailyBackup() {
        if (exclusiveOperation || backupInProgress) return;
        await ready;
        const today = new Date().toISOString().slice(0, 10);
        if (!(await readdir(backups)).some(name => name.startsWith(today) && name.endsWith(".ngbackup"))) await createBackup();
    }
    const firstBackup = setTimeout(() => dailyBackup().catch(() => {}), 60000);
    firstBackup.unref();
    async function refreshSources() {
        if (exclusiveOperation) return;
        for (const entry of Object.values(await readRemotes())) {
            if (entry.autoSync && entry.folder !== undefined && jobs.get(entry.id)?.status !== "running" &&
                Date.now() - Date.parse(entry.lastAttemptAt || "1970-01-01") >= 24 * 60 * 60 * 1000) {
                await synchronize(entry.id, entry.folder, true).catch(() => {});
            }
        }
    }
    const interval = setInterval(() => {
        dailyBackup().catch(() => {});
        refreshSources().catch(() => {});
    }, 60 * 60 * 1000);
    interval.unref();

    return async (req, res, url) => {
        if (!url.pathname.startsWith(apiPrefix)) return false;
        const route = url.pathname.slice(apiPrefix.length);
        try {
            await ready;
            if (route === "status" && req.method === "GET") {
                json(res, 200, { available: true, restore: Boolean(restoreRuntime), storage: Boolean(storageDir), setup: Boolean(setupCode),
                    oauthRedirect: publicOrigin ? new URL("/api/manage/oauth/callback", publicOrigin).href : "" });
                return true;
            }
            if (route === "oauth/callback" && req.method === "GET") {
                await finishOAuth(url);
                res.writeHead(303, { location: "/management.html?cloud=connected", "cache-control": "no-store" });
                res.end();
                return true;
            }
            if (req.method === "POST" && ["login", "setup"].includes(route)) {
                json(res, 200, await signIn(req, route === "setup"));
                return true;
            }
            const session = await requireAdmin(req);
            if (exclusiveOperation) throw new HttpError(409, "A collection restore is running");
            if (req.method === "GET") {
                if (route === "libraries") json(res, 200, await nav("/api/library?_start=0&_end=500", session));
                else if (route === "users") json(res, 200, await nav("/api/user?_start=0&_end=500", session));
                else if (route === "folders") json(res, 200, await folderList(url.searchParams.get("path")));
                else if (route === "backups") json(res, 200, (await readdir(backups)).filter(name => name.endsWith(".ngbackup")).sort().reverse());
                else if (route === "download") {
                    const name = url.searchParams.get("name") || "";
                    if (!/^[0-9TZ.-]+[a-f0-9-]+\.ngbackup$/.test(name)) throw new HttpError(400, "Invalid backup name");
                    const file = join(backups, name);
                    const size = (await stat(file).catch(() => { throw new HttpError(404, "Backup not found"); })).size;
                    res.writeHead(200, { "content-type": "application/gzip", "content-length": size, "content-disposition": 'attachment; filename="' + name + '"', "cache-control": "no-store" });
                    await pipeline(createReadStream(file), res);
                } else if (route === "sources") json(res, 200, Object.values(await readRemotes()).map(entry => ({ ...entry, job: jobs.get(entry.id) })));
                else if (route === "remote-folders") {
                    const entry = await remoteFor(url.searchParams.get("id"));
                    const folder = remotePath(url.searchParams.get("path") || "");
                    const list = JSON.parse(await command("rclone", rcloneArgs(entry, ["lsjson", "music:" + folder, "--dirs-only"])));
                    json(res, 200, list.map(item => item.Name));
                } else throw new HttpError(404, "Unknown management request");
            } else if (req.method === "POST") {
                if (route === "upload") json(res, 200, await upload(req, session));
                else {
                    const data = await body(req);
                    if (route === "logout") {
                        for (const [key, value] of sessions) if (value === session) sessions.delete(key);
                        json(res, 200, {});
                    } else if (route === "library") {
                        const library = { name: required(data.name, "library name"), path: await checkedPath(data.path), defaultNewUsers: Boolean(data.defaultNewUsers) };
                        if (!(await readdir(library.path)).length) throw new HttpError(400, "The library folder is empty");
                        if (data.id !== undefined) {
                            const prior = await nav("/api/library/" + identifier(String(data.id)), session);
                            if (String(prior.id) === "1" && prior.path !== library.path) throw new HttpError(400, "The initial library path is controlled by the server configuration");
                            if (prior.path !== library.path) throw new HttpError(400, "Move libraries through collection restore to preserve track identifiers");
                            await createBackup();
                            json(res, 200, await nav("/api/library/" + data.id, session, "PUT", { ...prior, ...library }));
                        } else json(res, 200, await nav("/api/library", session, "POST", library));
                    } else if (route === "user") {
                        const user = { userName: required(data.username, "username", 128), name: required(data.name, "name"), isAdmin: Boolean(data.admin) };
                        if (data.password) user.password = required(data.password, "password", 512, false);
                        if (data.id !== undefined) {
                            const id = identifier(String(data.id));
                            if (id === session.userId) throw new HttpError(400, "Use the account settings to change your own administrator account");
                            const prior = await nav("/api/user/" + id, session);
                            json(res, 200, await nav("/api/user/" + id, session, "PUT", { ...prior, ...user }));
                        } else {
                            if (!user.password) throw new HttpError(400, "A password is required");
                            json(res, 200, await nav("/api/user", session, "POST", user));
                        }
                    } else if (route === "access") {
                        if (!Array.isArray(data.libraryIds) || !data.libraryIds.every(id => Number.isSafeInteger(id) && id > 0)) throw new HttpError(400, "Invalid library access");
                        json(res, 200, await nav("/api/user/" + identifier(data.id) + "/library", session, "PUT", { libraryIds: data.libraryIds }));
                    } else if (route === "backup") json(res, 200, await createBackup());
                    else if (route === "scan") {
                        if (!session.subsonicSalt || !session.subsonicToken) throw new HttpError(401, "Sign in again to scan");
                        const query = new URLSearchParams({ u: session.username, s: session.subsonicSalt, t: session.subsonicToken, v: "1.16.1", c: "NaviGlassManager", f: "json" });
                        const reply = await nav("/rest/startScan.view?" + query, session);
                        if (reply["subsonic-response"]?.status !== "ok") throw new HttpError(502, "Navidrome rejected the scan");
                        json(res, 200, reply["subsonic-response"].scanStatus);
                    }
                    else if (route === "restore") json(res, 200, await restore(data, session));
                    else if (route === "oauth/start") json(res, 200, await startOAuth(data, session));
                    else if (route === "nas") {
                        const config = { type: "smb", host: required(data.host, "NAS host"), user: required(data.user, "NAS username"),
                            pass: (await command("rclone", ["obscure", "-"], { input: required(data.password, "NAS password", 512, false) + "\n" })).trim() };
                        if (data.domain) config.domain = required(data.domain, "NAS domain");
                        json(res, 200, await saveRemote(randomBytes(12).toString("hex"), { name: required(data.name, "source name"), provider: "smb" }, config));
                    } else if (route === "sync") json(res, 200, await synchronize(identifier(data.id), remotePath(data.folder), Boolean(data.autoSync)));
                    else throw new HttpError(404, "Unknown management request");
                }
            } else throw new HttpError(405, "Method not allowed");
        } catch (error) {
            if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : "Management operation failed" });
            else res.destroy();
        }
        return true;
    };
}
