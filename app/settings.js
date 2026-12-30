"use strict";

const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const settings = $("#settings");
const sidebarOrder = $("#sidebarOrder");
let appearanceBusy = false;
async function appearanceTask(fn) {
  if (appearanceBusy || busy) return;
  appearanceBusy = true;
  try {
    await fn();
  } catch (error) {
    toast(error.message);
  } finally {
    appearanceBusy = false;
  }
}
const side = $("#side");
const sideHandle = $("#sideHandle");
let savedWidth = 225;
let drag;
function displayWidth(value) {
  const width = Math.min(360, Math.max(180, Math.round(value)));
  side.style.setProperty("--sidebar-width", width + "px");
  sideHandle.setAttribute("aria-valuenow", width);
  sideHandle.setAttribute("aria-valuetext", number(width) + " " + t("پیکسل"));
}
function saveSidebar(update) {
  if (appearanceBusy || busy) {
    displayWidth(savedWidth);
    return;
  }
  appearanceTask(async () => {
    try {
      updateAppearance(update);
    } catch {
      displayWidth(savedWidth);
      toast(t("خطا در ذخیرهٔ تنظیمات."));
    }
  });
}
function commitWidth() {
  const width = Number(sideHandle.getAttribute("aria-valuenow"));
  if (width !== savedWidth) saveSidebar({ SidebarWidth: width });
}
function cancelResize() {
  if (!drag) return;
  const { id } = drag;
  drag = null;
  if (sideHandle.hasPointerCapture(id)) sideHandle.releasePointerCapture(id);
  displayWidth(savedWidth);
}
const sideDirection = () => (document.dir === "rtl" ? -1 : 1);
sideHandle.onpointerdown = (event) => {
  if (event.button !== 0 || !event.isPrimary || appearanceBusy) return;
  event.preventDefault();
  sideHandle.focus({ preventScroll: true });
  sideHandle.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, width: side.offsetWidth };
};
sideHandle.onpointermove = (event) => {
  if (event.pointerId === drag?.id)
    displayWidth(drag.width + sideDirection() * (event.clientX - drag.x));
};
sideHandle.onpointerup = (event) => {
  if (event.pointerId !== drag?.id) return;
  drag = null;
  commitWidth();
};
sideHandle.onlostpointercapture = sideHandle.onpointercancel = cancelResize;
sideHandle.ondblclick = () => {
  displayWidth(225);
  commitWidth();
};
sideHandle.onkeydown = (event) => {
  if (event.key === "Escape" && drag) {
    event.preventDefault();
    cancelResize();
    return;
  }
  const step = 5 * sideDirection();
  const values = {
    ArrowLeft: side.offsetWidth - step,
    ArrowRight: side.offsetWidth + step,
    Home: 180,
    End: 360,
    Enter: 225,
  };
  if (!Object.hasOwn(values, event.key) || drag || appearanceBusy) return;
  event.preventDefault();
  displayWidth(values[event.key]);
};
sideHandle.onkeyup = sideHandle.onblur = () => {
  if (!drag && !appearanceBusy) commitWidth();
};
for (const option of sidebarOrder.children) {
  option.onclick = () => {
    sidebarOrder.hidePopover();
    if (option.value !== side.dataset.order) saveSidebar({ SidebarOrder: option.value });
  };
}
function paintTheme() {
  document.documentElement.dataset.theme =
    theme === "system" ? (systemTheme.matches ? "dark" : "light") : theme;
  for (const option of document.querySelectorAll("#themes button"))
    option.setAttribute("aria-pressed", option.value === theme);
}
systemTheme.addEventListener("change", paintTheme);
function applyAppearance(value) {
  theme = value.Theme;
  paintTheme();
  const changed = language !== value.Language;
  language = value.Language;
  document.documentElement.lang = language;
  document.documentElement.dir = language === "fa" ? "rtl" : "ltr";
  for (const option of document.querySelectorAll("#languages button"))
    option.setAttribute("aria-pressed", option.value === language);
  savedWidth = value.SidebarWidth ?? 225;
  displayWidth(savedWidth);
  side.dataset.order = value.SidebarOrder ?? "name";
  for (const option of sidebarOrder.children)
    option.setAttribute("aria-pressed", option.value === side.dataset.order);
  renderSidebar();
  if (changed) {
    translateStatic.forEach((update) => update());
    displayPathFeedback(pathFeedback);
    $("#toast").hidden = true;
    breadcrumbs();
    render();
  }
}
function updateAppearance(update) {
  const value = {
    Theme: theme,
    Language: language,
    SidebarOrder: side.dataset.order,
    SidebarWidth: savedWidth,
    ...update,
  };
  saveLocal("settings", value);
  applyAppearance(value);
}
function setAppearance(Theme, Language) {
  updateAppearance({ Theme, Language });
}
for (const option of document.querySelectorAll("#themes button")) {
  option.onclick = () => appearanceTask(() => setAppearance(option.value, language));
}
for (const option of document.querySelectorAll("#languages button")) {
  option.onclick = () => {
    $("#languages").hidePopover();
    appearanceTask(() => setAppearance(theme, option.value));
  };
}
const settingsButton = action("settings");
settingsButton.onclick = () => {
  settingsButton.focus({ preventScroll: true });
  settings.showModal();
};

function onBackdrop(event) {
  const { left, right, top, bottom } = settings.getBoundingClientRect();
  return (
    event.target === settings &&
    (event.clientX < left ||
      event.clientX >= right ||
      event.clientY < top ||
      event.clientY >= bottom)
  );
}
let backdropPointer;
settings.onpointerdown = (event) => {
  backdropPointer =
    event.isPrimary && event.button === 0 && onBackdrop(event) ? event.pointerId : null;
};
settings.onpointercancel = () => {
  backdropPointer = null;
};
settings.onpointerup = (event) => {
  const outside = event.pointerId === backdropPointer && onBackdrop(event);
  backdropPointer = null;
  if (outside) settings.close();
};
