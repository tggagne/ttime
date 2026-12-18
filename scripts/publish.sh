#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

usage() {
  cat <<'EOF'
Usage: scripts/publish.sh <patch|minor|major> [--dry-run]

Bumps the package version, builds and tests the project, pushes the commit
and tag to GitHub (creating a GitHub Release if `gh` is available), and
publishes the package to npmjs.com.

Examples:
  scripts/publish.sh patch           # 1.0.0 -> 1.0.1
  scripts/publish.sh minor           # 1.0.0 -> 1.1.0
  scripts/publish.sh major           # 1.0.0 -> 2.0.0
  scripts/publish.sh patch --dry-run # Verify everything without publishing
EOF
}

if [[ $# -lt 1 ]]; then
  usage
  exit 1
fi

BUMP=""
DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    patch|minor|major)
      if [[ -n "$BUMP" ]]; then
        echo "Error: specify only one bump type (patch, minor, or major)." >&2
        exit 1
      fi
      BUMP="$arg"
      ;;
    --dry-run)
      DRY_RUN=true
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$arg'" >&2
      usage
      exit 1
      ;;
  esac
done

if [[ -z "$BUMP" ]]; then
  echo "Error: missing bump type (patch, minor, or major)." >&2
  usage
  exit 1
fi

# 1. Ensure npm auth before starting
if ! NPM_USER="$(npm whoami 2>/dev/null)"; then
  echo "Not logged in to npm. Running 'npm login'..."
  npm login
  if ! NPM_USER="$(npm whoami 2>/dev/null)"; then
    echo "Error: npm login did not succeed." >&2
    exit 1
  fi
fi
echo "Authenticated to npm as: $NPM_USER"

# 2. Ensure clean git working tree
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Error: working tree has uncommitted changes. Commit or stash them first." >&2
  git status -s >&2
  exit 1
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then
  echo "Error: releases must be published from 'main' (currently on '$BRANCH')." >&2
  exit 1
fi

# 3. Compute current and next version for visibility
CURRENT_VERSION="$(node -p "JSON.parse(require('fs').readFileSync('package.json','utf8')).version")"
PKG_NAME="$(node -p "JSON.parse(require('fs').readFileSync('package.json','utf8')).name")"
NEXT_VERSION="$(node -e "
  const [maj, min, pat] = '${CURRENT_VERSION}'.split('.').map(Number);
  const bump = '${BUMP}';
  if (bump === 'major') console.log((maj + 1) + '.0.0');
  else if (bump === 'minor') console.log(maj + '.' + (min + 1) + '.0');
  else console.log(maj + '.' + min + '.' + (pat + 1));
")"

echo "Package: $PKG_NAME"
echo "Version: $CURRENT_VERSION -> $NEXT_VERSION ($BUMP)"

# 4. Build and run test suite
echo ""
echo "==> Building native helpers..."
npm run build

echo ""
echo "==> Running tests..."
npm test

if [[ "$DRY_RUN" == true ]]; then
  echo ""
  echo "==> Dry run: previewing npm tarball..."
  npm pack --dry-run
  echo ""
  echo "[dry-run] Would bump $CURRENT_VERSION -> $NEXT_VERSION, push tag v$NEXT_VERSION to GitHub, and publish $PKG_NAME@$NEXT_VERSION to npmjs.com."
  echo ""
  echo "Install commands for v$NEXT_VERSION:"
  echo "  npmjs:  npm install -g $PKG_NAME@$NEXT_VERSION"
  echo "  GitHub: npm install -g https://github.com/tggagne/ttime/archive/refs/tags/v$NEXT_VERSION.tar.gz"
  exit 0
fi

# 5. Bump version, commit, and create git tag vX.Y.Z
echo ""
echo "==> Bumping version ($BUMP)..."
npm version "$BUMP" -m "Release v%s"

TAG="v$NEXT_VERSION"

# 6. Push commit and tag to GitHub
echo ""
echo "==> Pushing commit and tag $TAG to GitHub..."
git push origin main --follow-tags

if command -v gh >/dev/null 2>&1; then
  echo ""
  echo "==> Creating GitHub release $TAG..."
  gh release create "$TAG" --title "$TAG" --generate-notes || echo "Warning: could not create GitHub release (tag was still pushed)."
fi

# 7. Publish to npmjs.com
echo ""
echo "==> Publishing $PKG_NAME@$NEXT_VERSION to npmjs.com..."
npm publish --access public

echo ""
echo "Published $PKG_NAME@$NEXT_VERSION!"
echo "  GitHub: https://github.com/tggagne/ttime/releases/tag/$TAG"
echo "  npm:    https://www.npmjs.com/package/$PKG_NAME"
echo ""
echo "Install this version:"
echo "  npmjs:  npm install -g $PKG_NAME@$NEXT_VERSION"
echo "  GitHub: npm install -g https://github.com/tggagne/ttime/archive/refs/tags/$TAG.tar.gz"
