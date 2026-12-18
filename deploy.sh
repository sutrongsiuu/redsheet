#!/bin/bash
# 배포: 새 버전을 만들어 설치된 앱이 받아 가게 합니다.
# 사용: ./deploy.sh "바뀐 점"
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
BIN=""
for N in "Vocabuλary" "빨간시트 단어장"; do # 뒤는 예전 이름
  for D in /Applications "$HOME/Applications"; do
    B="$D/$N.app/Contents/MacOS/Electron"
    if [ -z "$BIN" ] && [ -x "$B" ]; then BIN="$B"; fi
  done
done
if command -v node >/dev/null 2>&1; then run() { node "$@"; }
elif [ -n "$BIN" ]; then run() { ELECTRON_RUN_AS_NODE=1 "$BIN" "$@"; }
else echo "앱을 먼저 설치해 주세요: bash install.sh"; exit 1; fi

run tools/release.js "$@"
run tools/web.js "$@" || echo "맥 앱은 그대로 배포합니다."
VER="$(sed -n 's/.*"version": "\([0-9.]*\)".*/\1/p' release/latest.json | head -1)"
echo "이 맥의 앱: 켜져 있으면 곧 저절로 업데이트됩니다. 하던 일이 있으면 끝난 뒤에 바뀝니다."

if git remote get-url origin >/dev/null 2>&1; then
  git add -A
  git commit -q -m "버전 $VER${1:+: $1}" || true
  if git push -q origin HEAD; then echo "GitHub: 올렸습니다. 다른 맥과 아이폰의 앱은 몇 분 안에 받아 갑니다."
    GH="$(sed -n 's/.*"github": "\([^"]*\)".*/\1/p' app/channel.json)"
    if [ -n "$GH" ]; then
      echo "아이폰 앱 주소: https://$(echo "${GH%%/*}" | tr '[:upper:]' '[:lower:]').github.io/${GH#*/}/"
      echo "  처음이라면 https://github.com/$GH/settings/pages 에서 Branch를 main, 폴더를 /docs로 고르고 Save를 눌러 주세요."
    fi
  else echo "GitHub: 올리지 못했습니다. VS Code에서 로그인한 뒤 '변경 내용 동기화'를 눌러 주세요."; fi
fi
