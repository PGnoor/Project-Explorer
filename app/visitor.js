"use strict";

const menu = $("#context"),
  area = $("#content");
let busy = false;
const parentOf = (path) => path.split("/").slice(0, -1).join("/");
const full = (entry) => entry.Path;

function activate(event, entry) {
  if (entry.Folder) return openPath(entry.Path);
  if (!fileKind(entry.Name) && isCode(entry.Name)) return openCode(entry.Path);
  return showMedia(entry);
}

function download(entry) {
  if (!entry?.URL) return;
  const link = document.createElement("a");
  link.href = entry.URL;
  link.download = entry.Name + (entry.Folder ? ".zip" : "");
  link.click();
}
$("#downloadFolder").onclick = () => download(catalog.byPath.get(current()));

async function run(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (err) {
    toast(err.message);
  } finally {
    busy = false;
  }
}
function refresh() {
  return openPath(current(), { group: activeGroup, reload: true });
}
icons.info = "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5";
function context(one, x, y, trigger) {
  trigger.focus({ preventScroll: true });
  menu.replaceChildren();
  function add(title, glyph, fn, key = "") {
    const b = button(
      title,
      () => {
        menu.hidePopover();
        run(fn);
      },
      glyph,
    );
    const hint = document.createElement("kbd");
    hint.textContent = key;
    if (key) b.append(hint);
    b.dataset.action = glyph;
    menu.append(b);
  }
  if (one) add(t("باز کردن"), "open", () => activate({}, one), "Enter");
  if (one?.URL)
    add(one.Folder ? t("دانلود پوشه (ZIP)") : t("دانلود"), "download", () => download(one));

  if (one) add(t("افزودن به دسته‌بندی"), "layers", () => membership([one]));
  if (one?.Folder) add(t("شخصی‌سازی پوشه"), "color", () => changeColor(one));
  if (one && activeGroup)
    add(t("باز کردن محل فایل"), "folder", () => openPath(parentOf(full(one))));
  if (!one) add(t("تازه‌سازی"), "reload", refresh);
  if (one) add(t("مشخصات"), "info", () => details(one), "Alt Enter");
  menu.showPopover();
  menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 8)) + "px";
  menu.querySelector("button").focus({ preventScroll: true });
}
area.oncontextmenu = (e) => {
  e.preventDefault();
  const card = e.target.closest("#items button");
  const f = card?.entry;
  context(f, e.clientX, e.clientY, card || area);
};

menu.onkeydown = (e) => {
  if (e.altKey && e.key === "Enter") {
    e.preventDefault();
    menu.querySelector('[data-action="info"]')?.click();
    return;
  }
  if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  const list = Array.from(menu.querySelectorAll("button"));
  list[
    (list.indexOf(document.activeElement) + (e.key === "ArrowUp" ? -1 : 1) + list.length) %
      list.length
  ].focus();
};
document.addEventListener("keydown", (e) => {
  // Native dialogs and popovers own Escape and restore focus to their invoker.
  if (e.defaultPrevented || e.isComposing || $("dialog[open], :popover-open")) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") {
    e.preventDefault();
    search.focus();
    return;
  }
  if (e.key === "Escape") {
    if (e.target === search && search.value) return;
    if (!$("#side").hidden) {
      sidebar(false);
      action("panel").focus();
    }
    return;
  }
  if (busy || e.target.matches("input, textarea, select")) return;
  if (e.altKey && e.key === "Enter") {
    const item = e.target.entry;
    if (item) {
      e.preventDefault();
      details(item);
    }
    return;
  }
});
