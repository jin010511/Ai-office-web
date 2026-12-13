/* AI 비서실 대시보드
 * - 세션 토큰은 sessionStorage 에만 둔다(새로고침은 유지, 탭을 닫으면 사라짐).
 * - 401 을 받으면 즉시 로그아웃 화면으로 돌아간다.
 * - 비밀값은 이 파일에 없다. 공용 키는 서버(Render)에만 있다.
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");

  var KEYS = {
    token: "aio.token",
    email: "aio.email",
    mode: "aio.mode",
    turns: "aio.turns",
    actors: "aio.actors",
  };
  var POLL_DESK_MS = 25000; // 비서실 지시: 25초 폴링
  var POLL_ROOM_MS = 28000; // 에이전트 채팅방: 28초 피드 동기화

  var ACTORS = {
    me: { key: "me", name: "나", initial: "나" },
    web: { key: "muse", name: "메타 뮤즈", initial: "뮤" },
    "agent-room": { key: "muse", name: "메타 뮤즈", initial: "뮤" },
    pickle: { key: "pickle", name: "피클AI", initial: "피" },
    chatgpt: { key: "chatgpt", name: "챗GPT", initial: "G" },
    gemini: { key: "gemini", name: "제미나이", initial: "제" },
    claude: { key: "claude", name: "클로드", initial: "클" },
    keyring: { key: "keyring", name: "키링AI", initial: "키" },
  };

  var DESK_TARGETS = ["web", "pickle", "chatgpt", "gemini", "claude", "keyring"];
  var MEETING_ACTORS = ["agent-room", "pickle", "chatgpt", "gemini", "claude", "keyring"];
  var DEFAULT_ACTORS = ["agent-room", "pickle"];

  function $(sel) {
    return document.querySelector(sel);
  }

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function savedMode() {
    var raw = sessionStorage.getItem(KEYS.mode);
    if (raw === "meeting" || raw === "once") return raw;
    return "once";
  }

  function savedTurns() {
    var raw = Number(sessionStorage.getItem(KEYS.turns));
    return [4, 6, 8].indexOf(raw) >= 0 ? raw : 4;
  }

  /** 회의 참석자(누른 순서 유지). 2명 미만이거나 모르는 값이면 기본값. */
  function savedActors() {
    var raw = sessionStorage.getItem(KEYS.actors);
    if (!raw) return DEFAULT_ACTORS.slice();
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return DEFAULT_ACTORS.slice();
    }
    if (!Array.isArray(parsed)) return DEFAULT_ACTORS.slice();
    var clean = parsed.filter(function (name, index) {
      return MEETING_ACTORS.indexOf(name) >= 0 && parsed.indexOf(name) === index;
    });
    return clean.length >= 2 ? clean : DEFAULT_ACTORS.slice();
  }

  var state = {
    token: sessionStorage.getItem(KEYS.token) || "",
    email: sessionStorage.getItem(KEYS.email) || "",
    tab: "desk",
    items: new Map(), // id -> item (데스크·채팅방 공용)
    acked: new Set(),
    hiddenIds: new Set(),
    mode: savedMode(),
    turns: savedTurns(),
    actors: savedActors(),
    deskTarget: "web",
    timers: {},
    busy: false,
    lastSyncAt: 0,
  };

  /* ───────────────────────────── API ───────────────────────────── */

  function api(path, options) {
    var opts = options || {};
    var method = opts.method || "GET";
    var headers = { "Content-Type": "application/json" };
    if (opts.auth !== false && state.token) headers.Authorization = "Bearer " + state.token;

    if (!RELAY) return Promise.reject(new Error("config.js 의 릴레이 주소가 비어 있어요."));

    return fetch(RELAY + path, {
      method: method,
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      mode: "cors",
      cache: "no-store",
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            if (res.status === 401) {
              signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
              var error = new Error("unauthorized");
              error.code = 401;
              throw error;
            }
            if (!res.ok) {
              var detail = data && data.detail;
              var message =
                (detail && (detail.message || detail.code)) ||
                (typeof detail === "string" ? detail : "") ||
                "요청이 실패했어요 (" + res.status + ")";
              var failure = new Error(message);
              failure.code = res.status;
              throw failure;
            }
            return data;
          });
      })
      .catch(function (error) {
        if (error && error.code === 401) throw error;
        if (error && error.message && /Failed to fetch|NetworkError|Load failed/i.test(error.message)) {
          throw new Error("릴레이에 닿지 못했어요. 잠시 뒤 다시 시도해 주세요.");
        }
        throw error;
      });
  }

  /* ───────────────────────────── 화면 유틸 ───────────────────────────── */

  var toastTimer = null;
  function toast(message) {
    var box = $("#toast");
    box.textContent = message;
    box.hidden = false;
    requestAnimationFrame(function () {
      box.classList.add("show");
    });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      box.classList.remove("show");
      setTimeout(function () {
        box.hidden = true;
      }, 200);
    }, 3200);
  }

  function timeLabel(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function byTimeAsc(a, b) {
    return String(a.created_at || "").localeCompare(String(b.created_at || ""));
  }

  function byTimeDesc(a, b) {
    return -byTimeAsc(a, b);
  }

  /* ───────────────────────────── 로그인 ───────────────────────────── */

  function gateError(message) {
    var box = $("#gate-error");
    if (!message) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    box.textContent = message;
    box.hidden = false;
  }

  function configMissing() {
    return (
      !CLIENT_ID ||
      CLIENT_ID.indexOf("YOUR_") === 0 ||
      !RELAY ||
      RELAY.indexOf("YOUR-") > -1
    );
  }

  function showGate() {
    $("#app").hidden = true;
    $("#gate").hidden = false;
    $("#gate-body").hidden = configMissing();
    $("#gate-setup").hidden = !configMissing();
  }

  function enterApp() {
    $("#gate").hidden = true;
    $("#app").hidden = false;
    $("#who").textContent = state.email || "";
    setTab(state.tab);
  }

  function signOut(message) {
    stopTimers();
    state.token = "";
    state.email = "";
    state.items = new Map();
    state.acked = new Set();
    sessionStorage.removeItem(KEYS.token);
    sessionStorage.removeItem(KEYS.email);
    showGate();
    gateError(message || "");
  }

  function onCredential(response) {
    gateError("");
    api("/api/auth/google", { method: "POST", body: { credential: response.credential }, auth: false })
      .then(function (data) {
        state.token = data.session_token;
        state.email = data.email || "";
        sessionStorage.setItem(KEYS.token, state.token);
        sessionStorage.setItem(KEYS.email, state.email);
        enterApp();
      })
      .catch(function (error) {
        gateError(error.message || "로그인에 실패했어요.");
      });
  }

  var googleTries = 0;
  function initGoogle() {
    if (configMissing()) {
      showGate();
      return;
    }
    if (!(window.google && window.google.accounts && window.google.accounts.id)) {
      googleTries += 1;
      if (googleTries < 40) setTimeout(initGoogle, 250);
      else gateError("구글 로그인 스크립트를 불러오지 못했어요. 광고 차단을 끄고 다시 열어 주세요.");
      return;
    }
    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: onCredential,
      ux_mode: "popup",
      auto_select: false,
    });
    window.google.accounts.id.renderButton($("#gbtn"), {
      theme: "filled_black",
      size: "large",
      shape: "pill",
      text: "signin_with",
      logo_alignment: "left",
      width: 300,
    });
    $("#gate-hint").textContent = "구글 계정으로 로그인하면 대화방이 열려요.";
  }

  /* ───────────────────────────── 탭 ───────────────────────────── */

  function setTab(name) {
    state.tab = name === "room" ? "room" : "desk";
    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.classList.toggle("is-on", tab.dataset.tab === state.tab);
    });
    $("#tab-desk").hidden = state.tab !== "desk";
    $("#tab-room").hidden = state.tab !== "room";
    restartTimers();
  }

  function stopTimers() {
    Object.keys(state.timers).forEach(function (key) {
      clearInterval(state.timers[key]);
      delete state.timers[key];
    });
  }

  function restartTimers() {
    stopTimers();
    if (document.hidden || !state.token) return;
    if (state.tab === "desk") {
      pollDesk();
      state.timers.desk = setInterval(pollDesk, POLL_DESK_MS);
    } else {
      syncRoom();
      state.timers.room = setInterval(syncRoom, POLL_ROOM_MS);
    }
  }

  /* ───────────────────────────── 확인(ack) ───────────────────────────── */

  var acking = false;
  function ackFresh() {
    if (acking || !state.token) return;
    var ids = [];
    state.items.forEach(function (item) {
      if (item.status === "done" && !item.acked && !state.acked.has(item.id)) ids.push(item.id);
    });
    if (!ids.length) return;

    acking = true;
    api("/api/muse-chat/ack", { method: "POST", body: { ids: ids.slice(0, 100) } })
      .then(function () {
        ids.forEach(function (id) {
          state.acked.add(id);
          var item = state.items.get(id);
          if (item) item.acked = true;
        });
      })
      .catch(function () {
        /* 확인 실패는 조용히 넘긴다(다음 폴링에서 다시 시도) */
      })
      .then(function () {
        acking = false;
      });
  }

  /* ───────────────────────────── 비서실 지시 ───────────────────────────── */

  function pollDesk() {
    if (!state.token) return;
    Promise.all([
      api("/api/muse-chat/pending?limit=50"),
      api("/api/muse-chat/replies?limit=50"),
    ])
      .then(function (results) {
        results.forEach(function (data) {
          (data.items || []).forEach(function (item) {
            state.items.set(item.id, item);
          });
        });
        state.lastSyncAt = Date.now();
        renderDesk();
        ackFresh();
      })
      .catch(function (error) {
        if (error.code === 401) return;
        if (error.code !== 429) toast(error.message);
      });
  }

  function renderDesk() {
    var list = $("#desk-list");
    var items = Array.from(state.items.values())
      .filter(function (item) {
        return !item.meeting_id && !state.hiddenIds.has(item.id);
      })
      .sort(byTimeDesc)
      .slice(0, 20);

    list.innerHTML = "";
    if (!items.length) {
      list.appendChild(node("p", "empty", "아직 보낸 지시가 없어요. 위에서 한 번만 물어보세요."));
      return;
    }

    items.forEach(function (item) {
      var actor = ACTORS[item.source] || ACTORS.web;
      var card = node("div", "card " + actor.key);
      var top = node("div", "card-top");
      top.appendChild(node("span", null, actor.name + " · " + timeLabel(item.created_at)));
      top.appendChild(
        node(
          "span",
          null,
          item.status === "pending" ? "답변 대기" : item.acked ? "확인함" : "새 답변"
        )
      );
      card.appendChild(top);
      card.appendChild(node("p", "card-q", item.message));

      if (item.reply) {
        card.appendChild(node("p", "card-a", item.reply));
      } else {
        card.appendChild(node("p", "card-a waiting", "답변을 기다리는 중…"));
      }
      list.appendChild(card);
    });
  }

  function sendDesk() {
    var input = $("#desk-input");
    var message = input.value.trim();
    if (!message || state.busy) return;

    state.busy = true;
    $("#desk-send").disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: message, source: state.deskTarget, meeting_turns: 1 },
    })
      .then(function (data) {
        input.value = "";
        state.items.set(data.item.id, data.item);
        renderDesk();
        setTimeout(pollDesk, 1200);
      })
      .catch(function (error) {
        if (error.code !== 401) toast(error.message);
      })
      .then(function () {
        state.busy = false;
        $("#desk-send").disabled = false;
      });
  }

  /* ───────────────────────────── 에이전트 채팅방 ───────────────────────────── */

  function syncRoom() {
    if (!state.token) return;
    api("/api/agent-chat/feed?limit=200")
      .then(function (data) {
        var next = new Map();
        (data.items || []).forEach(function (item) {
          next.set(item.id, item);
        });
        state.items = next;
        state.lastSyncAt = Date.now();
        renderRoom();
        ackFresh();
      })
      .catch(function (error) {
        if (error.code === 401) return;
        if (error.code !== 429) toast(error.message);
      });
  }

  function meetingMeta(item) {
    if (!item || !item.meeting_id || !item.max_turns) return null;
    var turn = Number(item.turn_index) || 0;
    var max = Number(item.max_turns) || 0;
    if (!turn || !max) return null;
    return { turn: turn, max: max };
  }

  /** 1턴 머리말(`[자동 회의 1/4] 주제:`)을 떼고 주제 원문만 남긴다. */
  function topicOf(item) {
    var text = String(item.message || "");
    var match = text.match(/^\[자동\s*회의\s*\d+\s*\/\s*\d+\]\s*주제\s*[:：]\s*([^\n]*)/);
    if (match && match[1].trim()) return match[1].trim();
    return text.trim();
  }

  function messageNode(options) {
    var actorKey = options.actorKey; // me | muse | pickle
    var side = actorKey === "me" ? "right" : "left";
    var wrap = node("div", "msg " + side);
    wrap.appendChild(node("div", "avatar " + actorKey, options.initial));

    var body = node("div", "bubble-wrap");
    var nameRow = node("div", "name-row");
    nameRow.appendChild(node("span", null, options.name));
    if (options.time) nameRow.appendChild(node("span", null, options.time));
    if (options.turnBadge) nameRow.appendChild(node("span", "chip-turn", options.turnBadge));
    body.appendChild(nameRow);

    if (options.typing) {
      var typing = node("div", "typing");
      typing.appendChild(node("i"));
      typing.appendChild(node("i"));
      typing.appendChild(node("i"));
      body.appendChild(typing);
    } else {
      body.appendChild(node("div", "bubble " + actorKey, options.text));
    }

    wrap.appendChild(body);
    return wrap;
  }

  function scrollChatToEnd() {
    var chat = $("#chat");
    if (chat) chat.scrollTop = chat.scrollHeight;
  }

  function renderRoom() {
    var chat = $("#chat");
    var items = Array.from(state.items.values())
      .filter(function (item) {
        return !state.hiddenIds.has(item.id);
      })
      .sort(byTimeAsc);

    chat.innerHTML = "";
    updateStatus(items);

    if (!items.length) {
      chat.appendChild(
        node("p", "chat-empty", "아래에 안건을 적으면 AI들이 이 방에서 말해요.")
      );
      return;
    }

    items.forEach(function (item) {
      var meta = meetingMeta(item);
      var actor = ACTORS[item.source] || ACTORS.web;
      var turnBadge = meta ? meta.turn + "/" + meta.max : "";

      if (meta) {
        if (meta.turn === 1) {
          var topic = node("div", "topic");
          topic.appendChild(node("strong", null, "회의 주제 · " + meta.max + "턴"));
          topic.appendChild(node("span", null, topicOf(item)));
          chat.appendChild(topic);
        } else if (item.status === "pending") {
          // 2턴 이후 중계문은 말풍선 대신 가운데 한 줄 배지로 접는다.
          chat.appendChild(
            node(
              "div",
              "relay-badge",
              "🤝 회의 " + meta.turn + "/" + meta.max + " · " + actor.name + "에게 전달 중"
            )
          );
        }

        if (item.reply) {
          chat.appendChild(
            messageNode({
              actorKey: actor.key,
              initial: actor.initial,
              name: actor.name,
              time: timeLabel(item.replied_at),
              turnBadge: turnBadge,
              text: item.reply,
            })
          );
        } else {
          chat.appendChild(
            messageNode({
              actorKey: actor.key,
              initial: actor.initial,
              name: actor.name,
              turnBadge: turnBadge,
              typing: true,
            })
          );
        }

        if (meta.turn === meta.max && item.status === "done") {
          chat.appendChild(node("div", "ended", "🏁 " + meta.max + "턴 회의 종료"));
        }
        return;
      }

      // 회의가 아닌 1회 질문: 내 말풍선 + 상대 답변
      chat.appendChild(
        messageNode({
          actorKey: "me",
          initial: "나",
          name: "나",
          time: timeLabel(item.created_at),
          text: item.message,
        })
      );
      if (item.reply) {
        chat.appendChild(
          messageNode({
            actorKey: actor.key,
            initial: actor.initial,
            name: actor.name,
            time: timeLabel(item.replied_at),
            text: item.reply,
          })
        );
      } else {
        chat.appendChild(
          messageNode({
            actorKey: actor.key,
            initial: actor.initial,
            name: actor.name,
            typing: true,
          })
        );
      }
    });

    scrollChatToEnd();
  }

  function updateStatus(items) {
    var pending = items.filter(function (item) {
      return item.status === "pending";
    });
    var meeting = pending.filter(function (item) {
      return item.meeting_id;
    })[0];
    var dot = $("#status-dot");
    var text = $("#status-text");

    dot.className = "status-dot";
    if (meeting && meetingMeta(meeting)) {
      var meta = meetingMeta(meeting);
      dot.classList.add("waiting");
      text.textContent =
        "회의 " + meta.turn + "/" + meta.max + " 진행 중 · 다음 답변을 기다려요";
    } else if (pending.length) {
      dot.classList.add("waiting");
      text.textContent = "다음 답변을 기다려요";
    } else if (
      items.some(function (item) {
        return item.meeting_id;
      })
    ) {
      dot.classList.add("done");
      text.textContent = "마지막 회의가 끝났어요";
    } else {
      text.textContent = "새 지시를 기다려요";
    }
  }

  function sendRoom() {
    var input = $("#room-input");
    var message = input.value.trim();
    if (!message || state.busy) return;

    var body =
      state.mode === "meeting"
        ? { message: message, meeting_turns: state.turns, participants: state.actors.slice() }
        : { message: message, source: "web" };

    state.busy = true;
    $("#room-send").disabled = true;
    api("/api/muse-chat/send", { method: "POST", body: body })
      .then(function (data) {
        input.value = "";
        autoGrow(input);
        state.items.set(data.item.id, data.item);
        renderRoom();
        setTimeout(syncRoom, 900);
      })
      .catch(function (error) {
        if (error.code !== 401) toast(error.message);
      })
      .then(function () {
        state.busy = false;
        $("#room-send").disabled = false;
      });
  }

  /* ───────────────────────────── 설정 UI ───────────────────────────── */

  function actorNames(actors) {
    return actors
      .map(function (name) {
        return (ACTORS[name] || ACTORS.web).name;
      })
      .join(" → ");
  }

  function applyActorChips() {
    document.querySelectorAll("#meeting-actors .chip").forEach(function (chip) {
      chip.classList.toggle("is-on", state.actors.indexOf(chip.dataset.actor) >= 0);
    });
  }

  function applyMode() {
    var meeting = state.mode === "meeting";
    $("#mode-once").classList.toggle("is-on", !meeting);
    $("#mode-meeting").classList.toggle("is-on", meeting);
    $("#turn-pills").hidden = !meeting;
    $("#participants").hidden = !meeting;

    document.querySelectorAll(".turn-pill").forEach(function (pill) {
      pill.classList.toggle("is-on", Number(pill.dataset.turns) === state.turns);
    });
    applyActorChips();

    var input = $("#room-input");
    if (meeting) {
      input.placeholder = "회의 안건을 적어 주세요 (" + state.turns + "턴)";
      $("#room-hint").textContent =
        "안건을 보내면 " +
        actorNames(state.actors) +
        " 순서로 " +
        state.turns +
        "턴 회의를 해요. 마지막 턴에서 스스로 멈춰요.";
    } else {
      input.placeholder = "한 번만 물어볼 내용을 적어 주세요";
      $("#room-hint").textContent = "보내면 메타 뮤즈가 한 번 답해요.";
    }
    // 토글·턴 알약이 뜨면 입력창 높이가 바뀌므로 대화 끝을 다시 맞춘다.
    scrollChatToEnd();
  }

  function autoGrow(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + "px";
  }

  function bind() {
    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.addEventListener("click", function () {
        setTab(tab.dataset.tab);
      });
    });

    $("#logout").addEventListener("click", function () {
      signOut("로그아웃했어요.");
    });

    // 비서실 지시
    document.querySelectorAll("#desk-target .chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        var target = chip.dataset.target;
        state.deskTarget = DESK_TARGETS.indexOf(target) >= 0 ? target : "web";
        document.querySelectorAll("#desk-target .chip").forEach(function (other) {
          other.classList.toggle("is-on", other === chip);
        });
      });
    });
    $("#desk-send").addEventListener("click", sendDesk);
    $("#desk-input").addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") sendDesk();
    });

    // 채팅방
    $("#room-send").addEventListener("click", sendRoom);
    $("#room-input").addEventListener("input", function (event) {
      autoGrow(event.target);
    });
    $("#room-input").addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") sendRoom();
    });

    $("#mode-once").addEventListener("click", function () {
      state.mode = "once";
      sessionStorage.setItem(KEYS.mode, state.mode);
      applyMode();
    });
    $("#mode-meeting").addEventListener("click", function () {
      state.mode = "meeting";
      sessionStorage.setItem(KEYS.mode, state.mode);
      applyMode();
    });
    document.querySelectorAll(".turn-pill").forEach(function (pill) {
      pill.addEventListener("click", function () {
        state.turns = Number(pill.dataset.turns);
        sessionStorage.setItem(KEYS.turns, String(state.turns));
        applyMode();
      });
    });

    // 회의 참석자: 누른 순서대로 발언. 2명 밑으로는 내려가지 않는다.
    document.querySelectorAll("#meeting-actors .chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        var name = chip.dataset.actor;
        if (MEETING_ACTORS.indexOf(name) < 0) return;
        var at = state.actors.indexOf(name);
        if (at >= 0) {
          if (state.actors.length <= 2) {
            toast("회의 참석자는 2명 이상이어야 해요.");
            return;
          }
          state.actors.splice(at, 1);
        } else {
          state.actors.push(name);
        }
        sessionStorage.setItem(KEYS.actors, JSON.stringify(state.actors));
        applyMode();
      });
    });

    // 정리·되돌리기 (화면에서만)
    $("#clear").addEventListener("click", function () {
      state.hiddenIds = new Set(
        Array.from(state.items.values()).map(function (item) {
          return item.id;
        })
      );
      $("#undo").disabled = false;
      renderRoom();
      toast("화면에서만 정리했어요. 되돌릴 수 있어요.");
    });
    $("#undo").addEventListener("click", function () {
      state.hiddenIds = new Set();
      $("#undo").disabled = true;
      renderRoom();
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stopTimers();
      else restartTimers();
    });
  }

  /* ───────────────────────────── 시작 ───────────────────────────── */

  function boot() {
    bind();
    applyMode();

    if (configMissing()) {
      showGate();
      initGoogle();
      return;
    }

    if (!state.token) {
      showGate();
      initGoogle();
      return;
    }

    // 저장된 토큰이 아직 살아 있는지 확인한다.
    $("#gate-hint").textContent = "로그인 상태를 확인하는 중…";
    api("/api/agent-chat/feed?limit=1", { auth: true })
      .then(function () {
        enterApp();
      })
      .catch(function (error) {
        if (error.code === 401) {
          showGate();
          initGoogle();
          return;
        }
        // 네트워크 문제라면 세션은 살아 있을 수 있으니 일단 들여보낸다.
        enterApp();
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
