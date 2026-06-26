"use strict";

const PROFILES_KEY = "profiles";
const ACTIVE_KEY = "activeProfile";

// Parsed from the active tab.
let currentScheme = "https:";
let currentPath = "/";
let currentHost = ""; // normalized host of the active tab, or "" if unsupported

// Persisted state: a list of named profiles, each holding its own domains,
// plus the name of the currently selected profile (null when none exist).
let profiles = []; // [{ name, domains: [] }]
let activeProfile = null;

// Inline profile-name editor mode: "create" or "rename".
let profileEditMode = "create";

const els = {
  host: document.getElementById("current-host"),
  path: document.getElementById("current-path"),
  profileSelect: document.getElementById("profile-select"),
  newProfileBtn: document.getElementById("new-profile"),
  renameProfileBtn: document.getElementById("rename-profile"),
  deleteProfileBtn: document.getElementById("delete-profile"),
  newProfileRow: document.getElementById("new-profile-row"),
  newProfileName: document.getElementById("new-profile-name"),
  confirmProfileBtn: document.getElementById("confirm-profile"),
  cancelProfileBtn: document.getElementById("cancel-profile"),
  addCurrent: document.getElementById("add-current"),
  input: document.getElementById("new-domain"),
  add: document.getElementById("add-domain"),
  validation: document.getElementById("validation"),
  list: document.getElementById("domain-list"),
  emptyHint: document.getElementById("empty-hint"),
  openAll: document.getElementById("open-all"),
  status: document.getElementById("status"),
};

init();

async function init() {
  await readActiveTab();
  await loadState();
  render();

  els.addCurrent.addEventListener("click", onAddCurrentDomain);
  els.add.addEventListener("click", onAddDomain);
  els.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") onAddDomain();
  });
  els.openAll.addEventListener("click", openAllInNewTabs);

  els.profileSelect.addEventListener("change", onSwitchProfile);
  els.newProfileBtn.addEventListener("click", () => openProfileEditor("create"));
  els.renameProfileBtn.addEventListener("click", () => openProfileEditor("rename"));
  els.cancelProfileBtn.addEventListener("click", closeProfileEditor);
  els.confirmProfileBtn.addEventListener("click", onConfirmProfile);
  els.newProfileName.addEventListener("keydown", (e) => {
    if (e.key === "Enter") onConfirmProfile();
    if (e.key === "Escape") closeProfileEditor();
  });
  els.deleteProfileBtn.addEventListener("click", onDeleteProfile);
}

async function readActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) {
    els.host.textContent = "unknown";
    els.path.textContent = "—";
    return;
  }
  try {
    const u = new URL(tab.url);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      els.host.textContent = "(unsupported page)";
      els.path.textContent = "—";
      return;
    }
    currentScheme = u.protocol;
    currentPath = u.pathname + u.search + u.hash;
    currentHost = u.host.toLowerCase();
    els.host.textContent = u.host;
    els.path.textContent = currentPath;
  } catch {
    els.host.textContent = "(unsupported page)";
    els.path.textContent = "—";
  }
}

function loadState() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(
      { [PROFILES_KEY]: [], [ACTIVE_KEY]: null },
      (res) => {
        const stored = res[PROFILES_KEY];
        profiles = Array.isArray(stored)
          ? stored.map((p) => ({
              name: String(p.name),
              domains: Array.isArray(p.domains) ? p.domains : [],
            }))
          : [];

        const wantActive = res[ACTIVE_KEY];
        activeProfile = profiles.some((p) => p.name === wantActive)
          ? wantActive
          : profiles.length
          ? profiles[0].name
          : null;

        resolve();
      }
    );
  });
}

function saveState() {
  return new Promise((resolve) => {
    chrome.storage.sync.set(
      { [PROFILES_KEY]: profiles, [ACTIVE_KEY]: activeProfile },
      resolve
    );
  });
}

function getActiveProfile() {
  return profiles.find((p) => p.name === activeProfile) || null;
}

function getDomains() {
  const p = getActiveProfile();
  return p ? p.domains : [];
}

// Strip scheme, path, whitespace and stray punctuation so the user can paste
// almost anything ("https://staging.example.com/foo") and get a bare host.
function normalizeDomain(raw) {
  let d = (raw || "").trim();
  if (!d) return "";
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""); // drop scheme
  d = d.split("/")[0]; // drop any path
  d = d.replace(/\s+/g, "");
  d = d.replace(/^\.+|\.+$/g, ""); // strip leading/trailing dots
  return d.toLowerCase();
}

// True when the active tab is on one of this profile's domains — the
// precondition for any "open" action to make sense.
function isOnKnownDomain() {
  return getDomains().includes(currentHost);
}

// ---- Profiles -------------------------------------------------------------

async function onSwitchProfile() {
  activeProfile = els.profileSelect.value;
  await saveState();
  render();
}

