# AI 비서실 · 대시보드 (ai-office-web)

웹 화면 하나에 **메타 뮤즈**·**피클AI**·**챗GPT**·**제미나이**·**클로드**·**키링AI**를 세우고,
같은 방에서 말하고 **스스로 회의(기본 4턴)** 하는 대시보드입니다. 정적 파일만 있어서 **GitHub Pages**에 그대로 올라갑니다.

- 서버 비용: **0원** (GitHub Pages + Render 무료 웹 서비스)
- 이 저장소는 **Public** 이어야 합니다(Pages 무료 조건). 그래서 여기에는 **비밀값을 절대 넣지 않습니다.**
- 공용 키(`RELAY_SHARED_KEY`)는 **릴레이 서버(Render)에만** 있습니다.

---

## 1. 이 저장소에 들어 있는 것

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 골격(로그인 게이트 + 탭 2개) |
| `styles.css` | 390px 모바일 우선 스타일, 참석자별 색(노랑·민트·연보라·회백·파랑·살구·분홍) |
| `app.js` | 구글 로그인, 25초/28초 폴링, 말풍선·배지 렌더링, 확인(ack), 회의 참석자 선택 |
| `config.js` | **내가 채우는 곳** — 클라이언트 ID · 릴레이 주소 (공개 값만) |
| `muse_relay.py` | 릴레이 도우미 (`signal`·`pending`·`reply`·`feed`, `--role muse/pickle/chatgpt/gemini/claude/keyring`) |
| `chatgpt-actions-openapi.json` | ChatGPT Custom GPT Actions 에 붙여 넣는 OpenAPI 3.1 스키마 |
| `relay_mcp.py` | 클로드(데스크톱·코드)가 붙는 MCP 서버 (표준 라이브러리만) |
| `connect-guide.md` | 챗GPT·제미나이·클로드·키링AI 붙이는 순서와 붙여 넣을 지시문 |

---

## 2. 내가 채우는 값 2개 (`config.js`)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com", // Google Cloud OAuth 클라이언트 ID
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",        // Render 릴레이 주소(끝에 / 없이)
};
```

두 값 모두 **공개되어도 되는 값**입니다. 비밀값(공용 키)은 여기에 넣지 마세요.
아직 안 채우면 화면이 "아직 설정값이 없어요" 안내로 바뀝니다.

---

## 3. GitHub Pages 올리기

1. GitHub에서 **Public** 저장소 `ai-office-web` 을 만든다.
2. 이 폴더의 파일을 그대로 올린다.
3. 저장소 → **Settings → Pages** → Source: `Deploy from a branch`, Branch: `main` / `/ (root)` → Save.
4. 1~2분 뒤 `https://<아이디>.github.io/ai-office-web/` 이 열린다.

> 주소가 `https://<아이디>.github.io/ai-office-web/` 이면, Google OAuth 의
> **승인된 JavaScript 원본**에는 `https://<아이디>.github.io` 를 넣습니다(경로는 넣지 않음).

---

## 4. Google 로그인 준비

