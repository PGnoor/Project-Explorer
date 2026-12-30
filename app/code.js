"use strict";

const codeDialog = $("#codeDialog");
const sourceEditor = $("#sourceEditor");
const sourceTokens = $("#sourceTokens");
const sourceLines = $("#sourceLines");
const previewFrame = $("#previewFrame");
const sourceTree = $("#sourceTree");
const sourceTabs = $("#sourceTabs");
let codeSession;

// The editor may be narrow even on a desktop when the split is dragged.
const sourceFiles = $("#sourceFiles");
new ResizeObserver(([entry]) => {
  const width = entry.contentRect.width;
  if (!width) return;
  const compact = width < 440;
  if (compact === sourceFiles.hasAttribute("popover")) return;
  if (compact) sourceFiles.setAttribute("popover", "auto");
  else sourceFiles.removeAttribute("popover");
  $("#filePicker").hidden = !compact;
}).observe($(".source-pane"));

function codeMessage(text) {
  $("#codeStatus").textContent = text;
}

async function openCode(path) {
  codeSession = {
    root: parentOf(path),
    files: new Map(),
    drafts: new Map(),
    requests: new AbortController(),
    parts: [],
    active: "",
    downloadPath: path,
    entry: "",
    preview: null,
    popups: new Set(),
    request: 0,
    run: 0,
    mode: isHTML(path) ? "preview" : "source",
  };
  $("#sourceSearch").value = "";
  sourceTree.replaceChildren();
  sourceTabs.replaceChildren();
  sourceEditor.value = "";
  sourceEditor.disabled = true;
  syncSource();
  setCodeMode(codeSession.mode);
  $("#missingAssets").hidden = true;
  previewFrame.hidden = true;
  paintCodeControls();
  codeMessage(t("در حال خواندن فایل…"));
  codeDialog.showModal();
  const state = codeSession;
  populateCodeTree(state.root, sourceTree, state);
  await openSource(path, true);
}

function paintCodeControls() {
  const state = codeSession;
  const hasEntry = !!state?.entry;
  const running = !!state?.running;
  for (const control of document.querySelectorAll("[data-preview-only]"))
    control.disabled = !hasEntry;
  $("#codeDownload").disabled = !state?.downloadPath;
  $("#runPreview").disabled = !hasEntry || running;
  $("#resetDrafts").disabled = !state?.drafts.size;
  $("#newPreviewTab").disabled = !state?.preview;
  $("#sourceDirty").hidden = !state?.drafts.size;
  $("#sourceDirty").textContent = state?.drafts.size
    ? t("ویرایش موقت") + " · " + number(state.drafts.size)
    : "";
}

function setCodeMode(mode) {
  codeSession.mode = mode;
  codeDialog.dataset.view = mode;
  for (const control of document.querySelectorAll("[data-code-mode]"))
    control.setAttribute("aria-pressed", control.dataset.codeMode === mode);
  $("#codeTools").hidden = mode === "preview";
  $("#previewSizes").hidden = mode === "source";
}

async function populateCodeTree(directory, list, state) {
  try {
    const files = catalog.folders.get(directory);
    if (codeSession !== state) return;
    list.replaceChildren();
    for (const file of files) {
      if (!file.Folder && !isCode(file.Name)) continue;
      const item = document.createElement("li");
      const child = document.createElement("ul");
      const action = button(
        file.Name,
        () => {
          if (!file.Folder) {
            if (sourceFiles.matches(":popover-open")) sourceFiles.hidePopover();
            openSource(file.Path);
            return;
          }
          child.hidden = !child.hidden;
          action.setAttribute("aria-expanded", !child.hidden);
          if (!child.hidden && !child.hasChildNodes()) populateCodeTree(file.Path, child, state);
        },
        file.Folder ? "folder" : "file",
      );
      action.dataset.path = file.Path;
      if (file.Folder) {
        action.setAttribute("aria-expanded", "false");
        child.hidden = true;
        item.append(action, child);
      } else {
        item.append(action);
      }
      list.append(item);
    }
    markActiveFile();
  } catch {
    if (codeSession === state) list.textContent = t("فهرست فایل‌ها باز نشد.");
  }
}

function markActiveFile() {
  for (const action of sourceTree.querySelectorAll("button[data-path]")) {
    if (action.dataset.path === codeSession.active) action.setAttribute("aria-current", "true");
    else action.removeAttribute("aria-current");
  }
}

function drawSourceTabs() {
  sourceTabs.replaceChildren();
  for (const name of codeSession.files.keys()) {
    const tab = button(name.split("/").pop(), () => openSource(name));
    tab.title = name;
    tab.setAttribute("aria-pressed", name === codeSession.active);
    tab.dataset.dirty = codeSession.drafts.has(name);
    sourceTabs.append(tab);
  }
  markActiveFile();
}

