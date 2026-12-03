import { mkdir, copyFile, cp } from "node:fs/promises";

await mkdir("dist", { recursive: true });
await copyFile("index.html", "dist/index.html");
await cp("audio", "dist/audio", { recursive: true });
