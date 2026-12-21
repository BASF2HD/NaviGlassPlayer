import { spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createManagementHandler } from "./manager.mjs";

const state = process.env.NAVIGLASS_STATE || "/state";
const dataDir = join(state, "manager");
const navData = join(state, "navidrome");
const database = join(navData, "navidrome.db");
const runtime = join(dataDir, "runtime.json");
const configFile = join(navData, "navidrome.toml");
const origin = "http://127.0.0.1:4533/navidrome";
const sourceDir = process.env.NAVIGLASS_STORAGE_DIR || "/sources";
await mkdir(dataDir, { recursive: true, mode: 0o700 });
await mkdir(navData, { recursive: true, mode: 0o700 });
await mkdir(sourceDir, { recursive: true });
let configuration = { music: process.env.NAVIGLASS_DEFAULT_MUSIC || "/music", encryptionKey: "" };
try { configuration = JSON.parse(await readFile(runtime, "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
let child;
let expectedStop = false;

async function saveConfiguration(value) {
    const temporary = runtime + ".new";
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await rename(temporary, runtime);
    configuration = value;
    const toml = `MusicFolder = ${JSON.stringify(value.music)}\nPasswordEncryptionKey = ${JSON.stringify(value.encryptionKey)}\n`;
    await writeFile(configFile, toml, { mode: 0o600 });
}

async function startNavidrome() {
    await saveConfiguration(configuration);
    expectedStop = false;
    child = spawn(process.env.NAVIGLASS_NAVIDROME_BINARY || "/app/navidrome", [], {
        stdio: "inherit",
        env: { ...process.env, ND_CONFIGFILE: configFile, ND_DATAFOLDER: navData, ND_MUSICFOLDER: configuration.music,
            ND_PASSWORDENCRYPTIONKEY: configuration.encryptionKey, ND_BASEURL: "/navidrome", ND_ADDRESS: "127.0.0.1", ND_PORT: "4533" },
    });
    const navProcess = child;
    navProcess.on("error", error => console.error("Navidrome could not start", error.message));
    navProcess.on("exit", code => { if (!expectedStop && child === navProcess) console.error("Navidrome stopped", code); });
    for (let i = 0; i < 120; i++) {
        if (navProcess.exitCode !== null || navProcess.signalCode !== null) break;
        try {
            const response = await fetch(origin + "/", { redirect: "manual", signal: AbortSignal.timeout(1000) });
            if (response.status >= 200 && response.status < 400) return;
        } catch {}
        await delay(500);
    }
    throw new Error("Navidrome failed to start");
}

async function stopNavidrome() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    expectedStop = true;
    const navProcess = child;
    const exited = new Promise(resolve => navProcess.once("exit", resolve));
    navProcess.kill("SIGTERM");
    const stopped = await Promise.race([exited.then(() => true), delay(30000, false, { ref: false })]);
    if (!stopped) throw new Error("Navidrome did not stop cleanly");
}

async function moveIfPresent(from, to) {
    try { await rename(from, to); } catch (error) { if (error.code !== "ENOENT") throw error; }
}

const restoreRuntime = {
    async replace(prepared, music, encryptionKey) {
        const prior = configuration;
        const rollback = join(navData, "rollback-" + Date.now());
        await mkdir(rollback, { mode: 0o700 });
        await stopNavidrome();
        let installed = false;
        try {
            for (const suffix of ["", "-wal", "-shm"]) await moveIfPresent(database + suffix, join(rollback, "navidrome.db" + suffix));
            await rename(prepared, database);
            installed = true;
            configuration = { music, encryptionKey };
            await startNavidrome();
        } catch (error) {
            await stopNavidrome();
            if (installed) for (const suffix of ["", "-wal", "-shm"]) await rm(database + suffix, { force: true });
            for (const suffix of ["", "-wal", "-shm"]) await moveIfPresent(join(rollback, "navidrome.db" + suffix), database + suffix);
            configuration = prior;
            await startNavidrome();
            throw error;
        }
    },
};

process.env.NAVIDROME_ORIGIN = origin;
process.env.NAVIGLASS_MANAGED_RUNTIME = "1";
process.env.AUDIO_CACHE_DIR ||= join(state, "audio-cache");
await startNavidrome();
const { server, setManagementHandler } = await import("../server.mjs");
setManagementHandler(createManagementHandler({ dataDir, database, navidromeOrigin: origin, navidromeConfig: configFile,
    roots: [process.env.NAVIGLASS_DEFAULT_MUSIC || "/music"], storageDir: sourceDir, restoreRuntime }));
server.listen(Number(process.env.PORT || 8787), process.env.HOST || "0.0.0.0");
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => {
    server.close();
    try { await stopNavidrome(); process.exit(0); } catch { process.exit(1); }
});
