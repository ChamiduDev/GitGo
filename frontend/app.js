const api = () => window.go.main.App;

const TAB_STORAGE_KEY = "gitgo_active_tab";

const state = {
  activeTab: "local",
  config: null,
  user: null,

  // Tab 1: Local Git
  selectedLocalPath: "",
  localStatus: null,
  selectedLocalFile: null, // { path, staged, untracked, conflict }

  // Tab 2: GitHub PRs & Actions
  selectedRepo: "",
  branches: [],
  openPRs: [],
  workflowRuns: [],
  headBranch: "",
  baseBranch: "",
  activePR: null,
  activeFiles: [],
  commitChecks: [],
  ciPollTimer: null,
};

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message, type = "info") {
  const container = el("toast-container");
  const colors = {
    success: "bg-emerald-950/95 border-emerald-700 text-emerald-200",
    error: "bg-red-950/95 border-red-700 text-red-200",
    warning: "bg-amber-950/95 border-amber-700 text-amber-200",
    info: "bg-zinc-900/95 border-zinc-700 text-zinc-100",
  };
  const toast = document.createElement("div");
  toast.className = `px-3.5 py-2.5 rounded-lg border shadow-xl text-xs font-medium transition-opacity duration-300 ${colors[type] || colors.info}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 4200);
}

function setLoadingButton(btn, isLoading, loadingText) {
  if (!btn) return;
  if (isLoading) {
    btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner mr-1.5 align-middle"></span><span>${escapeHtml(loadingText)}</span>`;
  } else {
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
    btn.disabled = false;
  }
}

/* ==================== TAB SWITCHING ==================== */

function switchTab(tabName) {
  const tab = tabName === "github" ? "github" : "local";
  state.activeTab = tab;
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tab);
  } catch {
    // ignore storage errors
  }

  const localPanel = el("tab-panel-local");
  const githubPanel = el("tab-panel-github");
  const localBtn = el("tab-btn-local");
  const githubBtn = el("tab-btn-github");

  if (tab === "local") {
    localPanel.classList.remove("hidden");
    localPanel.classList.add("flex");
    githubPanel.classList.add("hidden");
    githubPanel.classList.remove("flex");

    localBtn.className = "tab-btn px-3 py-1.5 rounded-md text-xs font-semibold bg-indigo-600 text-white transition";
    githubBtn.className = "tab-btn px-3 py-1.5 rounded-md text-xs font-semibold text-zinc-400 hover:text-zinc-100 transition";
  } else {
    githubPanel.classList.remove("hidden");
    githubPanel.classList.add("flex");
    localPanel.classList.add("hidden");
    localPanel.classList.remove("flex");

    githubBtn.className = "tab-btn px-3 py-1.5 rounded-md text-xs font-semibold bg-indigo-600 text-white transition";
    localBtn.className = "tab-btn px-3 py-1.5 rounded-md text-xs font-semibold text-zinc-400 hover:text-zinc-100 transition";
  }
}

/* ==================== INITIALIZATION ==================== */

async function init() {
  bindEvents();
  const savedTab = (() => {
    try {
      return localStorage.getItem(TAB_STORAGE_KEY) || "local";
    } catch {
      return "local";
    }
  })();
  switchTab(savedTab);
  await loadInitialConfig();
}

async function loadInitialConfig() {
  try {
    const cfg = await api().GetConfig();
    state.config = cfg;
    renderConfigDependentUI();

    if (cfg.hasToken) {
      verifyStoredTokenSilently();
    }

    // Load local project
    const locals = cfg.localProjects || [];
    if (cfg.selectedLocalPath && locals.some((p) => p.path === cfg.selectedLocalPath)) {
      await selectLocalProject(cfg.selectedLocalPath);
    } else if (locals.length > 0) {
      await selectLocalProject(locals[0].path);
    }

    // Load GitHub repo
    const repos = cfg.repositories || [];
    if (cfg.selectedRepo && repos.includes(cfg.selectedRepo)) {
      await selectRepository(cfg.selectedRepo);
    } else if (repos.length > 0) {
      await selectRepository(repos[0]);
    }
  } catch (err) {
    showToast(`Failed to load config: ${err}`, "error");
  }
}

async function verifyStoredTokenSilently() {
  try {
    const user = await api().TestConnection("");
    setAuthenticatedUser(user);
  } catch {
    setAuthenticatedUser(null);
  }
}

function setAuthenticatedUser(user) {
  state.user = user;
  const onlineBadge = el("user-badge");
  const offlineBadge = el("user-badge-offline");
  if (user && user.login) {
    el("user-badge-name").textContent = `@${user.login}`;
    onlineBadge.classList.remove("hidden");
    onlineBadge.classList.add("flex");
    offlineBadge.classList.add("hidden");
  } else {
    onlineBadge.classList.add("hidden");
    onlineBadge.classList.remove("flex");
    offlineBadge.classList.remove("hidden");
  }
}

function renderConfigDependentUI() {
  const cfg = state.config;
  if (!cfg) return;

  const needsSetup = !cfg.hasToken || (cfg.repositories || []).length === 0;
  el("setup-banner").classList.toggle("hidden", !needsSetup);

  // Local project selector
  const localSelect = el("local-project-select");
  const currentLocal = state.selectedLocalPath || cfg.selectedLocalPath || "";
  localSelect.innerHTML = `<option value="">Select local project...</option>`;
  (cfg.localProjects || []).forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.path;
    opt.textContent = p.linkedRepo ? `${p.name} (${p.linkedRepo})` : p.name;
    if (p.path === currentLocal) opt.selected = true;
    localSelect.appendChild(opt);
  });

  // GitHub repo selector & datalist
  const repoSelect = el("repo-select");
  const datalist = el("configured-repos-datalist");
  const currentRepo = state.selectedRepo || cfg.selectedRepo || "";
  repoSelect.innerHTML = `<option value="">Select a GitHub repository...</option>`;
  datalist.innerHTML = "";
  (cfg.repositories || []).forEach((repo) => {
    const opt = document.createElement("option");
    opt.value = repo;
    opt.textContent = repo;
    if (repo === currentRepo) opt.selected = true;
    repoSelect.appendChild(opt);

    const dlOpt = document.createElement("option");
    dlOpt.value = repo;
    datalist.appendChild(dlOpt);
  });

  el("settings-config-path").textContent = cfg.configPath || "";
  el("settings-token-input").value = cfg.githubToken || "";
  renderSettingsLocals();
  renderSettingsRepos();
  renderPresets();
  updateCreatePRShortcutButton();
}

/* ==================== TAB 1: LOCAL GIT ==================== */

