# Vocabuλary: 작업 안내

예전 이름은 빨간시트 단어장이다. 단어와 키를 잃지 않도록 안쪽 이름은 그대로 둔다: `app.setName('RedSheet')`, 저장 폴더 `RedSheet`, 번들 id `local.redsheet.words`, IndexedDB `redsheet`, 연결 코드 앞부분.
macOS용 Electron 앱과, 같은 화면을 쓰는 아이폰·아이패드용 홈 화면 앱(PWA). 빌드 도구와 npm 의존성이 없다. 맥에서는 `app/`의 파일이 그대로 실행되고, 아이폰용은 `tools/web.js`가 `app/`과 `web/`을 합쳐 `docs/`에 만든다(GitHub Pages). 사용자에게는 한국어로 답한다.

## 구조
- `app/app.js` 화면(문자열 템플릿 + `data-a` 클릭 위임, 동작은 `A` 객체). 상태는 `S`(저장됨), `U`(화면), `K`(API 키 목록, 비밀 값 없음).
- `app/main.js` 메인 프로세스. 저장, 키, API와 GitHub 호출은 여기서만 한다(화면에서 부르지 않는다). API는 새 단어를 만들 때(`generate`, `addWords`)와 빈칸 채우기 문제(`askBlankGen`은 시작할 때 한 번, `askBlankGrade`는 문제마다)에서 부른다.
- `app/preload.js` `window.native` 통로. 새 기능은 main.js의 `on('이름')`과 여기, 그리고 `web/native.js`를 함께 고친다.
- `web/native.js` 아이폰 앱에서 main.js와 preload.js를 대신한다(IndexedDB 저장, 키 잠그기, 업데이트). `web/sw.js`는 오프라인과 새 버전 받기. 화면에서는 `WEB`으로 구분한다.
- `app/api.js` API 호출과 키 목록, `app/sync.js` 기기 연동(합치기, GitHub). 맥과 아이폰이 함께 쓰므로 `require`나 DOM을 쓰지 않는다.
- `docs/`는 만들어진 파일이다. 고치지 않는다.
- 외운 단어는 b가 1 이상인 것(`knows`)이다. 카드의 외웠어요와 문제의 정답은 `grade`로 바로 남긴다.
- 새 단어는 두 단계로 받는다(`generate`): 단어만 먼저 고르고, 뜻과 예문은 `askWords`로 몇 개씩 나눠 한꺼번에 받는다. 모델의 생각을 줄이는 옵션은 api.js의 `QUICK`에 있고, 모델이 받아들인 것을 키와 함께 적어 둔다.
- 빈칸 채우기 문제는 시작할 때 `askBlankGen`으로 고른 단어들의 한국어 예문과 영어 모범 답안을 난이도(`S.cfg.blankLv`)에 맞춰 한꺼번에 받고, 문제를 풀 때마다 `askBlankGrade`로 사용자가 쓴 영어를 채점한다. 둘 다 `sample.json`으로 `window.native.ask`를 쓴다.
- 업데이트: main.js의 `watch`가 배포를 알아채고 `boot.js`가 내려받으면, 화면의 `swap`이 하던 일이 없을 때(`mid`) 스스로 적용하고 `resume`으로 보던 자리에 돌아온다. 중간에 끊기면 안 되는 새 기능은 `mid`에, 되살릴 화면 상태는 `apply`와 `resume`에 더한다.
- `base/boot.js` 버전 선택, 업데이트, 되돌리기. 업데이트로 바뀌지 않으므로 고치면 재설치가 필요하다.
- 단어 데이터: `sets[] = {id, date, title, kind, words[], prog{단어id: {b 단계, due 복습일, r 맞음, x 틀림, star, t 채점한 때, c 오늘 카드에서 외웠어요로 넘김, q 문제로 풀어 봄}}, studied, quiz}`. 전체에는 `rev`(마지막으로 맞춘 커밋), `cfg.turn`(오늘 단어를 받는 기기)이 있다.

## 지킬 것
- API 키를 화면 쪽(app.js), 로그, 파일에 평문으로 내보내지 않는다.
- 저장된 데이터 모양을 바꾸면 옛 데이터도 열리게 `loadSet`/`take`에서 변환한다.
- API 답과 사용자 입력은 `esc()`를 거쳐 화면에 넣는다. CSP 때문에 인라인 스크립트와 외부 리소스는 못 쓴다.
- `.release-key.pem`을 읽거나 출력하거나 커밋하지 않는다.
- `app/package.json`의 version은 배포할 때 자동으로 올라간다.
- GitHub 토큰도 API 키처럼 다룬다. 연결 코드는 main.js가 클립보드에 바로 넣고 화면에 보내지 않는다. 공개 저장소에는 단어장을 올리지 않는다.
- `sync.js`의 `merge`는 마지막으로 맞춘 내용과 견줘 바뀐 것만 더한다. 단어장에 새 항목을 더하면 `merge`, `split`, `join`도 함께 본다.

## 확인과 배포
- 미리보기: `./dev.sh` (설치된 앱으로 실행, 데이터는 `RedSheet-dev`에 따로 저장)
- 배포: `./deploy.sh "바뀐 점"`. 사용자가 배포하라고 할 때만 실행한다.
