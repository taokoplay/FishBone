#!/usr/bin/env bash
# 发布 TaokoPlay Node SDK：打包预编译产物 → 上传为本仓 Release 附件 → 同步 CI 里的 SDK_VERSION。
#
# 为什么走 Release 附件：SDK 源码在私有 Gitee 仓库，而 GitHub Actions 拉不到；
# 附件只含 dist，既不用把产物提交进仓库，也不需要任何跨仓凭据。
#
# 用法：
#   ./scripts/release-sdk.sh patch      # 0.2.0 → 0.2.1
#   ./scripts/release-sdk.sh minor      # 0.2.0 → 0.3.0
#   ./scripts/release-sdk.sh major      # 0.2.0 → 1.0.0
#   ./scripts/release-sdk.sh 0.3.0      # 指定版本号
#   加 --yes 跳过确认；SDK_DIR=... 可指定 SDK 源码目录
set -euo pipefail

REPO="taokoplay/FishBone"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK_DIR="${SDK_DIR:-$ROOT/../TaokoPlay-SDK/TaokoPlay-Node-SDK}"
WORKFLOW="$ROOT/.github/workflows/build-desktop.yml"

say() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

case "${1:-}" in
  -h|--help|help|"")
    sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
esac

BUMP="${1:-patch}"
YES=0
for arg in "$@"; do [ "$arg" = "--yes" ] && YES=1; done

# ── 前置检查 ───────────────────────────────────────────
say "检查环境"
command -v gh >/dev/null || die "需要 gh CLI"
command -v npm >/dev/null || die "需要 npm"
command -v node >/dev/null || die "需要 node"
[ -d "$SDK_DIR" ] || die "找不到 SDK 目录：$SDK_DIR（可用 SDK_DIR=... 指定）"
[ -f "$WORKFLOW" ] || die "找不到 workflow：$WORKFLOW"
gh auth status >/dev/null 2>&1 || die "gh 未登录（gh auth login）"

# 两边工作区必须干净：版本号改动和发布提交不能被无关改动污染
TRACKED_SDK="$(git -C "$SDK_DIR" status --porcelain)"
[ -z "$TRACKED_SDK" ] || die "SDK 仓库有未提交改动，先处理：\n$TRACKED_SDK"
TRACKED_APP="$(git -C "$ROOT" status --porcelain --untracked-files=no)"
[ -z "$TRACKED_APP" ] || die "desktop-client 有未提交改动，先处理：\n$TRACKED_APP"

CURRENT="$(node -p "require('$SDK_DIR/package.json').version")"
say "当前 SDK 版本 $CURRENT"

if [ "$YES" -ne 1 ]; then
  printf '将发布 SDK %s 到 %s 的 Release，并更新 CI 的 SDK_VERSION。继续？[y/N] ' "$BUMP" "$REPO"
  read -r answer
  case "$answer" in y|Y|yes) ;; *) die "已取消" ;; esac
fi

# ── 1. 改版本号 + 构建 + 打包 ───────────────────────────
say "升版本并打包"
cd "$SDK_DIR"
npm version "$BUMP" --no-git-tag-version >/dev/null
VERSION="$(node -p "require('$SDK_DIR/package.json').version")"
TAG="sdk-v$VERSION"
TGZ="$SDK_DIR/taokoplay-sdk-node-$VERSION.tgz"
rm -f "$SDK_DIR"/taokoplay-sdk-node-*.tgz

npm run build >/dev/null
# 完整性清单必须跟着这次构建重新生成：运行时自检拿它比对 dist 文件哈希
node scripts/write-integrity-manifest.mjs >/dev/null
npm pack --silent >/dev/null
[ -f "$TGZ" ] || die "打包失败，未生成 $TGZ"

# 运行时完整性自检依赖这份清单；同时确认源码没有被打进包里
tar tzf "$TGZ" | grep -q '^package/dist/integrity-manifest.json$' || die "包里缺少 dist/integrity-manifest.json"
if tar tzf "$TGZ" | grep -q '^package/src/'; then die "包里混入了 src/ 源码"; fi
echo "产物：$(basename "$TGZ")  $(du -h "$TGZ" | cut -f1)"

# ── 2. 上传为 Release 附件 ─────────────────────────────
say "发布 Release $TAG"
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  rm -f "$TGZ"
  die "Release $TAG 已存在；如需重发请先 gh release delete $TAG"
fi
gh release create "$TAG" "$TGZ" --repo "$REPO" --target main \
  --title "SDK $VERSION" \
  --notes "TaokoPlay Node/Electron SDK $VERSION 的预编译产物（dist + 完整性清单），供 CI 解压到 ../TaokoPlay-SDK/TaokoPlay-Node-SDK。

源码在私有 Gitee 仓库，不随本仓分发。" >/dev/null

# 用匿名请求验证附件真的可下载（CI 就是匿名拉的）
ASSET_URL="https://github.com/$REPO/releases/download/$TAG/$(basename "$TGZ")"
CODE="$(curl -sL -o /dev/null -w '%{http_code}' "$ASSET_URL" || true)"
[ "$CODE" = "200" ] || die "附件下载校验失败（HTTP $CODE）：$ASSET_URL"
echo "附件已可匿名下载：$ASSET_URL"

# ── 3. 同步 CI 里的 SDK_VERSION ────────────────────────
say "更新 CI 的 SDK_VERSION"
node - "$WORKFLOW" "$VERSION" <<'NODE'
const fs = require('fs')
const [, , file, version] = process.argv
const source = fs.readFileSync(file, 'utf8')
const next = source.replace(/(\n\s*SDK_VERSION: ')([^']*)(')/, `$1${version}$3`)
if (next === source) {
  console.error('未在 workflow 里找到 SDK_VERSION')
  process.exit(1)
}
fs.writeFileSync(file, next)
NODE

# ── 4. 提交（SDK 仓库本地提交，不自动推 Gitee） ─────────
say "提交改动"
git -C "$SDK_DIR" add package.json
git -C "$SDK_DIR" commit -m "chore(release): SDK $VERSION" >/dev/null
echo "SDK 仓库已本地提交（未推送；如需同步 Gitee：git -C \"$SDK_DIR\" push）"

cd "$ROOT"
git add "$WORKFLOW"
git commit -m "chore(ci): SDK 升到 $VERSION" -m "Release: https://github.com/$REPO/releases/tag/$TAG" >/dev/null
if git push >/dev/null 2>&1; then
  echo "FishBone 已推送 origin/main"
else
  echo "⚠️ 推送失败。若本机 git 配了不通的 GitHub 代理，可试："
  echo "   git -c http.https://github.com/.proxy= push"
fi

rm -f "$TGZ"
say "完成：SDK $VERSION → $TAG"
echo "CI 下次构建会使用新版本；本地开发如要跟上，执行："
echo "  cd \"$ROOT\" && pnpm install"
