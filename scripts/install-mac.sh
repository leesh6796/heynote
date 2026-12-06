#!/usr/bin/env bash
#
# Build this fork of Heynote and install it to /Applications on this Mac.
#
#   npm run install:mac                 # build + install + launch
#   npm run install:mac -- --build-only # only build the .app (nothing is installed)
#   npm run install:mac -- --no-open    # install but don't launch afterwards
#
# The currently installed /Applications/Heynote.app (official or an earlier build)
# is moved to the Trash, so it can be restored from there if needed.
# Notes and settings (~/Library/Application Support/Heynote) are not touched.

set -euo pipefail

APP_NAME="Heynote"
INSTALL_PATH="/Applications/${APP_NAME}.app"

BUILD_ONLY=0
OPEN_AFTER=1
for arg in "$@"; do
    case "$arg" in
        --build-only) BUILD_ONLY=1 ;;
        --no-open) OPEN_AFTER=0 ;;
        -h|--help)
            sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) echo "Unknown option: $arg" >&2; exit 1 ;;
    esac
done

step() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }

if [[ "$(uname -s)" != "Darwin" ]]; then
    echo "This script only works on macOS." >&2
    exit 1
fi

cd "$(dirname "$0")/.."

case "$(uname -m)" in
    arm64) ARCH="arm64"; OUT_SUBDIR="mac-arm64" ;;
    x86_64) ARCH="x64"; OUT_SUBDIR="mac" ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

VERSION="$(node -p 'require("./package.json").version')"
APP_PATH="release/${VERSION}/${OUT_SUBDIR}/${APP_NAME}.app"

if [[ ! -d node_modules ]]; then
    step "Installing dependencies"
    npm install
fi

step "Type checking"
npx vue-tsc --noEmit

step "Building frontend"
npx vite build

step "Packaging ${APP_NAME}.app (${ARCH})"
rm -rf "release/${VERSION}/${OUT_SUBDIR}"
# No Apple Developer certificate: electron-builder falls back to an ad-hoc signature
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder \
    --config electron-builder.json5 \
    --mac dir "--${ARCH}" \
    --publish never

if [[ ! -d "$APP_PATH" ]]; then
    echo "Build finished but ${APP_PATH} was not found." >&2
    exit 1
fi

if [[ "$BUILD_ONLY" == 1 ]]; then
    step "Done. Built app: ${APP_PATH}"
    exit 0
fi

if pgrep -x "$APP_NAME" >/dev/null; then
    step "Quitting running ${APP_NAME}"
    osascript -e "quit app \"${APP_NAME}\"" || true
    for _ in $(seq 1 20); do
        pgrep -x "$APP_NAME" >/dev/null || break
        sleep 0.5
    done
    if pgrep -x "$APP_NAME" >/dev/null; then
        echo "${APP_NAME} is still running. Please quit it and run this script again." >&2
        exit 1
    fi
fi

if [[ -d "$INSTALL_PATH" ]]; then
    TRASH_NAME="${APP_NAME} (replaced $(date +%Y-%m-%d_%H%M%S)).app"
    step "Moving the current ${INSTALL_PATH} to the Trash as \"${TRASH_NAME}\""
    mv "$INSTALL_PATH" "${HOME}/.Trash/${TRASH_NAME}"
fi

step "Installing to ${INSTALL_PATH}"
ditto "$APP_PATH" "$INSTALL_PATH"
xattr -dr com.apple.quarantine "$INSTALL_PATH" 2>/dev/null || true

if [[ "$OPEN_AFTER" == 1 ]]; then
    step "Launching ${APP_NAME}"
    open "$INSTALL_PATH"
fi

step "Done. Installed ${APP_NAME} ${VERSION} (custom build)"
