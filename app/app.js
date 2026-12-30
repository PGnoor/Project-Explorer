"use strict";

const $ = (s) => document.querySelector(s);
const icons = {
  rename: "M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4",
  remove: "M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7",
  newTab: "M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M14 3h7v7M21 3 10 14",
  open: "M4 5h16v15H4zM8 12h8m-4-4 4 4-4 4",
  copy: "M8 8h13v13H8zM4 16H3V3h13v1",
  globe:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-5.8 5-5.8 15 0 20 5.8-5 5.8-15 0-20",
  settings:
    "M10 2h4l.7 2.5 2 .9 2.4-1.1 2.1 3.5-2 2 .3 2.2-.3 2.2 2 2-2.1 3.5-2.4-1.1-2 .9L14 22h-4l-.7-2.5-2-.9-2.4 1.1-2.1-3.5 2-2L4.5 12l.3-2.2-2-2 2.1-3.5 2.4 1.1 2-.9zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  moon: "M20.8 14.8A9.2 9.2 0 0 1 9.2 3.2a9.2 9.2 0 1 0 11.6 11.6Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  screen: "M3 4h18v13H3z M9 21h6m-3-4v4",
  layers: "M12 3 2 8l10 5 10-5z M2 12l10 5 10-5 M2 16l10 5 10-5",
  plus: "M12 5v14M5 12h14",
  more: "M5 12h.2M12 12h.2M19 12h.2",
  color: "M12 2Q3 12 4 15a8 8 0 0 0 16 0Q20 11 12 2",
  download: "M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5",
  search: "M18 18l4 4 M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  full: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  panel: "M3 4h18v16H3z M15 4v16",
  right: "M9 5l7 7-7 7",
  left: "M15 5l-7 7 7 7",
  home: "M3 10l9-8 9 8v10H15v-7H9v7H3z",
  sort: "M3 6h11M3 12h8M3 18h5M18 4v16l-4-4m4 4 4-4",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  list: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
  reload: "M20 5v6h-6M20 11a8 8 0 1 0-1 6",
  close: "M6 6l12 12M18 6L6 18",
  folder: "M2 6q0-2 2-2h6l3 3h7q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z",
  file: "M5 2h9l5 5v15H5z M13 2v6h6M9 13h6m-6 4h6",
};
function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const p = document.createElementNS(s.namespaceURI, "path");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  p.setAttribute("d", icons[name]);
  s.append(p);
  return s;
}
document.querySelectorAll("[data-icon]").forEach((el) => {
  el.prepend(icon(el.dataset.icon));
  if (el.title) el.setAttribute("aria-label", el.title);
});
const action = (name) => $('button[data-icon="' + name + '"]');
$("#skipFiles").onclick = () => $("#content").focus({ preventScroll: true });
const search = $("input[type=search]"),
  zoom = $("input[type=range]"),
  items = $("#items");
const formatters = { fa: new Intl.NumberFormat("fa-IR"), en: new Intl.NumberFormat("en-US") };
const number = (n) => formatters[language].format(n);
const normalize = (s) =>
  s.toLowerCase().replaceAll("ي", "ی").replaceAll("ك", "ک").replaceAll("‌", "");
let files = [],
  roots = [],
  sort = "name",
  request;
