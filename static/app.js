const state = {
  config: null,
  active: null,
  lastDone: {},
  currentView: "home",
  workout: null,
  charts: {},
  catalog: null,
  sheetMode: "add",
  swapId: null,
  runningPlan: null,
  runningUserPlan: null,
  runningCompletions: {},
  runningCurrentWeek: 1,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("is-visible");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("is-visible"), 1400);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("unauthorized");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function setAccent(el, color) {
  if (!color) return;
  el.style.setProperty("--accent", color);
  el.style.setProperty("--accent-soft", color + "22");
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */
function showView(name) {
  state.currentView = name;
  $$(".view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${name}`));
  $$(".nav-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.view === name));
  window.scrollTo({ top: 0 });
}

/* ------------------------------------------------------------------ */
/* Home                                                                */
/* ------------------------------------------------------------------ */
async function loadHome() {
  const [config, active, lastDone] = await Promise.all([
    api("/api/config"),
    api("/api/workouts/active"),
    api("/api/last-per-template"),
  ]);
  state.config = config;
  state.active = active.active;
  state.lastDone = lastDone;
  renderActiveCard();
  renderTemplates();
}

function renderActiveCard() {
  const el = $("#active-card");
  const w = state.active;
  if (!w) {
    el.innerHTML = "";
    return;
  }
  const pct = w.total ? Math.round((w.done / w.total) * 100) : 0;
  el.innerHTML = `
    <button class="active-card" style="--accent:${w.template_id ? accentFor(w.template_id) : "#7c3aed"}">
      <div class="active-title">${escapeHtml(w.template_name)} — in progress</div>
      <div class="active-sub">Tap to continue your workout</div>
      <div class="active-progress">${w.done} / ${w.total} exercises done · ${pct}%</div>
      <div class="active-progress-bar"><div class="active-progress-fill" style="width:${pct}%"></div></div>
    </button>`;
  el.querySelector(".active-card").addEventListener("click", () => openWorkout(w.id));
}

function accentFor(templateId) {
  const t = (state.config?.templates || []).find((x) => x.id === templateId);
  return t ? t.color : "#7c3aed";
}

function renderTemplates() {
  const el = $("#template-list");
  el.innerHTML = "";
  (state.config?.templates || []).forEach((t) => {
    const last = state.lastDone[t.id];
    const sub = last
      ? `${t.exercises.length} exercises · Last done ${relTime(last)}`
      : `${t.exercises.length} exercises · Not done yet`;
    const btn = document.createElement("button");
    btn.className = "template-card";
    setAccent(btn, t.color);
    btn.innerHTML = `
      <span class="template-icon">${t.emoji || "🏋️"}</span>
      <span class="template-meta">
        <span class="template-name">${escapeHtml(t.name)}</span>
        <span class="template-count">${escapeHtml(sub)}</span>
      </span>
      <span class="material-symbols-rounded template-arrow">chevron_right</span>`;
    btn.addEventListener("click", () => startWorkout(t.id));
    el.appendChild(btn);
  });
}

function relTime(iso) {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const days = Math.floor(diff / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) {
    const w = Math.floor(days / 7);
    return `${w} week${w > 1 ? "s" : ""} ago`;
  }
  return d.toLocaleDateString("en", { day: "numeric", month: "short" });
}

async function startWorkout(templateId) {
  try {
    const w = await api("/api/workouts", {
      method: "POST",
      body: JSON.stringify({ template_id: templateId }),
    });
    state.active = w;
    renderActiveCard();
    openWorkout(w.id);
  } catch (e) {
    if (e.message.includes("active workout")) {
      toast("Finish your current workout first");
      await loadHome();
      if (state.active) openWorkout(state.active.id);
    } else {
      toast(e.message);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Workout                                                             */
/* ------------------------------------------------------------------ */
async function openWorkout(id) {
  const w = await api(`/api/workouts/${id}`);
  state.workout = w;
  renderWorkout();
  showView("workout");
}

function renderWorkout() {
  const w = state.workout;
  const accent = accentFor(w.template_id);
  const head = $("#workout-header");
  const pct = w.total ? Math.round((w.done / w.total) * 100) : 0;
  head.innerHTML = `
    <div class="workout-head" style="--accent:${accent}">
      <div class="workout-head-title">${escapeHtml(w.template_name)}</div>
      <div class="workout-head-meta" id="save-status">All changes saved automatically</div>
      <div class="workout-head-progress">${w.done} / ${w.total} done</div>
      <div class="workout-head-bar"><div class="workout-head-fill" style="width:${pct}%"></div></div>
    </div>`;
  setAccent($(".workout-head"), accent);
  renderExercises();
}

function renderExercises() {
  const list = $("#exercise-list");
  list.innerHTML = "";
  state.workout.exercises.forEach((ex) => list.appendChild(buildExerciseCard(ex)));
  updateProgress();
}

function metricLabel(ex) {
  return ex.metric === "seconds" ? "Seconds" : "Reps";
}

function targetHint(ex) {
  if (!ex.sets_reps) return "";
  const parts = ex.sets_reps.split("x");
  if (parts.length < 2) return "";
  return ` · target ${parts[1].trim()}`;
}

function buildExerciseCard(ex) {
  const card = document.createElement("div");
  card.className = "exercise-card" + (ex.completed ? " is-done" : "");
  setAccent(card, accentFor(state.workout.template_id));

  const valueLabel = metricLabel(ex);
  const hint = targetHint(ex);

  card.innerHTML = `
    <div class="exercise-top">
      <button class="exercise-check ${ex.completed ? "is-done" : ""}" title="Mark done">
        <span class="material-symbols-rounded">check</span>
      </button>
      <div class="exercise-info">
        ${ex.block ? `<span class="exercise-badge">${escapeHtml(ex.block)}</span>` : ""}
        <div class="exercise-name">${escapeHtml(ex.name)}${escapeHtml(hint)}</div>
        ${ex.notes ? `<div class="exercise-notes">${escapeHtml(ex.notes)}</div>` : ""}
      </div>
      <div class="exercise-actions">
        <button class="exercise-swap" title="Swap exercise"><span class="material-symbols-rounded">swap_horiz</span></button>
        ${ex.added_from_pool ? `<button class="exercise-remove" title="Remove"><span class="material-symbols-rounded">delete</span></button>` : ""}
      </div>
    </div>
    <div class="exercise-inputs">
      <label class="input-group">
        <span class="input-label">Sets</span>
        <input class="input" type="number" inputmode="numeric" min="1" step="1" data-field="sets" value="${ex.sets}" />
      </label>
      <label class="input-group">
        <span class="input-label">${escapeHtml(valueLabel)}</span>
        <input class="input" type="number" inputmode="numeric" min="0" step="1" data-field="reps" value="${ex.reps ?? ""}" placeholder="—" />
      </label>
      <label class="input-group">
        <span class="input-label">Weight (kg)</span>
        <input class="input" type="number" inputmode="decimal" min="0" step="0.5" data-field="weight" value="${ex.weight ?? ""}" placeholder="—" />
      </label>
    </div>`;

  card.querySelector(".exercise-check").addEventListener("click", () => {
    saveField(ex.id, { completed: !ex.completed });
  });

  card.querySelector(".exercise-swap").addEventListener("click", () => openSheetForSwap(ex.id));

  card.querySelectorAll("input").forEach((inp) => {
    const field = inp.dataset.field;
    const debounce = debounceFn((val) => {
      if (field === "sets") {
        if (val === "") return;
        saveField(ex.id, { sets: parseInt(val, 10) });
      } else if (field === "reps") {
        saveField(ex.id, { reps: val === "" ? null : parseInt(val, 10) });
      } else if (field === "weight") {
        saveField(ex.id, { weight: val === "" ? null : parseFloat(val) });
      }
    }, 600);
    inp.addEventListener("input", () => debounce(inp.value));
    inp.addEventListener("change", () => {
      const val = inp.value;
      if (field === "sets" && val !== "") saveField(ex.id, { sets: parseInt(val, 10) });
      else if (field === "reps") saveField(ex.id, { reps: val === "" ? null : parseInt(val, 10) });
      else if (field === "weight") saveField(ex.id, { weight: val === "" ? null : parseFloat(val) });
    });
  });

  const rm = card.querySelector(".exercise-remove");
  if (rm) rm.addEventListener("click", () => removeExercise(ex.id));

  return card;
}

function debounceFn(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

async function saveField(exId, payload) {
  const status = $("#save-status");
  if (status) status.textContent = "Saving…";
  try {
    const updated = await api(`/api/workouts/${state.workout.id}/exercises/${exId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    const ex = state.workout.exercises.find((e) => e.id === exId);
    if (ex) Object.assign(ex, updated);
    updateProgress();
    if (status) {
      status.textContent = "Saved ✓";
      setTimeout(() => (status.textContent = "All changes saved automatically"), 1200);
    }
  } catch (e) {
    toast(e.message);
    if (status) status.textContent = "Save failed";
  }
}

function updateProgress() {
  const w = state.workout;
  if (!w) return;
  const done = w.exercises.filter((e) => e.completed).length;
  w.done = done;
  const pct = w.total ? Math.round((done / w.total) * 100) : 0;
  const head = $("#workout-header .workout-head");
  if (head) {
    head.querySelector(".workout-head-progress").textContent = `${done} / ${w.total} done`;
    head.querySelector(".workout-head-fill").style.width = `${pct}%`;
  }
  $$(".exercise-card").forEach((card, i) => {
    const ex = w.exercises[i];
    card.classList.toggle("is-done", ex ? ex.completed : false);
    const check = card.querySelector(".exercise-check");
    if (check) check.classList.toggle("is-done", ex ? ex.completed : false);
  });
}

async function removeExercise(exId) {
  if (!confirm("Remove this exercise?")) return;
  try {
    await api(`/api/workouts/${state.workout.id}/exercises/${exId}`, { method: "DELETE" });
    state.workout.exercises = state.workout.exercises.filter((e) => e.id !== exId);
    state.workout.total = state.workout.exercises.length;
    renderExercises();
  } catch (e) {
    toast(e.message);
  }
}

/* Add / swap exercise bottom sheet */
async function openSheetForAdd() {
  state.sheetMode = "add";
  state.swapId = null;
  await openSheet();
}

async function openSheetForSwap(exId) {
  state.sheetMode = "swap";
  state.swapId = exId;
  await openSheet();
}

async function openSheet() {
  const sheet = $("#sheet");
  $("#sheet-title").textContent = state.sheetMode === "swap" ? "Swap exercise" : "Add exercise";
  sheet.hidden = false;
  const search = $("#sheet-search");
  search.value = "";
  search.focus();
  if (!state.catalog) {
    state.catalog = (await api("/api/exercises")).exercises;
  }
  renderSheetBody();
}

function closeSheet() {
  $("#sheet").hidden = true;
}

function renderSheetBody() {
  const body = $("#sheet-body");
  body.innerHTML = "";
  if (!state.catalog) return;

  const query = ($("#sheet-search").value || "").trim().toLowerCase();
  const catalog = query
    ? state.catalog.filter((ex) => ex.name.toLowerCase().includes(query))
    : state.catalog;

  if (!catalog.length) {
    const empty = document.createElement("div");
    empty.className = "sheet-empty";
    empty.textContent = "No exercises match your search.";
    body.appendChild(empty);
    return;
  }

  const groups = {};
  catalog.forEach((ex) => {
    (groups[ex.group] = groups[ex.group] || []).push(ex);
  });

  Object.keys(groups).forEach((group) => {
    const header = document.createElement("div");
    header.className = "sheet-group";
    header.textContent = group;
    body.appendChild(header);

    groups[group].forEach((ex) => {
      const b = document.createElement("button");
      b.className = "sheet-item";
      b.innerHTML = `<span>${escapeHtml(ex.name)}</span><span class="material-symbols-rounded">${state.sheetMode === "swap" ? "swap_horiz" : "add_circle"}</span>`;
      b.addEventListener("click", () => {
        if (state.sheetMode === "swap") swapExercise(state.swapId, ex.name);
        else addExercise(ex.name);
      });
      body.appendChild(b);
    });
  });
}

async function addExercise(name) {
  try {
    const ex = await api(`/api/workouts/${state.workout.id}/exercises`, {
      method: "POST",
      body: JSON.stringify({ exercise_name: name }),
    });
    state.workout.exercises.push(ex);
    state.workout.total = state.workout.exercises.length;
    closeSheet();
    renderExercises();
    toast(`${name} added`);
  } catch (e) {
    toast(e.message);
  }
}

async function swapExercise(exId, name) {
  try {
    const ex = await api(`/api/workouts/${state.workout.id}/exercises/${exId}/swap`, {
      method: "POST",
      body: JSON.stringify({ exercise_name: name }),
    });
    const idx = state.workout.exercises.findIndex((e) => e.id === exId);
    if (idx !== -1) state.workout.exercises[idx] = ex;
    closeSheet();
    renderExercises();
    toast(`Swapped to ${name}`);
  } catch (e) {
    toast(e.message);
  }
}

async function finishWorkout() {
  const w = state.workout;
  const remaining = w.exercises.filter((e) => !e.completed).length;
  if (remaining > 0 && !confirm(`You still have ${remaining} unfinished exercises. Finish anyway?`)) {
    return;
  }
  try {
    await api(`/api/workouts/${w.id}/finish`, { method: "POST" });
    state.active = null;
    state.workout = null;
    toast("Workout saved 🎉");
    await loadHome();
    showView("home");
  } catch (e) {
    toast(e.message);
  }
}

async function discardWorkout() {
  if (!confirm("Discard this workout? This cannot be undone.")) return;
  try {
    await api(`/api/workouts/${state.workout.id}`, { method: "DELETE" });
    state.active = null;
    state.workout = null;
    toast("Workout discarded");
    await loadHome();
    showView("home");
  } catch (e) {
    toast(e.message);
  }
}

/* ------------------------------------------------------------------ */
/* Log                                                                 */
/* ------------------------------------------------------------------ */
async function loadLog() {
  const workouts = await api("/api/log");
  const el = $("#log-list");
  el.innerHTML = "";
  if (!workouts.length) {
    el.innerHTML = `<div class="empty"><span class="material-symbols-rounded">history</span>No workouts yet.<br>Finish a workout and it'll appear here.</div>`;
    return;
  }
  workouts.forEach((w) => el.appendChild(buildLogCard(w)));
}

function buildLogCard(w) {
  const card = document.createElement("div");
  card.className = "log-card";
  const d = new Date(w.completed_at);
  const day = d.getDate();
  const mon = d.toLocaleString("en", { month: "short" });
  const time = d.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
  const pct = w.total ? Math.round((w.done / w.total) * 100) : 0;
  const accent = accentFor(w.template_id);

  card.innerHTML = `
    <div class="log-head">
      <div class="log-date-badge"><span class="d">${day}</span><span class="m">${mon}</span></div>
      <div class="log-meta">
        <div class="log-name">${escapeHtml(w.template_name)}</div>
        <div class="log-sub">${time} · ${w.done}/${w.total} exercises · ${pct}%</div>
      </div>
      <span class="log-badge">${w.done}/${w.total}</span>
    </div>
    <div class="log-body">
      ${w.exercises
        .map((ex) => {
          const val =
            ex.metric === "seconds"
              ? `${ex.sets} × ${ex.reps ?? "—"}s`
              : `${ex.sets} × ${ex.reps ?? "—"}`;
          const wt = ex.weight != null ? ` · ${ex.weight}kg` : "";
          return `<div class="log-ex">
            <span class="log-ex-name ${ex.completed ? "done" : ""}">${escapeHtml(ex.name)}</span>
            <span class="log-ex-val">${val}${wt}</span>
          </div>`;
        })
        .join("")}
    </div>`;
  card.style.setProperty("--accent", accent);
  card.querySelector(".log-head").addEventListener("click", () => card.classList.toggle("is-open"));
  return card;
}

/* ------------------------------------------------------------------ */
/* Analytics                                                           */
/* ------------------------------------------------------------------ */
async function loadAnalytics() {
  const a = await api("/api/analytics");
  renderAnalytics(a);
}

function renderAnalytics(a) {
  const body = $("#analytics-body");
  Object.values(state.charts).forEach((c) => c.destroy());
  state.charts = {};

  const totalVolume = a.volume.reduce((s, v) => s + (v.tonnage || 0), 0);
  const bestE1rm = a.prs.reduce((s, p) => Math.max(s, p.best_e1rm || 0), 0);
  const weeks = a.frequency.length;

  body.innerHTML = `
    <div class="stat-grid">
      <div class="stat-card accent1"><div class="stat-num">${a.totals.workouts}</div><div class="stat-label">Workouts</div></div>
      <div class="stat-card accent2"><div class="stat-num">${a.totals.exercises}</div><div class="stat-label">Exercises logged</div></div>
      <div class="stat-card accent3"><div class="stat-num">${Math.round(totalVolume).toLocaleString()}</div><div class="stat-label">Volume (kg)</div></div>
      <div class="stat-card accent4"><div class="stat-num">${bestE1rm ? bestE1rm.toLocaleString() : "—"}</div><div class="stat-label">Best e1RM (kg)</div></div>
    </div>

    <div class="chart-card">
      <div class="chart-title">Strength trends</div>
      <div class="chart-sub">Pick an exercise to see 1RM and weight over time.</div>
      <select class="select" id="ex-select"></select>
      <div class="chart-box"><canvas id="chart-1rm"></canvas></div>
    </div>

    <div class="chart-card">
      <div class="chart-title">Weight progression</div>
      <div class="chart-sub">Heaviest working weight each session.</div>
      <div class="chart-box"><canvas id="chart-weight"></canvas></div>
    </div>

    <div class="chart-card">
      <div class="chart-title">Volume per workout</div>
      <div class="chart-sub">Sets × reps × weight (tonnage).</div>
      <div class="chart-box"><canvas id="chart-volume"></canvas></div>
    </div>

    <div class="chart-card">
      <div class="chart-title">Workout frequency</div>
      <div class="chart-sub">Sessions per week.</div>
      <div class="chart-box"><canvas id="chart-frequency"></canvas></div>
    </div>

    <div class="chart-card">
      <div class="chart-title">Workouts by template</div>
      <div class="chart-sub">Where you spend your time.</div>
      <div class="chart-box" style="height:200px"><canvas id="chart-templates"></canvas></div>
    </div>

    <h2 class="section-title">Personal records</h2>
    <div class="pr-list" id="pr-list"></div>`;

  const select = $("#ex-select");
  const names = (a.exercises || []).map((e) => e.name);
  select.innerHTML = names.length
    ? names.map((n) => `<option>${escapeHtml(n)}</option>`).join("")
    : `<option>No exercises yet</option>`;
  select.addEventListener("change", () => renderStrengthCharts(a));

  renderStrengthCharts(a);
  renderVolumeChart(a);
  renderFrequencyChart(a);
  renderTemplateChart(a);
  renderPRs(a);
}

function renderStrengthCharts(a) {
  const select = $("#ex-select");
  if (!select) return;
  const name = select.value;
  if (!name) return;

  destroyChart("chart-1rm");
  destroyChart("chart-weight");

  const rm = a.one_rm[name] || [];
  const wt = a.weight[name] || [];
  const labels = rm.map((p) => p.date);

  if (typeof Chart !== "undefined" && rm.length) {
    state.charts["chart-1rm"] = new Chart($("#chart-1rm"), {
      type: "line",
      data: {
        labels,
        datasets: [{ label: "e1RM (kg)", data: rm.map((p) => p.e1rm), borderColor: "#7c3aed", backgroundColor: "#7c3aed22", tension: 0.35, pointRadius: 4 }],
      },
      options: baseLineOpts(),
    });
  }

  if (typeof Chart !== "undefined" && wt.length) {
    state.charts["chart-weight"] = new Chart($("#chart-weight"), {
      type: "line",
      data: {
        labels: wt.map((p) => p.date),
        datasets: [{ label: "Weight (kg)", data: wt.map((p) => p.weight), borderColor: "#ff5c7a", backgroundColor: "#ff5c7a22", tension: 0.35, pointRadius: 4, fill: true }],
      },
      options: baseLineOpts(),
    });
  }
}

function renderVolumeChart(a) {
  destroyChart("chart-volume");
  if (typeof Chart === "undefined" || !a.volume.length) return;
  state.charts["chart-volume"] = new Chart($("#chart-volume"), {
    type: "bar",
    data: {
      labels: a.volume.map((v) => v.date),
      datasets: [{ label: "Tonnage (kg)", data: a.volume.map((v) => v.tonnage), backgroundColor: a.volume.map((_, i) => PALETTE[i % PALETTE.length]) }],
    },
    options: baseBarOpts(),
  });
}

function renderFrequencyChart(a) {
  destroyChart("chart-frequency");
  if (typeof Chart === "undefined" || !a.frequency.length) return;
  state.charts["chart-frequency"] = new Chart($("#chart-frequency"), {
    type: "bar",
    data: {
      labels: a.frequency.map((f) => f.label),
      datasets: [{ label: "Workouts", data: a.frequency.map((f) => f.count), backgroundColor: "#00bfa6" }],
    },
    options: baseBarOpts(),
  });
}

function renderTemplateChart(a) {
  destroyChart("chart-templates");
  if (typeof Chart === "undefined" || !a.template_counts.length) return;
  state.charts["chart-templates"] = new Chart($("#chart-templates"), {
    type: "doughnut",
    data: {
      labels: a.template_counts.map((t) => t.name),
      datasets: [{ data: a.template_counts.map((t) => t.count), backgroundColor: a.template_counts.map((t) => accentForTemplateName(t.name)) }],
    },
    options: { plugins: { legend: { position: "bottom", labels: { boxWidth: 12 } } }, maintainAspectRatio: false },
  });
}

function accentForTemplateName(name) {
  const t = (state.config?.templates || []).find((x) => x.name === name);
  return t ? t.color : "#7c3aed";
}

function renderPRs(a) {
  const el = $("#pr-list");
  el.innerHTML = "";
  if (!a.prs.length) {
    el.innerHTML = `<div class="empty"><span class="material-symbols-rounded">emoji_events</span>No personal records yet.</div>`;
    return;
  }
  a.prs.forEach((p) => {
    const row = document.createElement("div");
    row.className = "pr-row";
    const unit = p.metric === "seconds" ? "s" : "reps";
    row.innerHTML = `
      <span class="pr-emoji">🏆</span>
      <span class="pr-name">${escapeHtml(p.name)}</span>
      <span class="pr-stats">
        <span class="pr-stat"><b>${p.max_weight != null ? p.max_weight + "kg" : "—"}</b>max</span>
        <span class="pr-stat"><b>${p.max_value != null ? p.max_value + unit : "—"}</b>${p.metric === "seconds" ? "best" : "reps"}</span>
        ${p.best_e1rm != null ? `<span class="pr-stat"><b>${p.best_e1rm}kg</b>e1RM</span>` : ""}
      </span>`;
    el.appendChild(row);
  });
}

const PALETTE = ["#ff5c7a", "#00bfa6", "#448aff", "#9c4dff", "#ff9f1c", "#26c6da"];

function baseLineOpts() {
  return {
    plugins: { legend: { display: false } },
    maintainAspectRatio: false,
    scales: {
      y: { beginAtZero: false, grid: { color: "#f0e8df" }, ticks: { font: { family: "Outfit" } } },
      x: { grid: { display: false }, ticks: { font: { family: "Outfit" }, maxRotation: 45, autoSkip: true } },
    },
  };
}
function baseBarOpts() {
  return {
    plugins: { legend: { display: false } },
    maintainAspectRatio: false,
    scales: {
      y: { beginAtZero: true, grid: { color: "#f0e8df" }, ticks: { font: { family: "Outfit" } } },
      x: { grid: { display: false }, ticks: { font: { family: "Outfit" }, maxRotation: 45, autoSkip: true } },
    },
  };
}

function destroyChart(id) {
  if (state.charts[id]) {
    state.charts[id].destroy();
    delete state.charts[id];
  }
}

/* ------------------------------------------------------------------ */
/* Running                                                             */
/* ------------------------------------------------------------------ */
const RUNNING_COLORS = {
  "Foundation": "#00BFA6",
  "Endurance & Threshold Build": "#448AFF",
  "Peak Specificity": "#9C4DFF",
  "Taper, Half Marathon & Post-Race 20k Bridge": "#FF5C7A",
};

function phaseColor(phase) {
  return RUNNING_COLORS[phase] || "#7c3aed";
}

function getPhaseForWeek(weekNum) {
  if (!state.runningPlan) return "";
  for (const p of state.runningPlan.phases) {
    if (p.weeks.includes(weekNum)) return p.name;
  }
  return "";
}

function getWeekData(weekNum) {
  if (!state.runningPlan) return null;
  return state.runningPlan.weeks.find(w => w.week === weekNum) || null;
}

function isRunCompleted(weekNum, runNum) {
  const key = `w${weekNum}_r${runNum}`;
  return !!state.runningCompletions[key];
}

function getWeekCompletionCount(weekNum) {
  const week = getWeekData(weekNum);
  if (!week) return 0;
  return week.runs.filter(r => isRunCompleted(weekNum, r.run)).length;
}

function isWeekFullyCompleted(weekNum) {
  const week = getWeekData(weekNum);
  if (!week) return false;
  const activeRuns = week.runs.filter(r => !r.is_rest || r.distance_km > 0);
  return activeRuns.every(r => isRunCompleted(weekNum, r.run));
}

function getPlanCompletionStats() {
  if (!state.runningPlan) return { total: 0, completed: 0, pct: 0 };
  let total = 0, completed = 0;
  for (const week of state.runningPlan.weeks) {
    for (const run of week.runs) {
      if (run.is_rest && run.distance_km === 0) continue;
      total++;
      if (isRunCompleted(week.week, run.run)) completed++;
    }
  }
  return { total, completed, pct: total ? Math.round((completed / total) * 100) : 0 };
}

async function loadRunning() {
  const data = await api("/api/running/plan");
  state.runningPlan = data.plan;
  state.runningUserPlan = data.user_plan;
  state.runningCompletions = data.completions || {};
  if (data.user_plan) {
    state.runningCurrentWeek = data.user_plan.current_week;
  } else {
    state.runningCurrentWeek = 1;
  }
  renderRunning();
}

async function startRunningPlan() {
  try {
    const res = await api("/api/running/start", { method: "POST" });
    state.runningUserPlan = { id: res.plan_id, current_week: 1 };
    state.runningCurrentWeek = 1;
    toast("Running plan started!");
    renderRunning();
  } catch (e) {
    if (e.message.includes("already started")) {
      toast("Plan already active");
      await loadRunning();
    } else {
      toast(e.message);
    }
  }
}

async function setRunningWeek(week) {
  try {
    await api("/api/running/week", {
      method: "POST",
      body: JSON.stringify({ week }),
    });
    state.runningCurrentWeek = week;
    if (state.runningUserPlan) state.runningUserPlan.current_week = week;
    renderRunning();
  } catch (e) {
    toast(e.message);
  }
}

async function toggleRunCompletion(weekNum, runNum) {
  try {
    const res = await api("/api/running/complete", {
      method: "POST",
      body: JSON.stringify({ week_number: weekNum, run_number: runNum }),
    });
    const key = `w${weekNum}_r${runNum}`;
    if (res.uncompleted) {
      delete state.runningCompletions[key];
      toast("Run uncompleted");
    } else {
      state.runningCompletions[key] = { completed_at: res.completed_at };
      toast("Run completed!");
    }
    renderRunning();
  } catch (e) {
    toast(e.message);
  }
}

function segmentDescription(seg) {
  if (seg.type === "rest") return seg.notes || "Rest day";
  if (seg.type === "strides") {
    let desc = `${seg.reps} x ${seg.distance_m}m strides`;
    if (seg.recovery_m) desc += ` + ${seg.recovery_m}m ${seg.recovery_type}`;
    if (seg.pace) desc += ` @ ${seg.pace}`;
    return desc;
  }
  if (seg.type === "intervals") {
    let desc = `${seg.reps} x ${seg.distance_km ? seg.distance_km + "km" : seg.distance_m + "m"}`;
    if (seg.pace) desc += ` @ ${seg.pace}`;
    if (seg.recovery_m) desc += `, ${seg.recovery_m}m ${seg.recovery_type} recovery`;
    return desc;
  }
  if (seg.type === "race_segment") {
    let desc = `${seg.notes || ""} @ ${seg.pace}`;
    return desc.trim();
  }
  if (seg.type === "race") {
    let desc = `${seg.distance_km}km @ ${seg.pace}`;
    if (seg.notes) desc += ` (${seg.notes})`;
    return desc;
  }
  let desc = `${seg.type === 'warmup' ? 'Warm-up' : seg.type === 'cooldown' ? 'Cool-down' : seg.type === 'tempo' ? 'Tempo' : seg.type === 'fast_finish' ? 'Fast finish' : seg.type === 'easy' ? 'Easy' : 'Steady'} ${seg.distance_km}km`;
  if (seg.pace) desc += ` @ ${seg.pace}`;
  return desc;
}

function renderRunning() {
  const el = $("#running-content");
  if (!state.runningPlan) {
    el.innerHTML = `<div class="empty"><span class="material-symbols-rounded">directions_run</span>Loading running plan...</div>`;
    return;
  }
  if (!state.runningUserPlan) {
    const plan = state.runningPlan;
    el.innerHTML = `
      <div class="running-start-card">
        <div class="running-start-emoji">🏃</div>
        <div class="running-start-title">${escapeHtml(plan.plan_name)}</div>
        <div class="running-start-sub">${plan.total_weeks} weeks to your Half Marathon + 20k Bridge</div>
        <div class="running-start-phases">${plan.phases.map(p => `<span class="running-phase-tag" style="--phase-color:${phaseColor(p.name)}">${p.name}</span>`).join("")}</div>
        <button class="btn btn-primary btn-block" id="running-start-btn">Start Running Plan</button>
      </div>`;
    el.querySelector("#running-start-btn").addEventListener("click", startRunningPlan);
    return;
  }

  const weekNum = state.runningCurrentWeek;
  const week = getWeekData(weekNum);
  const phase = getPhaseForWeek(weekNum);
  const stats = getPlanCompletionStats();
  const weekCompleted = getWeekCompletionCount(weekNum);
  const weekTotal = week ? week.runs.filter(r => !(r.is_rest && r.distance_km === 0)).length : 0;
  const weekFullyDone = isWeekFullyCompleted(weekNum);

  let html = `
    <div class="running-plan-header" style="--phase-color:${phaseColor(phase)}">
      <div class="running-plan-phase">${escapeHtml(phase)}</div>
      <div class="running-plan-week">Week ${weekNum} / ${state.runningPlan.total_weeks}</div>
      ${week ? `<div class="running-plan-label">${escapeHtml(week.label)}</div>` : ""}
      ${week && week.notes ? `<div class="running-plan-notes">${escapeHtml(week.notes)}</div>` : ""}
    </div>

    <div class="running-progress-card">
      <div class="running-progress-top">
        <div class="running-progress-label">Plan progress</div>
        <div class="running-progress-pct">${stats.completed} / ${stats.total} runs · ${stats.pct}%</div>
      </div>
      <div class="running-progress-bar"><div class="running-progress-fill" style="width:${stats.pct}%"></div></div>
      <div class="running-week-status ${weekFullyDone ? 'is-complete' : ''}">
        <span class="material-symbols-rounded">${weekFullyDone ? 'check_circle' : 'radio_button_unchecked'}</span>
        Week ${weekNum}: ${weekCompleted} / ${weekTotal} runs done
      </div>
    </div>

    <div class="running-week-nav">
      <button class="running-nav-btn ${weekNum <= 1 ? 'disabled' : ''}" data-week="${weekNum - 1}">
        <span class="material-symbols-rounded">chevron_left</span> Prev
      </button>
      <div class="running-week-dots">`;

  for (let i = 1; i <= state.runningPlan.total_weeks; i++) {
    const isActive = i === weekNum;
    const isDone = isWeekFullyCompleted(i);
    const hasSome = getWeekCompletionCount(i) > 0;
    let cls = "running-dot";
    if (isActive) cls += " is-active";
    if (isDone) cls += " is-done";
    else if (hasSome) cls += " has-some";
    html += `<span class="${cls}" data-week="${i}" title="Week ${i}"></span>`;
  }

  html += `</div>
      <button class="running-nav-btn ${weekNum >= state.runningPlan.total_weeks ? 'disabled' : ''}" data-week="${weekNum + 1}">
        Next <span class="material-symbols-rounded">chevron_right</span>
      </button>
    </div>`;

  if (week) {
    html += `<div class="running-runs-list">`;
    for (const run of week.runs) {
      const completed = isRunCompleted(weekNum, run.run);
      const distLabel = run.is_rest ? "Rest" : `${run.distance_km} km`;
      html += `
        <div class="running-run-card ${completed ? 'is-complete' : ''} ${run.is_race ? 'is-race' : ''} ${week.is_deload ? 'is-deload' : ''}" style="--run-accent:${phaseColor(phase)}">
          <div class="running-run-top">
            <button class="running-run-check ${completed ? 'is-done' : ''}" title="${completed ? 'Mark as not done' : 'Mark as done'}">
              <span class="material-symbols-rounded">${completed ? 'check' : 'check'}</span>
            </button>
            <div class="running-run-info">
              <div class="running-run-name">${escapeHtml(run.label)}</div>
              <div class="running-run-distance">${distLabel}</div>
              ${run.is_race ? `<span class="running-race-badge">🏁 Race</span>` : ""}
              ${run.is_peak ? `<span class="running-peak-badge">🔥 Peak</span>` : ""}
            </div>
          </div>
          <div class="running-run-segments">`;
      for (const seg of run.segments) {
        html += `<div class="running-segment">${escapeHtml(segmentDescription(seg))}</div>`;
      }
      html += `</div></div>`;
    }
    html += `</div>`;

    html += `
      <div class="running-stride-info">
        <div class="running-stride-title">What is a Stride?</div>
        <div class="running-stride-desc">${escapeHtml(state.runningPlan.stride_info.description)}</div>
        <div class="running-stride-details">
          <span>📏 ${state.runningPlan.stride_info.distance_m}m (~${state.runningPlan.stride_info.duration_seconds}s)</span>
          <span>💪 ${state.runningPlan.stride_info.effort} effort</span>
          <span>🏃 ${state.runningPlan.stride_info.pace}</span>
          <span>👣 ${state.runningPlan.stride_info.cadence}</span>
        </div>
      </div>`;

    html += `
      <details class="running-rules">
        <summary>Weekly Rules</summary>
        <ul class="running-rules-list">
          ${state.runningPlan.weekly_rules.map(r => `<li>${escapeHtml(r)}</li>`).join("")}
        </ul>
      </details>`;
  }

  el.innerHTML = html;

  el.querySelectorAll(".running-nav-btn:not(.disabled)").forEach(btn => {
    btn.addEventListener("click", () => setRunningWeek(parseInt(btn.dataset.week)));
  });
  el.querySelectorAll(".running-dot").forEach(dot => {
    dot.addEventListener("click", () => setRunningWeek(parseInt(dot.dataset.week)));
  });
  el.querySelectorAll(".running-run-check").forEach((check, i) => {
    const run = week.runs[i];
    check.addEventListener("click", () => toggleRunCompletion(weekNum, run.run));
  });
}

/* ------------------------------------------------------------------ */
/* Bootstrapping                                                       */
/* ------------------------------------------------------------------ */
function bindEvents() {
  $$(".nav-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const v = b.dataset.view;
      showView(v);
      if (v === "home") loadHome();
      else if (v === "log") loadLog();
      else if (v === "analytics") loadAnalytics();
      else if (v === "running") loadRunning();
    });
  });

  $("#add-exercise-btn").addEventListener("click", openSheetForAdd);
  $("#finish-btn").addEventListener("click", finishWorkout);
  $("#discard-btn").addEventListener("click", discardWorkout);
  $("#sheet-search").addEventListener("input", renderSheetBody);
  $("#sheet").addEventListener("click", (e) => {
    if (e.target.id === "sheet") closeSheet();
  });
}

async function boot() {
  bindEvents();
  await loadHome();
  showView("home");
}

boot().catch((e) => {
  console.error(e);
  toast("Something went wrong");
});
