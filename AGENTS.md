# 이 저장소에서 일하는 에이전트에게

카페24 쇼핑몰 주인이 윈도우 PC에 깔아 쓰는 대시보드와 채팅이다. 쓰는 사람은 개발자가 아니다. 구조는 [docs/local-app.md](docs/local-app.md), 처음 기획은 [docs/design.md](docs/design.md)에 있다.

## 화면을 고칠 때

- 먼저 [화면 기준](docs/ui/README.md)과 [용어집](docs/ui/glossary.md)을 읽는다. 거기 있는 값(`var(--accent)` 같은 색), 부품(`.btn`, `.chip`, `.tbadge`), 도우미(`el()`, `stBtn()`)를 쓰고, 있는 것으로 되는 일에 새 조각을 짓지 않는다.
- 바꾼 화면은 미리 보기(`app` 폴더에서 `npm run preview`)에 후보로 붙여 실제로 띄워 보인다. 계정 주인이 그 화면을 보고 좋다고 한 조각만 `app/web`으로 옮기고, 그것만 새 판에 넣는다. 올린 뒤에 묻지 않는다.
- 한 조각에 대한 답을 다른 조각의 허락으로 쓰지 않는다. 자리에 대한 답은 모양의 허락이 아니다.
- 받은 요청 문장을 다른 말로 바꿔 적지 않는다. 그 문장을 그대로 확인 문장으로 쓴다.
- 화면 글은 꾸미지 않는다. 다음에 누를 것, 왜 안 됐는지, 숫자를 어디까지 믿을 수 있는지만 남긴다.
- 설명 줄(제목 아래 풀이, 입력 칸 아래 안내, 단추 옆 덧말, 팝업의 작은 글)을 두지 않는다. 꼭 필요한 설명만 칸 이름이나 제목 옆 아이콘에 올리면 보이게 한다.
- 화면의 말을 바꿀 때는 후보를 먼저 보이고, 계정 주인이 고른 것만 넣는다. 고른 말과 쓰지 않는 말은 [용어집](docs/ui/glossary.md)에 적는다.

## 공개 저장소다

- 사람 이름, 계정, 시트 주소, PC 경로, 실제 가게의 숫자, 대화 내용과 인용을 파일, 주석, 커밋에 넣지 않는다.
- 비밀번호와 로그인 열쇠를 저장하거나 옮기지 않는다.
- 커밋에 공동 작성자 줄을 붙이지 않는다.

## 카페24

- 보기만 한다. 저장, 수정, 삭제, 등록을 누르지 않는다.
- 주소에 붙이는 값(개수, 정렬, 필터)이 그 계정에 기억되는지 먼저 확인한다.

## 확인

- `app` 폴더에서 `npm test`.
- 윈도우 확인은 GitHub Actions(`.github/workflows/windows.yml`)로 한다. 끝나면 `gh run view <id> --json status,conclusion,jobs`로 결론을 직접 읽는다.
- 사람 눈이 필요한 것은 [docs/test.md](docs/test.md)의 순서로 윈도우에서 본다.

## 새 판

1. 넣을 가지를 `next`에 합친다.
2. 같은 커밋에서 `app/package.json`과 `app/package-lock.json` 맨 위 두 군데의 판 번호를 올리고 `docs/changes.md`에 `- X.Y.Z: 한 줄`을 더한다.
3. `npm test`.
4. `git tag vX.Y.Z` → `git push origin vX.Y.Z` → Actions가 끝나면 결론과 릴리스의 `shopkit-win-x64.zip`이 공개 상태인지 확인한다.
5. `git push origin next:main && git push origin next`.

새 판은 계정 주인이 올리라고 한 때에만 올린다.
