const $ = id => document.getElementById(id);
let token = sessionStorage.getItem("naviglass-manager-token") || "";
let settings, libraries = [], users = [], sources = [], upload;
let activeCloudId = null;
let remoteBrowseRevision = 0;
let syncTimer = 0, syncFocus = new Set();
function installHelpTooltips() {
    const tooltip = document.createElement("div");
    tooltip.id = "management-help-tooltip";
    tooltip.setAttribute("role", "tooltip");
    tooltip.hidden = true;
    document.body.append(tooltip);
    let anchor = null, described = null, timer = 0, pinned = false;
    const helpTarget = target => target instanceof Element ? target.closest("[data-help]") : null;
    function hide() {
        clearTimeout(timer);
        timer = 0;
        if (described) {
            const ids = (described.getAttribute("aria-describedby") || "").split(/\s+/).filter(id => id && id !== tooltip.id);
            if (ids.length) described.setAttribute("aria-describedby", ids.join(" "));
            else described.removeAttribute("aria-describedby");
        }
        tooltip.hidden = true;
        anchor = described = null;
        pinned = false;
    }
    function position() {
        if (!anchor?.isConnected || !anchor.getClientRects().length) { hide(); return; }
        const box = anchor.getBoundingClientRect();
        if (box.bottom < 0 || box.top > innerHeight) { hide(); return; }
        const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
        const left = Math.max(10, Math.min(box.left, innerWidth - width - 10));
        const above = box.top >= height + 16;
        const top = above ? box.top - height - 8 : box.bottom + 8;
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
    }
    function show(target, control = target, pin = false) {
        if (!target?.dataset.help) return;
        hide();
        anchor = target;
        described = control;
        pinned = pin;
        const ids = new Set((control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
        ids.add(tooltip.id);
        control.setAttribute("aria-describedby", [...ids].join(" "));
        tooltip.textContent = target.dataset.help;
        tooltip.hidden = false;
        position();
    }
    for (const heading of document.querySelectorAll("[data-help-icon]")) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "help-icon";
        button.textContent = "?";
        button.dataset.help = heading.dataset.help;
        button.setAttribute("aria-label", `Help for ${heading.textContent.trim()}`);
        heading.append(button);
    }
    document.addEventListener("pointerover", event => {
        if (event.pointerType === "touch" || pinned) return;
        const target = helpTarget(event.target);
        if (!target || target === helpTarget(event.relatedTarget) || anchor === target) return;
        hide();
        timer = setTimeout(() => show(target), 300);
    });
    document.addEventListener("pointerout", event => {
        const target = helpTarget(event.target);
        if (!target || pinned || target === helpTarget(event.relatedTarget) || tooltip.contains(event.relatedTarget)) return;
        hide();
    });
    tooltip.addEventListener("pointerleave", event => {
        if (!pinned && !anchor?.contains(event.relatedTarget)) hide();
    });
    document.addEventListener("focusin", event => {
        const target = helpTarget(event.target);
        if (target && event.target.matches(":focus-visible") && !pinned) show(target, event.target);
    });
    document.addEventListener("focusout", event => {
        if (!pinned && anchor && !anchor.contains(event.relatedTarget)) hide();
    });
    document.addEventListener("click", event => {
        const button = event.target.closest?.(".help-icon");
        if (button) {
            if (pinned && anchor === button) hide();
            else show(button, button, true);
        } else if (!tooltip.contains(event.target)) hide();
    });
    document.addEventListener("input", () => { if (!pinned) hide(); });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !tooltip.hidden) {
            event.preventDefault();
            event.stopImmediatePropagation();
            hide();
        }
    }, true);
    document.addEventListener("scroll", () => { if (!tooltip.hidden) position(); }, true);
    window.addEventListener("resize", () => { if (!tooltip.hidden) position(); });
}
installHelpTooltips();
const embedded = new URLSearchParams(location.search).get("embedded") === "1";
if (embedded) {
    document.body.classList.add("embedded");
    document.addEventListener("keydown", event => { if (event.key === "Escape") parent.postMessage("naviglass-close-management", location.origin); });
}
function selectTab(name) {
    document.querySelectorAll("[data-tab]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.tab === name)));
    document.querySelectorAll("[data-panel]").forEach(panel => panel.hidden = panel.dataset.panel !== name);
    status("");
}
document.querySelectorAll("[data-tab]").forEach(button => button.onclick = () => selectTab(button.dataset.tab));
function selectSource(type) {
    $("source-type").value = type;
    $("add-music-panel").hidden = false;
    $("source-folder").hidden = true;
    $("library").hidden = type !== "folder";
    $("cloud").hidden = !["drive", "onedrive"].includes(type);
    $("nas").hidden = type !== "smb";
    $("advanced-cloud").hidden = true;
    $("advanced-cloud").open = false;
    $("cloud-advanced").reset();
    $("cloud-progress").hidden = true;
    $("authorize").hidden = true;
    if (["drive", "onedrive"].includes(type)) updateCloudControls(type);

}
function updateCloudControls(type) {
    const existing = accountSources().find(source => source.provider === type);
    $("cloud").elements.provider.value = type;
    $("cloud-connect").textContent = existing ? "Choose folder" : type === "drive" ? "Sign in with Google" : "Sign in with Microsoft";
    $("cloud-another").hidden = !existing;
    const ordinarySignIn = settings?.localCloudAuth || settings?.cloudProviders?.includes(type);
    $("advanced-cloud").hidden = Boolean(existing || ordinarySignIn);
    $("cloud-hint").textContent = existing ? (type === "onedrive" ? "OneDrive is connected." : "Google Drive is connected.")
        : ordinarySignIn ? "Sign in to your account and approve read-only access to music."
        : "Configure cloud sign-in on the server or use a synced folder.";
}
$("source-type").onchange = () => { resetLibrary(); selectSource($("source-type").value); };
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
    clearTimeout(syncTimer); syncTimer = 0;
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
function row(host, text, buttonLabel, callback, detail = "") {
    const element = document.createElement("div");
    element.className = "row";
    const label = document.createElement("span");
    label.textContent = text;
    if (detail) { const small = document.createElement("small"); small.textContent = detail; label.append(small); }
    element.append(label);
    if (callback) {
        const button = document.createElement("button");
        button.type = "button"; button.className = "text-button"; button.textContent = buttonLabel;
        const help = { Edit: "Change this library’s settings.", Download: "Download this verified collection backup to your device.", "Choose folder": "Browse the music folders in this connected account." }[buttonLabel];
        if (help) button.dataset.help = help;
        button.onclick = async () => {
            button.disabled = true;
            try { await callback(); } catch (error) { status(error.message, true); }
            finally { button.disabled = false; }
        };
        element.append(button);
    }
    host.append(element);
    return element;
}
function folderButtons(host, paths, callback) {
    host.replaceChildren();
    for (const path of paths) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "folder";
        button.dataset.help = "Open this folder and browse its contents.";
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
    $("save-access").disabled = !user || user.isAdmin;
    $("save-access").dataset.help = user?.isAdmin ? "Administrators already have access to every music library." : "Save which libraries this user may browse and play.";
    for (const lib of libraries) {
        const label = document.createElement("label");
        label.className = "inline";
        label.dataset.help = user?.isAdmin ? "All libraries are available to administrators automatically." : "Allow this user to browse and play music from this library.";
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
    for (const lib of libraries) {
        const source = sources.find(item => item.localPath === lib.path);
        const entry = row($("libraries"), lib.name, "Edit", () => editLibrary(lib), (lib.totalSongs || 0).toLocaleString() + (lib.totalSongs === 1 ? " song" : " songs"));
        const remove = document.createElement("button");
        remove.type = "button"; remove.className = "text-button remove-library"; remove.textContent = "Delete";
        remove.disabled = String(lib.id) === "1";
        remove.dataset.help = remove.disabled ? "Navidrome requires its initial library, so it cannot be deleted." : "Remove this library from the player. A backup is created first and original music files are preserved.";
        remove.onclick = async () => {
            if (!window.confirm(`Delete the library “${lib.name}” from the player? A backup of your collection will be created first. Music files on the server and in the cloud will be preserved.`)) return;
            remove.disabled = true;
            try {
                await api("library/remove", { id: lib.id, confirm: "DELETE" });
                resetLibrary(); await refresh(); status("Library removed. Music files preserved.");
                if (embedded) parent.postMessage("naviglass-library-changed", location.origin);
            } catch (error) { status(error.message, true); }
            finally { remove.disabled = false; }
        };
        entry.append(remove);
        if (source) {
            const sync = document.createElement("button");
            sync.type = "button"; sync.className = "text-button"; sync.textContent = source.copyToLocal ? "Refresh copy" : "Source settings";
            sync.dataset.help = source.copyToLocal ? "Update this imported folder with new or changed music from its connected source." : "Manage this mounted cloud or NAS music source.";
            sync.onclick = () => openSourceFolder(source.id);
            entry.append(sync);
        }
    }
    if (!$("library").elements.id.value) resetLibrary();
    $("users").replaceChildren();
    for (const user of users) row($("users"), user.userName + (user.isAdmin ? " · Administrator" : ""));
    const userSelect = $("user").elements.id, accessSelect = $("access").elements.id;
    const previousUser = userSelect.value, previousAccess = accessSelect.value;
    options(userSelect, users.map(user => ({ id: user.id, name: user.userName })), "Create user");
    options(accessSelect, users.map(user => ({ id: user.id, name: user.userName })));
    if (users.some(user => String(user.id) === previousUser)) userSelect.value = previousUser;
    if (users.some(user => String(user.id) === previousAccess)) accessSelect.value = previousAccess;
    renderUserFields();
    renderAccess();
    $("backups").replaceChildren();
    options($("restore-saved").elements.name, backups.map(name => ({ id: name, name: backupLabel(name) })));
    $("restore-saved").hidden = !settings.restore || !backups.length;
    for (const backup of backups) row($("backups"), backupLabel(backup), "Download", async () => {
        const response = await request("download?name=" + encodeURIComponent(backup));
        const url = URL.createObjectURL(await response.blob());
        const a = document.createElement("a");
        a.href = url; a.download = backup; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    renderConnectedSources();
    if (["onedrive", "drive"].includes($("source-type").value)) updateCloudControls($("source-type").value);
    const running = sources.filter(source => source.job?.status === "running");
    if (running.length) showSyncProgress(running.map(source => source.id));
    $("dashboard").hidden = false;
    $("login-panel").hidden = true;
    $("logout").hidden = false;
}
function accountSources() {
    const groups = new Map();
    for (const source of sources) {
        const key = source.accountKey || source.configId || source.id;
        const current = groups.get(key);
        const rank = item => (item.mainDriveVerified ? 4 : 0) + (item.folder === undefined ? 2 : 0);
        if (!current || rank(source) > rank(current)) groups.set(key, source);
    }
    return [...groups.values()];
}
function renderConnectedSources() {
    const accounts = accountSources();
    $("connected-sources").hidden = !accounts.length;
    $("sources").replaceChildren();
    const select = $("source-folder").elements.id, previous = select.value;
    options(select, accounts.map(source => ({ id: source.id, name: source.name })));
    if (sources.some(source => source.id === previous) && previous) {
        if (!accounts.some(source => source.id === previous)) select.add(new Option(sources.find(source => source.id === previous).name, previous));
        select.value = previous;
    } else select.onchange();
    for (const source of accounts) {
        const key = source.accountKey || source.configId || source.id;
        const prefix = source.provider === "onedrive" ? "OneDrive:" : source.provider === "drive" ? "Google Drive:" : source.name + ":";
        const paths = sources.filter(item => (item.accountKey || item.configId || item.id) === key && item.folder !== undefined && !item.removed && (item.libraryId || item.progress?.copied > 0))
            .map(item => prefix + "/" + item.folder);
        row($("sources"), source.name, "Choose folder", () => openSourceFolder(source.id, true), [...new Set(paths)].join("\n") || prefix + "/");
    }
}
function showSyncProgress(ids) {
    for (const id of ids) syncFocus.add(id);
    $("source-folder").hidden = true;
    $("music-content").hidden = true;
    $("sync-progress-panel").hidden = false;
    $("sync-done").hidden = true;
    renderSyncProgress();
    if (!syncTimer) syncTimer = setTimeout(pollSyncProgress, 1000);
    if (embedded) parent.postMessage("naviglass-import-started", location.origin);
}
function renderSyncProgress() {
    const host = $("sync-jobs"); host.replaceChildren();
    for (const source of sources.filter(item => syncFocus.has(item.id))) {
        const job = source.job || { ...source.progress, status: source.status };
        const card = document.createElement("div"); card.className = "sync-job";
        const title = document.createElement("h3"); title.textContent = source.folder || source.name;
        const label = document.createElement("p"); label.className = "sync-stage";
        const bar = document.createElement("progress"); bar.max = 100; bar.setAttribute("aria-label", "Music sync progress"); bar.dataset.help = "Shows how many songs have been copied or indexed out of the total.";
        const total = job.total, copied = job.copied || 0, indexed = job.indexed || 0;
        const copying = job.copyToLocal ?? source.copyToLocal ?? true;
        const counts = document.createElement("p"); counts.className = "sync-counts";
        if (job.status === "complete") {
            label.textContent = copying ? "Sync complete" : "Source ready"; bar.value = 100;
            counts.textContent = copying
                ? `${copied.toLocaleString()} copied · ${indexed.toLocaleString()} indexed`
                : `${indexed.toLocaleString()} indexed from original location`;
        } else if (job.status === "failed") {
            label.textContent = job.message || source.error || "Sync interrupted";
            counts.textContent = copying ? `${copied.toLocaleString()} copied` : "";
        } else if (job.stage === "mounting") {
            label.textContent = "Connecting to original location…";
            counts.textContent = total == null ? "" : `${total.toLocaleString()} songs found`;
        } else if (job.stage === "indexing") {
            label.textContent = "Indexing music";
            if (copied) bar.value = Math.min(100, indexed / copied * 100);
            counts.textContent = copying
                ? `${copied.toLocaleString()} copied · ${indexed.toLocaleString()} indexed`
                : `${indexed.toLocaleString()} / ${(total || copied).toLocaleString()} songs indexed`;
        } else {
            label.textContent = total == null ? "Counting music files…" : "Copying music";
            if (total) bar.value = Math.min(100, copied / total * 100);
            counts.textContent = total == null ? `${copied.toLocaleString()} copied` : `${copied.toLocaleString()} / ${total.toLocaleString()} songs copied · ${indexed.toLocaleString()} indexed`;
        }
        card.append(title, label, bar, counts); host.append(card);
    }
}
async function pollSyncProgress() {
    syncTimer = 0;
    try {
        sources = await api("sources");
        const running = sources.filter(source => source.job?.status === "running");
        for (const source of running) syncFocus.add(source.id);
        renderSyncProgress();
        if (running.length) { syncTimer = setTimeout(pollSyncProgress, 2000); return; }
        $("sync-done").hidden = false;
        const complete = sources.some(source => syncFocus.has(source.id) && (source.job?.status || source.status) === "complete");
        if (complete && embedded) parent.postMessage("naviglass-library-changed", location.origin);
        await refresh();
    } catch (error) { status(error.message, true); $("sync-done").hidden = false; }
}
action("sync-done", async () => {
    syncFocus.clear(); $("sync-progress-panel").hidden = true; $("music-content").hidden = false;
    $("source-folder").hidden = true; $("add-music-panel").hidden = false;
    await refresh();
});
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
function backupLabel(name) {
    const match = name.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
    return match ? match[1] + " · " + match[2] + ":" + match[3] + ":" + match[4] + " UTC" : name;
}
function resetLibrary() {
    $("library").reset(); $("library").elements.id.value = "";
    $("roots").disabled = false; $("library").elements.path.readOnly = false; $("cancel-library").hidden = true;
    $("folders").replaceChildren();
}
function editLibrary(lib) {
    selectSource("folder");
    const form = $("library"); form.elements.id.value = lib.id;
    form.elements.path.value = lib.path; form.elements.path.readOnly = true;
    form.elements.defaultNewUsers.checked = Boolean(lib.defaultNewUsers);
    $("roots").disabled = true; $("cancel-library").hidden = false;
    $("folders").replaceChildren(); form.scrollIntoView({ block: "nearest" });
}
action("cancel-library", async () => resetLibrary());
async function browseFolder(path = "") {
    const result = await api("folders?path=" + encodeURIComponent(path));
    if (result.path) $("library").elements.path.value = result.path;
    folderButtons($("folders"), result.directories, browseFolder);
}
action("roots", () => browseFolder());
submit("library", async (form, data) => { await api("library", { ...data, id: data.id || undefined, defaultNewUsers: form.elements.defaultNewUsers.checked }); resetLibrary(); await refresh(); status("Library saved"); if (embedded) parent.postMessage("naviglass-library-changed", location.origin); });
action("scan", async () => { await api("scan", {}); status("Music scan requested"); });
function renderUserFields(linkPermissions = false) {
    const form = $("user"), user = users.find(entry => String(entry.id) === form.elements.id.value);
    form.elements.username.value = user?.userName || "";
    form.elements.name.value = user?.name || "";
    form.elements.admin.checked = Boolean(user?.isAdmin);
    form.elements.password.value = "";
    form.elements.password.required = !user;
    if (user && linkPermissions) { $("access").elements.id.value = String(user.id); renderAccess(); }
}
$("user").elements.id.onchange = () => renderUserFields(true);
submit("user", async (form, data) => {
    const result = await api("user", { ...data, id: data.id || undefined, admin: form.elements.admin.checked });
    form.elements.password.value = "";
    await refresh();
    const user = users.find(item => String(item.id) === String(result.id || data.id) || item.userName === data.username);
    if (user) { $("user").elements.id.value = String(user.id); $("user").elements.id.onchange(); }
    status("User saved");
});
$("access").elements.id.onchange = renderAccess;
submit("access", async form => { const user = users.find(item => String(item.id) === form.elements.id.value); if (!user || user.isAdmin) return; await api("access", { id: form.elements.id.value, libraryIds: [...form.querySelectorAll("input:checked")].map(input => Number(input.value)) }); await refresh(); status("Library access saved"); });
async function connectCloud(data) {
    $("cloud-progress").hidden = false;
    $("authorize").hidden = true;
    $("cancel-cloud").hidden = true;
    try {
        const local = settings?.localCloudAuth && !settings?.cloudProviders?.includes(data.provider) && data.mode !== "advanced";
        let popup;
        if (!local) {
            try { popup = window.open("about:blank", "_blank"); if (popup) popup.opener = null; } catch {}
        }
        let result;
        try { result = await api("oauth/start", { ...data, openBrowser: Boolean(local) }); }
        catch (error) { popup?.close(); throw error; }
        if (result.url && popup) { try { popup.location.replace(result.url); } catch {} }
        if (result.url) {
            $("authorize").href = result.url;
            $("authorize").hidden = false;
        }
        if (!result.local) {
            status("Open provider sign-in, approve access, then return and refresh the source list.");
            return;
        }
        activeCloudId = result.id;
        $("cancel-cloud").hidden = false;
        $("source-type").disabled = true;
        status("Your browser will open for account sign-in. Use the link here if it does not open.");
        for (let i = 0; i < 240; i++) {
            await new Promise(resolve => setTimeout(resolve, 2500));
            const progress = await api("oauth/local-status?id=" + encodeURIComponent(result.id));
            if (progress.url && progress.status === "running") {
                $("authorize").href = progress.url;
                $("authorize").hidden = false;
            }
            if (progress.status === "complete") { await refresh(); openSourceFolder(progress.sourceId || result.id, true); status("Cloud account connected. Choose a music folder."); return; }
            if (progress.status === "cancelled") { status("Sign-in cancelled."); return; }
            if (progress.status === "failed") throw new Error("Cloud sign-in ended. Try again.");
        }
        throw new Error("Cloud sign-in timed out. Try again.");
    } finally {
        if (activeCloudId) {
            activeCloudId = null;
            $("cloud-progress").hidden = true;
            $("cancel-cloud").hidden = true;
            $("source-type").disabled = false;
        }
    }
}
submit("cloud", async form => {
    const provider = form.elements.provider.value;
    const existing = accountSources().find(source => source.provider === provider);
    if (existing) { openSourceFolder(existing.id, true); return; }
    await connectCloud({ provider });
});
action("cloud-another", async () => {
    const provider = $("cloud").elements.provider.value;
    const ordinarySignIn = settings?.localCloudAuth || settings?.cloudProviders?.includes(provider);
    if (ordinarySignIn) await connectCloud({ provider });
    else { $("advanced-cloud").hidden = false; $("advanced-cloud").open = true; }
});
submit("cloud-advanced", async (form, data) => {
    const cloud = $("cloud");
    if (!cloud.reportValidity()) return;
    try {
        await connectCloud({ provider: cloud.elements.provider.value,
            mode: "advanced", clientId: data.applicationId, clientSecret: data.applicationSecret });
    } finally { form.elements.applicationSecret.value = ""; }
});
action("cancel-cloud", async () => {
    if (activeCloudId) await api("oauth/local-cancel", { id: activeCloudId });
    $("authorize").hidden = true;
    status("Cancelling sign-in…");
});
function updateSourceFolderMode() {
    const form = $("source-folder");
    const copying = Boolean(form.elements.copyToLocal?.checked);
    const autoSyncLabel = $("auto-sync-label");
    if (autoSyncLabel) autoSyncLabel.hidden = !copying;
    const submitBtn = $("source-folder-submit");
    if (submitBtn) submitBtn.textContent = copying ? "Import music to player" : "Add music source";
}
$("source-folder").elements.copyToLocal?.addEventListener("change", updateSourceFolderMode);
function openSourceFolder(id, root = false) {
    const form = $("source-folder"), select = form.elements.id;
    const source = sources.find(item => item.id === id);
    if (!source) return;
    if (![...select.options].some(option => option.value === id)) select.add(new Option(source.name, id));
    $("add-music-panel").hidden = true;
    form.hidden = false; select.value = id;
    if (root) {
        if (form.elements.copyToLocal) form.elements.copyToLocal.checked = Boolean(source.copyToLocal);
        form.elements.autoSync.checked = source.autoSync ?? true;
        updateSourceFolderMode();
        void browseRemoteFolder("").catch(error => status(error.message, true));
    } else select.onchange();
    form.scrollIntoView({ block: "nearest" });
}
action("close-source-folder", async () => {
    remoteBrowseRevision++;
    $("source-folder").hidden = true;
    $("add-music-panel").hidden = false;
});
submit("nas", async (form, data) => { const source = await api("nas", data); form.elements.password.value = ""; await refresh(); openSourceFolder(source.id); status("NAS connection saved. Choose a folder to copy."); });
async function browseRemoteFolder(path) {
    const form = $("source-folder"), id = form.elements.id.value;
    if (!id || form.hidden) return;
    const revision = ++remoteBrowseRevision;
    form.elements.folder.value = path;
    $("remote-summary").textContent = "Loading folders and music…";
    $("remote-folders").replaceChildren();
    $("remote-up").disabled = !path;
    const contents = await api("remote-contents?id=" + encodeURIComponent(id) + "&path=" + encodeURIComponent(path));
    if (revision !== remoteBrowseRevision) return;
    const count = contents.music.length;
    $("remote-summary").textContent = `${contents.directories.length} folders · ${count} audio ${count === 1 ? "file" : "files"} in this location`;
    folderButtons($("remote-folders"), contents.directories, name => browseRemoteFolder([path, name].filter(Boolean).join("/")));

}
action("remote-list", () => browseRemoteFolder($("source-folder").elements.folder.value));
action("remote-root", () => browseRemoteFolder(""));
action("remote-up", () => browseRemoteFolder($("source-folder").elements.folder.value.split("/").filter(Boolean).slice(0, -1).join("/")));
$("source-folder").elements.id.onchange = () => {
    const form = $("source-folder"), source = sources.find(item => item.id === form.elements.id.value);
    form.elements.folder.value = source?.folder || "";
    if (form.elements.copyToLocal) form.elements.copyToLocal.checked = Boolean(source?.copyToLocal);
    form.elements.autoSync.checked = source?.autoSync ?? true;
    updateSourceFolderMode();
    if (!form.hidden && source) void browseRemoteFolder(form.elements.folder.value).catch(error => status(error.message, true));
};
submit("source-folder", async (form, data) => {
    const source = sources.find(item => item.id === data.id);
    if (!source) throw new Error("Choose a music source first");
    const copyToLocal = Boolean(form.elements.copyToLocal?.checked);
    const result = await api("sync", { ...data, copyToLocal, autoSync: copyToLocal && form.elements.autoSync.checked });
    sources = await api("sources");
    status("");
    showSyncProgress([result.id || data.id]);
});
action("restore-open", async () => {
    $("restore-panel").hidden = !$("restore-panel").hidden;
    if (!$("restore-panel").hidden) $("restore-panel").scrollIntoView({ block: "nearest" });
});
submit("restore-saved", async (_, data) => showRestoreReview(await api("review-backup", data)));
submit("restore", async form => {
    const file = form.elements.file.files[0];
    showRestoreReview(await api("upload", file, { "x-backup-format": file.name.endsWith(".db") ? "db" : "ngbackup", "content-type": "application/octet-stream" }));
});
function showRestoreReview(result) {
    upload = result;
    $("restore-counts").textContent = "Songs: " + upload.counts.media_file + " · Favourite songs: " + (upload.counts.favourites.media_file || 0) + " · Favourite albums: " + (upload.counts.favourites.album || 0) + " · Playlists: " + upload.counts.playlist;
    $("restore-folders").replaceChildren();
    for (const lib of upload.libraries) {
        const label = document.createElement("label"), field = document.createElement("input");
        label.dataset.help = "Enter the folder on this server that contains the original music for this restored library.";
        field.name = "path-" + lib.id; field.value = lib.path; field.required = true;
        label.append(lib.name, field); $("restore-folders").append(label);
    }
    $("encryption-label").hidden = !upload.encryptionKeyRequired;
    $("confirm-restore").elements.encryptionKey.required = Boolean(upload.encryptionKeyRequired);
    $("confirm-restore").elements.confirm.value = "";
    $("confirm-restore").hidden = false;
    status("Backup verified. Check the music folders before restoring.");
    $("confirm-restore").scrollIntoView({ block: "nearest" });
}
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
        $("restore-unavailable").hidden = settings.restore;
        $("redirect").textContent = settings.oauthRedirect || "Server redirect address is not configured.";
        if (!settings.storage) for (const option of $("source-type").options) if (option.value !== "folder") option.disabled = true;
        selectSource("folder");
        if (token) await refresh();
    } catch (error) { status(error.message, true); }
})();
