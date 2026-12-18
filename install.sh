#!/bin/bash
# Vocabuλary 설치 (처음 한 번). 그다음부터는 ./deploy.sh 로 배포하면 앱이 스스로 업데이트합니다.
# 공식 Electron을 내려받아 이 맥에서 앱으로 조립합니다. 관리자 암호는 필요 없습니다.
set -euo pipefail

VER=45.7.0
NAME="Vocabuλary"
OLD="빨간시트 단어장" # 예전 이름
ID=local.redsheet.words
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
stop() { echo; echo "설치를 멈췄습니다: $1"; exit 1; }

[ "$(uname -s)" = Darwin ] || stop "맥에서만 설치할 수 있습니다."
[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ] || stop "macOS 13 이상이 필요합니다."
[ -f "$HERE/app/main.js" ] && [ -f "$HERE/base/boot.js" ] || stop "app 폴더나 base 폴더가 없습니다."

if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then
  ARCH=arm64; SUM=6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3
else
  ARCH=x64; SUM=1c1610dd4f2176690ad8b89a4db62f1beef155c05db372bd5c5c4493f5bc3091
fi
if lsappinfo list 2>/dev/null | grep -q "\"$ID\""; then stop "앱이 열려 있습니다. 종료한 뒤 다시 실행해 주세요."; fi

if [ -w /Applications ]; then DEST=/Applications; else DEST="$HOME/Applications"; mkdir -p "$DEST"; fi
TARGET="$DEST/$NAME.app"
if [ -e "$TARGET" ] && [ "$(plutil -extract CFBundleIdentifier raw "$TARGET/Contents/Info.plist" 2>/dev/null)" != "$ID" ]; then
  stop "$TARGET 자리에 다른 앱이 있습니다."
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "1/3  실행 환경을 내려받습니다 (약 120MB)"
curl -fL --proto '=https' --progress-bar -o "$TMP/e.zip" "https://github.com/electron/electron/releases/download/v$VER/electron-v$VER-darwin-$ARCH.zip" || stop "내려받지 못했습니다. 인터넷 연결을 확인해 주세요."
echo "$SUM  $TMP/e.zip" | shasum -a 256 -c - >/dev/null 2>&1 || stop "내려받은 파일이 공식 파일과 다릅니다."

echo "2/3  앱을 조립합니다"
ditto -x -k "$TMP/e.zip" "$TMP/x"
APP="$TMP/x/Electron.app"; RES="$APP/Contents/Resources"; PLIST="$APP/Contents/Info.plist"
rm -f "$RES/default_app.asar"
mkdir -p "$RES/app/app"
cp -X "$HERE/base/boot.js" "$HERE/base/package.json" "$RES/app/"
cp -RX "$HERE/app/." "$RES/app/app/"
cp -X "$HERE/base/icon.icns" "$RES/electron.icns"
cp -X "$HERE/base/Info.plist" "$PLIST"
codesign --force --deep --sign - "$APP" 2>/dev/null || stop "앱 서명에 실패했습니다."
codesign --verify --deep "$APP" 2>/dev/null || stop "앱 서명을 확인하지 못했습니다."

echo "3/3  $DEST 에 설치합니다"
if [ -e "$TARGET" ]; then rm -rf "$TARGET"; fi
mv "$APP" "$TARGET"
# 예전 이름으로 설치된 같은 앱이 남아 있으면 지운다 (단어와 키는 앱 밖에 있어서 그대로 남는다)
for D in /Applications "$HOME/Applications"; do
  A="$D/$OLD.app"
  if [ -d "$A" ] && [ "$(plutil -extract CFBundleIdentifier raw "$A/Contents/Info.plist" 2>/dev/null)" = "$ID" ]; then
    rm -rf "$A" 2>/dev/null || echo "예전 앱 '$OLD'은 지우지 못했습니다. 응용 프로그램 폴더에서 휴지통으로 옮겨 주세요."
  fi
done
# 이 프로젝트 폴더에서 배포하면 앱이 알아보도록 위치를 적어 둔다
DATA="$HOME/Library/Application Support/RedSheet"
mkdir -p "$DATA"
printf '{"release":"%s/release"}\n' "$(printf '%s' "$HERE" | sed 's/[\\"]/\\&/g')" > "$DATA/source.json"
echo
echo "설치했습니다. 이제 Launchpad나 Spotlight에서 '$NAME'를 찾아 열 수 있습니다."
open "$TARGET"
