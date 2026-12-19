#!/bin/bash
# 아이폰 앱 미리보기: 로컬 서버를 열어 app과 web 폴더를 합친 PWA를 바로 보여 줍니다. 파일을 저장한 뒤 새로 고침하면 반영됩니다.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
exec node tools/web-dev.js "$@"