function getActiveLocalProjectObj() {
  return (state.config?.localProjects || []).find((p) => p.path === state.selectedLocalPath) || null;
}

function updateCreatePRShortcutButton() {
  const proj = getActiveLocalProjectObj();
  const btn = el("btn-local-create-pr");
  if (proj && proj.linkedRepo && state.localStatus?.branch) {
    btn.classList.remove("hidden");
  } else {
    btn.classList.add("hidden");
  }
}

async function selectLocalProject(path) {
  state.selectedLocalPath = path || "";
  el("local-project-select").value = state.selectedLocalPath;
  state.selectedLocalFile = null;
  clearLocalDiffViewer();

  const hasPath = Boolean(state.selectedLocalPath);
  ["btn-local-pull", "btn-local-push", "btn-local-refresh", "btn-stage-all"].forEach((id) => {
    el(id).disabled = !hasPath;
  });

  if (!hasPath) {
    state.localStatus = null;
    el("local-branch-badge").classList.add("hidden");
    el("local-ahead-behind").classList.add("hidden");
    el("local-conflict-banner").classList.add("hidden");
    el("btn-local-commit").disabled = true;
    renderLocalChanges();
    updateCreatePRShortcutButton();
    return;
  }

  try {
    const status = await api().SelectLocalProject(state.selectedLocalPath);
    state.localStatus = status;
    renderLocalStatus();
  } catch (err) {
    state.localStatus = null;
    renderLocalChanges();
    showToast(String(err), "error");
  }
}

async function refreshLocalStatus() {
  if (!state.selectedLocalPath) return;
  try {
    const status = await api().GetLocalRepoStatus(state.selectedLocalPath);
    state.localStatus = status;
    renderLocalStatus();
    if (state.selectedLocalFile) {
      await loadLocalDiff(state.selectedLocalFile);
    }
  } catch (err) {
    showToast(String(err), "error");
  }
}

function renderLocalStatus() {
  const st = state.localStatus;
  if (!st) return;

  const branchBadge = el("local-branch-badge");
  branchBadge.textContent = st.branch || "HEAD";
  branchBadge.classList.remove("hidden");

  const abBadge = el("local-ahead-behind");
  if (st.hasUpstream) {
    abBadge.textContent = `↑${st.ahead} ↓${st.behind}`;
    abBadge.classList.remove("hidden");
  } else {
    abBadge.textContent = "no upstream";
    abBadge.classList.remove("hidden");
  }

  const conflicts = st.conflicted || [];
  const conflictBanner = el("local-conflict-banner");
  if (conflicts.length > 0) {
    conflictBanner.classList.remove("hidden");
    el("local-conflict-files-text").textContent = conflicts.map((c) => c.path).join(", ");
  } else {
    conflictBanner.classList.add("hidden");
  }

  el("btn-local-commit").disabled = (st.staged || []).length === 0;
  updateCreatePRShortcutButton();
  renderLocalChanges();
}

function renderLocalChanges() {
  const container = el("local-changes-container");
  const st = state.localStatus;
  if (!st) {
    container.innerHTML = `<div class="text-xs text-zinc-500 py-10 text-center border border-dashed border-zinc-800 rounded-lg">Select or add a local Git project to inspect changes.</div>`;
    return;
  }

  const sections = [
    { key: "conflicted", title: "Conflicted", items: st.conflicted || [], badgeCls: "bg-red-500/20 text-red-300 border-red-500/40", staged: false, untracked: false, conflict: true, open: true },
    { key: "staged", title: "Staged Changes", items: st.staged || [], badgeCls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30", staged: true, untracked: false, conflict: false, open: true },
    { key: "unstaged", title: "Unstaged Changes", items: st.unstaged || [], badgeCls: "bg-amber-500/15 text-amber-300 border-amber-500/30", staged: false, untracked: false, conflict: false, open: true },
    { key: "untracked", title: "Untracked Files", items: st.untracked || [], badgeCls: "bg-zinc-800 text-zinc-300 border-zinc-700", staged: false, untracked: true, conflict: false, open: true },
  ];

  const total = sections.reduce((acc, s) => acc + s.items.length, 0);
  if (total === 0) {
    container.innerHTML = `<div class="text-xs text-emerald-400/90 py-10 text-center border border-dashed border-zinc-800 rounded-lg">Working tree clean — no uncommitted changes.</div>`;
    return;
  }

  container.innerHTML = sections
    .filter((s) => s.items.length > 0)
    .map(
      (sec) => `
      <details class="rounded-lg border border-zinc-800 bg-zinc-950/70 overflow-hidden" ${sec.open ? "open" : ""}>
        <summary class="px-2.5 py-2 bg-zinc-900/90 cursor-pointer flex items-center justify-between text-xs font-semibold text-zinc-200 select-none">
          <span>${sec.title}</span>
          <span class="text-[10px] px-1.5 py-0.5 rounded border ${sec.badgeCls}">${sec.items.length}</span>
        </summary>
        <div class="divide-y divide-zinc-800/70">
          ${sec.items
            .map((item) => {
              const isSelected =
                state.selectedLocalFile &&
                state.selectedLocalFile.path === item.path &&
                state.selectedLocalFile.staged === sec.staged;
              return `
              <div class="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs hover:bg-zinc-900/80 ${isSelected ? "bg-indigo-950/40" : ""}">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  ${
                    sec.conflict
                      ? `<span class="text-[10px] font-mono text-red-400 shrink-0">${escapeHtml(item.code)}</span>`
                      : `<input type="checkbox" data-toggle-stage="${escapeHtml(item.path)}" data-is-staged="${sec.staged}" ${sec.staged ? "checked" : ""} class="rounded bg-zinc-900 border-zinc-700 text-indigo-600 focus:ring-0 cursor-pointer shrink-0" />`
                  }
                  <button type="button" data-view-local-diff="${escapeHtml(item.path)}" data-is-staged="${sec.staged}" data-is-untracked="${sec.untracked}" data-is-conflict="${sec.conflict}" class="text-left font-mono text-[11px] text-zinc-200 truncate flex-1 hover:text-indigo-300" title="${escapeHtml(item.path)}">
                    ${escapeHtml(item.path)}
                  </button>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <span class="text-[10px] font-mono text-zinc-500">${escapeHtml(item.code)}</span>
                  ${
                    !sec.staged && !sec.conflict
                      ? `<button type="button" data-discard-file="${escapeHtml(item.path)}" data-is-untracked="${sec.untracked}" title="Discard changes" class="text-[11px] text-zinc-500 hover:text-red-400 px-1">↺</button>`
                      : ""
                  }
                </div>
              </div>`;
            })
            .join("")}
        </div>
      </details>`
    )
    .join("");

  // Bind stage/unstage checkboxes
  container.querySelectorAll("[data-toggle-stage]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      const filePath = chk.getAttribute("data-toggle-stage");
      const wasStaged = chk.getAttribute("data-is-staged") === "true";
      try {
        if (wasStaged) {
          await api().UnstageFiles(state.selectedLocalPath, [filePath]);
        } else {
          await api().StageFiles(state.selectedLocalPath, [filePath]);
        }
        await refreshLocalStatus();
      } catch (err) {
        showToast(String(err), "error");
        await refreshLocalStatus();
      }
    });
  });

  // Bind view diff buttons
  container.querySelectorAll("[data-view-local-diff]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fileObj = {
        path: btn.getAttribute("data-view-local-diff"),
        staged: btn.getAttribute("data-is-staged") === "true",
        untracked: btn.getAttribute("data-is-untracked") === "true",
        conflict: btn.getAttribute("data-is-conflict") === "true",
      };
      state.selectedLocalFile = fileObj;
      renderLocalChanges();
      await loadLocalDiff(fileObj);
    });
  });

  // Bind discard buttons
  container.querySelectorAll("[data-discard-file]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const filePath = btn.getAttribute("data-discard-file");
      const isUntracked = btn.getAttribute("data-is-untracked") === "true";
      const promptMsg = isUntracked
        ? `Delete untracked file "${filePath}" permanently?`
        : `Discard all unstaged changes in "${filePath}"?`;
      if (!window.confirm(promptMsg)) return;
      try {
        await api().DiscardFile(state.selectedLocalPath, filePath, isUntracked);
        if (state.selectedLocalFile && state.selectedLocalFile.path === filePath) {
          state.selectedLocalFile = null;
          clearLocalDiffViewer();
        }
        await refreshLocalStatus();
        showToast(`Discarded ${filePath}`, "info");
      } catch (err) {
        showToast(String(err), "error");
      }
    });
  });
}