function button(label, click, glyph) {
  const b = document.createElement("button");
  if (glyph) b.append(icon(glyph));
  const text = document.createElement("bdi");
  text.textContent = label;
  b.append(text);
  b.title = label;
  b.onclick = click;
  return b;
}
function details(f) {
  $("dialog h2").textContent = f.Folder ? t("مشخصات پوشه") : t("مشخصات فایل");
  $("dialog bdi").textContent = full(f);
  $("dialog p").textContent =
    (f.Folder
      ? t("پوشه")
      : (f.Name.includes(".") ? f.Name.split(".").pop() : t("بدون پسوند")) +
        " • " +
        number(f.Size) +
        t(" بایت")) +
    t(" • آخرین تغییر ") +
    new Date(f.Modified).toLocaleString(locale());
  $("dialog").showModal();
}
const moreFiles = $("#moreFiles");
const batchSize = 100;
let sortedEntries = [];
let matchingEntries = [];
const observer = new IntersectionObserver(
  ([entry]) => {
    if (entry.isIntersecting && !moreFiles.hidden) appendCards();
  },
  { root: $("#content"), rootMargin: "300px 0px" },
);
moreFiles.onclick = () => {
  const first = items.childElementCount;
  appendCards();
  items.children[first]?.focus();
};
function showExtension(name, label) {
  const dot = label.lastIndexOf(".");
  if (dot <= 0 || dot === label.length - 1) return;
  const base = document.createElement("bdi");
  base.textContent = label.slice(0, dot);
  const extension = document.createElement("bdi");
  extension.className = "extension";
  extension.dir = "ltr";
  extension.textContent = label.slice(dot);
  name.className = "filename";
  name.dir = "ltr";
  name.replaceChildren(base, extension);
}
function render() {
  drawGroups();
  const collator = new Intl.Collator(language, { numeric: true });
  sortedEntries = [...files];
  sortedEntries.sort(
    (a, b) =>
      b.Folder - a.Folder ||
      (sort === "date"
        ? b.Modified.localeCompare(a.Modified)
        : sort === "size"
          ? b.Size - a.Size
          : 0) ||
      collator.compare(a.Name, b.Name),
  );
  filterCards();
}

