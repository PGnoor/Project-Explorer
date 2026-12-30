"use strict";

document.addEventListener("DOMContentLoaded", () => {
  captureLabels();
  loadPrefs();
  const saved = loadLocal("settings", {});
  applyAppearance({
    Language: saved.Language === "en" ? "en" : "fa",
    Theme: ["dark", "system"].includes(saved.Theme) ? saved.Theme : "light",
    SidebarWidth: Number.isFinite(saved.SidebarWidth) ? saved.SidebarWidth : 225,
    SidebarOrder: ["recent", "reverse"].includes(saved.SidebarOrder) ? saved.SidebarOrder : "name",
  });
  openPath("");
});