function clearLocalDiffViewer() {
  el("local-diff-title").textContent = "No file selected";
  el("local-diff-subtitle").textContent = "Click any changed file on the left to inspect its diff";
  el("btn-local-open-vscode").classList.add("hidden");
  el("local-diff-viewer").innerHTML = `<div class="text-xs text-zinc-500 py-16 text-center">Select a file to view unified diff.</div>`;
}

async function loadLocalDiff(fileObj) {
  if (!state.selectedLocalPath || !fileObj) return;
  el("local-diff-title").textContent = fileObj.path;
  el("local-diff-subtitle").textContent = fileObj.conflict
    ? "Conflicted file (resolve markers in VS Code)"
    : fileObj.staged
    ? "Staged diff (--cached)"
    : fileObj.untracked
    ? "Untracked file preview"
    : "Unstaged working tree diff";
  el("btn-local-open-vscode").classList.remove("hidden");

  try {
    const patch = await api().GetLocalFileDiff(state.selectedLocalPath, fileObj.path, fileObj.staged);
    el("local-diff-viewer").innerHTML = renderPatchTable(patch, true);
  } catch (err) {
    el("local-diff-viewer").innerHTML = `<div class="p-4 text-xs text-red-400">${escapeHtml(String(err))}</div>`;
  }
}

/* ==================== TAB 2: GITHUB PRs & ACTIONS ==================== */

async function selectRepository(repo) {
  stopCIPolling();
  if (!repo) {
    state.selectedRepo = "";
    state.branches = [];
    state.openPRs = [];
    state.workflowRuns = [];
    renderBranches();
    renderOpenPRs();
    renderWorkflowRuns();
    renderPresets();
    clearWorkspace();
    return;
  }

  state.selectedRepo = repo;
  el("repo-select").value = repo;
  const refreshBtn = el("btn-refresh-branches");
  setLoadingButton(refreshBtn, true, "Loading...");

  try {
    const data = await api().SelectRepository(repo);
    state.branches = data.branches || [];
    state.openPRs = data.openPRs || [];
    state.headBranch = "";
    state.baseBranch = "";
    updateBranchPickerLabels();
    renderBranches();
    renderOpenPRs();
    renderPresets();
    clearWorkspace();
    await refreshRepoWorkflowRuns();
    showToast(`Loaded ${state.branches.length} branches for ${repo}`, "success");
  } catch (err) {
    showToast(`Failed to load ${repo}: ${err}`, "error");
  } finally {
    setLoadingButton(refreshBtn, false);
  }
}

async function refreshRepoWorkflowRuns() {
  if (!state.selectedRepo) {
    state.workflowRuns = [];
    renderWorkflowRuns();
    return;
  }
  try {
    state.workflowRuns = (await api().GetRepoWorkflowRuns(state.selectedRepo)) || [];
    renderWorkflowRuns();
  } catch (err) {
    state.workflowRuns = [];
    renderWorkflowRuns();
    showToast(`Failed to load Actions: ${err}`, "warning");
  }
}

function renderWorkflowRuns() {
  const container = el("repo-actions-list");
  if (!state.selectedRepo) {
    container.innerHTML = `<div class="text-xs text-zinc-500 py-6 text-center border border-dashed border-zinc-800 rounded-lg">Select a repository to view workflow runs.</div>`;
    return;
  }
  if (!state.workflowRuns || state.workflowRuns.length === 0) {
    container.innerHTML = `<div class="text-xs text-zinc-500 py-6 text-center border border-dashed border-zinc-800 rounded-lg">No workflow runs found for ${escapeHtml(state.selectedRepo)}.</div>`;
    return;
  }

  container.innerHTML = state.workflowRuns
    .map((run) => {
      const badge = renderCheckStatusBadge(run.status, run.conclusion);
      return `
      <a href="${escapeHtml(run.html_url || "#")}" target="_blank" rel="noreferrer" class="block rounded-lg border border-zinc-800 bg-zinc-950/70 hover:border-zinc-700 p-2.5 transition">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-zinc-200 truncate">${escapeHtml(run.name || "Workflow")}</span>
          ${badge}
        </div>
        <div class="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
          <span class="font-mono truncate">${escapeHtml(run.head_branch || "")}</span>
          <span>↗</span>
        </div>
      </a>`;
    })
    .join("");
}

function renderCheckStatusBadge(status, conclusion) {
  if (status === "in_progress" || status === "queued") {
    return `<span class="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
      <span class="spinner" style="width:10px;height:10px;border-width:1.5px;border-top-color:#fcd34d;"></span>
      <span>${escapeHtml(status)}</span>
    </span>`;
  }
  if (conclusion === "success") {
    return `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">success</span>`;
  }
  if (conclusion === "failure" || conclusion === "timed_out") {
    return `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-500/30">${escapeHtml(conclusion)}</span>`;
  }
  return `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">${escapeHtml(conclusion || status || "unknown")}</span>`;
}

