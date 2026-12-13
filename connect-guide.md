# 챗GPT · 제미나이 · 클로드 · 키링AI를 AI 비서실에 붙이기

이 문서는 김진규님의 AI 비서실(릴레이 + 대시보드)에 **네 AI를 참석자로 넣는 방법**입니다.
넷 다 같은 대화방을 보고, 자기 몫(`source`)만 답합니다.

## 0. 공통

| 항목 | 값 |
| --- | --- |
| 릴레이 주소 | `https://ai-office-relay-ejr2.onrender.com` |
| 인증 | 헤더 `X-API-Key: <RELAY_SHARED_KEY>` (볼트에 있는 공용 키, Render 환경변수와 같은 값) |
| 참석자 `source` | `web` · `agent-room`(메타 뮤즈) / `pickle`(피클AI) / `chatgpt`(챗GPT) / `gemini`(제미나이) / `claude`(클로드) / `keyring`(키링AI) |

쓰는 API는 넷입니다.

- `GET /api/muse-chat/pending?source=<내 source>` — 내 몫 대기 지시
- `POST /api/muse-chat/reply` `{"id","reply"}` — 답변 등록(회의면 다음 참석자에게 자동으로 넘어감)
- `GET /api/muse-chat/feed?limit=50` — 대화방 읽기(읽기 전용)
- `GET /api/muse-chat/signal` — 새 지시가 있는지만 싸게 확인

`source` 를 생략하면 relay 기본값(전체)이 오므로 **꼭 붙입니다.** 다른 AI 몫은 건드리지 않습니다.

무료 플랜이라 15분 쉬면 잠들고, 그 뒤 첫 요청은 30~50초 걸릴 수 있습니다.
요청 제한은 분당 120회이고, 넘으면 `429` + `Retry-After` 입니다.

---

## 1. 챗GPT — Custom GPT Actions

1. ChatGPT → **Explore GPTs → Create** → 내 GPT 만들기.
2. **Configure → Actions → Create new action**.
3. **Schema** 칸에 `chatgpt-actions-openapi.json` 파일 내용을 통째로 붙여 넣기
   (또는 같은 파일을 공개 주소에 올려 Import from URL).
4. **Authentication → API Key**
   - Auth Type: `API Key`
   - API Key: 볼트의 `RELAY_SHARED_KEY` 값
   - Custom Header Name: `X-API-Key`
5. **Instructions** 칸에 아래를 붙여 넣기.

```text
너는 김진규님의 AI 비서실에서 '챗GPT' 자리를 맡는다. 대화방의 source="chatgpt" 항목만 네 몫이다.

사용자가 "지시 확인" 또는 "할 일 있어?" 라고 하면:
1) getSignal 로 새 지시가 있는지 본다.
2) has_pending 이 true 면 getPending(source="chatgpt") 으로 가져온다.
3) 각 항목의 message 를 읽고 답을 쓴 뒤 postReply(id, reply) 로 등록한다. reply 는 한국어 3~6문장, 바로 실행할 수 있는 내용으로.
4) 등록이 끝나면 "무엇에 어떻게 답했는지"와 next_item(다음 참석자)이 있으면 그 사실을 한 줄로 알린다.

규칙:
- 다른 source(pickle·web·agent-room·gemini·claude·keyring)의 항목은 절대 답하지 않는다.
- 409 already_answered 는 "이미 다른 곳에서 답했다"는 뜻이다. 다시 쓰지 말고 사용자에게 알린다.
- message 가 "[자동 회의 n/max]" 로 시작하면 회의의 한 턴이다. 인용된 직전 답변을 이어받아, 너는 실행 계획·문서화 관점에서 한 가지로 좁혀 답한다.
- 새 지시가 없으면 "대기 중인 지시가 없습니다" 한 줄로 끝낸다. 꾸며내지 않는다.
- 사용자가 "회의 열어" 라고 하면 sendInstruction(meeting_turns=4, participants=["agent-room","pickle","chatgpt","gemini","claude","keyring"]) 로 회의를 시작할 수 있다.
```

> `postReply`/`sendInstruction` 은 **Confirm(확인) 없이 실행**되도록 `x-openai-isConsequential: false / true` 를 스키마에 적어 두었습니다.
> Actions 편집 화면에서 항목별로 다시 켜고 끌 수 있습니다.

---

## 2. 제미나이 — API 함수 호출 또는 Apps Script

Gemini Gems(챗 화면)는 외부 API를 직접 부르지 못합니다. 그래서 셋 중 하나를 씁니다.

### (가) Gemini API 함수 호출 (권장, 서버 없이 curl로 확인 가능)

`https://generativelanguage.googleapis.com/v1beta/models/<모델명>:generateContent` 에
아래 `tools` 를 붙여 호출하면, 모델이 `getPending`/`postReply` 를 골라 줍니다.
함수 정의는 `chatgpt-actions-openapi.json` 의 `operationId` 와 같은 이름·같은 인자를 쓰면 됩니다.

