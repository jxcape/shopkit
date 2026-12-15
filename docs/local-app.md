# 로컬 대시보드

쇼핑몰 주인이 윈도우 PC에서 쓰는 대시보드다. 바탕화면 아이콘을 누르면 브라우저에 열리고, 옆 채팅 칸에서 Claude에게 말로 시킨다. 주인은 Claude Code 화면을 보지 않는다.

## 쓰는 순서

1. Claude 앱 Code 탭에 저장소 주소와 "설치해줘"를 넣는다.
2. 설치가 끝나면 대시보드가 열리고 바탕화면에 "매장 대시보드" 아이콘이 생긴다.
3. 처음 쓸 때는 가운데 준비 창(① Claude 연결 ② 카페24 로그인 ③ 재고)이 지금 할 것 하나만 보여 준다. 사람은 Claude를 브라우저에서 잇고, 따로 열리는 창에서 카페24에 한 번 로그인한 뒤 대시보드의 [로그인 다 했어요]를 누른다(그 창을 직접 닫아도 된다). 그러면 앱이 그 창을 닫고 재고까지 저절로 가져온다. 재고를 한 번이라도 가져온 뒤에 연결이 풀리면 준비 창 대신 맨 위 한 줄로 알린다.
4. 그다음부터는 [재고 가져오기]를 누르면 카페24 재고 화면을 읽어 대시보드가 채워진다. Claude 사용량이 들지 않는다.
5. 채팅 칸에 "이번 주 뭐 팔렸어?"라고 쓴다.

## 폴더

| 자리 | 무엇 |
|---|---|
| `%USERPROFILE%\shopkit` | 프로그램. 지우고 다시 깔아도 된다. AppData에 두면 Claude 앱 안에서 깔 때 앱 전용 폴더로 숨어서 여기에 둔다 |
| `%USERPROFILE%\shopkit\node\node.exe` | 같이 넣어 둔 Node. PC에 따로 설치하지 않는다 |
| `%USERPROFILE%\shopkit\app` | 서버와 화면 |
| `%USERPROFILE%\shopkit\data` | 실행 상태, 기록, 카페24용 브라우저 자리(`browser-chrome`처럼 브라우저마다 따로, 엣지는 `browser`), 채팅이 다룬 구글 시트의 이름과 id(`sheets.json`. 시트 내용은 두지 않는다) |
| `%USERPROFILE%\매장` | 가게 자료. 프로그램이 지우거나 덮어쓰지 않는다 |

개발할 때는 환경 변수 `SHOPKIT_HOME`(프로그램 자리)과 `SHOP_DIR`(가게 자료 자리)로 바꾼다. 시험은 `SHOPKIT_PORT=0`으로 늘 쓰는 자리(47811) 대신 빈 자리를 쓴다.

## 앱과 설치 쪽의 약속

