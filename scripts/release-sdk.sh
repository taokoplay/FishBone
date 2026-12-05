#!/usr/bin/env bash
# 发布 TaokoPlay Node SDK：升版本 → 构建 → 把 dist 推到 Gitee 分发仓并打 tag → 同步 CI 的 SDK_VERSION。
#
# 为什么用独立分发仓：FishBone 的 package.json 用 file:../TaokoPlay-SDK/TaokoPlay-Node-SDK 引用 SDK，
# 而 CI runner 上没有这个目录。主仓不放构建产物，所以产物单独放在公开的 Gitee 分发仓，CI 按 tag 克隆。
#
# 用法：
#   ./scripts/release-sdk.sh patch      # 0.2.0 → 0.2.1
#   ./scripts/release-sdk.sh minor      # 0.2.0 → 0.3.0
#   ./scripts/release-sdk.sh major      # 0.2.0 → 1.0.0
#   ./scripts/release-sdk.sh 0.3.0      # 指定版本号
#   加 --yes 跳过确认；SDK_DIR=... / SDK_DIST_REPO=... 可覆盖默认路径与分发仓
set -euo pipefail

APP_REPO="taokoplay/FishBone"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK_DIR="${SDK_DIR:-$ROOT/../TaokoPlay-SDK/TaokoPlay-Node-SDK}"
SDK_DIST_REPO="${SDK_DIST_REPO:-https://gitee.com/kuangtao/taokoplay-sdk-node-dist.git}"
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
command -v git >/dev/null || die "需要 git"
command -v npm >/dev/null || die "需要 npm"
command -v node >/dev/null || die "需要 node"
[ -d "$SDK_DIR" ] || die "找不到 SDK 目录：$SDK_DIR（可用 SDK_DIR=... 指定）"
[ -f "$WORKFLOW" ] || die "找不到 workflow：$WORKFLOW"

# 两个仓库都必须干净：版本号改动和发布提交不能被无关改动污染
DIRTY_SDK="$(git -C "$SDK_DIR" status --porcelain)"
[ -z "$DIRTY_SDK" ] || die "SDK 仓库有未提交改动，先处理：\n$DIRTY_SDK"
DIRTY_APP="$(git -C "$ROOT" status --porcelain --untracked-files=no)"
[ -z "$DIRTY_APP" ] || die "desktop-client 有未提交改动，先处理：\n$DIRTY_APP"

# 分发仓可用性同时验证了凭据（推送要登录 Gitee）
git ls-remote "$SDK_DIST_REPO" >/dev/null 2>&1 || die "访问不了分发仓：$SDK_DIST_REPO"

CURRENT="$(node -p "require('$SDK_DIR/package.json').version")"
say "当前 SDK 版本 $CURRENT"

if [ "$YES" -ne 1 ]; then
  printf '将升版本（%s）→ 构建 → 推送 dist 到 %s 并打 tag，同时更新 CI。继续？[y/N] ' "$BUMP" "$SDK_DIST_REPO"
  read -r answer
  case "$answer" in y|Y|yes) ;; *) die "已取消" ;; esac
fi

# ── 1. 升版本 + 构建 ───────────────────────────────────
say "升版本并构建"
cd "$SDK_DIR"
npm version "$BUMP" --no-git-tag-version >/dev/null
VERSION="$(node -p "require('$SDK_DIR/package.json').version")"
TAG="sdk-v$VERSION"

if [ -n "$(git ls-remote --tags "$SDK_DIST_REPO" "refs/tags/$TAG")" ]; then
  git checkout -- package.json
  die "分发仓已存在 tag $TAG；如需重发先删除该 tag"
fi

npm run build >/dev/null
# 完整性清单必须跟着这次构建重新生成：运行时自检拿它比对 dist 文件哈希
node scripts/write-integrity-manifest.mjs >/dev/null
[ -f "$SDK_DIR/dist/integrity-manifest.json" ] || die "缺少 dist/integrity-manifest.json"
echo "构建完成：$(ls "$SDK_DIR/dist" | wc -l | tr -d ' ') 个文件"

# ── 2. 把 dist 推到分发仓并打 tag ──────────────────────
say "推送到分发仓 $TAG"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone --quiet "$SDK_DIST_REPO" "$TMP/dist-repo"
cd "$TMP/dist-repo"
rm -rf dist
cp -R "$SDK_DIR/dist" ./dist
cp "$SDK_DIR/package.json" ./package.json
git add -A
git -c user.name="$(git -C "$SDK_DIR" config user.name || echo taokoplay)" \
    -c user.email="$(git -C "$SDK_DIR" config user.email || echo taokoplay@users.noreply.github.com)" \
    commit -q -m "release: SDK $VERSION 预编译产物"
git tag "$TAG"
git push --quiet origin HEAD:main
git push --quiet origin "$TAG"
echo "已推送：$(git rev-parse --short HEAD)  tag=$TAG"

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

# ── 4. 提交（SDK 源码仓只做本地提交，不自动推 Gitee 源码仓） ──
say "提交改动"
git -C "$SDK_DIR" add package.json
git -C "$SDK_DIR" commit -q -m "chore(release): SDK $VERSION"
echo "SDK 源码仓已本地提交（未推送；如需同步：git -C \"$SDK_DIR\" push）"

cd "$ROOT"
git add "$WORKFLOW"
git commit -q -m "chore(ci): SDK 升到 $VERSION" -m "分发仓 tag: $TAG"
if git push >/dev/null 2>&1; then
  echo "FishBone 已推送 origin/main"
else
  echo "⚠️ 推送失败。若本机 git 配了不通的 GitHub 代理，可试："
  echo "   git -c http.https://github.com/.proxy= push"
fi

say "完成：SDK $VERSION → $TAG"
echo "CI 下次构建会使用新版本；本地开发如要跟上，执行："
echo "  cd \"$ROOT\" && pnpm install"
