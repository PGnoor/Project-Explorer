"use strict";

let prefs = { Groups: [], Colors: {} },
  activeGroup = "";
const groupMenu = $("#collections"),
  groupButton = $("#collectionButton");
function loadPrefs() {
  const data = loadLocal("groups", { Groups: [], Colors: {} });
  if (
    Array.isArray(data.Groups) &&
    data.Groups.every((g) => g && typeof g.Name === "string" && Array.isArray(g.Paths)) &&
    data.Colors &&
    typeof data.Colors === "object"
  )
    prefs = data;
}
async function savePrefs(next, group = activeGroup) {
  const initialGroup = activeGroup,
    initialPath = current();
  groupButton.disabled = true;
  try {
    saveLocal("groups", next);
    const result = next;
    // Renaming or deleting a collection must also update remembered destinations.
    for (const entry of visits) {
      if (entry.group && !result.Groups.some((g) => g.Name === entry.group))
        entry.group = entry.group === initialGroup ? group : "";
    }
    prefs = result;
    if (initialGroup && activeGroup === initialGroup && current() === initialPath)
      await openPath(current(), { group });
    else render();
  } finally {
    groupButton.disabled = false;
  }
}
const folderColor = (f) =>
  Object.hasOwn(prefs.Colors, full(f)) ? prefs.Colors[full(f)] : f.Style.Color;
async function changeColor(f) {
  const choice = await ask(t("رنگ پوشه"), t("ذخیره"), { colors: true, value: folderColor(f) });
  if (choice === null) return;
  const next = structuredClone(prefs);
  Object.defineProperty(next.Colors, full(f), {
    value: choice,
    enumerable: true,
    configurable: true,
  });
  await savePrefs(next);
}
async function groupName(value = "") {
  const name = await ask(
    value ? t("تغییر نام") : t("دسته‌بندی جدید"),
    value ? t("ذخیره") : t("ایجاد"),
    {
      value,
    },
  );
  if (name === null) return null;
  const trimmed = name.trim();
  if (!trimmed || [...trimmed].length > 100)
    throw Error(t("نام دسته باید بین ۱ تا ۱۰۰ نویسه باشد."));
  if (prefs.Groups.some((g) => g.Name !== value && normalize(g.Name) === normalize(trimmed)))
    throw Error(t("این نام وجود دارد."));
  return trimmed;
}
async function newGroup(paths = []) {
  const name = await groupName();
  if (!name) return;
  const next = structuredClone(prefs);
  next.Groups.push({ Name: name, Color: "", Paths: paths });
  await savePrefs(next);
}
function dot(color) {
  const el = document.createElement("i");
  el.className = "swatch";
  el.dataset.color = color;
  return el;
}
function drawGroups() {
  const active = prefs.Groups.find((g) => g.Name === activeGroup);
  const caption = $("#groupCaption");
  caption.textContent = active?.Name || t("همهٔ موارد");
  groupButton.title = caption.textContent;
  groupButton.setAttribute("aria-label", caption.textContent);
  groupButton.setAttribute("aria-pressed", !!active);
  groupMenu.replaceChildren();
  const choose = (name) => {
    groupMenu.hidePopover();
    openPath(current(), { group: name });
  };
  const all = button(t("همهٔ موارد"), () => choose(""), "grid");
  all.setAttribute("aria-pressed", !active);
  groupMenu.append(all);
  for (const [i, g] of prefs.Groups.entries()) {
    const row = document.createElement("div");
    const option = button(g.Name, () => choose(g.Name));
    option.prepend(dot(g.Color));
    option.setAttribute("aria-pressed", activeGroup === g.Name);
    const more = button(
      "",
      () => {
        groupMenu.hidePopover();
        editGroup(i);
      },
      "more",
    );
    more.title = t("ویرایش ") + g.Name;
    more.setAttribute("aria-label", more.title);
    row.append(option, more);
    groupMenu.append(row);
  }
  groupMenu.append(
    button(
      t("دسته‌بندی جدید"),
      () => {
        groupMenu.hidePopover();
        run(() => newGroup());
      },
      "plus",
    ),
  );
}
function editGroup(i) {
  const g = prefs.Groups[i],
    box = $("#groupEdit");
  box.querySelector("h2").textContent = g.Name;
  function option(id, fn) {
    $(id).onclick = () => {
      box.close();
      run(async () => {
        const next = structuredClone(prefs);
        await fn(next, next.Groups[i]);
      });
    };
  }
  option("#groupRename", async (next, group) => {
    const name = await groupName(g.Name);
    if (!name) return;
    group.Name = name;
    await savePrefs(next, activeGroup === g.Name ? name : activeGroup);
  });
  option("#groupColor", async (next, group) => {
    const color = await ask(t("رنگ دسته‌بندی"), t("ذخیره"), { colors: true, value: g.Color });
    if (color === null) return;
    group.Color = color;
    await savePrefs(next);
  });
  option("#groupRemove", async (next) => {
    if (
      (await ask(t("حذف دسته‌بندی"), t("حذف دسته‌بندی"), {
        confirm: true,
        text: g.Name + t("\nفایل‌ها و پوشه‌ها در جای خود باقی می‌مانند."),
      })) === null
    )
      return;
    next.Groups.splice(i, 1);
    await savePrefs(next, activeGroup === g.Name ? "" : activeGroup);
  });
  box.showModal();
}
function membership(entries) {
  const paths = entries.map(full),
    box = $("#membership"),
    list = $("#groupChoices"),
    save = $("#groupSave"),
    changed = new Set();
  save.disabled = true;
  list.replaceChildren();
  for (const group of prefs.Groups) {
    const label = document.createElement("label"),
      name = document.createElement("bdi"),
      input = document.createElement("input");
    input.type = "checkbox";
    const n = paths.filter((p) => group.Paths.includes(p)).length;
    input.checked = n === paths.length;
    input.indeterminate = n > 0 && n < paths.length;
    input.onchange = () => {
      if (n === (input.checked ? paths.length : 0)) changed.delete(input);
      else changed.add(input);
      save.disabled = changed.size === 0;
    };
    name.textContent = group.Name;
    label.append(input, dot(group.Color), name);
    list.append(label);
  }
  save.hidden = !prefs.Groups.length;
  $("#groupCreate").onclick = () => {
    box.close();
    run(() => newGroup(paths));
  };
  save.onclick = () => {
    const next = structuredClone(prefs);
    list.querySelectorAll("input").forEach((input, i) => {
      if (input.indeterminate) return;
      const group = next.Groups[i];
      const members = new Set(group.Paths);
      for (const p of paths) input.checked ? members.add(p) : members.delete(p);
      group.Paths = [...members];
    });
    box.close();
    run(() => savePrefs(next));
  };
  box.showModal();
}
document
  .querySelectorAll("[data-dismiss]")
  .forEach((b) => (b.onclick = () => b.closest("dialog").close()));
