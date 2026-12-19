/**
 * Expands the bundled source archive into the working tree.
 *
 * The GitHub repository ships changed source files as a gzipped tar archive
 * split into base64 parts (scripts/source-bundle/part-*.b64). This script:
 *   1. no-ops when the expanded source is already present (repo expanded by
 *      the expand-source workflow, or a full checkout),
 *   2. otherwise concatenates the parts, gunzips, and extracts every tar
 *      entry (minimal ustar parser, no dependencies).
 *
 * Runs as the first step of `npm run build` so Vercel builds work from both
 * the bundled and the expanded repository state.
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = process.cwd();

const LEGACY_PORTRAIT_URL =
  "https://raw.githubusercontent.com/smokingmirrorsX/Henok-Kalyu-s-Portfolio/main/public/henok-portrait.webp";

/**
 * Fetches the 5MB portrait original (webp) from the legacy public repo when
 * neither the webp nor the converted jpg is present, so
 * restore-binary-assets.js can convert it with sharp during the build.
 * Non-fatal: on failure the build continues and only the portrait is missing.
 */
async function fetchPortraitWebp() {
  const webpPath = path.join(root, "public", "henok-portrait.webp");
  const jpgPath = path.join(
    root,
    "public",
    "uploads",
    "henok-kalayu-portrait.jpg"
  );
  if (fs.existsSync(webpPath) || fs.existsSync(jpgPath)) return;
  try {
    const res = await fetch(LEGACY_PORTRAIT_URL);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(webpPath), { recursive: true });
    fs.writeFileSync(webpPath, buf);
    console.log(`[unpack] fetched portrait webp (${buf.length} bytes)`);
  } catch (e) {
    console.log("[unpack] portrait fetch failed (" + e.message + ")");
  }
}

async function main() {
  // Expanded-state guard: src/lib/auth.ts only exists in the current tree.
  if (fs.existsSync(path.join(root, "src", "lib", "auth.ts"))) {
    console.log("[unpack] source already expanded, nothing to do");
    return;
  }

  const bundleDir = path.join(root, "scripts", "source-bundle");
  if (!fs.existsSync(bundleDir)) {
    console.log("[unpack] no source bundle present, skipping");
    return;
  }
  const parts = fs
    .readdirSync(bundleDir)
    .filter((f) => f.endsWith(".b64"))
    .sort();
  if (parts.length === 0) {
    console.log("[unpack] no bundle parts found, skipping");
    return;
  }

  const b64 = parts
    .map((f) => fs.readFileSync(path.join(bundleDir, f), "utf8"))
    .join("")
    .replace(/\s+/g, "");

  let tarBuf;
  try {
    tarBuf = zlib.gunzipSync(Buffer.from(b64, "base64"));
  } catch (e) {
    console.log("[unpack] bundle incomplete or corrupt (" + e.message + "), skipping");
    return;
  }

  let off = 0;
  let files = 0;
  while (off + 512 <= tarBuf.length) {
    const hdr = tarBuf.subarray(off, off + 512);
    if (hdr.every((b) => b === 0)) break;

    let name = hdr.subarray(0, 100).toString("utf8").replace(/\0+$/, "");
    const prefix = hdr.subarray(345, 500).toString("utf8").replace(/\0+$/, "");
    if (prefix) name = prefix + "/" + name;
    const size = parseInt(hdr.subarray(124, 136).toString("utf8").replace(/\0+$/, "").trim(), 8) || 0;
    const typeflag = String.fromCharCode(hdr[156] || 48);
    off += 512;

    if (typeflag === "0" || typeflag === "\0") {
      const data = size > 0 ? tarBuf.subarray(off, off + size) : Buffer.alloc(0);
      const dest = path.join(root, name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
      files++;
    }
    if (size > 0) {
      off += Math.ceil(size / 512) * 512;
    }
  }
  console.log(`[unpack] expanded ${files} files from source bundle`);
  await fetchPortraitWebp();
}

main().catch((e) => {
  console.error("[unpack] failed:", e);
  process.exit(1);
});
