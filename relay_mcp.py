#!/usr/bin/env python3
"""AI 비서실 릴레이 MCP 서버 (표준 라이브러리만 사용).

클로드 데스크톱·클로드 코드 같은 MCP 클라이언트가 이 스크립트를 띄우면,
대화 중에 `relay_*` 도구로 AI 비서실 대화방을 읽고 답할 수 있다.

준비:
    export RELAY_BASE_URL="https://ai-office-relay-ejr2.onrender.com"
    export RELAY_SHARED_KEY="볼트의 공용 키"      # 비밀값은 환경변수로만
    export RELAY_SOURCE="claude"                  # 기본값. chatgpt/gemini/keyring 등으로도 가능

클로드 데스크톱 설정(claude_desktop_config.json) 예:
    {
      "mcpServers": {
        "ai-office": {
          "command": "python3",
          "args": ["/절대경로/relay_mcp.py"],
          "env": {
            "RELAY_BASE_URL": "https://ai-office-relay-ejr2.onrender.com",
            "RELAY_SHARED_KEY": "볼트의 공용 키",
            "RELAY_SOURCE": "claude"
          }
        }
      }
    }

전송: stdio, 줄바꿈으로 구분하는 JSON-RPC 2.0 (MCP 규격).
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "ai-office-relay"
SERVER_VERSION = "1.2.0"

BASE_URL = os.environ.get("RELAY_BASE_URL", "").rstrip("/")
SHARED_KEY = os.environ.get("RELAY_SHARED_KEY", "")
DEFAULT_SOURCE = os.environ.get("RELAY_SOURCE", "claude")

SOURCES = ["web", "agent-room", "pickle", "chatgpt", "gemini", "claude", "keyring"]

TOOLS = [
    {
        "name": "relay_pending",
        "description": (
            "AI 비서실에서 내 몫(기본 RELAY_SOURCE)의 대기 지시를 가져온다. "
            "답할 것이 없으면 빈 목록이 온다. 다른 AI 몫은 건드리지 않는다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "source": {"type": "string", "enum": SOURCES, "description": "기본값 RELAY_SOURCE"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 20},
            },
        },
    },
    {
        "name": "relay_reply",
        "description": (
            "대기 항목에 답변을 등록한다. 성공하면 항목이 done 이 되고, 자동 회의면 "
            "다음 참석자 턴이 만들어진다. 이미 답한 항목은 409(already_answered)다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "relay_pending 이 준 id"},
                "reply": {"type": "string", "description": "답변 본문(최대 8000자)"},
            },
            "required": ["id", "reply"],
        },
    },
    {
        "name": "relay_feed",
        "description": "대화방 전체(대기 + 완료)를 시간 오름차순으로 읽는다. 읽기 전용.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
                "since": {"type": "string", "description": "이 시각(UTC ISO) 이후 항목만"},
            },
        },
    },
    {
        "name": "relay_signal",
        "description": "새 지시가 있는지만 싸게 확인한다(has_pending + 몫별 대기 수).",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "relay_send",
        "description": (
            "다른 AI에게 지시를 보내거나 자동 회의를 시작한다. "
            "meeting_turns 2~10 이면 회의, participants 로 참석자·발언 순서를 정한다."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "message": {"type": "string"},
                "source": {"type": "string", "enum": SOURCES},
                "meeting_turns": {"type": "integer", "minimum": 1, "maximum": 10, "default": 1},
                "topic": {"type": "string"},
                "participants": {
                    "type": "array",
                    "minItems": 2,
                    "items": {"type": "string", "enum": SOURCES},
                },
            },
            "required": ["message"],
        },
    },
]


class RelayError(Exception):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


def _request(method: str, path: str, payload: dict | None = None, timeout: float = 45.0) -> dict:
    if not BASE_URL or not SHARED_KEY:
        raise RelayError("RELAY_BASE_URL 또는 RELAY_SHARED_KEY 환경변수가 비어 있습니다.")
    data = None
    headers = {"X-API-Key": SHARED_KEY, "Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = urllib.request.Request(BASE_URL + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8", "replace")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(body)
        except ValueError:
            parsed = {}
        detail = parsed.get("detail")
        message = parsed.get("message") or parsed.get("code")
        if isinstance(detail, dict):
            message = detail.get("message") or detail.get("code") or message
        elif isinstance(detail, str):
            message = detail
        raise RelayError(
            f"HTTP {error.code}: {message or body[:300]}", status=error.code
        ) from None
    except urllib.error.URLError as error:
        raise RelayError(f"릴레이에 닿지 못했습니다: {error.reason}") from None


def tool_pending(args: dict) -> dict:
    source = args.get("source") or DEFAULT_SOURCE
    limit = int(args.get("limit") or 20)
    query = urllib.parse.urlencode({"source": source, "limit": max(1, min(200, limit))})
    return _request("GET", f"/api/muse-chat/pending?{query}")


def tool_reply(args: dict) -> dict:
    item_id = str(args.get("id") or "").strip()
    reply = str(args.get("reply") or "").strip()
    if not item_id or not reply:
        raise RelayError("id 와 reply 가 모두 필요합니다.")
    return _request("POST", "/api/muse-chat/reply", {"id": item_id, "reply": reply})


def tool_feed(args: dict) -> dict:
    limit = max(1, min(200, int(args.get("limit") or 50)))
    query = {"limit": limit}
    if args.get("since"):
        query["since"] = str(args["since"])
    return _request("GET", "/api/muse-chat/feed?" + urllib.parse.urlencode(query))


def tool_signal(_: dict) -> dict:
    return _request("GET", "/api/muse-chat/signal")


def tool_send(args: dict) -> dict:
    message = str(args.get("message") or "").strip()
    if not message:
        raise RelayError("message 가 필요합니다.")
    payload: dict = {"message": message, "meeting_turns": int(args.get("meeting_turns") or 1)}
    if args.get("source"):
        payload["source"] = args["source"]
    if args.get("topic"):
        payload["topic"] = args["topic"]
    if args.get("participants"):
        payload["participants"] = list(args["participants"])
    return _request("POST", "/api/muse-chat/send", payload)


HANDLERS = {
    "relay_pending": tool_pending,
    "relay_reply": tool_reply,
    "relay_feed": tool_feed,
    "relay_signal": tool_signal,
    "relay_send": tool_send,
}


def call_tool(name: str, arguments: dict | None) -> dict:
    handler = HANDLERS.get(name)
    if handler is None:
        return {
            "content": [{"type": "text", "text": f"알 수 없는 도구입니다: {name}"}],
            "isError": True,
        }
    try:
        result = handler(arguments or {})
    except RelayError as error:
        return {"content": [{"type": "text", "text": str(error)}], "isError": True}
    except (TypeError, ValueError) as error:
        return {"content": [{"type": "text", "text": f"입력이 올바르지 않습니다: {error}"}], "isError": True}
    return {
        "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
        "isError": False,
    }


def handle(request: dict) -> dict | None:
    """JSON-RPC 요청 하나를 처리한다. 알림(notification)이면 None(응답 없음)."""
    method = request.get("method")
    request_id = request.get("id")
    params = request.get("params") or {}

    if request_id is None:
        return None  # notifications/initialized 등

    if method == "initialize":
        result = {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION,
                           "instructions": "AI 비서실 대화방 도구. relay_signal → relay_pending → relay_reply 순서로 쓴다."},
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        result = call_tool(str(params.get("name") or ""), params.get("arguments"))
    else:
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32601, "message": f"지원하지 않는 메서드입니다: {method}"},
        }

    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def main() -> int:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except ValueError:
            response = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": "JSON 을 읽을 수 없습니다."},
            }
        else:
            response = handle(request) if isinstance(request, dict) else {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32600, "message": "요청 형식이 아닙니다."},
            }
        if response is not None:
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
