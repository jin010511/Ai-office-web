#!/usr/bin/env python3
"""메타 뮤즈(또는 피클)용 릴레이 도우미.

- 공용 키는 환경변수 RELAY_SHARED_KEY 에서만 읽는다. 코드·로그·채팅에 평문으로 남기지 않는다.
- 릴레이 주소는 RELAY_BASE_URL 에서 읽는다.

준비:
    pip install requests
    export RELAY_BASE_URL="https://내-릴레이.onrender.com"
    export RELAY_SHARED_KEY="볼트에 있는 공용 키"   # 비밀값은 여기서만

쓰는 법:
    python muse_relay.py signal                 # 새 일이 있는지만 싸게 확인
    python muse_relay.py pending --role muse    # 내 몫(web·agent-room)만
    python muse_relay.py pending --role chatgpt # 챗GPT 몫만 (gemini·claude·keyring 도 같음)
    python muse_relay.py reply --id <id> --text "답변"
    python muse_relay.py feed                   # 전체 대화 읽기(읽기 전용)
    python muse_relay.py watch --role muse      # 60초마다 확인 → 새 지시면 받아만 둔다

규칙(마누알 ③):
    - 뮤즈는 source 가 "web" 또는 "agent-room" 인 항목만 답한다.
    - source == "pickle" 항목은 절대 건드리지 않는다. 그건 피클 몫이다.
    - 429 는 Retry-After 만큼 쉰다. 3회 연속 실패하면 멈추고 사람에게 알린다.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE_URL = os.environ.get("RELAY_BASE_URL", "").rstrip("/")
SHARED_KEY = os.environ.get("RELAY_SHARED_KEY", "")

MUSE_SOURCES = ("web", "agent-room")
PICKLE_SOURCES = ("pickle",)
CHATGPT_SOURCES = ("chatgpt",)
GEMINI_SOURCES = ("gemini",)
CLAUDE_SOURCES = ("claude",)
KEYRING_SOURCES = ("keyring",)

ROLE_SOURCES = {
    "muse": MUSE_SOURCES,
    "pickle": PICKLE_SOURCES,
    "chatgpt": CHATGPT_SOURCES,
    "gemini": GEMINI_SOURCES,
    "claude": CLAUDE_SOURCES,
    "keyring": KEYRING_SOURCES,
}

MAX_CONSECUTIVE_FAILURES = 3


class RelayError(Exception):
    def __init__(self, message: str, status: int | None = None, retry_after: int = 0) -> None:
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def _require_env() -> None:
    missing = [
        name
        for name, value in (("RELAY_BASE_URL", BASE_URL), ("RELAY_SHARED_KEY", SHARED_KEY))
        if not value
    ]
    if missing:
        raise RelayError(f"환경변수가 비어 있습니다: {', '.join(missing)}")


def _request(method: str, path: str, payload: dict | None = None, timeout: float = 30.0) -> dict:
    _require_env()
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
        retry_after = 0
        try:
            retry_after = int(error.headers.get("Retry-After", "0") or 0)
        except (TypeError, ValueError):
            retry_after = 0
        try:
            parsed = json.loads(body)
            message = parsed.get("message") or (parsed.get("detail") or {}).get("message") or body
            if isinstance(message, dict):
                message = message.get("message") or json.dumps(message, ensure_ascii=False)
        except ValueError:
            parsed, message = {}, body
        raise RelayError(
            f"HTTP {error.code}: {message}" if error.code != 429 else "HTTP 429: 요청이 너무 많습니다",
            status=error.code,
            retry_after=retry_after,
        ) from None
    except urllib.error.URLError as error:
        raise RelayError(f"릴레이에 닿지 못했습니다: {error.reason}") from None


# --------------------------------------------------------------------- 공개 함수


def signal() -> dict:
    """새 지시가 있는지만 싸게 확인한다."""
    return _request("GET", "/api/muse-chat/signal")


def pending(role: str = "muse", limit: int = 20) -> list[dict]:
    """내 몫의 대기 항목만 가져온다. role 은 muse·pickle·chatgpt·gemini·claude·keyring."""
    sources = ROLE_SOURCES.get(role, MUSE_SOURCES)
    query = urllib.parse.urlencode({"source": ",".join(sources), "limit": limit})
    return _request("GET", f"/api/muse-chat/pending?{query}").get("items", [])


def reply(item_id: str, text: str) -> dict:
    """답변을 등록한다. 이미 답한 항목(409)이면 예외 대신 그대로 알려 준다."""
    try:
        return _request(
            "POST", "/api/muse-chat/reply", {"id": item_id, "reply": text}
        )
    except RelayError as error:
        if error.status == 409:
            return {"ok": False, "code": "already_answered", "id": item_id}
        raise


def feed(limit: int = 100) -> list[dict]:
    """대화방 전체(대기 + 완료) 읽기 전용."""
    return _request("GET", f"/api/agent-chat/feed?limit={limit}").get("items", [])


def ack(item_ids: list[str]) -> dict:
    return _request("POST", "/api/muse-chat/ack", {"ids": item_ids})


def watch(role: str = "muse", interval: int = 60, once: bool = False) -> int:
    """60초마다 signal → pending. 새 지시는 출력만 하고 답은 사람/에이전트가 쓴다."""
    failures = 0
    print(f"[muse_relay] {interval}초마다 확인합니다 (role={role}). 멈추려면 Ctrl+C.")
    while True:
        try:
            status = signal()
            if status.get("has_pending"):
                items = pending(role=role)
                if items:
                    print(f"[muse_relay] 새 지시 {len(items)}건")
                    for item in items:
                        meeting = ""
                        if item.get("meeting_id"):
                            meeting = (
                                f" [회의 {item.get('turn_index')}/{item.get('max_turns')}]"
                            )
                        print(f"  - id={item['id']}{meeting} source={item['source']}")
                        print("    " + " ".join(str(item.get("message", "")).split())[:300])
            else:
                print("[muse_relay] 새 지시 없음")
            failures = 0
        except RelayError as error:
            if error.status == 429:
                wait = error.retry_after or interval
                print(f"[muse_relay] 요청 제한(429). {wait}초 쉽니다.")
                time.sleep(wait)
                continue
            failures += 1
            print(f"[muse_relay] 실패 {failures}/{MAX_CONSECUTIVE_FAILURES}: {error}")
            if failures >= MAX_CONSECUTIVE_FAILURES:
                print("[muse_relay] 3회 연속 실패로 멈춥니다. 사람에게 알려 주세요.")
                return 2
        if once:
            return 1 if failures else 0
        time.sleep(interval)


# --------------------------------------------------------------------- CLI


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AI 비서실 릴레이 도우미")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("signal", help="새 지시가 있는지 확인")
    pending_parser = sub.add_parser("pending", help="내 몫의 대기 항목")
    pending_parser.add_argument("--role", choices=tuple(ROLE_SOURCES), default="muse")
    pending_parser.add_argument("--limit", type=int, default=20)

    reply_parser = sub.add_parser("reply", help="답변 등록")
    reply_parser.add_argument("--id", required=True)
    reply_parser.add_argument("--text", required=True)

    feed_parser = sub.add_parser("feed", help="대화방 전체 읽기")
    feed_parser.add_argument("--limit", type=int, default=100)

    ack_parser = sub.add_parser("ack", help="확인 처리")
    ack_parser.add_argument("--id", action="append", required=True)

    watch_parser = sub.add_parser("watch", help="주기적으로 확인")
    watch_parser.add_argument("--role", choices=tuple(ROLE_SOURCES), default="muse")
    watch_parser.add_argument("--interval", type=int, default=60)
    watch_parser.add_argument("--once", action="store_true")

    args = parser.parse_args(argv)

    try:
        if args.command == "signal":
            print(json.dumps(signal(), ensure_ascii=False, indent=2))
        elif args.command == "pending":
            items = pending(role=args.role, limit=args.limit)
            print(json.dumps(items, ensure_ascii=False, indent=2))
        elif args.command == "reply":
            print(json.dumps(reply(args.id, args.text), ensure_ascii=False, indent=2))
        elif args.command == "feed":
            print(json.dumps(feed(limit=args.limit), ensure_ascii=False, indent=2))
        elif args.command == "ack":
            print(json.dumps(ack(args.id), ensure_ascii=False, indent=2))
        elif args.command == "watch":
            return watch(role=args.role, interval=args.interval, once=args.once)
    except RelayError as error:
        print(f"[muse_relay] 실패: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