function openProfileEditor(mode) {
  // Rename needs an existing profile to act on.
  if (mode === "rename" && !getActiveProfile()) return;

  profileEditMode = mode;
  els.newProfileRow.hidden = false;

  if (mode === "rename") {
    els.newProfileName.value = activeProfile;
    els.newProfileName.placeholder = "New name";
    els.confirmProfileBtn.textContent = "Rename";
  } else {
    els.newProfileName.value = "";
    els.newProfileName.placeholder = "New profile name";
    els.confirmProfileBtn.textContent = "Create";
  }

  els.newProfileName.focus();
  els.newProfileName.select();
}

function closeProfileEditor() {
  els.newProfileRow.hidden = true;
  els.newProfileName.value = "";
}

async function onConfirmProfile() {
  const name = els.newProfileName.value.trim();
  if (!name) {
    setStatus("Enter a profile name.", true);
    return;
  }

  if (profileEditMode === "rename") {
    const profile = getActiveProfile();
    if (!profile) return;
    if (name === profile.name) {
      closeProfileEditor(); // unchanged
      return;
    }
    if (profiles.some((p) => p !== profile && p.name.toLowerCase() === name.toLowerCase())) {
      setStatus(`Profile "${name}" already exists.`, true);
      return;
    }
    profile.name = name;
    activeProfile = name;
    await saveState();
    closeProfileEditor();
    render();
    setStatus(`Renamed profile to "${name}".`);
    return;
  }

  // create
  if (profiles.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    setStatus(`Profile "${name}" already exists.`, true);
    return;
  }
  profiles.push({ name, domains: [] });
  activeProfile = name;
  await saveState();
  closeProfileEditor();
  render();
  setStatus(`Created profile "${name}".`);
}

async function onDeleteProfile() {
  const profile = getActiveProfile();
  if (!profile) return;

  const removed = profile.name;
  profiles = profiles.filter((p) => p !== profile);
  activeProfile = profiles.length ? profiles[0].name : null;
  await saveState();
  render();
  setStatus(`Deleted profile "${removed}".`);
}

// ---- Domains --------------------------------------------------------------

async function onAddCurrentDomain() {
  if (!getActiveProfile()) {
    setStatus("Create a profile first.", true);
    return;
  }
  if (!currentHost) {
    setStatus("This page has no domain to add.", true);
    return;
  }
  if (getDomains().includes(currentHost)) {
    setStatus(`"${currentHost}" is already in this profile.`, true);
    return;
  }
  getDomains().push(currentHost);
  await saveState();
  render();
  setStatus(`Added ${currentHost}.`);
}

async function onAddDomain() {
  if (!getActiveProfile()) {
    setStatus("Create a profile first.", true);
    return;
  }
  const domain = normalizeDomain(els.input.value);
  if (!domain) {
    setStatus("Enter a domain first.", true);
    return;
  }
  if (getDomains().includes(domain)) {
    setStatus(`"${domain}" is already in this profile.`, true);
    return;
  }
  getDomains().push(domain);
  await saveState();
  els.input.value = "";
  els.input.focus();
  render();
  setStatus(`Added ${domain}.`);
}

async function removeDomain(domain) {
  const p = getActiveProfile();
  p.domains = p.domains.filter((d) => d !== domain);
  await saveState();
  render();
}

function buildUrl(domain) {
  return `${currentScheme}//${domain}${currentPath}`;
}

// ---- Render ---------------------------------------------------------------

function render() {
  renderProfiles();
  renderDomains();
}

function renderProfiles() {
  els.profileSelect.innerHTML = "";

  if (!profiles.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "(no profiles)";
    opt.disabled = true;
    opt.selected = true;
    els.profileSelect.appendChild(opt);
    els.profileSelect.disabled = true;
  } else {
    els.profileSelect.disabled = false;
    profiles.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = p.name;
      if (p.name === activeProfile) opt.selected = true;
      els.profileSelect.appendChild(opt);
    });
  }

  // Both rename and delete need an existing profile to act on.
  const hasProfile = profiles.length > 0;
  els.renameProfileBtn.disabled = !hasProfile;
  els.deleteProfileBtn.disabled = !hasProfile;
}