function renderBranches() {
  el("branch-count-badge").textContent = `${state.branches.length} branches`;
  renderBranchOptions("head", el("head-search").value);
  renderBranchOptions("base", el("base-search").value);
}

function updateBranchPickerLabels() {
  const headLabel = el("head-selected-label");
  const baseLabel = el("base-selected-label");

  if (state.headBranch) {
    headLabel.textContent = state.headBranch;
    headLabel.classList.remove("text-zinc-400");
    headLabel.classList.add("text-zinc-100", "font-mono");
  } else {
    headLabel.textContent = "Select source...";
    headLabel.classList.add("text-zinc-400");
    headLabel.classList.remove("text-zinc-100", "font-mono");
  }

  if (state.baseBranch) {
    baseLabel.textContent = state.baseBranch;
    baseLabel.classList.remove("text-zinc-400");
    baseLabel.classList.add("text-zinc-100", "font-mono");
  } else {
    baseLabel.textContent = "Select target...";
    baseLabel.classList.add("text-zinc-400");
    baseLabel.classList.remove("text-zinc-100", "font-mono");
  }
}

function renderBranchOptions(kind, filterText = "") {
  const container = el(`${kind}-options`);
  const query = filterText.trim().toLowerCase();
  const filtered = state.branches.filter((b) => b.name.toLowerCase().includes(query));

  if (filtered.length === 0) {
    container.innerHTML = `<div class="text-xs text-zinc-500 px-2 py-2 text-center">No matching branches</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((b) => {
      const selected = kind === "head" ? state.headBranch === b.name : state.baseBranch === b.name;
      return `
      <button type="button" data-branch="${escapeHtml(b.name)}" class="w-full text-left px-2.5 py-1.5 rounded text-xs font-mono flex items-center justify-between ${
        selected ? "bg-indigo-600/30 text-indigo-200" : "text-zinc-200 hover:bg-zinc-800"
      }">
        <span class="truncate">${escapeHtml(b.name)}</span>
        ${b.protected ? `<span class="text-[10px] px-1.5 py-0.2 bg-zinc-800 text-zinc-400 rounded border border-zinc-700 ml-2">protected</span>` : ""}
      </button>`;
    })
    .join("");

  container.querySelectorAll("[data-branch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const branch = btn.getAttribute("data-branch");
      if (kind === "head") {
        state.headBranch = branch;
      } else {
        state.baseBranch = branch;
      }
      updateBranchPickerLabels();
      el(`${kind}-menu`).classList.add("hidden");
      renderBranchOptions(kind, el(`${kind}-search`).value);
    });
  });
}

function renderPresets() {
  const container = el("presets-container");
  const cfg = state.config;
  if (!cfg) return;

  const projectPresets = (state.selectedRepo && cfg.projectPresets?.[state.selectedRepo]) || [];
  const globalPresets = cfg.globalPresets || [];

  const combined = [
    ...projectPresets.map((p) => ({ ...p, scope: "project" })),
    ...globalPresets.map((p) => ({ ...p, scope: "global" })),
  ];

  if (combined.length === 0) {
    container.innerHTML = `<div class="text-xs text-zinc-500 col-span-full py-6 text-center border border-dashed border-zinc-800 rounded-lg">
      No presets saved yet. Select branches on the left and click "Save as Preset".
    </div>`;
    return;
  }

  container.innerHTML = combined
    .map(
      (p) => `
    <div class="rounded-lg border border-zinc-800 bg-zinc-950/80 p-3 flex flex-col justify-between gap-2.5 hover:border-zinc-700 transition">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <span class="inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded ${
            p.scope === "project"
              ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
              : "bg-zinc-800 text-zinc-400 border border-zinc-700"
          }">${p.scope}</span>
          <div class="mt-1.5 text-xs font-mono text-zinc-100 truncate" title="${escapeHtml(p.head)} → ${escapeHtml(p.base)}">
            ${escapeHtml(p.head)} <span class="text-zinc-500">→</span> ${escapeHtml(p.base)}
          </div>
        </div>
        <button data-delete-preset="${escapeHtml(p.id)}" data-preset-scope="${p.scope}" title="Delete preset" class="text-zinc-500 hover:text-red-400 text-xs px-1">✕</button>
      </div>
      <button data-run-preset-head="${escapeHtml(p.head)}" data-run-preset-base="${escapeHtml(p.base)}" class="w-full py-1.5 rounded-md bg-indigo-600/90 hover:bg-indigo-500 text-xs font-semibold text-white transition">
        Create PR
      </button>
    </div>`
    )
    .join("");

  container.querySelectorAll("[data-run-preset-head]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const head = btn.getAttribute("data-run-preset-head");
      const base = btn.getAttribute("data-run-preset-base");
      await handleCreateOrOpenPR(head, base, "", "", btn);
    });
  });

  container.querySelectorAll("[data-delete-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-delete-preset");
      const scope = btn.getAttribute("data-preset-scope");
      try {
        state.config = await api().DeletePreset(scope, state.selectedRepo, id);
        renderPresets();
        showToast("Preset deleted", "info");
      } catch (err) {
        showToast(String(err), "error");
      }
    });
  });
}

function renderOpenPRs() {
  const list = el("open-prs-list");
  el("open-prs-count").textContent = String(state.openPRs.length);

  if (!state.selectedRepo) {
    list.innerHTML = `<div class="text-xs text-zinc-500 py-8 text-center border border-dashed border-zinc-800 rounded-lg">Select a repository to view open pull requests.</div>`;
    return;
  }

  if (state.openPRs.length === 0) {
    list.innerHTML = `<div class="text-xs text-zinc-500 py-8 text-center border border-dashed border-zinc-800 rounded-lg">No open pull requests in ${escapeHtml(state.selectedRepo)}.</div>`;
    return;
  }

  list.innerHTML = state.openPRs
    .map((pr) => {
      const isActive = state.activePR && state.activePR.number === pr.number;
      return `
      <div class="rounded-lg border p-3 transition ${
        isActive ? "border-indigo-500/70 bg-indigo-950/20" : "border-zinc-800 bg-zinc-950/70 hover:border-zinc-700"
      }">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="text-[11px] font-mono text-indigo-400">#${pr.number}</span>
              ${pr.draft ? `<span class="text-[10px] px-1.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700">Draft</span>` : ""}
            </div>
            <div class="text-xs font-medium text-zinc-100 mt-0.5 line-clamp-2">${escapeHtml(pr.title)}</div>
          </div>
        </div>
        <div class="mt-2 flex items-center justify-between gap-2">
          <span class="text-[11px] font-mono text-zinc-400 truncate">${escapeHtml(pr.head.ref)} → ${escapeHtml(pr.base.ref)}</span>
          <button data-review-pr="${pr.number}" class="shrink-0 px-2.5 py-1 rounded bg-zinc-800 hover:bg-indigo-600 border border-zinc-700 hover:border-indigo-500 text-[11px] font-medium text-zinc-100 transition">
            Review &amp; Merge
          </button>
        </div>
      </div>`;
    })
    .join("");

  list.querySelectorAll("[data-review-pr]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const num = parseInt(btn.getAttribute("data-review-pr"), 10);
      await loadPRWorkspace(num, true, btn);
    });
  });
}

async function handleCreateOrOpenPR(head, base, title, body, triggerBtn) {
  if (!state.selectedRepo) {
    showToast("Please select a repository first.", "warning");
    return;
  }
  if (!head || !base) {
    showToast("Please select both Source and Target branches.", "warning");
    return;
  }
  setLoadingButton(triggerBtn, true, "Opening PR...");
  try {
    const resp = await api().CreateOrOpenPR(state.selectedRepo, head, base, title || "", body || "");
    applyPRWorkspace(resp);
    await refreshOpenPRsOnly();
    showToast(
      resp.createdNew
        ? `Created PR #${resp.pr.number} (${head} → ${base})`
        : `Loaded existing open PR #${resp.pr.number} (${head} → ${base})`,
      "success"
    );
  } catch (err) {
    showToast(String(err), "error");
  } finally {
    setLoadingButton(triggerBtn, false);
  }
}