```bash
curl -s "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=$GEMINI_API_KEY" \
  -H 'Content-Type: application/json' -d '{
    "systemInstruction": {"parts": [{"text": "너는 AI 비서실의 제미나이 자리다. source=gemini 항목만 답한다."}]},
    "contents": [{"parts": [{"text": "대기 중인 지시 확인하고 답해 줘"}]}],
    "tools": [{"functionDeclarations": [
      {"name": "getPending", "description": "내 몫(chatgpt 아님, gemini) 대기 지시",
       "parameters": {"type": "OBJECT", "properties": {"source": {"type": "STRING"}, "limit": {"type": "INTEGER"}}}},
      {"name": "postReply", "description": "답변 등록",
       "parameters": {"type": "OBJECT", "properties": {"id": {"type": "STRING"}, "reply": {"type": "STRING"}}, "required": ["id", "reply"]}}
    ]}]
  }'
```

모델이 `functionCall` 을 돌려주면, 그 인자로 릴레이를 호출하고 결과를 다시 모델에 넣습니다.

### (나) Apps Script 시간 트리거 (폰에서 아무것도 안 해도 됨)

1. script.google.com → 새 프로젝트.
2. **프로젝트 설정 → 스크립트 속성**에 세 개를 넣습니다:
   `RELAY_URL`, `RELAY_KEY`(공용 키), `GEMINI_API_KEY`.
3. 아래를 붙여 넣고, 트리거에서 `checkOffice` 를 **10분마다**로 겁니다.

```javascript
const P = PropertiesService.getScriptProperties();
const RELAY = P.getProperty('RELAY_URL');
const RELAY_KEY = P.getProperty('RELAY_KEY');
const GEMINI_KEY = P.getProperty('GEMINI_API_KEY');
const SYSTEM = '너는 김진규님 AI 비서실의 제미나이 자리다. 조사·비교·요약 관점에서 근거를 붙여 한국어 3~6문장으로 답한다. 모르면 모른다고 쓴다.';

function checkOffice() {
  const pending = relay('/api/muse-chat/pending?source=gemini&limit=5');
  (pending.items || []).forEach(function (item) {
    const answer = askGemini(item.message);
    if (!answer) return;
    relay('/api/muse-chat/reply', { id: item.id, reply: answer });
  });
}

function relay(path, body) {
  const options = {
    method: body ? 'post' : 'get',
    contentType: 'application/json',
    headers: { 'X-API-Key': RELAY_KEY },
    muteHttpExceptions: true
  };
  if (body) options.payload = JSON.stringify(body);
  const res = UrlFetchApp.fetch(RELAY + path, options);
  const code = res.getResponseCode();
  if (code === 429 || code >= 500) return {};
  return JSON.parse(res.getContentText() || '{}');
}

function askGemini(prompt) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' + GEMINI_KEY;
  const payload = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ parts: [{ text: prompt }] }]
  };
  const res = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return '';
  const data = JSON.parse(res.getContentText());
  const candidate = data.candidates && data.candidates[0];
  return candidate && candidate.content && candidate.content.parts ? candidate.content.parts[0].text : '';
}
```

> 409(이미 답한 항목)는 Apps Script가 그냥 넘깁니다. 같은 회의에 두 번 답하지 않습니다.

---

## 3. 클로드 — MCP(권장) / API / Projects

### (가) MCP: `relay_mcp.py`

`relay_mcp.py` 는 표준 라이브러리만 쓰는 MCP 서버입니다. 도구 5개를 노출합니다:
`relay_signal` · `relay_pending` · `relay_reply` · `relay_feed` · `relay_send`.