function renderDomains() {
  els.list.innerHTML = "";

  const hasProfile = !!getActiveProfile();
  const onKnown = isOnKnownDomain();
  const domains = getDomains();

  els.input.disabled = !hasProfile;
  els.add.disabled = !hasProfile;

  // "Add current domain": needs a profile, a real host, and that host not to be
  // saved already.
  const alreadyHasCurrent = !!currentHost && domains.includes(currentHost);
  els.addCurrent.disabled = !hasProfile || !currentHost || alreadyHasCurrent;
  els.addCurrent.textContent = currentHost
    ? `＋ Add current domain (${currentHost})`
    : "＋ Add current domain";

  domains.forEach((domain) => {
    const isCurrent = domain === currentHost;

    const li = document.createElement("li");
    if (isCurrent) li.classList.add("current");

    // Top row: name + (current badge) + remove.
    const top = document.createElement("div");
    top.className = "row-top";

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = domain;
    top.appendChild(name);

    if (isCurrent) {
      const badge = document.createElement("span");
      badge.className = "badge-current";
      badge.textContent = "you are here";
      top.appendChild(badge);
    }

    const remove = document.createElement("button");
    remove.className = "remove";
    remove.type = "button";
    remove.textContent = "×";
    remove.title = `Remove ${domain}`;
    remove.addEventListener("click", () => removeDomain(domain));
    top.appendChild(remove);

    // Action row: per-domain CTAs.
    const actions = document.createElement("div");
    actions.className = "row-actions";

    // Disabled when we're not on a known domain at all, or this row IS the
    // current domain (no point reopening where you already are).
    const disabled = !onKnown || isCurrent;

    const openTab = document.createElement("button");
    openTab.type = "button";
    openTab.className = "open-tab";
    openTab.textContent = "Open in new tab";
    openTab.disabled = disabled;
    openTab.addEventListener("click", () => openOneTab(domain));

    const openSplit = document.createElement("button");
    openSplit.type = "button";
    openSplit.className = "open-split";
    openSplit.textContent = "Open in Split view";
    openSplit.disabled = disabled;
    openSplit.addEventListener("click", () => openInSplitView(domain));

    actions.append(openTab, openSplit);
    li.append(top, actions);
    els.list.appendChild(li);
  });

  const hasDomains = domains.length > 0;
  if (!hasProfile) {
    els.emptyHint.textContent = "No profiles yet — click ＋ to create one.";
    els.emptyHint.style.display = "block";
  } else if (!hasDomains) {
    els.emptyHint.textContent = "No alternative domains in this profile yet. Add one above.";
    els.emptyHint.style.display = "block";
  } else {
    els.emptyHint.style.display = "none";
  }

  // Validation banner: only relevant once there are domains to switch to.
  if (hasProfile && hasDomains && !onKnown) {
    els.validation.textContent = "You must be viewing one of the current domains";
    els.validation.style.display = "block";
  } else {
    els.validation.textContent = "";
    els.validation.style.display = "none";
  }

  // "Open all in new tabs" only when more than one tab could actually be
  // opened — i.e. we're on a known domain and there are 2+ others to switch to.
  const openableCount = domains.filter((d) => d !== currentHost).length;
  els.openAll.style.display = hasProfile && onKnown && openableCount > 1 ? "block" : "none";
  els.openAll.disabled = !onKnown;
}

// ---- Open actions ---------------------------------------------------------

async function openOneTab(domain) {
  if (!isOnKnownDomain()) return;
  await chrome.tabs.create({ url: buildUrl(domain), active: true });
  window.close();
}

// Opens every saved domain except the one we're currently on (reopening the
// current page in a new tab is pointless).
async function openAllInNewTabs() {
  if (!isOnKnownDomain()) return;
  const targets = getDomains().filter((d) => d !== currentHost);
  for (const domain of targets) {
    await chrome.tabs.create({ url: buildUrl(domain), active: false });
  }
  setStatus(`Opened ${targets.length} tab(s).`);
  window.close();
}

async function openInSplitView(domain) {
  if (!isOnKnownDomain()) return;
  const url = buildUrl(domain);
  try {
    await snapSideBySide(url);
    window.close();
  } catch (e) {
    // Fall back to a plain tab if window geometry can't be determined.
    await chrome.tabs.create({ url, active: true });
    setStatus("Couldn't snap windows; opened in a tab instead.", true);
  }
}

// Chrome exposes no extension API for native split tabs, so we approximate it:
// the current window is snapped to the left half of its display and the
// alt-domain opens in a new window on the right half.
async function snapSideBySide(url) {
  const win = await chrome.windows.getCurrent();
  const displays = await chrome.system.display.getInfo();
  const area = pickWorkArea(displays, win);

  const halfW = Math.floor(area.width / 2);

  await chrome.windows.update(win.id, {
    state: "normal",
    left: area.left,
    top: area.top,
    width: halfW,
    height: area.height,
  });

  await chrome.windows.create({
    url,
    focused: true,
    left: area.left + halfW,
    top: area.top,
    width: area.width - halfW,
    height: area.height,
  });
}

// Pick the display whose work area contains the window's centre; fall back to
// the primary (or first) display.
function pickWorkArea(displays, win) {
  const cx = (win.left ?? 0) + (win.width ?? 0) / 2;
  const cy = (win.top ?? 0) + (win.height ?? 0) / 2;

  const match = displays.find((d) => {
    const w = d.workArea;
    return cx >= w.left && cx < w.left + w.width && cy >= w.top && cy < w.top + w.height;
  });

  const chosen = match || displays.find((d) => d.isPrimary) || displays[0];
  return chosen.workArea;
}

// ---- Status ---------------------------------------------------------------

let statusTimer = null;
function setStatus(msg, isError = false) {
  els.status.textContent = msg;
  els.status.classList.toggle("error", isError);
  if (statusTimer) clearTimeout(statusTimer);
  if (msg) {
    statusTimer = setTimeout(() => {
      els.status.textContent = "";
      els.status.classList.remove("error");
    }, 4000);
  }
}
