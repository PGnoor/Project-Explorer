"use strict";

const documentControls = $("#documentPageControls");
const documentPageMenu = $("#documentPageMenu");

async function showDocument(state) {
  if (!state.file.Document) throw Error(t("این سند یا آرشیو قابل نمایش نیست."));
  const response = await fetch(state.file.Document, {
    signal: state.requests.signal,
  });
  if (response.status === 413) throw Error(t("فایل از سقف پیش‌نمایش بزرگ‌تر است."));
  if (!response.ok) throw Error(t("این سند یا آرشیو قابل نمایش نیست."));
  const data = await response.json();
  if (viewing !== state) return;
  state.document = data;
  state.documentIndex = 0;
  if (!data.Pages?.length && !data.Entries?.length) {
    mediaNotice(t("محتوای قابل نمایش پیدا نشد."));
  } else {
    documentPageMenu.replaceChildren(
      ...(data.Pages || []).map((section, index) => {
        const label = section.Title || t("بخش") + " " + number(index + 1);
        return new Option(label, index);
      }),
    );
    documentControls.hidden = documentPageMenu.options.length < 2;
    paintDocument(state);
  }
  if (data.Limited) mediaStatus(t("بخش ابتدایی فایل نمایش داده شده است."));
}

function tableColumn(index) {
  let label = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  }
  return label;
}
function makeDocumentTable(labels, rows, numbered = false) {
  const wrapper = document.createElement("div");
  wrapper.className = "document-table-scroll";
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role", "region");
  wrapper.setAttribute("aria-label", t("جدول پیش‌نمایش"));
  const table = document.createElement("table");
  const heading = table.createTHead().insertRow();
  for (const label of labels) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    heading.append(cell);
  }
  const body = table.createTBody();
  for (const [index, values] of rows.entries()) {
    const row = body.insertRow();
    if (numbered) {
      const numberCell = document.createElement("th");
      numberCell.scope = "row";
      numberCell.textContent = number(index + 1);
      row.append(numberCell);
    }
    const columns = labels.length - Number(numbered);
    for (let i = 0; i < columns; i++) {
      const cell = row.insertCell();
      cell.dir = "auto";
      cell.textContent = values[i] ?? "";
    }
  }
  wrapper.append(table);
  return wrapper;
}

function renderDocumentBlock(content, block) {
  switch (block.Kind) {
    case "table": {
      const rows = block.Rows || [];
      if (!rows.length) return;
      const count = Math.max(0, ...rows.map((row) => row?.length || 0));
      const labels = ["#", ...Array.from({ length: count }, (_, i) => tableColumn(i))];
      content.append(
        makeDocumentTable(
          labels,
          rows.map((row) => row || []),
          true,
        ),
      );
      return;
    }
    case "markdown":
      content.append(markdownText(block.Text || ""));
      return;
    case "image": {
      if (!/^data:image\/(png|jpeg);base64,/.test(block.Text)) return;
      const image = new Image();
      image.src = block.Text;
      image.alt = t("تصویر خروجی ذخیره‌شده");
      content.append(image);
      return;
    }
    case "output":
    case "code": {
      const label = document.createElement("small");
      label.textContent = t(block.Kind === "code" ? "کد سلول" : "خروجی ذخیره‌شده");
      const source = document.createElement("pre");
      source.dir = block.Kind === "code" ? "ltr" : "auto";
      source.textContent = block.Text || "";
      content.append(label, source);
      return;
    }
    default: {
      if (!block.Text) return;
      const element = document.createElement(block.Kind === "heading" ? "h3" : "p");
      element.dir = "auto";
      element.textContent = block.Text;
      content.append(element);
    }
  }
}
function paintDocument(state) {
  const data = state.document;
  const content = document.createElement("div");
  content.className = "document-content";
  if (data.Entries?.length) {
    const entries = [...data.Entries].sort((a, b) =>
      a.Name.localeCompare(b.Name, locale(), { numeric: true }),
    );
    content.append(
      makeDocumentTable(
        [t("مسیر"), t("نوع"), t("اندازه")],
        entries.map((entry) => [
          entry.Name,
          t(entry.Folder ? "پوشه" : "فایل"),
          entry.Folder ? "—" : number(entry.Size) + " " + t("بایت"),
        ]),
      ),
    );
  } else {
    const section = data.Pages[state.documentIndex];
    documentPageMenu.value = state.documentIndex;
    $("#documentBack").disabled = state.documentIndex === 0;
    $("#documentNext").disabled = state.documentIndex === data.Pages.length - 1;
    if (section.Title && data.Pages.length === 1) {
      const heading = document.createElement("h3");
      heading.dir = "auto";
      heading.textContent = section.Title;
      content.append(heading);
    }
    for (const block of section.Blocks || []) renderDocumentBlock(content, block);
  }
  if (!content.childElementCount) {
    mediaNotice(t("محتوای قابل نمایش پیدا نشد."));
    return;
  }
  mediaStage.replaceChildren(content);
  mediaStage.scrollTop = mediaStage.scrollLeft = 0;
}
function goDocument(index) {
  if (!viewing?.document?.Pages?.[index]) return;
  viewing.documentIndex = index;
  paintDocument(viewing);
}
documentPageMenu.onchange = (event) => goDocument(Number(event.target.value));
$("#documentBack").onclick = () => goDocument(viewing.documentIndex - 1);
$("#documentNext").onclick = () => goDocument(viewing.documentIndex + 1);
