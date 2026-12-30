"use strict";

const promptBox = $("#prompt");
let toastTimer;

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4500);
}

function ask(title, submit, { text = "", value = "", confirm = false, colors = false } = {}) {
  const input = $("#value"),
    form = $("#prompt form"),
    choices = $("#prompt .choices");
  const submitButton = form.querySelector("[type=submit]");
  $("#prompt h2").textContent = title;
  $("#prompt p").textContent = text;
  submitButton.textContent = submit;
  promptBox.classList.toggle("danger", confirm);
  input.hidden = input.disabled = confirm || colors;
  input.value = value;
  input.placeholder = t("نام");
  form.oninput = () => {
    submitButton.disabled = !input.disabled && !input.value.trim();
  };
  form.oninput();
  choices.replaceChildren();
  if (colors)
    for (const [color, label] of [
      ["", t("پرتقالی")],
      ["blue", t("آبی")],
      ["green", t("سبز")],
      ["pink", t("صورتی")],
      ["purple", t("بنفش")],
    ]) {
      const item = button(label, () => {
        input.value = color;
        for (const b of choices.children) b.setAttribute("aria-pressed", b === item);
      });
      item.type = "button";
      item.dataset.color = color;
      item.setAttribute("aria-pressed", color === value);
      choices.append(item);
    }

  return new Promise((resolve) => {
    function finish(accepted) {
      const result = accepted ? input.value : null;
      promptBox.close();
      resolve(result);
    }
    promptBox.oncancel = (e) => {
      e.preventDefault();
      finish(false);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!submitButton.disabled) finish(true);
    };
    const cancel = $("#prompt .buttons [type=button]");
    cancel.onclick = () => finish(false);
    promptBox.showModal();
    if (confirm) cancel.focus();
    else if (colors) choices.querySelector("[aria-pressed=true]")?.focus();
    else input.select();
  });
}
