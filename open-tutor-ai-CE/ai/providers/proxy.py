"""Unified async httpx proxy helpers for OpenAI-compatible providers."""

import copy
import logging
import re
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx
from fastapi import HTTPException
from fastapi.responses import StreamingResponse

log = logging.getLogger(__name__)

TIMEOUT_DEFAULT = 30.0
TIMEOUT_STREAM = 300.0

# Outbound Rwanda PII Privacy Shield patterns:
# 1. Rwandan 16-digit National ID (starts with 1 or 2, 4-digit birth year, gender 7/8, 7-digit seq, 1 check, 2 issue)
_RW_NID_RE = re.compile(r"\b[12]\s?\d{4}\s?[78]\s?\d{7}\s?\d\s?\d{2}\b")
# 2. Rwandan mobile numbers (+250 78/79/72/73 XXX XXX or 078/079/072/073 XXX XXX)
_RW_PHONE_RE = re.compile(r"(?:\+250|\b250|\b0)\s?7[2389]\d(?:[\s-]?\d{3}){2}\b")
# 3. Email addresses
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def redact_sensitive_text(text: str) -> str:
    """Mask Rwandan National IDs, Rwandan phone numbers, and emails before external API calls."""
    if not isinstance(text, str) or not text:
        return text
    text = _RW_NID_RE.sub("[REDACTED_RW_NID]", text)
    text = _RW_PHONE_RE.sub("[REDACTED_RW_PHONE]", text)
    text = _EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    return text


def sanitize_outbound_payload(body: Any) -> Any:
    """Return a sanitized copy of an LLM request payload with PII redacted from prompts/messages."""
    if not isinstance(body, dict):
        return body
    if "messages" not in body and "prompt" not in body and "input" not in body:
        return body

    sanitized = copy.deepcopy(body)

    if isinstance(sanitized.get("prompt"), str):
        sanitized["prompt"] = redact_sensitive_text(sanitized["prompt"])

    if isinstance(sanitized.get("input"), str):
        sanitized["input"] = redact_sensitive_text(sanitized["input"])

    if isinstance(sanitized.get("messages"), list):
        for msg in sanitized["messages"]:
            if not isinstance(msg, dict):
                continue
            content = msg.get("content")
            if isinstance(content, str):
                msg["content"] = redact_sensitive_text(content)
            elif isinstance(content, list):
                for part in content:
                    if isinstance(part, dict) and isinstance(part.get("text"), str):
                        part["text"] = redact_sensitive_text(part["text"])

    return sanitized


def _auth_headers(key: str) -> Dict[str, str]:
    return {"Authorization": f"Bearer {key}"} if key else {}


def resolve_url_key(cfg: Dict[str, Any], idx: Optional[int] = None) -> Tuple[str, str]:
    """Return (base_url, api_key) for the given index, or index 0 if idx is None."""
    urls: List[str] = (
        cfg.get("OPENAI_API_BASE_URLS") or cfg.get("OLLAMA_BASE_URLS") or []
    )
    keys: List[str] = cfg.get("OPENAI_API_KEYS", [])
    if not urls:
        raise HTTPException(status_code=503, detail="No upstream URLs configured")
    i = idx if idx is not None else 0
    if i >= len(urls):
        raise HTTPException(status_code=404, detail=f"URL index {i} out of range")
    url = urls[i].rstrip("/")
    key = keys[i] if i < len(keys) else ""
    return url, key


def resolve_ollama_url(cfg: Dict[str, Any], idx: Optional[int] = None) -> str:
    """Return base_url for the given Ollama URL index (no API key for Ollama)."""
    urls: List[str] = cfg.get("OLLAMA_BASE_URLS") or []
    if not urls:
        raise HTTPException(status_code=503, detail="No Ollama URLs configured")
    i = idx if idx is not None else 0
    if i >= len(urls):
        raise HTTPException(status_code=404, detail=f"URL index {i} out of range")
    return urls[i].rstrip("/")


async def proxy_json(
    base_url: str,
    key: str,
    method: str,
    path: str,
    body: Optional[Any] = None,
    extra_headers: Optional[Dict[str, str]] = None,
    timeout: float = TIMEOUT_DEFAULT,
) -> Any:
    """Proxy a JSON request. Returns parsed response body. Raises HTTPException on error."""
    headers = {**_auth_headers(key), **(extra_headers or {})}
    url = f"{base_url}/{path.lstrip('/')}"
    safe_body = sanitize_outbound_payload(body) if body is not None else None
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            r = await client.request(method, url, json=safe_body, headers=headers)
            if r.status_code >= 400:
                try:
                    detail = r.json()
                except Exception:
                    detail = r.text
                raise HTTPException(status_code=r.status_code, detail=detail)
            return r.json()
    except HTTPException:
        raise
    except Exception as exc:
        log.warning("Proxy error %s %s: %s", method, url, exc)
        raise HTTPException(status_code=502, detail=f"Upstream unreachable: {exc}")


async def proxy_stream(
    base_url: str,
    key: str,
    method: str,
    path: str,
    body: Optional[Any] = None,
    extra_headers: Optional[Dict[str, str]] = None,
) -> StreamingResponse:
    """Eagerly connect, check upstream status, then stream bytes.

    Opens the connection before returning to the router, so upstream 4xx/5xx
    raises HTTPException synchronously (before 200 is committed to the client).
    """
    headers = {**_auth_headers(key), **(extra_headers or {})}
    url = f"{base_url}/{path.lstrip('/')}"
    safe_body = sanitize_outbound_payload(body) if body is not None else None

    client = httpx.AsyncClient(
        timeout=httpx.Timeout(connect=10.0, read=TIMEOUT_STREAM, write=30.0, pool=5.0)
    )
    try:
        request = client.build_request(method, url, json=safe_body, headers=headers)
        response = await client.send(request, stream=True)
        if response.status_code >= 400:
            await response.aread()
            error_text = response.text
            await client.aclose()
            raise HTTPException(status_code=response.status_code, detail=error_text)
    except HTTPException:
        raise
    except Exception as exc:
        await client.aclose()
        log.warning("Proxy stream error %s %s: %s", method, url, exc)
        raise HTTPException(status_code=502, detail=f"Upstream unreachable: {exc}")

    content_type = response.headers.get("content-type", "application/octet-stream")

    async def _stream() -> AsyncIterator[bytes]:
        try:
            async for chunk in response.aiter_bytes():
                yield chunk
        finally:
            await response.aclose()
            await client.aclose()

    return StreamingResponse(_stream(), media_type=content_type)
