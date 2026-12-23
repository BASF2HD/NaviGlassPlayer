import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

const helper = fileURLToPath(new URL("./collection.py", import.meta.url));
const apiPrefix = "/api/manage/";
const sessionTTL = 30 * 60 * 1000;
const maxUpload = 2 * 1024 ** 3;
const musicExtensions = ["mp3", "m4a", "aac", "flac", "wav", "alac", "ogg", "opus", "wma", "aiff", "aif", "ape", "dsf", "dff", "ac3", "mka", "mpc", "mp4", "wv"];
const musicFilters = musicExtensions.flatMap(extension => ["--include", "*." + extension]);
const isMusicFile = name => musicExtensions.includes(name.split(".").pop()?.toLowerCase());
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
    const localOAuth = new Map();
    const localCloudAuth = process.env.NAVIGLASS_LOCAL_CLOUD_AUTH === "1";
    const configuredClients = {
        drive: { id: process.env.NAVIGLASS_GOOGLE_CLIENT_ID, secret: process.env.NAVIGLASS_GOOGLE_CLIENT_SECRET },
        onedrive: { id: process.env.NAVIGLASS_MICROSOFT_CLIENT_ID, secret: process.env.NAVIGLASS_MICROSOFT_CLIENT_SECRET },
    };
    const attempts = new Map();
    const jobs = new Map();
    const mounts = new Map();
    const uploads = new Map();
    let exclusiveOperation = false;
    let remoteUpdates = Promise.resolve();
    let backupInProgress;
    let libraryRevision = Date.now();
    let libraryScanWatch = null;
    const markLibraryChanged = () => { libraryRevision = Math.max(libraryRevision + 1, Date.now()); };
    const accountUpdates = new Map();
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

    const driveAccountKey = id => createHash("sha256").update("onedrive:" + id).digest("hex");
    const configPath = entry => join(dataDir, (entry.configId || entry.id) + ".conf");

    async function registerRemoteConfig(id, record, file) {
        if (record.accountKey) {
            const matches = (await listRemoteSources()).filter(item => item.accountKey === record.accountKey && item.mainDriveVerified);
            const existing = matches.find(item => item.folder === undefined) || matches[0];
            if (existing) {
                const busy = [...jobs.values()].some(job => job.status === "running" && job.configId === (existing.configId || existing.id));
                if (busy) await rm(file, { force: true });
                else await rename(file, configPath(existing));
                return existing;
            }
        }
        const localPath = join(storageDir, id);
        await mkdir(localPath, { recursive: true, mode: 0o755 });
        return updateRemote(id, { ...record, id, localPath, status: "ready" });
    }

    async function saveRemote(id, record, config) {
        if (!storageDir) throw new HttpError(503, "Cloud storage is not configured on this server");
        const file = join(dataDir, id + ".conf");
        const contents = "[music]\n" + Object.entries(config).map(([key, value]) => key + " = " + required(value, key, 16384)).join("\n") + "\n";
        await writeFile(file, contents, { mode: 0o600, flag: "wx" });
        return registerRemoteConfig(id, record, file);
    }

    async function startLocalOAuth(data, session) {
        if (!localCloudAuth || !storageDir) throw new HttpError(400, "Cloud sign-in needs a configured server integration");
        if ([...localOAuth.values()].some(item => ["running", "cancelling"].includes(item.status))) throw new HttpError(409, "Complete the current cloud sign-in first");
        const id = randomBytes(12).toString("hex");
        const name = data.name ? required(data.name, "source name") : data.provider === "onedrive" ? "OneDrive" : "Google Drive";
        const file = join(dataDir, id + ".conf");
        const item = { owner: session.userId, status: "running", url: "" };
        localOAuth.set(id, item);
        const options = data.provider === "drive" ? ["scope=drive.readonly"] : ["access_scopes=Files.Read offline_access",
            "auth_url=https://login.microsoftonline.com/common/oauth2/v2.0/authorize?prompt=select_account"];
        const child = spawn("rclone", ["--config", file, "config", "create", "music", data.provider, "config_is_local=true", "config_auth_no_browser=" + (data.openBrowser === true ? "false" : "true"), ...options, "--no-output"], { stdio: ["ignore", "ignore", "pipe"] });
        item.child = child;
        let recent = "";
        child.stderr.on("data", chunk => {
            recent = (recent + chunk.toString()).slice(-4096);
            const match = recent.match(/http:\/\/127\.0\.0\.1:53682\/auth\?state=[A-Za-z0-9_-]+/);
            if (match) item.url = match[0];
        });
        const timer = setTimeout(() => child.kill("SIGTERM"), 600000);
        child.on("error", () => { clearTimeout(timer); item.status = "failed"; });
        child.on("close", async code => {
            clearTimeout(timer);
            try {
                if (item.cancelled || code !== 0 || ![...sessions.values()].includes(session) || !/^token\s*=/m.test(await readFile(file, "utf8"))) throw new Error();
                await chmod(file, 0o600);
                const accountKey = data.provider === "onedrive" ? driveAccountKey(await selectMainOneDrive(file)) : undefined;
                const source = await registerRemoteConfig(id, { name, provider: data.provider, ...(accountKey ? { accountKey, mainDriveVerified: true } : {}) }, file);
                item.sourceId = source.id;
                item.status = "complete";
            } catch { await rm(file, { force: true }); item.status = item.cancelled ? "cancelled" : "failed"; }
            finally { delete item.child; item.url = ""; }
        });
        return { local: true, id };
    }

    async function startOAuth(data, session) {
        if (!Object.hasOwn(providers, data.provider)) throw new HttpError(400, "Unknown cloud provider");
        const provider = providers[data.provider];
        if (!storageDir) throw new HttpError(400, "Cloud storage is unavailable");
        const configured = configuredClients[data.provider];
        const advanced = data.mode === "advanced";
        if (!advanced && !(configured.id && configured.secret)) {
            if (localCloudAuth) return startLocalOAuth(data, session);
            throw new HttpError(400, "Set up cloud sign-in on the server, or select a synced music folder. Application credentials are available under Advanced connection setup.");
        }
        if (!publicOrigin) throw new HttpError(400, "The server redirect address is not configured");
        const redirect = new URL("/api/manage/oauth/callback", publicOrigin).href;
        const clientId = required(advanced ? data.clientId : configured.id, "application client ID");
        const clientSecret = required(advanced ? data.clientSecret : configured.secret, "application client secret");
        const validClientId = data.provider === "onedrive"
            ? /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId)
            : /^[a-z0-9_.-]+\.apps\.googleusercontent\.com$/i.test(clientId);
        if (!validClientId) throw new HttpError(400, "Enter a registered application client ID in Advanced connection setup");
        const state = randomBytes(32).toString("hex");
        const verifier = randomBytes(48).toString("base64url");
        for (const [key, value] of pendingOAuth) if (value.expires < Date.now()) pendingOAuth.delete(key);
        pendingOAuth.set(state, { provider: data.provider, clientId, clientSecret, redirect, verifier, session, expires: Date.now() + 600000, name: data.name ? required(data.name, "source name") : data.provider === "onedrive" ? "OneDrive" : "Google Drive" });
        const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: provider.scope, state,
            code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
        if (data.provider === "drive") { query.set("access_type", "offline"); query.set("prompt", "consent"); }
        else query.set("prompt", "select_account");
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
        await saveRemote(randomBytes(12).toString("hex"), { name: pending.name, provider: pending.provider, ...(pending.provider === "onedrive" ? { mainDriveVerified: true, accountKey: driveAccountKey(config.drive_id) } : {}) }, config);
    }

    function remotePath(value = "") {
        if (typeof value !== "string" || value.length > 2048 || value.startsWith("/") || value.split("/").includes("..") || /[\r\n\0]/.test(value)) throw new HttpError(400, "Invalid remote folder");
        return value;
    }

    async function selectMainOneDrive(file, write = true) {
        const text = await readFile(file, "utf8");
        const tokenLine = text.match(/^token\s*=\s*(.+)$/m)?.[1];
        const accessToken = tokenLine && JSON.parse(tokenLine).access_token;
        if (!accessToken) throw new HttpError(502, "Reconnect your OneDrive account");
        const response = await fetchImpl("https://graph.microsoft.com/v1.0/me/drive?$select=id,driveType", {
            headers: { authorization: "Bearer " + accessToken }, redirect: "error", signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) throw new HttpError(response.status === 401 ? 401 : 502, "Unable to locate your main OneDrive. Reconnect your Microsoft account.");
        const drive = await response.json();
        const values = { drive_id: required(drive.id, "OneDrive identifier"), drive_type: required(drive.driveType, "OneDrive type") };
        if (!write) return values.drive_id;
        let updated = text;
        for (const [key, value] of Object.entries(values)) {
            const pattern = new RegExp("^" + key + "\\s*=.*$", "m");
            updated = pattern.test(updated) ? updated.replace(pattern, () => key + " = " + value) : updated.trimEnd() + "\n" + key + " = " + value + "\n";
        }
        if (updated !== text) {
            const temporary = file + "." + randomBytes(6).toString("hex");
            await writeFile(temporary, updated, { mode: 0o600, flag: "wx" });
            await rename(temporary, file);
        }
        return values.drive_id;
    }

    async function hydrateAccount(entry) {
        if (entry.provider !== "onedrive" || entry.accountKey) return entry;
        if (accountUpdates.has(entry.id)) return accountUpdates.get(entry.id);
        const operation = (async () => {
            const file = configPath(entry);
            let driveId;
            if (entry.mainDriveVerified) driveId = (await readFile(file, "utf8")).match(/^drive_id\s*=\s*(.+)$/m)?.[1]?.trim();
            else {
                try { driveId = await selectMainOneDrive(file, false); }
                catch (error) {
                    if (error.status !== 401) throw error;
                    await command("rclone", rcloneArgs(entry, ["lsjson", "music:", "--dirs-only"]));
                    driveId = await selectMainOneDrive(file, false);
                }
            }
            return driveId ? updateRemote(entry.id, { accountKey: driveAccountKey(driveId) }) : entry;
        })().catch(() => entry).finally(() => accountUpdates.delete(entry.id));
        accountUpdates.set(entry.id, operation);
        return operation;
    }

    async function countLocalAudio(path) {
        const files = await readdir(path, { recursive: true, withFileTypes: true });
        return files.filter(file => file.isFile() && isMusicFile(file.name)).length;
    }

    async function listRemoteSources() {
        const sources = await Promise.all(Object.values(await readRemotes()).map(hydrateAccount));
        return Promise.all(sources.map(async entry => {
            if (entry.status === "complete" && !entry.progress && entry.folder !== undefined) {
                const copied = await countLocalAudio(entry.localPath).catch(() => 0);
                entry = await updateRemote(entry.id, { progress: { copied, total: copied } });
            }
            return { ...entry, job: jobs.get(entry.id) };
        }));
    }

    async function remoteFor(id) {
        let entry = (await readRemotes())[identifier(id)];
        if (!entry) throw new HttpError(404, "Unknown music source");
        if (entry.provider === "onedrive" && !entry.mainDriveVerified && entry.folder === undefined) {
            const file = configPath(entry);
            let driveId;
            try { driveId = await selectMainOneDrive(file); }
            catch (error) {
                if (error.status !== 401) throw error;
                await command("rclone", rcloneArgs(entry, ["lsjson", "music:", "--dirs-only"]));
                driveId = await selectMainOneDrive(file);
            }
            entry = await updateRemote(entry.id, { mainDriveVerified: true, accountKey: driveAccountKey(driveId) });
        }
        return hydrateAccount(entry);
    }

    function rcloneArgs(entry, args) {
        return ["--config", configPath(entry), ...args];
    }

    async function scanMusic(session, action = "startScan") {
        if (!session?.subsonicSalt || !session.subsonicToken) throw new HttpError(401, "Sign in again to scan");
        const query = new URLSearchParams({ u: session.username, s: session.subsonicSalt, t: session.subsonicToken, v: "1.16.1", c: "NaviGlassManager", f: "json" });
        const reply = await nav("/rest/" + action + ".view?" + query, session);
        if (reply["subsonic-response"]?.status !== "ok") throw new HttpError(502, "Navidrome rejected the scan");
        return reply["subsonic-response"].scanStatus;
    }

    function watchLibraryScan(session) {
        if (libraryScanWatch) return;
        libraryScanWatch = (async () => {
            let previous = "", idle = 0;
            for (let attempt = 0; attempt < 900; attempt++) {
                const [scan, libraries] = await Promise.all([scanMusic(session, "getScanStatus"), nav("/api/library?_start=0&_end=500", session)]);
                const signature = JSON.stringify(libraries.map(library => [library.id, library.totalSongs, library.totalAlbums]));
                if (signature !== previous) { previous = signature; markLibraryChanged(); }
                idle = scan.scanning ? 0 : idle + 1;
                if (idle >= 2) break;
                await new Promise(resolve => setTimeout(resolve, 2000));
            }
            markLibraryChanged();
        })().catch(() => {}).finally(() => { libraryScanWatch = null; });
    }

    async function ensureImportedLibrary(entry, session, job) {
        if (!session) return null;
        const libraries = await nav("/api/library?_start=0&_end=500", session);
        let library = libraries.find(item => item.path === entry.localPath);
        if (!library) library = await nav("/api/library", session, "POST", {
            name: entry.folder.split("/").filter(Boolean).pop() || entry.name, path: entry.localPath, defaultNewUsers: true,
        });
        job.libraryId = library.id;
        job.indexed = library.totalSongs || 0;
        await updateRemote(entry.id, { libraryId: library.id, removed: false });
        return library;
    }

    async function updateIndexedCount(session, job) {
        if (!session || !job.libraryId) return;
        const library = await nav("/api/library/" + job.libraryId, session);
        const count = library.totalSongs || 0;
        if (count !== job.indexed) { job.indexed = count; markLibraryChanged(); }
    }

    async function indexCopiedMusic(entry, session, job) {
        if (!session || !job.copied) return;
        job.stage = "indexing";
        if (!job.libraryId) await ensureImportedLibrary(entry, session, job);
        await scanMusic(session);
        let idleChecks = 0;
        for (let attempt = 0; attempt < 900; attempt++) {
            const scan = await scanMusic(session, "getScanStatus");
            await updateIndexedCount(session, job);
            idleChecks = scan.scanning ? 0 : idleChecks + 1;
            if (!scan.scanning && (job.indexed >= job.copied || idleChecks >= 2)) break;
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        markLibraryChanged();
    }

    async function unmountRemote(entry) {
        const existing = mounts.get(entry.id);
        if (existing) {
            mounts.delete(entry.id);
            existing.kill("SIGTERM");
        }
        if (process.platform === "linux" && entry.localPath) {
            await command("fusermount3", ["-u", entry.localPath], { timeout: 5000 }).catch(() =>
                command("fusermount", ["-u", entry.localPath], { timeout: 5000 }).catch(() => {}));
        }
    }

    async function mountRemote(entry, folder) {
        await unmountRemote(entry);
        await mkdir(entry.localPath, { recursive: true, mode: 0o755 });
        const args = rcloneArgs(entry, [
            "mount", "music:" + folder, entry.localPath,
            "--read-only",
            "--vfs-cache-mode", "minimal",
            "--dir-cache-time", "5m",
            "--allow-non-empty",
        ]);
        const child = spawn("rclone", args, { stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString(); });
        let exited = false, exitCode = null;
        child.on("close", code => {
            exited = true;
            exitCode = code;
            if (mounts.get(entry.id) === child) mounts.delete(entry.id);
        });
        child.on("error", () => {
            exited = true;
            exitCode = -1;
            if (mounts.get(entry.id) === child) mounts.delete(entry.id);
        });
        mounts.set(entry.id, child);
        for (let attempt = 0; attempt < 40; attempt++) {
            if (exited) {
                const detail = stderr.trim().split(/\r?\n/).pop();
                throw new HttpError(502, detail
                    ? `Unable to mount remote source (${detail}). Enable "Copy music to server storage" to import instead.`
                    : `Unable to mount remote source (exit ${exitCode}). Enable "Copy music to server storage" to import instead.`);
            }
            const entries = await readdir(entry.localPath).catch(() => []);
            if (entries.length > 0) return;
            await new Promise(resolve => setTimeout(resolve, 250));
        }
    }

    async function synchronize(id, folder, autoSync = false, session = null, copyToLocal = true) {
        let entry = await remoteFor(id);
        const related = (await listRemoteSources()).filter(item => entry.accountKey && item.accountKey === entry.accountKey && item.mainDriveVerified);
        const sameFolder = related.find(item => item.folder === folder);
        if (sameFolder) entry = sameFolder;
        else if (entry.folder !== undefined && entry.folder !== folder) {
            const newId = randomBytes(12).toString("hex");
            const localPath = join(storageDir, newId);
            await mkdir(localPath, { mode: 0o755 });
            entry = await updateRemote(newId, { id: newId, name: entry.name, provider: entry.provider, accountKey: entry.accountKey,
                mainDriveVerified: entry.mainDriveVerified, configId: entry.configId || entry.id, localPath, status: "ready" });
        }
        id = entry.id;
        if (jobs.get(id)?.status === "running") throw new HttpError(409, "A sync is already running");
        const job = { status: "running", stage: "counting", total: null, copied: 0, indexed: 0, copyToLocal: Boolean(copyToLocal), configId: entry.configId || entry.id };
        jobs.set(id, job);
        try { entry = await updateRemote(id, { folder, autoSync: copyToLocal ? Boolean(autoSync) : false, copyToLocal: Boolean(copyToLocal), removed: false, status: "running", lastAttemptAt: new Date().toISOString() }); }
        catch (error) { jobs.delete(id); throw error; }
        void (async () => {
            let timer, progressRequest = null;
            try {
                const size = JSON.parse(await command("rclone", rcloneArgs(entry, ["size", "music:" + folder, "--json", "--ignore-case", ...musicFilters]), { timeout: 30 * 60 * 1000 }));
                job.total = size.count;
                if (!job.total) throw new HttpError(400, "No audio files were found in the selected folder");
                if (!copyToLocal) {
                    job.stage = "mounting";
                    await mountRemote(entry, folder);
                    job.copied = job.total;
                    if (session) await ensureImportedLibrary(entry, session, job);
                    await indexCopiedMusic(entry, session, job);
                    job.status = "complete";
                    markLibraryChanged();
                    await updateRemote(id, { status: "complete", progress: { total: job.total, copied: job.total, indexed: job.indexed }, lastSyncedAt: new Date().toISOString() });
                    return;
                }
                await unmountRemote(entry);
                job.copied = await countLocalAudio(entry.localPath);
                // Register the existing empty destination first, so Navidrome watches files as they arrive.
                if (session) await ensureImportedLibrary(entry, session, job);
                job.stage = "copying";
                let lastScanTime = 0, lastScannedCopy = job.indexed;
                const progress = () => {
                    if (progressRequest) return;
                    progressRequest = (async () => {
                        job.copied = await countLocalAudio(entry.localPath);
                        await updateIndexedCount(session, job);
                        if (session && job.copied > lastScannedCopy && Date.now() - lastScanTime >= 12000) {
                            const scan = await scanMusic(session, "getScanStatus");
                            if (!scan.scanning) {
                                await scanMusic(session);
                                await updateIndexedCount(session, job);
                                lastScanTime = Date.now(); lastScannedCopy = job.copied;
                            }
                        }
                    })().catch(() => {}).finally(() => { progressRequest = null; });
                };
                timer = setInterval(progress, 2500);
                timer.unref();
                await command("rclone", rcloneArgs(entry, ["copy", "music:" + folder, entry.localPath, "--transfers", "3", "--ignore-case", ...musicFilters, "--include", "cover.*", "--include", "folder.jpg", "--include", "front.jpg", "--include", "*.lrc", "--include", "*.cue", "--include", "*.m3u", "--include", "*.m3u8"]), { timeout: 24 * 60 * 60 * 1000 });
                clearInterval(timer);
                if (progressRequest) await progressRequest;
                job.copied = await countLocalAudio(entry.localPath);
                await indexCopiedMusic(entry, session, job);
                job.status = "complete";
                markLibraryChanged();
                await updateRemote(id, { status: "complete", progress: { total: job.total, copied: job.copied, indexed: job.indexed }, lastSyncedAt: new Date().toISOString() });
            } catch (error) {
                job.status = "failed";
                job.message = error.status ? error.message : "Music import failed. Try again.";
                await updateRemote(id, { status: "failed", progress: { total: job.total, copied: job.copied, indexed: job.indexed }, error: job.message });
            } finally { clearInterval(timer); }
        })().catch(() => {});
        return { id, status: "running" };
    }

    async function recoverImports(session) {
        const sources = await listRemoteSources();
        const pending = sources.filter(entry => !entry.removed && entry.folder !== undefined &&
            ((entry.status === "running" && !entry.job) || (entry.status === "complete" && entry.progress?.copied > 0 && !entry.libraryId)));
        if (!pending.length) return;
        const libraries = await nav("/api/library?_start=0&_end=500", session);
        for (const entry of pending) {
            const linked = libraries.find(library => library.path === entry.localPath);
            if (entry.status === "complete" && linked) {
                await updateRemote(entry.id, { libraryId: linked.id, progress: { ...entry.progress, indexed: linked.totalSongs || 0 } });
            } else await synchronize(entry.id, entry.folder, entry.autoSync, session).catch(() => {});
        }
    }

    async function upload(req, session) {
        for (const [id, item] of uploads) if (item.expires < Date.now()) {
            uploads.delete(id);
            if (item.owned !== false) await rm(item.file, { force: true });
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

    function backupFile(name) {
        if (typeof name !== "string" || !/^[0-9TZ.-]+[a-f0-9-]+\.ngbackup$/.test(name)) throw new HttpError(400, "Invalid backup name");
        return join(backups, name);
    }

    async function reviewBackup(data, session) {
        if (!restoreRuntime) throw new HttpError(503, "Restore is available on a managed NaviGlass installation");
        const file = backupFile(data.name);
        await stat(file).catch(() => { throw new HttpError(404, "Backup not found"); });
        for (const [id, item] of uploads) if (item.expires < Date.now()) {
            uploads.delete(id);
            if (item.owned !== false) await rm(item.file, { force: true });
        }
        if (uploads.size >= 4) throw new HttpError(429, "Too many pending restore reviews");
        const id = randomBytes(16).toString("hex");
        const manifest = JSON.parse(await command("python3", [helper, "inspect", "--database", file, "--output", file], { reportValidation: true }));
        uploads.set(id, { file, manifest, owner: session.userId, expires: Date.now() + 3600000, owned: false });
        return { id, ...manifest };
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
            if (item.owned !== false) await rm(item.file, { force: true });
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
            if (!entry.removed && entry.autoSync && entry.folder !== undefined && jobs.get(entry.id)?.status !== "running" &&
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
                    libraryRevision, importRunning: Boolean(libraryScanWatch) || [...jobs.values()].some(job => job.status === "running"),
                    localCloudAuth, cloudProviders: Object.keys(configuredClients).filter(key => configuredClients[key].id && configuredClients[key].secret),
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
                    const file = backupFile(name);
                    const size = (await stat(file).catch(() => { throw new HttpError(404, "Backup not found"); })).size;
                    res.writeHead(200, { "content-type": "application/gzip", "content-length": size, "content-disposition": 'attachment; filename="' + name + '"', "cache-control": "no-store" });
                    await pipeline(createReadStream(file), res);
                } else if (route === "oauth/local-status") {
                    const item = localOAuth.get(identifier(url.searchParams.get("id")));
                    if (!item || item.owner !== session.userId) throw new HttpError(404, "Unknown sign-in session");
                    json(res, 200, { status: item.status, url: item.url, sourceId: item.sourceId });
                } else if (route === "sources") {
                    await recoverImports(session);
                    json(res, 200, await listRemoteSources());
                }
                else if (route === "remote-contents") {
                    const entry = await remoteFor(url.searchParams.get("id"));
                    const folder = remotePath(url.searchParams.get("path") || "");
                    const list = JSON.parse(await command("rclone", rcloneArgs(entry, ["lsjson", "music:" + folder, "--no-modtime", "--no-mimetype"])));
                    const directories = list.filter(item => item.IsDir).map(item => item.Name).sort((a, b) => a.localeCompare(b));
                    const music = list.filter(item => !item.IsDir && isMusicFile(item.Name)).map(item => ({ name: item.Name, size: item.Size }));
                    json(res, 200, { directories, music });
                } else if (route === "remote-folders") {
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
                        const path = await checkedPath(data.path);
                        const library = { name: data.name ? required(data.name, "library name") : basename(path) || "Music", path, defaultNewUsers: Boolean(data.defaultNewUsers) };
                        if (!(await readdir(library.path)).length) throw new HttpError(400, "The library folder is empty");
                        if (data.id !== undefined) {
                            const prior = await nav("/api/library/" + identifier(String(data.id)), session);
                            if (!data.name) library.name = prior.name;
                            if (String(prior.id) === "1" && prior.path !== library.path) throw new HttpError(400, "The initial library path is controlled by the server configuration");
                            if (prior.path !== library.path) throw new HttpError(400, "Move libraries through collection restore to preserve track identifiers");
                            await createBackup();
                            json(res, 200, await nav("/api/library/" + data.id, session, "PUT", { ...prior, ...library }));
                        } else json(res, 200, await nav("/api/library", session, "POST", library));
                        markLibraryChanged();
                        watchLibraryScan(session);
                    } else if (route === "library/remove") {
                        const id = identifier(String(data.id));
                        if (id === "1") throw new HttpError(400, "The default library cannot be deleted");
                        if (data.confirm !== "DELETE") throw new HttpError(400, "Confirm library deletion");
                        const library = await nav("/api/library/" + id, session);
                        const linked = Object.values(await readRemotes()).filter(source => source.localPath === library.path);
                        if (linked.some(source => jobs.get(source.id)?.status === "running")) throw new HttpError(409, "Let music sync finish before removing this library");
                        await createBackup();
                        await nav("/api/library/" + id, session, "DELETE");
                        for (const source of linked) {
                            await unmountRemote(source);
                            await updateRemote(source.id, { removed: true, libraryId: null, autoSync: false });
                        }
                        markLibraryChanged();
                        watchLibraryScan(session);
                        json(res, 200, { removed: true });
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
                        json(res, 200, await scanMusic(session));
                        markLibraryChanged();
                        watchLibraryScan(session);
                    }
                    else if (route === "review-backup") json(res, 200, await reviewBackup(data, session));
                    else if (route === "restore") json(res, 200, await restore(data, session));
                    else if (route === "oauth/start") json(res, 200, await startOAuth(data, session));
                    else if (route === "oauth/local-cancel") {
                        const item = localOAuth.get(identifier(data.id));
                        if (!item || item.owner !== session.userId) throw new HttpError(404, "Unknown sign-in session");
                        if (item.status === "running") {
                            item.cancelled = true;
                            item.status = "cancelling";
                            item.child?.kill("SIGTERM");
                        }
                        json(res, 200, { status: item.status });
                    }
                    else if (route === "nas") {
                        const config = { type: "smb", host: required(data.host, "NAS host"), user: required(data.user, "NAS username"),
                            pass: (await command("rclone", ["obscure", "-"], { input: required(data.password, "NAS password", 512, false) + "\n" })).trim() };
                        if (data.domain) config.domain = required(data.domain, "NAS domain");
                        json(res, 200, await saveRemote(randomBytes(12).toString("hex"), { name: data.name ? required(data.name, "source name") : config.host, provider: "smb" }, config));
                    } else if (route === "sync") json(res, 200, await synchronize(identifier(data.id), remotePath(data.folder), Boolean(data.autoSync), session, data.copyToLocal === undefined ? true : Boolean(data.copyToLocal)));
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