async function openSource(path, first = false) {
  const state = codeSession;
  const request = ++state.request;
  state.downloadPath = path;
  $("#codePath").textContent = $("#codePath").title = path;
  $("#codeDownload").title = t("دانلود") + " · " + catalog.byPath.get(path).Name;
  if (!state.files.has(path)) {
    sourceEditor.disabled = true;
    codeMessage(t("در حال خواندن فایل…"));
    try {
      const source = await readSource(path, state.requests.signal);
      if (codeSession !== state || state.request !== request) return;
      state.files.set(path, source);
    } catch (error) {
      if (codeSession !== state || state.request !== request) return;
      state.active = "";
      sourceEditor.disabled = true;
      sourceEditor.value = "";
      $("#sourceLanguage").textContent = "";
      drawSourceTabs();
      syncSource();
      setCodeMode("source");
      codeMessage(error.message || t("فایل باز نشد. مسیر و دسترسی فایل را بررسی کنید."));
      return;
    }
  }
  if (codeSession !== state || state.request !== request) return;
  const file = state.files.get(path);
  const entryChanged = isHTML(path) && state.entry !== path;
  if (entryChanged) state.entry = path;
  state.active = path;
  sourceEditor.disabled = false;
  sourceEditor.readOnly = !file.Editable;
  sourceEditor.value = state.drafts.get(path) ?? file.Text;
  sourceEditor.scrollTop = sourceEditor.scrollLeft = 0;
  sourceEditor.setSelectionRange(0, 0);
  $("#sourceLanguage").textContent = t(file.Language);
  drawSourceTabs();
  syncSource();
  paintCodeControls();
  codeMessage(file.Editable ? "" : t("نمایش کد فقط‌خواندنی"));
  if (entryChanged && (first || state.mode !== "source")) await runCodePreview();
}

// A lightweight lexer highlights familiar tokens without interpreting source as markup.
function sourceParts(text, fileLanguage) {
  if (text.length > 200000) return [text + "\n"];
  const markup = ["HTML", "XML", "Vue", "Svelte"].includes(fileLanguage);
  const rules = markup
    ? /<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z][\w:.-]*|\/?>|"(?:[^"]*)"|'(?:[^']*)'/g
    : /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60|\b(?:async|await|break|case|class|const|continue|def|else|export|false|for|from|func|function|if|import|interface|let|new|nil|null|package|return|struct|switch|true|try|type|var|while)\b|\b\d+(?:\.\d+)?\b/g;
  // Even offsets are plain text, odd offsets are styled tokens. Re-scan the
  // text to handle multi-line strings and comments across the edited region.
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(rules)) {
    parts.push(text.slice(end, match.index), match[0]);
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end) + "\n");
  return parts;
}