// Keep search, totals and the image gallery independent of which cards are mounted.
function appendCards() {
  observer.disconnect();
  const start = items.childElementCount;
  const fragment = document.createDocumentFragment();
  const fileIcon = icon("file");
  for (const f of matchingEntries.slice(start, start + batchSize)) {
    const label = f.Name;
    const b = button(label, (e) => activate(e, f));
    b.entry = f;
    if (f.Folder) b.dataset.color = folderColor(f);
    else showExtension(b.firstElementChild, label);
    const pic = document.createElement("span");
    pic.className = f.Folder ? "folder" : "file";
    if (!f.Folder) pic.append(fileIcon.cloneNode(true));
    b.prepend(pic);
    const meta = document.createElement("small");
    meta.textContent = f.Folder ? t("پوشه") : number(f.Size) + t(" بایت");
    b.append(meta);
    if (activeGroup) {
      const location = document.createElement("bdi");
      location.className = "location";
      location.textContent = parentOf(full(f)) || t("خانه");
      b.append(location);
      b.title = full(f);
    }
    b.setAttribute("aria-label", f.Name);
    fragment.append(b);
  }
  items.append(fragment);
  moreFiles.hidden = items.childElementCount >= matchingEntries.length;
  if (!moreFiles.hidden) observer.observe(moreFiles);
}
function filterCards() {
  const query = normalize(search.value.trim());
  matchingEntries = query
    ? sortedEntries.filter((entry) => normalize(entry.Name).includes(query))
    : sortedEntries;
  const count = matchingEntries.length;
  let folders = 0;
  while (folders < count && matchingEntries[folders].Folder) folders++;
  items.replaceChildren();
  appendCards();
  $("output").textContent =
    number(folders) +
    (language === "en" && folders === 1 ? " folder  ·  " : t(" پوشه  ·  ")) +
    number(count - folders) +
    (language === "en" && count - folders === 1 ? " file" : t(" فایل"));
  $("#notice").textContent = count
    ? ""
    : query
      ? t("نتیجه‌ای پیدا نشد.")
      : activeGroup
        ? t("این دسته‌بندی خالی است.")
        : t("این پوشه خالی است.");
  $("#content").scrollTop = 0;
}
function sidebar(show) {
  if (!show) {
    cancelResize();
    if (sidebarOrder.matches(":popover-open")) sidebarOrder.hidePopover();
    if (side.contains(document.activeElement)) action("panel").focus({ preventScroll: true });
  }
  // Hide duplicate folder links from assistive tools during the exit animation.
  side.setAttribute("aria-hidden", !show);
  side.hidden = side.inert = !show;
  if (show) renderSidebar();
  action("panel").setAttribute("aria-expanded", show);
}
function renderSidebar() {
  if (side.hidden) return;
  const sorted = [...roots];
  const order = $("#side").dataset.order;
  const collator = new Intl.Collator(locale(), { numeric: true });
  const byName = (a, b) => collator.compare(a.Name, b.Name);
  sorted.sort((a, b) => {
    if (order === "recent") return Date.parse(b.Modified) - Date.parse(a.Modified) || byName(a, b);
    return order === "reverse" ? byName(b, a) : byName(a, b);
  });
  $("#sideFolders").replaceChildren(
    ...sorted.map((f) => button(f.Name, () => openPath(f.Path), "folder")),
  );
}
// Browsers may persist history.state. Keep names and relative paths in this tab only.
const visits = [{ path: "", group: "", id: crypto.randomUUID() }];
let index = 0;
const current = () => visits[index].path;
history.replaceState({ visit: visits[0].id }, "");
visits[0].key = window.navigation?.currentEntry?.key;
function updateArrows() {
  action("left").disabled = index === 0;
  action("right").disabled = index === visits.length - 1;
}
updateArrows();
function visit(path, group, target, reload) {
  if (target !== undefined) index = target;
  else if (!reload && (path !== current() || group !== visits[index].group)) {
    const id = crypto.randomUUID();
    history.pushState({ visit: id }, "");
    visits.splice(++index, Infinity, {
      path,
      group,
      id,
      key: window.navigation?.currentEntry?.key,
    });
  }
  visits[index].group = group;
  updateArrows();
}
function goToVisit(target) {
  const entry = visits[target];
  if (!entry || entry.id === history.state?.visit) return;
  action("left").disabled = action("right").disabled = true;
  // A link inside an iframe can add intermediate browser steps. Where supported,
  // target the top-level entry directly, skipping those closed preview pages.
  if (entry.key) window.navigation.traverseTo(entry.key).finished.catch(updateArrows);
  else history.go(target - visits.findIndex((v) => v.id === history.state?.visit));
}
function traverse(delta) {
  const position = visits.findIndex((entry) => entry.id === history.state?.visit);
  if (position >= 0) goToVisit(position + delta);
}
document.addEventListener("mouseup", (event) => {
  if (event.button !== 3 && event.button !== 4) return;
  event.preventDefault();
  if (!$("dialog[open]")) traverse(event.button === 3 ? -1 : 1);
});
window.addEventListener("popstate", (event) => {
  const target = visits.findIndex((entry) => entry.id === event.state?.visit);
  if (target < 0) {
    // An entry from before a reload has no in-memory destination.
    history.replaceState({ visit: visits[index].id }, "");
    return;
  }
  if (target === index) {
    // Forward can cancel a slow Back (or vice versa) before its list arrives.
    if (request) {
      request.abort();
      request = null;
      $("#content").setAttribute("aria-busy", "false");
      displayPathFeedback(null);
    }
    updateArrows();
    return;
  }
  if ($("dialog[open]")) {
    goToVisit(index);
    return;
  }
  const { path, group } = visits[target];
  openPath(path, { target, group });
});

