"use strict";

const sourceExtensions = new Set(
  "html htm css js mjs cjs json txt md xml ts tsx jsx py go c h cpp hpp java cs rs rb php sh ps1 bat cmd sql yaml yml toml ini vue svelte".split(
    " ",
  ),
);
const suffix = (name) => name.split(".").pop().toLowerCase();
const isCode = (name) => name.includes(".") && sourceExtensions.has(suffix(name));
const isHTML = (name) => /\.html?$/i.test(name);

const mediaFormat = new Map(
  Object.entries({
    pdf: ["pdf"],
    image: "png jpg jpeg gif webp avif svg bmp ico".split(" "),
    audio: "mp3 wav wave ogg oga opus flac m4a aac".split(" "),
    video: "mp4 m4v webm ogv mov mkv".split(" "),
    text: "txt log md markdown json".split(" "),
    document: "csv tsv xlsx docx pptx ipynb zip tar tar.gz tgz".split(" "),
  }).flatMap(([kind, formats]) => formats.map((extension) => [extension, kind])),
);
const fileKind = (name) =>
  (/\.tar\.gz$/i.test(name) ? "document" : name.includes(".") && mediaFormat.get(suffix(name))) ||
  "";
