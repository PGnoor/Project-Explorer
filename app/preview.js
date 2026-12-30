"use strict";

// Resolve names against the entry folder's virtual root, never the hosting URL.
function resolveAsset(raw, base, root) {
  if (!raw || /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(raw.trim())) return null;
  let name;
  try {
    name = decodeURIComponent(raw.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  const prefix = root ? root + "/" : "";
  const parts = name.startsWith("/") ? [] : base.slice(prefix.length).split("/").slice(0, -1);
  for (const part of name.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  let file = catalog.byPath.get(prefix + parts.join("/"));
  if (file?.Folder) file = catalog.byPath.get(file.Path + "/index.html");
  return file && !file.Folder ? file : null;
}

const assetTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  webm: "video/webm",
  mp4: "video/mp4",
};
function inlineAsset(type, bytes) {
  const array = new Uint8Array(bytes);
  let raw = "";
  for (let i = 0; i < array.length; i += 16384)
    raw += String.fromCharCode(...array.subarray(i, i + 16384));
  return "data:" + type + ";base64," + btoa(raw);
}
const inlineText = (type, text) => inlineAsset(type, new TextEncoder().encode(text));
async function rewrite(value, pattern, convert) {
  let out = "",
    start = 0;
  for (const match of value.matchAll(pattern)) {
    out += value.slice(start, match.index) + (await convert(match));
    start = match.index + match[0].length;
  }
  return out + value.slice(start);
}

async function makePreview(state, entry) {
  const {
    root,
    requests: { signal },
  } = state;
  const drafts = new Map(state.drafts);
  const missing = new Set(),
    links = new Set(),
    cache = new Map();
  const imports = Object.create(null);
  let remaining = 32 * 1024 * 1024;
  function local(raw, base) {
    const file = resolveAsset(raw, base, root);
    if (!file && raw && !raw.startsWith("#")) missing.add(raw);
    return file;
  }
  function reserve(bytes) {
    remaining -= bytes;
    if (remaining < 0) throw Error(t("فایل از سقف پیش‌نمایش بزرگ‌تر است."));
  }
  async function text(file) {
    const value = drafts.get(file.Path) ?? (await readText(file, signal));
    reserve(value.length);
    return value;
  }
  async function media(raw, base) {
    if (/^(?:data:|#)/i.test(raw)) return raw;
    const file = local(raw, base);
    const type = file && assetTypes[suffix(file.Name)];
    if (!type) return "";
    if (!cache.has(file.Path)) {
      reserve(file.Size);
      cache.set(file.Path, inlineAsset(type, await fetchBytes(file, signal)));
    }
    const result = cache.get(file.Path);
    reserve(result.length);
    return result;
  }
  async function css(value, base, parents = []) {
    // Imported stylesheets resolve relative to their own folder.
    return rewrite(
      value,
      /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?|url\(\s*(['"]?)(.*?)\2\s*\)/gi,
      async ([, sheet, , src]) => {
        if (!sheet) {
          const url = await media(src, base);
          return 'url("' + url.replaceAll('"', "%22") + '")';
        }
        const file = local(sheet, base);
        if (
          !file ||
          suffix(file.Name) !== "css" ||
          parents.includes(file.Path) ||
          parents.length >= 12
        )
          return '@import "data:text/css,"';
        const source = await css(await text(file), file.Path, [...parents, file.Path]);
        return '@import "' + inlineText("text/css", source) + '"';
      },
    );
  }
  // An import map keeps circular ES module dependencies possible even though
  // each script has a data URL with no relative base of its own.
  async function moduleSource(source, path) {
    return rewrite(
      source,
      /(\b(?:from\s*|import\s*(?:\(\s*)?))(["'])(\.{0,2}\/[^"'\n]+)\2/g,
      async ([whole, start, quote, ref]) => {
        const file = local(ref, path);
        if (!file || !/\.m?js$/i.test(file.Name)) return whole;
        const key = "pe-module:" + encodeURIComponent(file.Path);
        if (!Object.hasOwn(imports, key)) {
          imports[key] = "";
          imports[key] = inlineText(
            "text/javascript",
            await moduleSource(await text(file), file.Path),
          );
        }
        return start + quote + key + quote;
      },
    );
  }
  const html = await text(catalog.byPath.get(entry));
  // An inert document has no browsing context. Scripts run only in frame.html.
  const doc = document.implementation.createHTMLDocument("");
  doc.documentElement.innerHTML = html;
  const attrs = html.match(/<html\b([^>]*)>/i);
  if (attrs) {
    const template = document.createElement("template");
    template.innerHTML = "<div " + attrs[1] + "></div>";
    for (const attr of template.content.firstElementChild?.attributes || [])
      doc.documentElement.setAttribute(attr.name, attr.value);
  }
  for (const el of doc.querySelectorAll(
    "base,meta[http-equiv],iframe,frame,embed,object,link:not([rel~=stylesheet]),script[type=importmap]",
  ))
    el.remove();
  for (const el of doc.querySelectorAll("[srcset]")) el.removeAttribute("srcset");
  for (const el of doc.querySelectorAll("link[rel~=stylesheet]")) {
    const file = local(el.getAttribute("href"), entry);
    if (!file || suffix(file.Name) !== "css") {
      el.remove();
      continue;
    }
    el.removeAttribute("integrity");
    el.setAttribute(
      "href",
      inlineText("text/css", await css(await text(file), file.Path, [file.Path])),
    );
  }
  for (const el of doc.querySelectorAll("style")) el.textContent = await css(el.textContent, entry);
  for (const el of doc.querySelectorAll("[style]"))
    el.setAttribute("style", await css(el.getAttribute("style"), entry));
  for (const el of doc.querySelectorAll("img,source,audio,video,image,input[type=image]")) {
    for (const key of ["src", "poster", "href", "xlink:href"]) {
      if (!el.hasAttribute(key)) continue;
      const value = await media(el.getAttribute(key), entry);
      if (value) el.setAttribute(key, value);
      else el.removeAttribute(key);
    }
  }
  for (const el of doc.querySelectorAll("script")) {
    let code = el.textContent,
      path = entry;
    if (el.hasAttribute("src")) {
      const file = local(el.getAttribute("src"), entry);
      if (!file || !/\.(?:mjs|js|cjs)$/i.test(file.Name)) {
        el.remove();
        continue;
      }
      path = file.Path;
      code = await text(file);
    }
    if (el.type === "module") code = await moduleSource(code, path);
    if (el.hasAttribute("src") || el.type === "module") {
      el.removeAttribute("integrity");
      el.setAttribute("src", inlineText("text/javascript", code));
      el.textContent = "";
    }
  }
  for (const anchor of doc.querySelectorAll("a[href],area[href]")) {
    const ref = anchor.getAttribute("href");
    if (ref.startsWith("#")) continue;
    anchor.removeAttribute("target");
    anchor.removeAttribute("ping");
    anchor.removeAttribute("href");
    const file = local(ref, entry);
    if (!file || !isHTML(file.Name)) continue;
    links.add(file.Path);
    anchor.setAttribute("href", "#");
    anchor.dataset.page = file.Path;
  }
  const bridge = doc.createElement("script");
  bridge.textContent =
    'document.addEventListener("click",event=>{const a=event.target.closest("[data-page]");if(a){event.preventDefault();parent.postMessage({page:a.dataset.page},"*")}});';
  doc.head.prepend(bridge);
  if (Object.keys(imports).length) {
    const map = doc.createElement("script");
    map.type = "importmap";
    map.textContent = JSON.stringify({ imports });
    doc.head.prepend(map);
  }
  const result = doc.documentElement.outerHTML;
  if (result.length > 48 * 1024 * 1024) throw Error(t("فایل از سقف پیش‌نمایش بزرگ‌تر است."));
  return { html: result, links, missing, entry };
}

function mountPreview(frame, preview) {
  const host = frame.ownerDocument.defaultView;
  const id = crypto.randomUUID();
  frame.onload = () => {
    frame.onload = null;
    frame.contentWindow.postMessage({ id, html: preview.html }, "*");
  };
  frame.src = new URL("./frame.html?" + id, location.href).href;
  const state = codeSession;
  const navigate = async (e) => {
    if (e.source !== frame.contentWindow || e.origin !== "null" || !preview.links.has(e.data?.page))
      return;
    try {
      const next = await makePreview(state, e.data.page);
      if (codeSession === state && frame.isConnected && frame.navigationHandler === navigate)
        mountPreview(frame, next);
    } catch (error) {
      if (codeSession === state) codeMessage(error.message);
    }
  };
  if (frame.navigationHandler) host.removeEventListener("message", frame.navigationHandler);
  frame.navigationHandler = navigate;
  host.addEventListener("message", navigate);
}

async function runCodePreview() {
  const state = codeSession;
  if (!state?.entry) return;
  const generation = ++state.run;
  state.running = true;
  paintCodeControls();
  codeMessage(t("در حال اجرای پیش‌نمایش…"));
  try {
    const preview = await makePreview(state, state.entry);
    if (codeSession !== state || state.run !== generation) return;
    state.preview = preview;
    mountPreview(previewFrame, preview);
    previewFrame.hidden = false;
    for (const popup of state.popups) {
      if (popup.closed) state.popups.delete(popup);
      else mountPreview(popup.document.querySelector("iframe"), preview);
    }
    const box = $("#missingAssets");
    box.hidden = !preview.missing.size;
    box.querySelector("summary").textContent =
      t("منابع پیدا نشدند") + " · " + number(preview.missing.size);
    box.querySelector("ul").replaceChildren(
      ...Array.from(preview.missing, (path) => {
        const li = document.createElement("li");
        li.textContent = path;
        return li;
      }),
    );
    codeMessage("");
  } catch (error) {
    if (codeSession === state && state.run === generation) codeMessage(error.message);
  } finally {
    if (codeSession === state && state.run === generation) {
      state.running = false;
      paintCodeControls();
    }
  }
}

function openPreviewTab() {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return;
  tab.opener = null;
  tab.document.title = $("#codePath").textContent;
  const frame = tab.document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.referrerPolicy = "no-referrer";
  frame.title = t("پیش‌نمایش");
  frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
  tab.document.body.append(frame);
  codeSession.popups.add(tab);
  mountPreview(frame, codeSession.preview);
}