- 켜기: `node app/server.mjs --open`. 이미 켜져 있으면 새로 켜지 않고 브라우저만 연다.
- `data/server.json`에 `{port, token, pid, version}`을 쓴다. 주소는 `http://127.0.0.1:<port>/`이고 첫 열기에 token을 넘긴다.
- `GET /api/health`는 token 없이 `{ok:true, version}`을 준다.
- Claude Code는 공식 설치본을 고치지 않고 쓴다. 자리는 `%USERPROFILE%\.local\bin\claude.exe`, 없으면 PATH, 시험할 때는 `SHOPKIT_CLAUDE`.
- 바탕화면 아이콘은 설치가 만들고, 앱이 처음 켜질 때 바탕화면과 시작 메뉴의 아이콘을 한 번 챙긴다. 그 뒤에 사람이 지운 것은 다시 만들지 않는다. 만드는 것은 `windows/icon.js`, 만든 자리는 `data/icon.json`에 있다.
- 카페24 읽기의 기본: 따로 띄우는 보통 창에서 한 번 로그인하고, 그 뒤에는 같은 전용 자리를 화면 없이 띄워 읽는다. 로그인이 풀렸을 때만 보통 창을 다시 띄운다(`app/lib/cafe24.mjs`).
- 평소 크롬 탭으로 읽는 길은 사람이 고른 때만 쓴다(`data/chrome.json`의 `use`). 크롬 확장 Claude in Chrome이 Claude Code와 이어져 있으면 앱이 Claude Code를 `--chrome`으로 띄우고 크롬 도구만 바로 부른다(`mcp_call`). 모델에게 묻지 않아 사용량이 들지 않는다. 카페24 주소만 열고 글만 읽는다. 이어져 있지 않으면 기본 길로 간다(`app/lib/chrome.mjs`).
- 구글 시트(`app/lib/sheets.mjs`): 채팅이 shop 도구(find_sheet, read_sheet, change_sheet, add_rows, new_sheet, copy_sheet)를 부르면, 서버가 모델 없는 Claude Code 세션에서 claude.ai 커넥터 'Google Sheets'·'Google Drive'의 정해진 도구만 `mcp_call`로 부른다(Sheets의 `get_spreadsheet`·`get_values`·`update_spreadsheet`, Drive의 `search_files`·`create_file`·`copy_file`). 그 세션에는 이어진 구글 커넥터만 이름으로 넣는다(`strictMcpConfig`). 고치는 도구는 부를 때마다 화면이 [네]를 받고, 상자의 지금 값은 서버가 방금 구글에서 읽은 것이다. 자세한 것은 [구글 시트·드라이브 잇기](google.md).
- 배포 묶음은 `shopkit-win-x64.zip` 하나다. 안에 `node/`, `app/`(node_modules 포함), `windows/`(켜기와 지우기)가 들어 있다. Claude Code 실행 파일은 넣지 않는다.

## 안전

- 서버는 127.0.0.1에만 연다. token과 Host, Origin을 모두 확인한다.
- Claude는 `매장` 폴더 안의 파일만 고치고, 명령 실행 도구는 쓰지 않는다.
- 채팅(모델)에는 구글 커넥터 도구를 주지 않는다(`strictMcpConfig`). 모델이 커넥터 도구를 바로 부르려 하면 묻지도 않고 막는다. 구글은 shop 도구를 거쳐서만 닿는다.
- 구글에서 하지 않는 것: 지우기·휴지통, 공유, 옮기기·이름 바꾸기, 칸 비우기, 줄·열 지우기, 시트가 아닌 파일 읽기, 최근 파일 목록. Drive 검색은 구글 시트만 찾는다. 연락처처럼 보이는 열은 채팅으로 읽어 오지 않고 거기에 적지도 않는다.
- `매장` 폴더에 든 Claude 설정 파일은 쓰지 않는다. 남이 준 폴더에 명령이 들어 있어도 돌지 않게 하려는 것이다.
- 카페24에서는 재고 화면을 읽기만 한다. 카페24 창은 다른 프로그램이 붙을 수 있는 포트를 열지 않고 띄운다.
- 카페24 창은 기본 브라우저(크롬, 웨일, 엣지, 브레이브. 그 밖에는 크롬, 엣지 순서)로 띄운다. 평소 쓰는 프로필은 읽지도 고치지도 않고 `data` 안의 전용 자리를 쓴다. 카페24 로그인이 남아 있는 동안에는 기본 브라우저가 바뀌어도 로그인한 브라우저를 그대로 쓴다.
- Claude 로그인과 카페24 로그인은 주인이 직접 한다. 비밀번호와 로그인 열쇠를 저장하거나 옮기지 않는다.
- 카페24 로그인은 앱이 아무것도 붙이지 않은 보통 창에서 받는다. 앱이 붙은 창은 구글이 로그인을 막는다(`navigator.webdriver`). 앱이 붙는 창은 로그인이 된 뒤 재고를 읽을 때만 쓰고 화면 없이(headless) 띄운다. 그래서 사람 눈에 창이 보이는 것은 로그인할 때뿐이다.
