#!/bin/bash
# 미리보기: 배포하지 않고 지금 코드로 개발용 창을 엽니다. 파일을 저장하면 화면이 바로 바뀝니다.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
for N in "Vocabuλary" "빨간시트 단어장"; do # 뒤는 예전 이름
  for D in /Applications "$HOME/Applications"; do
    B="$D/$N.app/Contents/MacOS/Electron"
    if [ -x "$B" ]; then echo "개발용 창을 엽니다. 끝내려면 창을 닫거나 Ctrl+C를 누르세요."; REDSHEET_DEV="$PWD/app" exec "$B"; fi
  done
done
echo "앱을 먼저 설치해 주세요: bash install.sh"; exit 1
