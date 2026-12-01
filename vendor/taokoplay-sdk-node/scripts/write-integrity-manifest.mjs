#!/usr/bin/env node
/**
 * 为 SDK 的 dist 目录生成完整性清单（integrity-manifest.json）。
 *
 * 宿主在 `npm run build` 之后、打包之前执行：
 *
 *   node scripts/write-integrity-manifest.mjs            # 默认扫描 ./dist
 *   node scripts/write-integrity-manifest.mjs ./out/sdk   # 自定义目录
 *
 * 运行时 `runIntegrityCheck(sdkDirectory)` 会对照清单校验每个文件的 sha256。
 * 注意：清单只能发现「打包后被改」，不能阻止攻击者连同清单一起替换；
 * 真正的防篡改边界是 Electron fuses 的 ASAR 完整性校验（见 README）。
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2] ?? new URL("../dist", import.meta.url).pathname;
const manifestPath = join(root, "integrity-manifest.json");

/** 递归收集目录下所有普通文件（跳过清单自身）。 */
function walk(directory) {
  const files = [];
  for (const name of readdirSync(directory)) {
    const full = join(directory, name);
    const stats = statSync(full);
    if (stats.isDirectory()) files.push(...walk(full));
    else if (stats.isFile() && full !== manifestPath) files.push(full);
  }
  return files;
}

const files = {};
for (const file of walk(root)) {
  const key = relative(root, file).split("\\").join("/");
  files[key] = createHash("sha256").update(readFileSync(file)).digest("hex");
}

const manifest = { version: 1, generatedAt: new Date().toISOString(), files };
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`[taokoplay] 已写入 ${Object.keys(files).length} 个文件的完整性清单：${manifestPath}`);