let pathFeedback;
function displayPathFeedback(feedback) {
  pathFeedback = feedback;
  $("#pathStatus").hidden = !feedback;
  $("#retryPath").onclick = feedback?.retry ?? null;
  if (!feedback) return;
  const { path, group, retry } = feedback;
  $("#pathMessage").textContent = !retry
    ? t("در حال باز کردن…")
    : group
      ? t("دسته‌بندی باز نشد. فهرست را تازه کنید.")
      : t("پوشه باز نشد. مسیر و اتصال به برنامه را بررسی کنید.");
  $("#pathTarget").textContent = $("#pathTarget").title = group || path || t("خانه");
  $("#retryPath").hidden = $("#dismissPath").hidden = !retry;
}
$("#dismissPath").onclick = () => {
  displayPathFeedback(null);
  $("#content").focus({ preventScroll: true });
};
async function openPath(path, { target, group = "", reload = false } = {}) {
  request?.abort();
  request = new AbortController();
  const { signal } = request;
  displayPathFeedback(null);
  $("#content").setAttribute("aria-busy", "true");
  const loading = setTimeout(() => displayPathFeedback({ path, group }), 250);
  signal.addEventListener("abort", () => clearTimeout(loading), { once: true });
  try {
    const nextCatalog = reload || !catalog ? await loadCatalog(signal) : catalog;
    if (signal.aborted) return;
    if (reload) loadPrefs();
    if (group && !prefs.Groups.some((g) => g.Name === group)) group = "";
    const next = group
      ? prefs.Groups.find((g) => g.Name === group)
          .Paths.map((key) => nextCatalog.byPath.get(key))
          .filter(Boolean)
      : nextCatalog.folders.get(path);
    if (!next) throw Error("Folder no longer exists");
    catalog = nextCatalog;
    roots = catalog.folders.get("").filter((entry) => entry.Folder);
    visit(path, group, target, reload);
    files = next;
    activeGroup = group;
    displayPathFeedback(null);
  } catch {
    if (!signal.aborted) {
      // The browser has already moved. Restore the last working view on failure.
      if (target !== undefined) goToVisit(index);
      const retry =
        target === undefined ? () => openPath(path, { group, reload }) : () => goToVisit(target);
      displayPathFeedback({ path, group, retry });
    }
    return;
  } finally {
    clearTimeout(loading);
    if (!signal.aborted) {
      request = null;
      $("#content").setAttribute("aria-busy", "false");
    }
  }
  $("#downloadFolder").hidden = !!group || !catalog.byPath.get(path)?.URL;
  renderSidebar();
  if (matchMedia("(max-width: 720px)").matches) sidebar(false);
  search.value = "";
  breadcrumbs();
  render();
  if (!reload) revealItems(120);
}
function revealItems(duration) {
  if (matchMedia("(prefers-reduced-motion: no-preference)").matches)
    items.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration, easing: "ease-out" });
}
function breadcrumbs() {
  const path = current(),
    group = activeGroup;
  search.placeholder = group ? t("جست‌وجو در دسته‌بندی") : t("جست‌وجو در پوشهٔ جاری");
  const parts = path ? path.split("/") : [];
  $("#crumbs").replaceChildren(button(t("خانه"), () => openPath(""), "home"));
  if (group)
    $("#crumbs").append(
      icon("left"),
      button(group, () => openPath(path), "layers"),
    );
  else
    parts.forEach((name, i) =>
      $("#crumbs").append(
        icon("left"),
        button(name, () => openPath(parts.slice(0, i + 1).join("/"))),
      ),
    );
  $("#crumbs").lastChild.scrollIntoView({ inline: "nearest", block: "nearest" });
}
action("left").onclick = () => traverse(-1);
action("right").onclick = () => traverse(1);
action("reload").onclick = () => run(refresh);
action("home").onclick = () => openPath("");
action("panel").onclick = () => sidebar($("aside").hidden);
action("close").onclick = () => $("dialog").close();
action("full").onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
for (const mode of ["grid", "list"])
  action(mode).onclick = () => {
    if (items.classList.contains("list") === (mode === "list")) return;
    items.classList.toggle("list", mode === "list");
    $("#zoom").hidden = mode === "list";
    for (const key of ["grid", "list"]) action(key).setAttribute("aria-pressed", mode === key);
    revealItems(130);
  };
zoom.oninput = () => (items.dataset.size = zoom.value);
search.oninput = filterCards;
for (const option of $("#sorting").children) {
  option.setAttribute("aria-pressed", option.value === sort);
  option.onclick = () => {
    sort = option.value;
    for (const item of $("#sorting").children) item.setAttribute("aria-pressed", item === option);
    $("#sorting").hidePopover();
    render();
  };
}