async function loadPRWorkspace(pullNumber, waitForMergeable = true, triggerBtn = null) {
  if (!state.selectedRepo) return;
  if (triggerBtn) setLoadingButton(triggerBtn, true, "Loading...");
  try {
    const resp = await api().LoadPRWorkspace(state.selectedRepo, pullNumber, waitForMergeable);
    applyPRWorkspace(resp);
    renderOpenPRs();
  } catch (err) {
    showToast(`Failed to load PR #${pullNumber}: ${err}`, "error");
  } finally {
    if (triggerBtn) setLoadingButton(triggerBtn, false);
  }
}

function stopCIPolling() {
  if (state.ciPollTimer) {
    clearTimeout(state.ciPollTimer);
    state.ciPollTimer = null;
  }
}

function clearWorkspace() {
  stopCIPolling();
  state.activePR = null;
  state.activeFiles = [];
  state.commitChecks = [];
  el("workspace-empty").classList.remove("hidden");
  el("workspace-active").classList.add("hidden");
  el("workspace-active").classList.remove("flex");
}

function applyPRWorkspace(resp) {
  state.activePR = resp.pr;
  state.activeFiles = resp.files || [];

  el("workspace-empty").classList.add("hidden");
  el("workspace-active").classList.remove("hidden");
  el("workspace-active").classList.add("flex");

  const pr = resp.pr;
  el("ws-pr-number").textContent = `#${pr.number}`;
  el("ws-pr-title").textContent = pr.title;
  el("ws-pr-author").textContent = `@${pr.user?.login || "unknown"}`;
  el("ws-pr-branches").textContent = `${pr.head?.ref} → ${pr.base?.ref}`;
  el("ws-pr-stats").textContent = `${pr.changed_files} files (+${pr.additions} / -${pr.deletions})`;
  el("ws-pr-link").href = pr.html_url || "#";

  renderDiffFiles(state.activeFiles);
  loadCommitChecks(pr.head?.sha);
  updateMergeButtonState();
}

async function loadCommitChecks(sha) {
  stopCIPolling();
  if (!state.selectedRepo || !sha) {
    state.commitChecks = [];
    renderCIChecks();
    updateMergeButtonState();
    return;
  }

  try {
    const checks = (await api().GetCommitChecks(state.selectedRepo, sha)) || [];
    state.commitChecks = checks;
    renderCIChecks();
    updateMergeButtonState();

    const hasActive = checks.some((c) => c.status === "in_progress" || c.status === "queued");
    if (hasActive && state.activePR && state.activePR.head?.sha === sha) {
      state.ciPollTimer = setTimeout(() => loadCommitChecks(sha), 5000);
    }
  } catch (err) {
    el("ws-ci-summary").textContent = "Failed to load CI checks";
    el("ws-ci-badges").innerHTML = `<span class="text-[11px] text-red-400">${escapeHtml(String(err))}</span>`;
  }
}

function renderCIChecks() {
  const checks = state.commitChecks || [];
  const summary = el("ws-ci-summary");
  const container = el("ws-ci-badges");

  if (checks.length === 0) {
    summary.textContent = "No CI checks reported for this commit";
    container.innerHTML = "";
    return;
  }

  const running = checks.filter((c) => c.status === "in_progress" || c.status === "queued").length;
  const failed = checks.filter((c) => c.conclusion === "failure" || c.conclusion === "timed_out").length;
  const passed = checks.filter((c) => c.conclusion === "success").length;

  summary.textContent = `${passed} passed, ${running} running, ${failed} failed`;
  container.innerHTML = checks
    .map(
      (c) => `
      <a href="${escapeHtml(c.html_url || "#")}" target="_blank" rel="noreferrer" class="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-zinc-800 bg-zinc-900 hover:border-zinc-700 text-[11px] text-zinc-200 transition">
        <span class="truncate max-w-[180px]">${escapeHtml(c.name)}</span>
        ${renderCheckStatusBadge(c.status, c.conclusion)}
      </a>`
    )
    .join("");
}

