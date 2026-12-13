#!/usr/bin/env python3
"""
官网 token 健康巡检：
- 读取 config.json 的 ai.token（明文共享 token）；
- 带签名向官方流式接口发一次探针，401/403 判定为已失效；
- 失效则从配置里移除 token / token_enc / token_name / token_time，避免主 App 拿到废 token。

加密 token（token_enc）没有密码无法离线校验，本脚本跳过，不做删除。
定时由 .github/workflows/token-health.yml 触发，也可手动 workflow_dispatch。
"""
import base64
import hashlib
import json
import os
import uuid
from urllib.error import HTTPError
from urllib.request import Request, urlopen

CONFIG = "config.json"
DEF_API = "https://chatglm.cn/chatglm/backend-api/assistant/stream"
DEF_SECRET = "8a1317a7468aa3ad86e997d08f3f31cb"
DEF_ASSISTANT = "65940acff94777010aa6b796"


def device_id(token: str) -> str:
    try:
        p = token.split(".")[1]
        p += "=" * (-len(p) % 4)
        return json.loads(base64.urlsafe_b64decode(p)).get("device_id", "")
    except Exception:
        return ""


def perturbed(ts: str) -> str:
    s = list(ts)
    s.pop(len(s) - 2)
    total = sum(int(c) for c in s)
    s.insert(len(ts) - 2, str(total % 10))
    return "".join(s)


def probe(token: str, secret: str, assistant: str, api: str) -> int:
    body = json.dumps({
        "assistant_id": assistant,
        "conversation_id": "",
        "chat_type": "user_chat",
        "messages": [{"role": "user", "content": [{"type": "text", "text": "ping"}]}],
        "is_networking": False,
        "meta_data": {"selected_model": "glm-5.4", "reasoning_effort": "max", "platform": "pc"},
    }).encode("utf-8")

    ts = perturbed(str(int(time_ms())))
    nonce = str(uuid.uuid4())
    sign = hashlib.md5(f"{ts}-{nonce}-{secret}".encode()).hexdigest()
    req = Request(api, data=body, method="POST")
    req.add_header("Content-Type", "application/json; charset=utf-8")
    req.add_header("Accept", "text/event-stream")
    req.add_header("Authorization", "Bearer " + token)
    req.add_header("User-Agent", "okhttp/4.9.1 DeviceId/" + device_id(token))
    req.add_header("X-Device-Id", device_id(token))
    req.add_header("X-App-Platform", "android")
    req.add_header("X-App-Version", "3.8.9")
    req.add_header("X-Timestamp", ts)
    req.add_header("X-Nonce", nonce)
    req.add_header("X-Sign", sign)
    req.add_header("X-Request-Id", nonce.replace("-", ""))
    try:
        with urlopen(req, timeout=15) as r:
            return r.status
    except HTTPError as e:
        return e.code
    except Exception as e:
        print("probe error:", e)
        return 0


def time_ms() -> int:
    import time
    return int(time.time() * 1000)


def main():
    if not os.path.exists(CONFIG):
        print("config.json not found")
        return
    cfg = json.load(open(CONFIG, encoding="utf-8"))
    ai = cfg.get("ai", {})
    token = ai.get("token", "")
    if not token:
        print("no plain token, skip health check")
        return

    secret = ai.get("secret", "") or DEF_SECRET
    assistant = ai.get("assistant_id", "") or DEF_ASSISTANT
    api = ai.get("api", "") or DEF_API
    code = probe(token, secret, assistant, api)
    print("probe status:", code)

    if code in (401, 403):
        for k in ("token", "token_enc", "token_name", "token_time"):
            ai.pop(k, None)
        cfg["ai"] = ai
        with open(CONFIG, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
        print("invalid token removed from config")
    else:
        print("token still valid, keep config")


if __name__ == "__main__":
    main()
