import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const [esbuild = "esbuild", trackPath] = process.argv.slice(2);
const folder = new URL(".", import.meta.url);
const read = (path) => readFileSync(new URL(path, folder), "utf8");
const index = new URL("index.html", folder);
const bundle = execFileSync(esbuild, [
  "main.js", "--bundle", "--minify", "--format=iife", "--platform=browser", "--legal-comments=none",
], { cwd: folder, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
const license = read("vendor/three.LICENSE.txt").trim();
let html = read("index.html");

function replaceContent(marker, endTag, content) {
  const markerStart = html.indexOf(marker);
  const start = html.indexOf(">", markerStart) + 1;
  const end = html.indexOf(endTag, start);
  if (markerStart < 0 || !start || end < 0) throw new Error("Missing HTML block " + marker);
  if (content.toLowerCase().includes(endTag)) throw new Error("Unexpected closing tag in " + marker);
  html = html.slice(0, start) + "\n" + content.trim() + "\n  " + html.slice(end);
}

replaceContent('data-source="styles.css"', "</style>", read("styles.css"));
replaceContent('data-source="main.js"', "</script>", "/*!\n" + license + "\n*/\n" + bundle);
if (trackPath) replaceContent('id="default-track"', "</script>", readFileSync(trackPath).toString("base64"));
writeFileSync(index, html);
