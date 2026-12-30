"use strict";

// Every URL is an opaque path emitted by the builder, relative to this Pages site.
let catalog;
async function loadCatalog(signal) {
  const response = await fetch("./workspace.json", { signal, cache: "no-cache" });
  if (!response.ok) throw Error("No catalog");
  const files = await response.json();
  const byPath = new Map(),
    folders = new Map([["", []]]);
  const validURL = (url) => /^files\/[a-f0-9]{64}\.[a-z0-9]+$/.test(url);
  for (const entry of files) {
    const parent = folders.get(parentOf(entry.Path));
    if (
      !parent ||
      byPath.has(entry.Path) ||
      (!(entry.Folder === true && entry.URL === "") && !validURL(entry.URL)) ||
      (entry.Document && !validURL(entry.Document))
    )
      throw Error("Invalid catalog");
    if (entry.Folder) {
      entry.Style = { Color: "" };
      folders.set(entry.Path, []);
    }
    parent.push(entry);
    byPath.set(entry.Path, entry);
  }
  return { folders, byPath };
}

const localKey = (name) => "ProjectExplorer:" + new URL(".", location.href).pathname + ":" + name;
const fallback = new Map();
function loadLocal(name, defaults) {
  try {
    return fallback.get(name) ?? JSON.parse(localStorage.getItem(localKey(name))) ?? defaults;
  } catch {
    return fallback.get(name) ?? defaults;
  }
}
function saveLocal(name, value) {
  try {
    localStorage.setItem(localKey(name), JSON.stringify(value));
    fallback.delete(name);
  } catch {
    fallback.set(name, value);
    toast(t("تنظیمات فقط در این تب می‌مانند."));
  }
}

async function fetchBytes(file, signal) {
  const response = await fetch(file.URL, { signal });
  if (!response.ok) throw Error(t("فایل باز نشد. مسیر و دسترسی فایل را بررسی کنید."));
  return response.arrayBuffer();
}
async function readText(file, signal) {
  if (file.Size > 1048576) throw Error(t("فایل متنی بزرگ‌تر از سقف ۱ مگابایت است."));
  const bytes = new Uint8Array(await fetchBytes(file, signal));
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {}
  throw Error(t("کدگذاری این فایل متنی پشتیبانی نمی‌شود."));
}
async function readSource(path, signal) {
  const file = catalog.byPath.get(path);
  const ext = suffix(path);
  const languages = {
    js: "JavaScript",
    cjs: "JavaScript",
    mjs: "JavaScript",
    ts: "TypeScript",
    py: "Python",
    rs: "Rust",
    go: "Go",
    htm: "HTML",
    cpp: "C++",
    cs: "C#",
    md: "Markdown",
    vue: "Vue",
    svelte: "Svelte",
  };
  return {
    Text: await readText(file, signal),
    Language: languages[ext] || ext.toUpperCase(),
    Editable: ["html", "htm", "js", "mjs", "css"].includes(ext),
  };
}
