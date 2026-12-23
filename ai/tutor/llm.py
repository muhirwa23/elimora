"""Minimal OpenAI-compatible chat client for the tutor.

Configured by environment so no key ever lives in code or the database:

- ELIMORA_LLM_BASE_URL  e.g. https://api.openai.com/v1 (any OpenAI-compatible API,
  including Ollama's /v1)
- ELIMORA_LLM_API_KEY
- ELIMORA_LLM_MODEL     e.g. gpt-4o-mini

When these are not set the tutor runs in its offline extractive mode.
"""

from __future__ import annotations

import asyncio
import json
import os
import urllib.request
from dataclasses import dataclass


@dataclass
class LLMResult:
    content: str
    prompt_tokens: int
    completion_tokens: int


class LLMUnavailable(Exception):
    pass


def configured() -> bool:
    return bool(os.getenv("ELIMORA_LLM_BASE_URL") and os.getenv("ELIMORA_LLM_MODEL"))


def model_name() -> str:
    return os.getenv("ELIMORA_LLM_MODEL", "")


def _post(url: str, key: str, body: dict, timeout: float) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            **({"Authorization": f"Bearer {key}"} if key else {}),
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 (configured URL)
        return json.loads(resp.read())


async def chat_json(system: str, user: str, timeout: float = 45.0) -> LLMResult:
    """Ask the configured model for a JSON object. Raises LLMUnavailable."""
    if not configured():
        raise LLMUnavailable("No model configured")
    base = os.environ["ELIMORA_LLM_BASE_URL"].rstrip("/")
    body = {
        "model": os.environ["ELIMORA_LLM_MODEL"],
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
    }
    try:
        data = await asyncio.to_thread(
            _post,
            f"{base}/chat/completions",
            os.getenv("ELIMORA_LLM_API_KEY", ""),
            body,
            timeout,
        )
        usage = data.get("usage") or {}
        return LLMResult(
            data["choices"][0]["message"]["content"],
            int(usage.get("prompt_tokens") or 0),
            int(usage.get("completion_tokens") or 0),
        )
    except Exception as exc:
        raise LLMUnavailable(str(exc)) from exc
