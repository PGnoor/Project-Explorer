"use strict";

const mediaDialog = $("#mediaDialog");
const mediaStage = $("#mediaStage");
const mediaURL = (file) => file.URL;
let viewing;
let pdfLibrary;

function mediaStatus(message) {
  $("#mediaStatus").textContent = message;
}
function mediaNotice(message) {
  const box = document.createElement("div");
  box.className = "media-empty";
  box.append(icon("file"));
  const text = document.createElement("p");
  text.textContent = message;
  box.append(text);
  mediaStage.replaceChildren(box);
  mediaStatus("");
}

function describeFile(file) {
  const labels = {
    pdf: "PDF",
    image: t("عکس"),
    audio: t("صدا"),
    video: t("ویدئو"),
    text: t("متن"),
  };
  const kind = fileKind(file.Name);
  const bytes = file.Size;
  const [size, unit] =
    bytes >= 1048576
      ? [bytes / 1048576, t("مگابایت")]
      : bytes >= 1024
        ? [bytes / 1024, t("کیلوبایت")]
        : [bytes, t("بایت")];
  const amount = new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(size);
  return [labels[kind] || suffix(file.Name).toUpperCase(), amount + " " + unit]
    .filter(Boolean)
    .join(" · ");
}

function clearMedia() {
  const state = viewing;
  if (!state) return;
  viewing = null;
  state.requests.abort();
  if (state.svgURL) URL.revokeObjectURL(state.svgURL);
  state.render?.cancel();
  state.pdfTask?.destroy().catch(() => {});
  if (state.player) {
    state.player.pause();
    state.player.removeAttribute("src");
    state.player.load();
  }
  mediaStage.replaceChildren();
}

async function showMedia(
  file,
  gallery = fileKind(file.Name) === "image"
    ? matchingEntries.filter((entry) => !entry.Folder && fileKind(entry.Name) === "image")
    : [],
) {
  clearMedia();
  const kind = fileKind(file.Name);
  const state = {
    file,
    kind,
    gallery,
    requests: new AbortController(),
    zoom: 1,
    angle: 0,
    page: 1,
    generation: 0,
  };
  viewing = state;
  mediaDialog.dataset.kind = kind;
  $("#mediaTitle").textContent = file.Name;
  $("#mediaMeta").textContent = describeFile(file);
  $("#mediaSource").hidden = !isCode(file.Name);
  $("#mediaPdfControls").hidden = true;
  $("#documentPageControls").hidden = true;
  $("#mediaImageControls").hidden = true;
  $("#mediaZoomControls").hidden = true;
  mediaStage.scrollTop = mediaStage.scrollLeft = 0;
  mediaNotice(
    kind ? t("در حال آماده‌سازی پیش‌نمایش…") : t("پیش‌نمایش برای این نوع فایل در دسترس نیست."),
  );
  if (!mediaDialog.open) mediaDialog.showModal();

  try {
    const url = mediaURL(file);
    if (kind === "image") await showPicture(state, url);
    if (kind === "audio" || kind === "video") showPlayer(state, url);
    if (kind === "text") await showText(state, url);
    if (kind === "pdf") await showPDF(state, url);
    if (kind === "document") await showDocument(state);
  } catch (error) {
    if (viewing !== state) return;
    mediaNotice(error.message || t("پیش‌نمایش فایل باز نشد."));
  }
}

async function showPicture(state, url) {
  const layout = document.createElement("div");
  layout.className = "photo-layout";
  const picture = new Image();
  if (suffix(state.file.Name) === "svg") {
    const blob = await fetchBytes(state.file, state.requests.signal);
    if (viewing !== state) return;
    url = state.svgURL = URL.createObjectURL(new Blob([blob], { type: "image/svg+xml" }));
  }
  picture.alt = state.file.Name;
  picture.onload = () => {
    if (viewing !== state) return;
    state.picture = picture;
    layout.append(picture);
    mediaStage.replaceChildren(layout);
    const index = state.gallery.findIndex((entry) => full(entry) === full(state.file));
    $("#mediaImageControls").hidden = index < 0 || state.gallery.length < 2;
    $("#pictureBack").disabled = index <= 0;
    $("#pictureNext").disabled = index < 0 || index >= state.gallery.length - 1;
    $("#pictureCount").textContent = number(index + 1) + " / " + number(state.gallery.length);
    $("#mediaZoomControls").hidden = false;
    $("#pictureRotate").hidden = false;
    sizePicture(state);
  };
  picture.onerror = () => {
    if (viewing === state)
      mediaNotice(t("عکس باز نشد. ممکن است فرمت فایل ناسازگار یا فایل خراب باشد."));
  };
  picture.src = url;
}
function sizePicture(state) {
  const image = state.picture;
  if (!image) return;
  const rotated = state.angle % 180 !== 0;
  const w = rotated ? image.naturalHeight : image.naturalWidth;
  const h = rotated ? image.naturalWidth : image.naturalHeight;
  const scale = Math.min(1, (mediaStage.clientWidth - 36) / w, (mediaStage.clientHeight - 36) / h);
  const zoom = Math.max(0.01, scale) * state.zoom;
  image.width = Math.round(image.naturalWidth * zoom);
  image.height = Math.round(image.naturalHeight * zoom);
  image.dataset.angle = state.angle;
  image.style.transform = "translate(-50%, -50%) rotate(" + state.angle + "deg)";
  image.parentElement.style.width = w * zoom + "px";
  image.parentElement.style.height = h * zoom + "px";
  updateZoom(state);
}
function movePicture(direction) {
  const { gallery, file } = viewing;
  const index = gallery.findIndex((item) => full(item) === full(file));
  const next = gallery[index + direction];
  if (next) showMedia(next, gallery);
}