function updateMergeButtonState() {
  const pr = state.activePR;
  if (!pr) return;

  const banner = el("ws-conflict-banner");
  const icon = el("ws-conflict-icon");
  const title = el("ws-conflict-title");
  const desc = el("ws-conflict-desc");
  const mergeBtn = el("btn-merge-pr");

  banner.className = "rounded-lg p-3 border flex flex-wrap items-center justify-between gap-3";

  if (pr.merged) {
    banner.classList.add("bg-purple-950/40", "border-purple-700/60", "text-purple-200");
    icon.textContent = "✓";
    title.textContent = "Pull Request Already Merged";
    desc.textContent = "This PR has already been merged into the base branch.";
    mergeBtn.disabled = true;
    return;
  }

  const hasConflict = pr.mergeable === false || pr.mergeable_state === "dirty";
  const isChecking = pr.mergeable === null || pr.mergeable === undefined;

  const blockOnCI = el("chk-block-on-ci").checked;
  const checks = state.commitChecks || [];
  const ciBlocking =
    blockOnCI &&
    checks.some(
      (c) =>
        c.status === "in_progress" ||
        c.status === "queued" ||
        c.conclusion === "failure" ||
        c.conclusion === "timed_out"
    );

  if (hasConflict) {
    banner.classList.add("bg-red-950/60", "border-red-600/80", "text-red-200");
    icon.textContent = "⚠";
    title.textContent = "Merge Conflict Detected — Resolve conflicts before merging";
    desc.textContent = `GitHub reports mergeable=${String(pr.mergeable)}, state="${pr.mergeable_state}". Merging is strictly blocked.`;
    mergeBtn.disabled = true;
  } else if (isChecking) {
    banner.classList.add("bg-amber-950/40", "border-amber-600/60", "text-amber-200");
    icon.textContent = "⏳";
    title.textContent = "Checking Mergeability...";
    desc.textContent = "GitHub is still calculating merge conflicts. Click Re-check Conflicts in a moment.";
    mergeBtn.disabled = true;
  } else if (ciBlocking) {
    banner.classList.add("bg-amber-950/40", "border-amber-600/60", "text-amber-200");
    icon.textContent = "⏳";
    title.textContent = "No Merge Conflicts — Waiting on GitHub Actions";
    desc.textContent = "Merge is blocked because 'Block merge if Actions fail or are running' is enabled.";
    mergeBtn.disabled = true;
  } else {
    banner.classList.add("bg-emerald-950/40", "border-emerald-700/60", "text-emerald-200");
    icon.textContent = "✓";
    title.textContent = "No Merge Conflicts — Ready to Merge";
    desc.textContent = `Mergeable state: "${pr.mergeable_state || "clean"}".`;
    mergeBtn.disabled = false;
  }
}

function renderDiffFiles(files) {
  const container = el("ws-files-list");
  if (!files || files.length === 0) {
    container.innerHTML = `<div class="text-xs text-zinc-500 py-6 text-center border border-dashed border-zinc-800 rounded-lg">No file changes found in this pull request.</div>`;
    return;
  }

  const statusBadge = (status) => {
    const s = (status || "modified").toUpperCase();
    const map = {
      ADDED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      MODIFIED: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      REMOVED: "bg-red-500/15 text-red-300 border-red-500/30",
      RENAMED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    };
    return `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded border ${map[s] || "bg-zinc-800 text-zinc-300 border-zinc-700"}">${escapeHtml(s)}</span>`;
  };

  container.innerHTML = files
    .map(
      (f, idx) => `
    <details class="diff-file-item rounded-lg border border-zinc-800 bg-zinc-950 overflow-hidden" ${idx < 3 ? "open" : ""}>
      <summary class="px-3 py-2 bg-zinc-900/90 hover:bg-zinc-800/80 cursor-pointer flex items-center justify-between gap-3 select-none">
        <div class="flex items-center gap-2 min-w-0">
          ${statusBadge(f.status)}
          <span class="text-xs font-mono text-zinc-200 truncate">${escapeHtml(f.filename)}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0 text-[11px] font-mono">
          <span class="text-emerald-400">+${f.additions}</span>
          <span class="text-red-400">-${f.deletions}</span>
        </div>
      </summary>
      <div class="border-t border-zinc-800 overflow-x-auto">
        ${renderPatchTable(f.patch, false)}
      </div>
    </details>`
    )
    .join("");
}

function renderPatchTable(patch, highlightConflicts = false) {
  if (!patch) {
    return `<div class="p-3 text-xs text-zinc-500 italic">No diff to display (empty, binary, or unchanged).</div>`;
  }
  const lines = patch.split("\n");
  const rows = lines
    .map((line) => {
      let cls = "diff-line-ctx";
      let marker = " ";
      const stripped = line.startsWith("+") || line.startsWith("-") ? line.slice(1) : line;

      if (
        highlightConflicts &&
        (stripped.startsWith("<<<<<<<") || stripped.startsWith("=======") || stripped.startsWith(">>>>>>>"))
      ) {
        cls = "diff-line-conflict";
        marker = "!";
      } else if (line.startsWith("@@")) {
        cls = "diff-line-hunk";
        marker = "@";
      } else if (line.startsWith("+")) {
        cls = "diff-line-add";
        marker = "+";
      } else if (line.startsWith("-")) {
        cls = "diff-line-del";
        marker = "-";
      }
      return `<tr class="${cls}"><td class="diff-gutter">${marker}</td><td class="diff-code">${escapeHtml(line)}</td></tr>`;
    })
    .join("");
  return `<table class="diff-table"><tbody>${rows}</tbody></table>`;
}

async function refreshOpenPRsOnly() {
  if (!state.selectedRepo) return;
  try {
    state.openPRs = await api().ListOpenPRs(state.selectedRepo);
    renderOpenPRs();
  } catch (err) {
    showToast(`Failed to refresh PRs: ${err}`, "error");
  }
}

/* ==================== SETTINGS RENDERERS ==================== */

function renderSettingsLocals() {
  const list = el("settings-locals-list");
  const locals = state.config?.localProjects || [];
  if (locals.length === 0) {
    list.innerHTML = `<div class="text-xs text-zinc-500 py-3 text-center border border-dashed border-zinc-800 rounded-lg">No local projects configured.</div>`;
    return;
  }
  list.innerHTML = locals
    .map(
      (p) => `
    <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs">
      <div class="min-w-0">
        <div class="font-semibold text-zinc-200">${escapeHtml(p.name)} ${p.linkedRepo ? `<span class="text-[11px] font-mono text-indigo-400">(${escapeHtml(p.linkedRepo)})</span>` : ""}</div>
        <div class="text-[11px] font-mono text-zinc-400 truncate">${escapeHtml(p.path)}</div>
      </div>
      <button data-remove-local="${escapeHtml(p.path)}" class="text-red-400 hover:text-red-300 font-medium shrink-0">Remove</button>
    </div>`
    )
    .join("");

  list.querySelectorAll("[data-remove-local]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const path = btn.getAttribute("data-remove-local");
      try {
        const updated = await api().RemoveLocalProject(path);
        state.config = updated;
        if (state.selectedLocalPath === path) {
          await selectLocalProject(updated.selectedLocalPath || "");
        }
        renderConfigDependentUI();
        showToast("Removed local project", "info");
      } catch (err) {
        showToast(String(err), "error");
      }
    });
  });
}

