"""
Notification Service: Expo Push Notification Service with FCM V1 support.
- Uses Expo Push API (which handles FCM V1 internally via your EAS credentials)
- Expo push tokens (ExponentPushToken[...]) work automatically once
  the FCM V1 Service Account key is uploaded to your EAS project.
"""

import logging
import os
import requests
from requests.adapters import HTTPAdapter
from typing import Any, Dict, List, Optional

from observability import expo_push_breaker

logger = logging.getLogger("NotificationService")

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
EXPO_BATCH_LIMIT = 100

# Optional: Expo access token for authenticated requests (set EXPO_ACCESS_TOKEN env var)
# Get from: https://expo.dev/accounts/[account]/settings/access-tokens
EXPO_ACCESS_TOKEN = os.getenv("EXPO_ACCESS_TOKEN", "")

# Reuse TCP/TLS connections to Expo across notifications to minimize latency & socket churn
_http_session = requests.Session()
_http_adapter = HTTPAdapter(pool_connections=4, pool_maxsize=8)
_http_session.mount("https://", _http_adapter)


def _expo_headers() -> Dict[str, str]:
    headers = {
        "Accept": "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
    }
    if EXPO_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {EXPO_ACCESS_TOKEN}"
    return headers


def build_expo_message(
    token: str,
    title: str,
    body: str,
    data: Optional[dict] = None,
    channel_id: str = "attendance-alerts",
) -> Dict[str, Any]:
    return {
        "to": token,
        "sound": "default",
        "title": title,
        "body": body,
        "channelId": channel_id or "attendance-alerts",
        "priority": "high",
        "_displayInForeground": True,
        "data": data or {},
    }


def is_valid_expo_token(token: Optional[str]) -> bool:
    return bool(token and (token.startswith("ExponentPushToken") or token.startswith("ExpoPushToken")))


def send_expo_push_notification(
    token: str,
    title: str,
    body: str,
    data: Optional[dict] = None,
    channel_id: str = "attendance-alerts",
) -> bool:
    """
    Sends a push notification via the Expo Push API.
    Supports ExponentPushToken (Expo managed) tokens.
    FCM V1 is handled by Expo automatically once the
    Firebase Service Account key is uploaded to EAS credentials.
    """
    if not token:
        logger.warning("No push token provided — notification skipped")
        return False

    if not is_valid_expo_token(token):
        logger.warning("Token '%s...' is not a valid Expo Push Token — skipping", token[:30])
        return False

    message = build_expo_message(token, title, body, data=data, channel_id=channel_id)
    headers = _expo_headers()

    if not expo_push_breaker.allow_request():
        logger.warning("Expo push circuit breaker OPEN — failing fast to preserve server capacity")
        return False

    try:
        response = _http_session.post(EXPO_PUSH_URL, json=message, headers=headers, timeout=8)
        if response.status_code >= 500:
            expo_push_breaker.record_failure()
            return False
        res_data = response.json()
        expo_push_breaker.record_success()

        # Parse Expo's response to detect delivery errors
        ticket = res_data.get("data", {})
        if isinstance(ticket, dict) and ticket.get("status") == "error":
            err = ticket.get("message", "Unknown error")
            details = ticket.get("details", {})
            error_type = details.get("error", "")

            if error_type == "InvalidCredentials":
                logger.error(
                    "❌ FCM credentials missing or invalid. "
                    "Upload your Firebase Service Account JSON to EAS: "
                    "run 'eas credentials' and add FCM V1 key. "
                    "Error: %s", err
                )
            elif error_type == "DeviceNotRegistered":
                logger.warning("📵 Device token is no longer valid (app uninstalled?): %s...", token[:30])
            else:
                logger.error("Push notification error [%s]: %s", error_type, err)
            return False

        logger.info("✅ Push notification sent successfully to %s...", token[:30])
        return True

    except Exception as e:
        expo_push_breaker.record_failure()
        logger.error("Failed to send Expo push notification: %s", str(e))
        return False


def send_expo_push_messages(messages: List[Dict[str, Any]]) -> int:
    """
    Sends heterogeneous Expo push messages in chunks of at most EXPO_BATCH_LIMIT (100)
    to respect Expo Push API v2 limits. Returns total queued/accepted message count.
    """
    valid_messages = [m for m in messages if is_valid_expo_token(m.get("to"))]
    if not valid_messages:
        logger.info("No valid Expo push messages to send")
        return 0

    headers = _expo_headers()
    sent_total = 0

    for idx in range(0, len(valid_messages), EXPO_BATCH_LIMIT):
        if not expo_push_breaker.allow_request():
            logger.warning("Expo push circuit breaker OPEN during batch send — failing fast")
            break
        chunk = valid_messages[idx : idx + EXPO_BATCH_LIMIT]
        try:
            response = _http_session.post(EXPO_PUSH_URL, json=chunk, headers=headers, timeout=12)
            if not response.ok:
                if response.status_code >= 500:
                    expo_push_breaker.record_failure()
                logger.error(
                    "Batch push chunk (%d msgs) HTTP %s: %s",
                    len(chunk), response.status_code, response.text[:200],
                )
                continue
            expo_push_breaker.record_success()
            res_data = response.json()
            tickets = res_data.get("data") if isinstance(res_data, dict) else None
            if isinstance(tickets, list):
                ok_count = sum(1 for t in tickets if not isinstance(t, dict) or t.get("status") != "error")
                sent_total += ok_count
            else:
                sent_total += len(chunk)
        except Exception as e:
            expo_push_breaker.record_failure()
            logger.error("Batch push chunk (%d msgs) failed: %s", len(chunk), str(e))

    logger.info("Batch push complete: %d/%d messages accepted", sent_total, len(valid_messages))
    return sent_total


def send_expo_push_batch(
    tokens: list,
    title: str,
    body: str,
    data: Optional[dict] = None,
    channel_id: str = "attendance-alerts",
) -> int:
    """
    Sends a single notification payload to multiple unique Expo push tokens (chunked by 100).
    Returns the count of successfully accepted messages.
    """
    unique_tokens = list({t for t in tokens if is_valid_expo_token(t)})
    if not unique_tokens:
        logger.info("No valid Expo push tokens for batch send")
        return 0

    messages = [
        build_expo_message(token, title, body, data=data, channel_id=channel_id)
        for token in unique_tokens
    ]
    return send_expo_push_messages(messages)

