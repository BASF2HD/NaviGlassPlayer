const $ = id => document.getElementById(id);
let token = sessionStorage.getItem("naviglass-manager-token") || "";
let settings, libraries = [], users = [], sources = [], upload;
const formData = form => Object.fromEntries(new FormData(form));
const status = (message, error = false) => {
    $("status").textContent = message;
    $("status").classList.toggle("error", error);
};
function signedOut() {
    token = "";
    sessionStorage.removeItem("naviglass-manager-token");
    $("dashboard").hidden = true;
    $("login-panel").hidden = false;
    $("logout").hidden = true;
}
async function request(path, data, headers = {}) {
    const response = await fetch("/api/manage/" + path, {
        method: data === undefined ? "GET" : "POST",
        headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(data !== undefined && !(data instanceof Blob) ? { "content-type": "application/json" } : {}), ...headers },
        body: data === undefined ? undefined : data instanceof Blob ? data : JSON.stringify(data),
        cache: "no-store",
    });
    if (!response.ok) {
        if (response.status === 401) signedOut();
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Server operation failed");
    }
    return response;
}
const api = async (path, data, headers) => (await request(path, data, headers)).json();
function action(id, callback) {
    $(id).onclick = async () => {
        $(id).disabled = true;
        try { await callback(); } catch (error) { status(error.message, true); }
        finally { $(id).disabled = false; }
    };
}
function submit(id, callback) {
    $(id).onsubmit = async event => {
        event.preventDefault();
        const button = event.submitter;
        if (button) button.disabled = true;
        try { await callback(event.currentTarget, formData(event.currentTarget)); }
        catch (error) { status(error.message, true); }
        finally { if (button) button.disabled = false; }
    };
}
function options(select, list, blank) {
    select.replaceChildren();
    if (blank) select.add(new Option(blank, ""));
    for (const entry of list) select.add(new Option(entry.name, entry.id));
}
function row(host, text, buttonLabel, callback) {
    const element = document.createElement("div");
    element.className = "row";
    const label = document.createElement("span");
    label.textContent = text;
    element.append(label);
    if (callback) {
        const button = document.createElement("button");
        button.textContent = buttonLabel;
        button.onclick = async () => {
            button.disabled = true;
            try { await callback(); } catch (error) { status(error.message, true); }
            finally { button.disabled = false; }
        };
        element.append(button);
    }
    host.append(element);
}
function folderButtons(host, paths, callback) {
    host.replaceChildren();
    for (const path of paths) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "folder";
        button.append(path);
        button.onclick = async () => {
            try { await callback(path); } catch (error) { status(error.message, true); }
        };
        host.append(button);
    }
}
function renderAccess() {
    const user = users.find(user => String(user.id) === $("access").elements.id.value);
    const host = $("access-libraries");
    host.replaceChildren();
    for (const lib of libraries) {
        const label = document.createElement("label");
        label.className = "inline";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox"; checkbox.name = "libraryIds"; checkbox.value = lib.id;
        checkbox.checked = Boolean(user?.isAdmin || user?.libraries?.some(item => String(item.id) === String(lib.id)));
        checkbox.disabled = Boolean(user?.isAdmin);
        label.append(checkbox, lib.name);
        host.append(label);
    }
}
async function refresh() {
    const [libs, accounts, backups, remoteSources] = await Promise.all([api("libraries"), api("users"), api("backups"), api("sources")]);
    libraries = libs; users = accounts; sources = remoteSources;
    $("libraries").replaceChildren();
    for (const lib of libraries) row($("libraries"), lib.name + " · " + (lib.totalSongs || 0).toLocaleString() + " songs · " + lib.path);
    options($("library").elements.id, libraries, "Add library");
    $("users").replaceChildren();
    for (const user of users) row($("users"), user.userName + (user.isAdmin ? " · Administrator" : ""));
    options($("user").elements.id, users.map(user=>({id:user.id,name:user.userName})), "Create user");
    options($("access").elements.id, users.map(user=>({id:user.id,name:user.userName})));
    $("library").elements.id.onchange();
    $("user").elements.id.onchange();
    renderAccess();
    $("backups").replaceChildren();
    for (const backup of backups) row($("backups"), backup, "Download", async () => {
        const response = await request("download?name=" + encodeURIComponent(backup));
        const url = URL.createObjectURL(await response.blob());
        const a = document.createElement("a");
        a.href = url; a.download = backup; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    $("sources").replaceChildren();
    options($("source-folder").elements.id, sources);
    $("source-folder").elements.id.onchange();
    for (const source of sources) row($("sources"), source.name + " · " + (source.job?.status || source.status), "Use in library", () => {
        if ((source.job?.status || source.status) !== "complete") throw new Error("Wait until the music copy has completed");
        $("library").elements.id.value = "";
        $("roots").disabled = false;
        $("library").elements.name.value = source.name;
        $("library").elements.path.value = source.localPath;
        $("library").scrollIntoView();
    });
    $("dashboard").hidden = false;
    $("login-panel").hidden = true;
    $("logout").hidden = false;
}
async function signIn(form, setup) {
    const data = formData(form);
    const result = await api(setup ? "setup" : "login", data);
    token = result.token;
    sessionStorage.setItem("naviglass-manager-token", token);
    form.elements.password.value = "";
    form.elements.setupCode.value = "";
    await refresh();
    status("Connected to your server");
}
submit("login", form => signIn(form, false));
action("setup", async () => {
    if ($("setup-code").hidden) { $("setup-code").hidden = false; return; }
    await signIn($("login"), true);
});
action("logout", async () => { try { await api("logout", {}); } finally { signedOut(); } });
action("refresh", refresh);
action("backup", async () => { const result = await api("backup", {}); await refresh(); status("Backup created. Favourite songs: " + (result.counts.favourites.media_file || 0) + " · Albums: " + (result.counts.favourites.album || 0) + " · Playlists: " + result.counts.playlist); });
$("library").elements.id.onchange = () => {
    const form = $("library"), lib = libraries.find(entry => String(entry.id) === form.elements.id.value);
    form.elements.name.value = lib?.name || "";
    form.elements.path.value = lib?.path || "";
    form.elements.defaultNewUsers.checked = Boolean(lib?.defaultNewUsers);
    $("roots").disabled = Boolean(lib);
};
async function browseFolder(path = "") {
    const result = await api("folders?path=" + encodeURIComponent(path));
    if (result.path) $("library").elements.path.value = result.path;
    folderButtons($("folders"), result.directories, browseFolder);
}
action("roots", () => browseFolder());
submit("library", async (form, data) => { await api("library", { ...data, id: data.id || undefined, defaultNewUsers: form.elements.defaultNewUsers.checked }); await refresh(); status("Library saved"); });
action("scan", async () => { await api("scan", {}); status("Music scan requested"); });
$("user").elements.id.onchange = () => {
    const form = $("user"), user = users.find(entry => String(entry.id) === form.elements.id.value);
    form.elements.username.value = user?.userName || "";
    form.elements.name.value = user?.name || "";
    form.elements.admin.checked = Boolean(user?.isAdmin);
};
submit("user", async (form, data) => { await api("user", { ...data, id: data.id || undefined, admin: form.elements.admin.checked }); form.elements.password.value = ""; await refresh(); status("User saved"); });
$("access").elements.id.onchange = renderAccess;
submit("access", async form => { await api("access", { id: form.elements.id.value, libraryIds: [...form.querySelectorAll("input:checked")].map(input => Number(input.value)) }); await refresh(); status("Library access saved"); });
submit("cloud", async (form, data) => {
    const result = await api("oauth/start", data);
    $("authorize").href = result.url;
    $("authorize").hidden = false;
    form.elements.clientSecret.value = "";
    status("Open provider sign-in, approve access, then return and refresh the source list.");
});
submit("nas", async (form, data) => { await api("nas", data); form.elements.password.value = ""; await refresh(); status("NAS connection saved. Choose a folder to copy."); });
action("remote-list", async () => {
    const form = $("source-folder"), current = form.elements.folder.value;
    const dirs = await api("remote-folders?id=" + encodeURIComponent(form.elements.id.value) + "&path=" + encodeURIComponent(current));
    folderButtons($("remote-folders"), dirs, async name => {
        form.elements.folder.value = [current, name].filter(Boolean).join("/");
        $("remote-list").click();
    });
});
$("source-folder").elements.id.onchange = () => {
    const form = $("source-folder"), source = sources.find(item => item.id === form.elements.id.value);
    form.elements.folder.value = source?.folder || "";
    form.elements.autoSync.checked = source?.autoSync ?? true;
};
submit("source-folder", async (form, data) => { await api("sync", { ...data, autoSync: form.elements.autoSync.checked }); await refresh(); status("Copy started. Refresh status to check progress."); });
submit("restore", async form => {
    const file = form.elements.file.files[0];
    upload = await api("upload", file, { "x-backup-format": file.name.endsWith(".db") ? "db" : "ngbackup", "content-type": "application/octet-stream" });
    $("restore-counts").textContent = "Songs: " + upload.counts.media_file + " · Favourite songs: " + (upload.counts.favourites.media_file || 0) + " · Favourite albums: " + (upload.counts.favourites.album || 0) + " · Playlists: " + upload.counts.playlist;
    $("restore-folders").replaceChildren();
    for (const lib of upload.libraries) {
        const label = document.createElement("label"), field = document.createElement("input");
        field.name = "path-" + lib.id; field.value = lib.path; field.required = true;
        label.append(lib.name, field); $("restore-folders").append(label);
    }
    $("confirm-restore").elements.encryptionKey.required = Boolean(upload.encryptionKeyRequired);
    $("confirm-restore").hidden = false;
    status("Backup verified. Map the music folders to this server before restoring.");
});
submit("confirm-restore", async (_, data) => {
    const paths = Object.fromEntries(upload.libraries.map(lib => [lib.id, data["path-" + lib.id]]));
    const result = await api("restore", { id: upload.id, paths, encryptionKey: data.encryptionKey, confirm: data.confirm });
    signedOut();
    status("Restored " + result.counts.playlist + " playlists. Sign in with the restored account.");
});
(async () => {
    try {
        settings = await api("status");
        $("setup").hidden = !settings.setup;
        $("restore").hidden = !settings.restore;
        $("redirect").textContent = settings.oauthRedirect;
        for (const id of ["cloud", "nas", "source-folder"]) $(id).hidden = !settings.storage;
        if (token) await refresh();
    } catch (error) { status(error.message, true); }
})();