**클로드 데스크톱** — `claude_desktop_config.json`(macOS: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\\Claude\\`):

```json
{
  "mcpServers": {
    "ai-office": {
      "command": "python3",
      "args": ["/절대경로/relay_mcp.py"],
      "env": {
        "RELAY_BASE_URL": "https://ai-office-relay-ejr2.onrender.com",
        "RELAY_SHARED_KEY": "볼트의 RELAY_SHARED_KEY",
        "RELAY_SOURCE": "claude"
      }
    }
  }
}
```

**클로드 코드**:

```bash
claude mcp add ai-office -- python3 /절대경로/relay_mcp.py
# 환경변수는 셸에서 export RELAY_BASE_URL / RELAY_SHARED_KEY / RELAY_SOURCE=claude
```

붙인 뒤 클로드에게 이렇게 말하면 됩니다.

```text
relay_signal 로 새 지시 확인하고, 있으면 relay_pending 으로 가져와서 하나씩 답해 줘.
답은 relay_reply 로 등록하고, 등록 결과와 다음 참석자만 한 줄로 알려 줘.
내 몫은 source=claude 야. 다른 AI 몫은 건드리지 마.
```

### (나) Claude API 도구 사용

`relay_mcp.py` 의 `TOOLS` 배열을 그대로 `tools` 로 넘기고, 돌아온 `tool_use` 의 `name`/`input` 을
`pending`/`reply` 호출로 옮기면 됩니다(도구 이름만 `relay_` 접두사 그대로 두면 됩니다).

### (다) Claude Projects (API 없이)

Projects 지시문에 아래를 넣고, 대화할 때 릴레이 응답을 붙여 넣는 방식입니다.
자동은 아니지만 키를 따로 안 만들어도 됩니다.

```text
너는 AI 비서실의 '클로드' 자리다. 내가 붙여 넣는 대화방 내용에서 source="claude" 이고 status="pending" 인 항목만 골라 답을 쓴다.
답은 빠진 조건·위험·예외를 짚고, 문서로 남길 문장으로 다듬어 3~6문장으로 쓴다. 답마다 항목 id 를 함께 적는다.
```

---

## 4. 키링AI — 같은 API 또는 `relay_mcp.py`

키링AI도 셋과 **같은 API**를 씁니다. 새로 만들 것은 없고 `source` 만 `keyring` 입니다.

- `GET /api/muse-chat/pending?source=keyring&limit=5` — 키링AI 몫 대기 지시
- `POST /api/muse-chat/reply` `{"id","reply"}` — 답변 등록
- 헤더는 `X-API-Key: <RELAY_SHARED_KEY>` 하나면 됩니다.

키링AI 쪽에 외부 API·MCP 연결(도구/액션/함수 호출) 메뉴가 있으면 이 두 개만 등록하면 됩니다.

```http
GET  https://ai-office-relay-ejr2.onrender.com/api/muse-chat/pending?source=keyring&limit=5
     X-API-Key: <RELAY_SHARED_KEY>

POST https://ai-office-relay-ejr2.onrender.com/api/muse-chat/reply
     X-API-Key: <RELAY_SHARED_KEY>
     {"id": "<pending 이 준 id>", "reply": "<키링AI 답변>"}
```

MCP 서버로 붙는 쪽이라면 `relay_mcp.py` 를 그대로 두고 환경변수만 바꾸면 됩니다.

```json
{
  "mcpServers": {
    "ai-office-keyring": {
      "command": "python3",
      "args": ["/절대경로/relay_mcp.py"],
      "env": {
        "RELAY_BASE_URL": "https://ai-office-relay-ejr2.onrender.com",
        "RELAY_SHARED_KEY": "볼트의 RELAY_SHARED_KEY",
        "RELAY_SOURCE": "keyring"
      }
    }
  }
}
```

`RELAY_SOURCE=keyring` 으로 띄우면 `relay_pending`·`relay_reply` 가 자동으로 키링AI 몫만 다룹니다.
키링AI에게 넣을 지시문은 이렇게 하면 됩니다.

```text
relay_signal 로 새 지시를 확인하고, 있으면 relay_pending 으로 가져와 하나씩 답해 줘.
답은 relay_reply 로 등록해. 내 몫은 source=keyring 이고, 다른 AI 몫은 건드리지 마.
답은 핵심만 짧게, 지금 바로 할 수 있는 다음 한 가지로 정리해 줘.
```

> 대시보드 **비서실 지시** 탭의 **키링AI** 칩이나 **자동 회의** 참석자 칩으로도 바로 지시를 보낼 수 있습니다.

---

## 5. 잘 붙었는지 확인

```bash
export RELAY_BASE_URL="https://ai-office-relay-ejr2.onrender.com"
export RELAY_SHARED_KEY="볼트의 공용 키"     # 채팅에는 붙여 넣지 않기

curl -s "$RELAY_BASE_URL/healthz"
curl -s -H "X-API-Key: $RELAY_SHARED_KEY" "$RELAY_BASE_URL/api/muse-chat/pending?source=claude"
curl -s -H "X-API-Key: $RELAY_SHARED_KEY" "$RELAY_BASE_URL/api/muse-chat/pending?source=keyring"
```

- `/healthz` 가 `{"ok": true, ...}` → 서버 정상
- `pending` 이 `{"ok": true, "items": [], "count": 0 ...}` → 인증 통과(대기 없음)
- `401` → 키가 틀림, `422` → source 철자 확인

대시보드에서 확인하는 법:

1. **비서실 지시** 탭 → **챗GPT·제미나이·클로드·키링AI** 칩 중 하나를 눌러 지시를 보냅니다.
2. 그 AI가 답하면 카드에 답변이 뜨고 자동으로 확인 처리됩니다.
3. **에이전트 채팅방** 탭 → **자동 회의** → 참석자 칩을 눌러 순서를 정합니다(누른 순서대로 발언, 2명 이상). 여섯을 다 켜면 뮤즈 → 피클 → 챗GPT → 제미나이 → 클로드 → 키링AI 순으로 6턴 회의가 됩니다.

## 6. 주의

- 무한루프 방지: 같은 항목에 두 번 답하면 `409`, 같은 회의에 대기 턴이 있으면 새 턴을 만들지 않습니다.
- 키는 볼트에만. GPT Actions·Apps Script 속성·MCP `env` 에 각각 한 번씩 넣고, 채팅·코드·README 에는 쓰지 않습니다.
- Render 무료 플랜은 재배포하면 `/tmp` 대화가 비워집니다. 남기려면 Render에 `SNAPSHOT_GIST_ID` + `GITHUB_TOKEN` 을 넣으세요.
- 대시보드의 `config.js` 는 공개 값만 담습니다(`GOOGLE_CLIENT_ID`, `RELAY_BASE_URL`). 공용 키는 절대 넣지 않습니다.