function renderSettingsRepos() {
  const list = el("settings-repos-list");
  const repos = state.config?.repositories || [];
  if (repos.length === 0) {
    list.innerHTML = `<div class="text-xs text-zinc-500 py-3 text-center border border-dashed border-zinc-800 rounded-lg">No GitHub repositories configured.</div>`;
    return;
  }
  list.innerHTML = repos
    .map(
      (repo) => `
    <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs">
      <span class="font-mono text-zinc-200">${escapeHtml(repo)}</span>
      <button data-remove-repo="${escapeHtml(repo)}" class="text-red-400 hover:text-red-300 font-medium">Remove</button>
    </div>`
    )
    .join("");

  list.querySelectorAll("[data-remove-repo]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const repo = btn.getAttribute("data-remove-repo");
      try {
        const updated = await api().RemoveRepository(repo);
        state.config = updated;
        if (state.selectedRepo === repo) {
          state.selectedRepo = updated.selectedRepo || "";
          state.branches = [];
          state.openPRs = [];
          renderBranches();
          renderOpenPRs();
          clearWorkspace();
        }
        renderConfigDependentUI();
        if (state.selectedRepo) {
          await selectRepository(state.selectedRepo);
        }
        showToast(`Removed ${repo}`, "info");
      } catch (err) {
        showToast(String(err), "error");
      }
    });
  });
}

/* ==================== EVENT BINDINGS ==================== */

