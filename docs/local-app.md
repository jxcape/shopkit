# 로컬 대시보드

쇼핑몰 주인이 윈도우 PC에서 쓰는 대시보드다. 바탕화면 아이콘을 누르면 브라우저에 열리고, 옆 채팅 칸에서 Claude에게 말로 시킨다. 주인은 Claude Code 화면을 보지 않는다.

## 쓰는 순서

1. Claude 앱 Code 탭에 저장소 주소와 "설치해줘"를 넣는다.
2. 설치가 끝나면 대시보드가 열리고 바탕화면에 "매장 대시보드" 아이콘이 생긴다.
3. 처음 한 번 [Claude 연결]과 [카페24 연결]을 누르고 각각 로그인한다.
4. [재고 가져오기]를 누르면 카페24 재고 화면을 읽어 대시보드가 채워진다. Claude 사용량이 들지 않는다.
5. 채팅 칸에 "이번 주 뭐 팔렸어?"라고 쓴다.

## 폴더

| 자리 | 무엇 |
|---|---|
| `%USERPROFILE%\shopkit` | 프로그램. 지우고 다시 깔아도 된다. AppData에 두면 Claude 앱 안에서 깔 때 앱 전용 폴더로 숨어서 여기에 둔다 |
| `%USERPROFILE%\shopkit\node\node.exe` | 같이 넣어 둔 Node. PC에 따로 설치하지 않는다 |
| `%USERPROFILE%\shopkit\app` | 서버와 화면 |
| `%USERPROFILE%\shopkit\data` | 실행 상태, 기록, 카페24용 브라우저 자리(`browser-chrome`처럼 브라우저마다 따로, 엣지는 `browser`) |
| `%USERPROFILE%\매장` | 가게 자료. 프로그램이 지우거나 덮어쓰지 않는다 |

개발할 때는 환경 변수 `SHOPKIT_HOME`(프로그램 자리)과 `SHOP_DIR`(가게 자료 자리)로 바꾼다.

## 앱과 설치 쪽의 약속

- 켜기: `node app/server.mjs --open`. 이미 켜져 있으면 새로 켜지 않고 브라우저만 연다.
- `data/server.json`에 `{port, token, pid, version}`을 쓴다. 주소는 `http://127.0.0.1:<port>/`이고 첫 열기에 token을 넘긴다.
- `GET /api/health`는 token 없이 `{ok:true, version}`을 준다.
- Claude Code는 공식 설치본을 고치지 않고 쓴다. 자리는 `%USERPROFILE%\.local\bin\claude.exe`, 없으면 PATH, 시험할 때는 `SHOPKIT_CLAUDE`.
- 바탕화면 아이콘은 설치가 만들고, 앱이 처음 켜질 때 바탕화면과 시작 메뉴의 아이콘을 한 번 챙긴다. 그 뒤에 사람이 지운 것은 다시 만들지 않는다. 만드는 것은 `windows/icon.js`, 만든 자리는 `data/icon.json`에 있다.
- 카페24를 평소 크롬의 새 탭으로 읽는 길: 크롬 확장 Claude in Chrome이 Claude Code와 이어져 있으면, 앱이 Claude Code를 `--chrome`으로 띄우고 크롬 도구만 바로 부른다(`mcp_call`). 모델에게 묻지 않아 사용량이 들지 않는다. 카페24 주소만 열고 글만 읽는다. 이어져 있지 않으면 따로 띄우는 창의 길로 간다(`app/lib/chrome.mjs`).
- 배포 묶음은 `shopkit-win-x64.zip` 하나다. 안에 `node/`, `app/`(node_modules 포함), `windows/`(켜기와 지우기)가 들어 있다. Claude Code 실행 파일은 넣지 않는다.

## 안전

- 서버는 127.0.0.1에만 연다. token과 Host, Origin을 모두 확인한다.
- Claude는 `매장` 폴더 안의 파일만 고치고, 명령 실행 도구는 쓰지 않는다.
- `매장` 폴더에 든 Claude 설정 파일은 쓰지 않는다. 남이 준 폴더에 명령이 들어 있어도 돌지 않게 하려는 것이다.
- 카페24에서는 재고 화면을 읽기만 한다. 카페24 창은 다른 프로그램이 붙을 수 있는 포트를 열지 않고 띄운다.
- 카페24 창은 기본 브라우저(크롬, 웨일, 엣지, 브레이브. 그 밖에는 크롬, 엣지 순서)로 띄운다. 평소 쓰는 프로필은 읽지도 고치지도 않고 `data` 안의 전용 자리를 쓴다. 카페24 로그인이 남아 있는 동안에는 기본 브라우저가 바뀌어도 로그인한 브라우저를 그대로 쓴다.
- Claude 로그인과 카페24 로그인은 주인이 직접 한다. 비밀번호와 로그인 열쇠를 저장하거나 옮기지 않는다.