function highlightSource(text, language) {
  const old = codeSession.parts;
  const next = sourceParts(text, language);
  let first = 0,
    tail = 0;
  const shared = Math.min(old.length, next.length);
  while (first < shared && old[first] === next[first]) first++;
  while (first + tail < shared && old.at(-1 - tail) === next.at(-1 - tail)) tail++;
  if (first === old.length && first === next.length) return;
  const result = document.createDocumentFragment();
  for (let i = first; i < next.length - tail; i++) {
    const token = next[i];
    if (i % 2 === 0) {
      result.append(document.createTextNode(token));
      continue;
    }
    const span = document.createElement("span");
    span.textContent = token;
    span.className = /^(?:<!--|\/\/|\/\*)/.test(token)
      ? "code-comment"
      : /^['"\x60]/.test(token)
        ? "code-string"
        : /^\d/.test(token)
          ? "code-number"
          : "code-keyword";
    result.append(span);
  }
  if (!first && !tail) sourceTokens.replaceChildren(result);
  else {
    let node = sourceTokens.childNodes[first] ?? null;
    for (let i = first; i < old.length - tail; i++) {
      const following = node.nextSibling;
      node.remove();
      node = following;
    }
    sourceTokens.insertBefore(result, node);
  }
  codeSession.parts = next;
}

function syncCodeScroll() {
  sourceTokens.scrollTop = sourceLines.scrollTop = sourceEditor.scrollTop;
  sourceTokens.scrollLeft = sourceEditor.scrollLeft;
}

function syncSource() {
  cancelAnimationFrame(codeSession.paint);
  codeSession.paint = null;
  const value = sourceEditor.value;
  const file = codeSession.files.get(codeSession.active);
  highlightSource(value, file?.Language);
  let count = 1;
  for (let i = value.indexOf("\n"); i !== -1; i = value.indexOf("\n", i + 1)) count++;
  if (count !== codeSession.lineCount) {
    codeSession.lineCount = count;
    sourceLines.textContent = Array.from({ length: count }, (_, i) => number(i + 1)).join("\n");
  }
  syncCodeScroll();
}
sourceEditor.onscroll = syncCodeScroll;
sourceEditor.oninput = () => {
  const path = codeSession.active;
  const value = sourceEditor.value;
  if (value === codeSession.files.get(path).Text) codeSession.drafts.delete(path);
  else codeSession.drafts.set(path, value);
  const tab = sourceTabs.querySelector("[aria-pressed=true]");
  if (tab) tab.dataset.dirty = codeSession.drafts.has(path);
  codeSession.paint ??= requestAnimationFrame(syncSource);
  paintCodeControls();
};

for (const control of document.querySelectorAll("[data-code-mode]")) {
  control.onclick = () => {
    const mode = control.dataset.codeMode;
    setCodeMode(mode);
    if (
      mode !== "source" &&
      codeSession.preview?.entry !== codeSession.entry &&
      !codeSession.running
    )
      runCodePreview();
  };
}
$("#runPreview").onclick = runCodePreview;
$("#resetDrafts").onclick = async () => {
  const state = codeSession;
  state.drafts.clear();
  await openSource(state.downloadPath);
  if (codeSession === state && state.entry) await runCodePreview();
};
$("#newPreviewTab").onclick = openPreviewTab;
$("#codeDownload").onclick = () => download(catalog.byPath.get(codeSession.downloadPath));
$("#previewSize").onchange = (event) => {
  $("#previewStage").dataset.size = event.target.value;
};
$("#previewSplit").oninput = (event) => {
  codeDialog.style.setProperty("--code-width", event.target.value + "%");
};
$("#codeFont").oninput = (event) => {
  codeDialog.style.setProperty("--code-font", event.target.value + "px");
  syncCodeScroll();
};
$("#codeFullscreen").onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
};
$("#copySource").onclick = async () => {
  try {
    await navigator.clipboard.writeText(sourceEditor.value);
    codeMessage(t("کد کپی شد."));
  } catch {
    codeMessage(t("کپی کد انجام نشد."));
  }
};
function findCode() {
  const word = $("#sourceSearch").value;
  if (!word) return;
  const match = sourceEditor.value.indexOf(word, sourceEditor.selectionEnd);
  const index = match >= 0 ? match : sourceEditor.value.indexOf(word);
  if (index < 0) {
    codeMessage(t("نتیجه‌ای پیدا نشد."));
    return;
  }
  codeMessage("");
  sourceEditor.focus();
  sourceEditor.setSelectionRange(index, index + word.length);
  const line = sourceEditor.value.slice(0, index).split("\n").length - 1;
  sourceEditor.scrollTop = line * Number.parseFloat(getComputedStyle(sourceEditor).lineHeight);
  syncCodeScroll();
}
$("#findSource").onclick = findCode;
$("#sourceSearch").onkeydown = (event) => {
  if (event.key === "Enter") findCode();
};
codeDialog.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key.toLowerCase() === "f" && codeSession.mode !== "preview") {
    event.preventDefault();
    event.stopPropagation();
    $("#sourceSearch").focus();
  }
  if (event.key === "Enter" && !$("#runPreview").disabled) {
    event.preventDefault();
    runCodePreview();
  }
});
function closeCodeSession() {
  const state = codeSession;
  if (!state) return;
  codeSession = null;
  state.requests.abort();
  cancelAnimationFrame(state.paint);
  previewFrame.onload = null;
  window.removeEventListener("message", previewFrame.navigationHandler);
  previewFrame.navigationHandler = null;
  for (const tab of state.popups) if (!tab.closed) tab.close();
  // Discard the nested browsing context, including links inside the preview.
  previewFrame.remove();
  previewFrame.removeAttribute("src");
  previewFrame.hidden = true;
  $("#previewStage").append(previewFrame);
  sourceEditor.disabled = true;
  sourceEditor.value = "";
  sourceTokens.replaceChildren();
  sourceTree.replaceChildren();
  sourceLines.replaceChildren();
  $("#missingAssets ul").replaceChildren();
  sourceTabs.replaceChildren();
}
$("#closeCode").onclick = () => {
  closeCodeSession();
  codeDialog.close();
};
codeDialog.addEventListener("cancel", closeCodeSession);
codeDialog.addEventListener("close", () => {
  if (!codeDialog.open) closeCodeSession();
});
window.addEventListener("pagehide", closeCodeSession);