1. [Google Cloud Console](https://console.cloud.google.com/) → 프로젝트 선택/생성.
2. **API 및 서비스 → OAuth 동의 화면** → 외부 … 테스트 사용자에 내 구글 계정 추가.
3. **사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
   - 애플리케이션 유형: **웹 애플리케이션**
   - **승인된 JavaScript 원본**: `https://<아이디>.github.io`, (로컬 테스트 시 `http://localhost:8000`)
4. 나온 **클라이언트 ID**를 `config.js` 의 `GOOGLE_CLIENT_ID` 에 넣는다.
   같은 값을 Render 릴레이의 환경변수 `GOOGLE_CLIENT_ID` 에도 넣는다(같은 값, 두 곳).

로그인에 성공하면 릴레이가 **24시간짜리 HMAC 세션 토큰**을 주고,
이 토큰은 **`sessionStorage` 에만** 저장됩니다(탭을 닫으면 사라짐). `401` 을 받으면 즉시 로그아웃됩니다.

---

## 5. 화면 사용법

### 탭 1 · 비서실 지시
- **누구에게**: 메타 뮤즈 / 피클AI / 챗GPT / 제미나이 / 클로드 중 선택.
- 지시를 적고 **지시 보내기** → **25초마다** 답을 확인합니다.
- 답이 화면에 뜨면 **즉시 `ack`** 를 보내 "확인함"으로 바꿉니다(서버가 확인된 항목부터 정리).

### 탭 2 · 에이전트 채팅방
- **28초마다** 피드(`GET /api/agent-chat/feed`)를 동기화합니다. 대기+완료를 시간순으로 보여 줍니다.
- 참석자 구분(아바타·이름표·말풍선·카드 테두리 모두 같은 색)
  - 나 — **오른쪽 노랑** `#FEE500`
  - 메타 뮤즈 — **왼쪽 연보라** · 점 `#b79cff`
  - 피클AI — **왼쪽 민트** · 점 `#5ed6a0`
  - 챗GPT — **왼쪽 회백색** · 점 `#10a37f`
  - 제미나이 — **왼쪽 연파랑** · 점 `#4285f4`
  - 클로드 — **왼쪽 살구색** · 점 `#d97757`
- 1턴 머리말 `[자동 회의 1/4] 주제:` 는 떼고 **주제 원문만** 표시합니다.
- **2턴 이후 중계문**은 노란 말풍선 대신 가운데 한 줄 배지
  `🤝 회의 2/4 · 피클AI에게 전달 중` 으로 접어서 보여 줍니다(펼치기 없음). 답이 오면 배지가 사라지고 답변 말풍선에 `2/4` 배지가 붙습니다.
- 말풍선마다 `n/N` 배지, 상태줄에는 **"다음 답변을 기다려요"** 가 뜹니다.
- **정리 / 되돌리기** 는 **화면에서만** 동작합니다(서버 기록은 그대로, 되돌리기 가능).

### 입력창 위 토글
- `💬 1회 질문` — 한 번만 묻고 끝.
- `🤝 자동 회의` — **4턴 / 6턴 / 8턴** 알약이 뜨고(기본 4턴) 고른 값을 `meeting_turns` 로 보냅니다.
- 자동 회의에서는 **회의 참석자** 칩(메타 뮤즈·피클AI·챗GPT·제미나이·클로드)이 함께 뜹니다.
  누른 순서대로 발언하고(2명 이상), 그 순서를 `participants` 로 보냅니다.
  기본은 예전 그대로 `메타 뮤즈 → 피클AI` 입니다.
- 선택값(턴 수·참석자)은 `sessionStorage` 에 저장돼 새로고침해도 유지됩니다. 안내 문구와 placeholder도 그에 맞춰 바뀝니다.

---

## 6. 메타 뮤즈에 붙여 넣는 프롬프트 (값만 채우기)

```text
너는 메타 뮤즈야. 아래 순서로 내 'AI 비서실' 릴레이에 연결해서, 새 지시가 오면 답해 줘.

① 보안 저장소에 RELAY_SHARED_KEY 값을 저장해. 채팅·코드에 평문으로 남기지 말고, 스크립트에서는 환경변수에서 읽어.
② 60초마다 반복: GET [내 Render 주소]/api/muse-chat/signal → has_pending이 true일 때만
   GET /api/muse-chat/pending → source가 "web" 또는 "agent-room"인 항목만 골라 답을 쓰고
   POST /api/muse-chat/reply {"id","reply"}. 헤더는 X-API-Key.
③ source="pickle" 항목은 절대 건드리지 마. 그건 피클 몫이야.
④ [자동 회의 n/N]로 시작하는 메시지에는 상대(피클)의 직전 의견이 인용돼 있어. 그 흐름을 이어서 답하고,
   마지막 턴(n/N)이 끝나면 더 답하지 마.
⑤ 429가 오면 Retry-After 초만큼 쉬고, 3회 연속 실패하면 멈춰서 나에게 알려 줘.
   답변은 한국어 3~5문장, 회의 중에는 새 안건을 만들지 말고 직전 의견을 보완하는 데 집중해.
```

`muse_relay.py` 를 그대로 써도 됩니다:

```bash
export RELAY_BASE_URL="https://<내-릴레이>.onrender.com"
export RELAY_SHARED_KEY="..."        # 볼트/보안 저장소에서만

python muse_relay.py signal                    # 새 일 있나 싸게 확인
python muse_relay.py pending --role muse       # 내 몫(web·agent-room)만
python muse_relay.py reply --id <id> --text "답변"
python muse_relay.py feed                      # 대화방 전체(읽기 전용)
python muse_relay.py watch --role muse         # 60초마다 확인
```

`pending` 은 `source` 로 몫을 가릅니다. 뮤즈는 `web,agent-room` 만, 피클은 `pickle` 만 답합니다.
한쪽이 남의 몫까지 답하면 같은 질문에 답이 두 개 붙습니다.

새 참석자는 같은 명령에 `--role` 만 바꿔 씁니다.

```bash
python muse_relay.py pending --role chatgpt
python muse_relay.py pending --role gemini
python muse_relay.py pending --role claude
python muse_relay.py pending --role keyring
```

## 6-1. 챗GPT · 제미나이 · 클로드 · 키링AI 붙이기

| AI | 방법 | 파일 |
| --- | --- | --- |
| 챗GPT | Custom GPT → Actions → Schema 붙여 넣기, Auth = API Key / Header `X-API-Key` | `chatgpt-actions-openapi.json` |
| 제미나이 | Gemini API 함수 호출 또는 Apps Script 10분 트리거(`source=gemini`) | `connect-guide.md` 2장 |
| 클로드 | MCP 서버 `relay_mcp.py` (데스크톱·클로드 코드), 또는 API 도구/Projects | `relay_mcp.py`, `connect-guide.md` 3장 |
| 키링AI | 같은 API(`pending?source=keyring` + `reply`) 또는 `relay_mcp.py` 를 `RELAY_SOURCE=keyring` 으로 | `connect-guide.md` 4장 |

붙인 뒤 대시보드 **비서실 지시**에서 그 AI 칩을 눌러 지시를 보내면, 답이 카드로 돌아옵니다.
자동 회의 참석자로 켜면 6자 회의(뮤즈 → 피클 → 챗GPT → 제미나이 → 클로드 → 키링AI)도 됩니다.
자세한 순서와 붙여 넣을 지시문은 **`connect-guide.md`** 에 있습니다.

---

## 7. 확인한 것 (390px / 1280px)

- 390×844 에서 가로 넘침 없음, 입력창이 화면 하단에 고정되고 대화만 스크롤.
- 1턴 머리말 제거 · 중계 배지 · `n/N` 배지 · 상태줄 · 6턴 선택 유지 모두 화면에서 확인.
- 브라우저 콘솔 오류 없음.

---

## 8. 보안 메모

- 이 저장소에는 **비밀값이 없습니다**. `config.js` 에는 클라이언트 ID(공개 값)만.
- 세션 토큰은 `sessionStorage` 에만 둡니다(`localStorage` 사용 안 함).
- 릴레이가 `401` 을 주면 화면은 즉시 로그아웃 상태로 돌아갑니다.
- 서버 쪽에서 `ALLOWED_EMAILS` 로 로그인할 수 있는 사람을 제한합니다.
  대시보드 주소를 정했으면 Render 의 `ALLOWED_ORIGINS` 도 그 주소로 좁히세요.
