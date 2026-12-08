// Builds dist/ from src/ with Node built-ins only. Never touches the sibling data/.
import { copyFileSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
if (existsSync(dist) && lstatSync(dist).isSymbolicLink()) throw new Error("Refusing to build into a symlinked dist/");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const f of ["main.js", "backend.cjs", "styles.css"]) copyFileSync(join(root, "src", f), join(dist, f));
writeFileSync(join(dist, "manifest.json"), JSON.stringify({
	apiVersion: 1,
	id: "teach-then-practice",
	name: "Teach then Practice",
	version: "0.2.0",
	minAppVersion: "0.8.0",
	description: "Socratic teaching (predict before told, hint ladder, own-words summaries), graded concepts with spaced review, and a handoff from each lesson into practice.",
	author: "local",
	main: "main.js",
	backend: "backend.cjs",
	styles: "styles.css",
}, null, "\t") + "\n");
console.log("Built", dist);
