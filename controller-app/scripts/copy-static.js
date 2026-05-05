const fs = require("fs");
const path = require("path");

const watch = process.argv.includes("--watch");

const src = path.join(__dirname, "..", "src", "renderer", "index.html");
const outDir = path.join(__dirname, "..", "dist");
const dest = path.join(outDir, "index.html");

function copyOnce() {
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(src, dest);
}

copyOnce();

if (watch) {
  fs.watch(src, { persistent: true }, () => {
    try {
      copyOnce();
    } catch {
      // ignore
    }
  });
  // Keep process alive.
  setInterval(() => {}, 1 << 30);
}