function showPlayer(state, url) {
  const video = state.kind === "video";
  const player = document.createElement(state.kind);
  state.player = player;
  player.controls = true;
  player.preload = "metadata";
  player.setAttribute("aria-label", state.file.Name);
  if (video) player.playsInline = true;
  player.onerror = () => {
    if (viewing !== state) return;
    mediaNotice(t("این فایل پخش نشد. ممکن است کدک پشتیبانی نشود یا فایل خراب باشد."));
  };
  player.onloadedmetadata = () => {
    if (viewing !== state) return;
    mediaStatus("");
    mediaStage.replaceChildren(player);
  };
  player.src = url;
}

function styledMarkdown(block, value) {
  // Plain text plus basic formatting. HTML, links and images are inert text.
  for (const token of value.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g)) {
    if (!token) continue;
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      block.append(strong);
    } else if (token.startsWith("\x60") && token.endsWith("\x60") && token.length > 2) {
      const inline = document.createElement("code");
      inline.textContent = token.slice(1, -1);
      block.append(inline);
    } else {
      block.append(token);
    }
  }
}

function markdownText(text) {
  const article = document.createElement("article");
  article.className = "media-markdown";
  let code = null;
  let list = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\x60{3}/.test(line)) {
      list = null;
      if (code) code = null;
      else {
        code = document.createElement("pre");
        code.dir = "ltr";
        article.append(code);
      }
      continue;
    }
    if (code) {
      code.append(line + "\n");
      continue;
    }
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    if (bullet) {
      if (!list) {
        list = document.createElement("ul");
        article.append(list);
      }
      const item = document.createElement("li");
      item.dir = "auto";
      styledMarkdown(item, bullet[1]);
      list.append(item);
      continue;
    }
    list = null;
    if (!line.trim()) continue;
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    const block = document.createElement(heading ? "h" + heading[1].length : "p");
    block.dir = "auto";
    styledMarkdown(block, heading ? heading[2] : line);
    article.append(block);
  }
  return article;
}

async function showText(state, url) {
  const text = await readText(state.file, state.requests.signal);
  if (viewing !== state) return;
  const ext = suffix(state.file.Name);
  if (ext === "md" || ext === "markdown") {
    mediaStage.replaceChildren(markdownText(text));
    return;
  }
  const documentText = document.createElement("pre");
  documentText.className = "media-text";
  documentText.dir = ext === "json" ? "ltr" : "auto";
  documentText.textContent = text;
  if (ext === "json") {
    try {
      documentText.textContent = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      mediaStatus(t("JSON نامعتبر است. متن اصلی نمایش داده می‌شود."));
    }
  }
  mediaStage.replaceChildren(documentText);
}