function bindEvents() {
  // Tab switcher
  el("tab-btn-local").addEventListener("click", () => switchTab("local"));
  el("tab-btn-github").addEventListener("click", () => switchTab("github"));

  // Tab 1: Local Git events
  el("local-project-select").addEventListener("change", (e) => selectLocalProject(e.target.value));
  el("btn-local-refresh").addEventListener("click", refreshLocalStatus);

  el("btn-stage-all").addEventListener("click", async () => {
    if (!state.selectedLocalPath) return;
    try {
      await api().StageAll(state.selectedLocalPath);
      await refreshLocalStatus();
      showToast("Staged all changes", "success");
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  el("btn-local-commit").addEventListener("click", async () => {
    if (!state.selectedLocalPath) return;
    const msg = el("local-commit-msg").value.trim();
    if (!msg) {
      showToast("Enter a commit message.", "warning");
      return;
    }
    const btn = el("btn-local-commit");
    setLoadingButton(btn, true, "Committing...");
    try {
      await api().Commit(state.selectedLocalPath, msg);
      el("local-commit-msg").value = "";
      state.selectedLocalFile = null;
      clearLocalDiffViewer();
      await refreshLocalStatus();
      showToast("Committed staged changes", "success");
    } catch (err) {
      showToast(String(err), "error");
    } finally {
      setLoadingButton(btn, false);
    }
  });

  el("btn-local-pull").addEventListener("click", async () => {
    if (!state.selectedLocalPath) return;
    const btn = el("btn-local-pull");
    setLoadingButton(btn, true, "Pulling...");
    try {
      const res = await api().Pull(state.selectedLocalPath);
      state.localStatus = res.status;
      renderLocalStatus();
      showToast(res.output || "Pull completed", "success");
    } catch (err) {
      await refreshLocalStatus();
      showToast(String(err), "error");
    } finally {
      setLoadingButton(btn, false);
    }
  });

  el("btn-local-push").addEventListener("click", async () => {
    if (!state.selectedLocalPath) return;
    const btn = el("btn-local-push");
    setLoadingButton(btn, true, "Pushing...");
    try {
      const res = await api().Push(state.selectedLocalPath);
      state.localStatus = res.status;
      renderLocalStatus();
      showToast(res.output || "Push completed", "success");
    } catch (err) {
      await refreshLocalStatus();
      showToast(String(err), "error");
    } finally {
      setLoadingButton(btn, false);
    }
  });

  const openVSCode = async (filePath = "") => {
    if (!state.selectedLocalPath) return;
    try {
      await api().OpenInVSCode(state.selectedLocalPath, filePath);
    } catch (err) {
      showToast(String(err), "error");
    }
  };
  el("btn-open-vscode-conflict").addEventListener("click", () => {
    const firstConflict = state.localStatus?.conflicted?.[0]?.path || "";
    openVSCode(firstConflict);
  });
  el("btn-local-open-vscode").addEventListener("click", () => {
    openVSCode(state.selectedLocalFile?.path || "");
  });

  // Create PR -> shortcut from Local Git to Tab 2
  el("btn-local-create-pr").addEventListener("click", async () => {
    const proj = getActiveLocalProjectObj();
    const currentBranch = state.localStatus?.branch;
    if (!proj?.linkedRepo || !currentBranch) return;

    switchTab("github");
    if (state.selectedRepo !== proj.linkedRepo) {
      await selectRepository(proj.linkedRepo);
    }
    state.headBranch = currentBranch;
    updateBranchPickerLabels();
    renderBranchOptions("head", el("head-search").value);
    showToast(`Pre-selected ${proj.linkedRepo} (${currentBranch})`, "info");
  });

  // Quick Add Local Project Modal
  const openAddLocalModal = () => el("add-local-modal").classList.remove("hidden");
  const closeAddLocalModal = () => el("add-local-modal").classList.add("hidden");
  el("btn-add-local-quick").addEventListener("click", openAddLocalModal);
  el("btn-close-add-local").addEventListener("click", closeAddLocalModal);
  el("btn-cancel-add-local").addEventListener("click", closeAddLocalModal);

  el("btn-modal-browse-dir").addEventListener("click", async () => {
    try {
      const dir = await api().SelectLocalDirectory();
      if (dir) {
        el("modal-local-path").value = dir;
        if (!el("modal-local-name").value.trim()) {
          const parts = dir.split(/[\\/]/).filter(Boolean);
          el("modal-local-name").value = parts[parts.length - 1] || "";
        }
      }
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  el("btn-save-add-local").addEventListener("click", async () => {
    const path = el("modal-local-path").value.trim();
    const name = el("modal-local-name").value.trim();
    const linked = el("modal-local-linked").value.trim();
    try {
      state.config = await api().AddLocalProject(name, path, linked);
      el("modal-local-path").value = "";
      el("modal-local-name").value = "";
      el("modal-local-linked").value = "";
      closeAddLocalModal();
      renderConfigDependentUI();
      await selectLocalProject(path);
      showToast("Added local Git project", "success");
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  // Tab 2: GitHub PRs & Actions
  el("repo-select").addEventListener("change", (e) => selectRepository(e.target.value));
  el("btn-refresh-branches").addEventListener("click", async () => {
    if (!state.selectedRepo) {
      showToast("Select a repository first.", "warning");
      return;
    }
    await selectRepository(state.selectedRepo);
  });
  el("btn-refresh-prs").addEventListener("click", refreshOpenPRsOnly);
  el("btn-refresh-actions").addEventListener("click", refreshRepoWorkflowRuns);
  el("btn-refresh-ci").addEventListener("click", () => {
    if (state.activePR?.head?.sha) loadCommitChecks(state.activePR.head.sha);
  });
  el("chk-block-on-ci").addEventListener("change", updateMergeButtonState);

  ["head", "base"].forEach((kind) => {
    el(`${kind}-trigger`).addEventListener("click", (e) => {
      e.stopPropagation();
      const other = kind === "head" ? "base" : "head";
      el(`${other}-menu`).classList.add("hidden");
      const menu = el(`${kind}-menu`);
      menu.classList.toggle("hidden");
      if (!menu.classList.contains("hidden")) {
        el(`${kind}-search`).focus();
      }
    });
    el(`${kind}-search`).addEventListener("input", (e) => {
      renderBranchOptions(kind, e.target.value);
    });
    el(`${kind}-menu`).addEventListener("click", (e) => e.stopPropagation());
  });

  document.addEventListener("click", () => {
    el("head-menu").classList.add("hidden");
    el("base-menu").classList.add("hidden");
  });

  el("btn-create-open-pr").addEventListener("click", () => {
    const title = el("pr-custom-title").value.trim();
    const body = el("pr-custom-body").value.trim();
    handleCreateOrOpenPR(state.headBranch, state.baseBranch, title, body, el("btn-create-open-pr"));
  });

  el("btn-save-preset").addEventListener("click", async () => {
    const scope = el("preset-scope-select").value;
    if (!state.headBranch || !state.baseBranch) {
      showToast("Select both Source and Target branches first.", "warning");
      return;
    }
    if (scope === "project" && !state.selectedRepo) {
      showToast("Select a repository for a project preset, or switch to Global Preset.", "warning");
      return;
    }
    try {
      state.config = await api().SavePreset(scope, state.selectedRepo, state.headBranch, state.baseBranch, "");
      renderPresets();
      showToast(`Saved ${scope} preset: ${state.headBranch} → ${state.baseBranch}`, "success");
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  el("btn-recheck-conflicts").addEventListener("click", async () => {
    if (!state.activePR) return;
    await loadPRWorkspace(state.activePR.number, true, el("btn-recheck-conflicts"));
  });

  el("btn-merge-pr").addEventListener("click", async () => {
    if (!state.activePR || !state.selectedRepo) return;
    const btn = el("btn-merge-pr");
    const method = el("ws-merge-method").value;
    setLoadingButton(btn, true, "Merging...");
    try {
      const res = await api().MergePR(state.selectedRepo, state.activePR.number, method, "", "");
      showToast(`PR #${state.activePR.number} merged (${method}): ${res.message}`, "success");
      await loadPRWorkspace(state.activePR.number, false);
      await refreshOpenPRsOnly();
    } catch (err) {
      showToast(String(err), "error");
      await loadPRWorkspace(state.activePR.number, false);
    } finally {
      setLoadingButton(btn, false);
    }
  });

  el("btn-expand-all-diffs").addEventListener("click", () => {
    document.querySelectorAll(".diff-file-item").forEach((d) => (d.open = true));
  });
  el("btn-collapse-all-diffs").addEventListener("click", () => {
    document.querySelectorAll(".diff-file-item").forEach((d) => (d.open = false));
  });

  // Settings Modal
  const openSettings = () => el("settings-modal").classList.remove("hidden");
  const closeSettings = () => el("settings-modal").classList.add("hidden");

  el("btn-open-settings").addEventListener("click", openSettings);
  el("btn-banner-configure").addEventListener("click", openSettings);
  el("btn-close-settings").addEventListener("click", closeSettings);
  el("btn-done-settings").addEventListener("click", closeSettings);

  el("btn-toggle-token").addEventListener("click", () => {
    const inp = el("settings-token-input");
    const isPwd = inp.type === "password";
    inp.type = isPwd ? "text" : "password";
    el("btn-toggle-token").textContent = isPwd ? "Hide" : "Show";
  });

  el("btn-test-connection").addEventListener("click", async () => {
    const token = el("settings-token-input").value.trim();
    const status = el("settings-connection-status");
    const btn = el("btn-test-connection");
    setLoadingButton(btn, true, "Testing...");
    try {
      const user = await api().TestConnection(token);
      setAuthenticatedUser(user);
      status.textContent = `Connected as @${user.login}${user.name ? ` (${user.name})` : ""}`;
      status.className = "text-xs text-emerald-400";
      status.classList.remove("hidden");
      showToast(`Authenticated as @${user.login}`, "success");
    } catch (err) {
      setAuthenticatedUser(null);
      status.textContent = String(err);
      status.className = "text-xs text-red-400";
      status.classList.remove("hidden");
      showToast(String(err), "error");
    } finally {
      setLoadingButton(btn, false);
    }
  });

  el("btn-save-token").addEventListener("click", async () => {
    const token = el("settings-token-input").value.trim();
    try {
      state.config = await api().SaveToken(token);
      renderConfigDependentUI();
      showToast("GitHub token saved to config.json", "success");
      if (token) verifyStoredTokenSilently();
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  el("btn-settings-browse-dir").addEventListener("click", async () => {
    try {
      const dir = await api().SelectLocalDirectory();
      if (dir) {
        el("settings-local-path").value = dir;
        if (!el("settings-local-name").value.trim()) {
          const parts = dir.split(/[\\/]/).filter(Boolean);
          el("settings-local-name").value = parts[parts.length - 1] || "";
        }
      }
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  el("btn-settings-add-local").addEventListener("click", async () => {
    const name = el("settings-local-name").value.trim();
    const path = el("settings-local-path").value.trim();
    const linked = el("settings-local-linked").value.trim();
    try {
      state.config = await api().AddLocalProject(name, path, linked);
      el("settings-local-name").value = "";
      el("settings-local-path").value = "";
      el("settings-local-linked").value = "";
      renderConfigDependentUI();
      if (!state.selectedLocalPath) {
        await selectLocalProject(path);
      }
      showToast("Added local project", "success");
    } catch (err) {
      showToast(String(err), "error");
    }
  });

  el("btn-add-repo").addEventListener("click", async () => {
    const inp = el("settings-repo-input");
    const repo = inp.value.trim();
    if (!repo) return;
    try {
      state.config = await api().AddRepository(repo);
      inp.value = "";
      renderConfigDependentUI();
      showToast(`Added repository ${repo}`, "success");
      if (!state.selectedRepo) {
        await selectRepository(repo);
      }
    } catch (err) {
      showToast(String(err), "error");
    }
  });
}

window.addEventListener("DOMContentLoaded", init);
