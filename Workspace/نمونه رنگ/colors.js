const palettes = [
  ["غروب", "#FFB57C", "#FFF4B8", "#E36B50", "#983B45", "#46273F"],
  ["مه صبح", "#D7E8DE", "#FFFADE", "#80BDB1", "#367E7F", "#183E4B"],
  ["نیمه‌شب", "#4953A3", "#F8E3B8", "#393D82", "#222658", "#121531"],
];
const layers = ["sky", "sun", "ridge", "hill", "earth"];
const digits = new Intl.NumberFormat("fa-IR", { minimumIntegerDigits: 2 });
let current = 0;

function render() {
  const [name, ...colors] = palettes[current];
  document.querySelector("h1").textContent = name;
  document.querySelector("#number").textContent = digits.format(current + 1) + " از " + digits.format(palettes.length);
  const list = document.querySelector("ol");
  list.replaceChildren();
  colors.forEach((value, i) => {
    document.documentElement.style.setProperty("--" + layers[i], value);
    const item = document.createElement("li");
    item.style.setProperty("--swatch", value);
    item.textContent = value;
    list.append(item);
  });
}

document.querySelector("button").onclick = () => {
  current = (current + 1) % palettes.length;
  render();
};
render();