async function showPDF(state, url) {
  let library;
  try {
    pdfLibrary ??= import("./pdfjs/pdf.min.mjs");
    library = await pdfLibrary;
    if (viewing !== state) return;
    const localAsset = (path) => new URL("pdfjs/" + path, location.href).href;
    library.GlobalWorkerOptions.workerSrc = localAsset("pdf.worker.min.mjs");
    state.pdfTask = library.getDocument({
      url: new URL(url, location.href).href,
      cMapUrl: localAsset("cmaps/"),
      cMapPacked: true,
      standardFontDataUrl: localAsset("standard_fonts/"),
      wasmUrl: localAsset("wasm/"),
      iccUrl: localAsset("iccs/"),
      isEvalSupported: false,
      enableXfa: false,
      maxImageSize: 16000000,
    });
    state.pdf = await state.pdfTask.promise;
  } catch {
    throw Error(t("PDF باز نشد. ممکن است رمزدار، ناسازگار یا خراب باشد."));
  }
  if (viewing !== state) return;
  state.pdfLibrary = library;
  $("#mediaPdfControls").hidden = false;
  $("#mediaZoomControls").hidden = false;
  $("#pictureRotate").hidden = true;
  $("#pdfPage").max = state.pdf.numPages;
  $("#pdfTotal").textContent = "/ " + number(state.pdf.numPages);
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  state.canvas = canvas;
  mediaStage.replaceChildren(canvas);
  await renderPDF(state);
}
async function renderPDF(state) {
  const generation = ++state.generation;
  state.render?.cancel();
  if (state.render) await state.render.promise.catch(() => {});
  if (viewing !== state || generation !== state.generation) return;
  $("#pdfPage").value = state.page;
  $("#pdfBack").disabled = state.page <= 1;
  $("#pdfNext").disabled = state.page >= state.pdf.numPages;
  updateZoom(state);
  mediaStatus(t("در حال نمایش صفحه…"));
  try {
    const page = await state.pdf.getPage(state.page);
    if (viewing !== state || generation !== state.generation) return;
    const original = page.getViewport({ scale: 1 });
    const fit = Math.min(1.5, (mediaStage.clientWidth - 36) / original.width);
    const viewport = page.getViewport({ scale: Math.max(0.01, fit) * state.zoom });
    const ratio = Math.min(
      devicePixelRatio || 1,
      2,
      Math.sqrt(10000000 / (viewport.width * viewport.height)),
    );
    const canvas = state.canvas;
    canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
    canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
    canvas.style.width = viewport.width + "px";
    canvas.style.height = viewport.height + "px";
    canvas.setAttribute("aria-label", t("صفحه") + " " + number(state.page));
    state.render = page.render({
      canvas,
      viewport,
      transform: [ratio, 0, 0, ratio, 0, 0],
      annotationMode: state.pdfLibrary.AnnotationMode.DISABLE,
    });
    await state.render.promise;
    if (viewing === state && generation === state.generation) mediaStatus("");
  } catch {
    if (viewing === state && generation === state.generation) {
      mediaStatus(t("نمایش این صفحه ممکن نیست."));
    }
  }
}
function goPDF(page) {
  const state = viewing;
  if (!state?.pdf) return;
  const number = Number.parseInt(page, 10);
  if (Number.isNaN(number)) {
    $("#pdfPage").value = state.page;
    return;
  }
  state.page = Math.max(1, Math.min(state.pdf.numPages, number));
  renderPDF(state);
}
function updateZoom(state) {
  $("#mediaZoom").textContent = new Intl.NumberFormat(locale(), { style: "percent" }).format(
    state.zoom,
  );
  $("#zoomMediaIn").disabled = state.zoom >= 3;
  $("#zoomMediaOut").disabled = state.zoom <= 0.5;
}
function changeZoom(delta) {
  const state = viewing;
  const next = state.zoom + delta;
  state.zoom = delta === 0 ? 1 : Math.max(0.5, Math.min(3, next));
  if (state.picture) sizePicture(state);
  if (state.pdf) renderPDF(state);
}

$("#pictureBack").onclick = () => movePicture(-1);
$("#pictureNext").onclick = () => movePicture(1);
$("#pictureRotate").onclick = () => {
  viewing.angle = (viewing.angle + 90) % 360;
  sizePicture(viewing);
};
$("#pdfBack").onclick = () => goPDF(viewing.page - 1);
$("#pdfNext").onclick = () => goPDF(viewing.page + 1);
$("#pdfPage").onchange = (event) => goPDF(event.target.value);
$("#pdfPage").onkeydown = (event) => {
  if (event.key === "Enter") goPDF(event.target.value);
};
$("#zoomMediaIn").onclick = () => changeZoom(0.25);
$("#zoomMediaOut").onclick = () => changeZoom(-0.25);
$("#resetMediaZoom").onclick = () => changeZoom(0);
$("#mediaDownload").onclick = () => download(viewing.file);
$("#mediaSource").onclick = () => {
  const file = viewing.file;
  clearMedia();
  mediaDialog.close();
  openCode(full(file));
};
$("#mediaClose").onclick = () => {
  clearMedia();
  mediaDialog.close();
};
$("#mediaFullscreen").onclick = () => {
  const action = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  action.catch(() => {});
};
mediaDialog.addEventListener("cancel", clearMedia);
mediaDialog.addEventListener("close", () => {
  if (!mediaDialog.open) clearMedia();
});
mediaDialog.addEventListener("keydown", (event) => {
  if (event.target.matches("input") || viewing?.player) return;
  const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
  if (direction === 0) return;
  if (viewing?.pdf) {
    event.preventDefault();
    goPDF(viewing.page + direction);
  } else if (viewing?.picture) {
    event.preventDefault();
    movePicture(direction);
  }
});
let mediaResize;
window.addEventListener("resize", () => {
  clearTimeout(mediaResize);
  mediaResize = setTimeout(() => {
    if (viewing?.picture) sizePicture(viewing);
    if (viewing?.pdf) renderPDF(viewing);
  }, 130);
});
