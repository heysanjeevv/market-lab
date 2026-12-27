"""HTTP for public data. Preserve urllib proxy, TLS and redirect handling."""
import http.client
import math
import socket
import time
import urllib.request
from email.utils import parsedate_to_datetime


def connect(address, timeout, source_address):
    """Try IPv4 first on dual-stack hosts. Keep IPv6 for IPv6-only networks."""
    answers = socket.getaddrinfo(*address, type=socket.SOCK_STREAM)
    last = None
    for family, kind, proto, _, target in sorted(answers, key=lambda a: a[0] != socket.AF_INET):
        try:
            sock = socket.socket(family, kind, proto)
        except OSError as exc:
            last = exc
            continue
        try:
            sock.settimeout(min(timeout, 6))
            if source_address:
                sock.bind(source_address)
            sock.connect(target)
            sock.settimeout(timeout)
            return sock
        except OSError as exc:
            last = exc
            sock.close()
    raise last or OSError("No addresses for history provider")


class HistoryConnection(http.client.HTTPSConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = connect


class HistoryHTTPS(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(HistoryConnection, req)


def get(url, headers, timeout=30):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.build_opener(HistoryHTTPS()).open(req, timeout=timeout) as response:
        return response.read()


def retry_delay(error, attempt):
    """Wait at least 90 seconds on a rate limit, including HTTP-date Retry-After."""
    status = getattr(error, 'code', None)
    delay = (90 if status == 429 else 2) * 2**attempt
    raw = (getattr(error, 'headers', None) or {}).get('Retry-After', '').strip()
    if raw.isdigit():
        return max(delay, int(raw))
    if raw:
        try:
            return max(delay, math.ceil(parsedate_to_datetime(raw).timestamp() - time.time()))
        except (ValueError, TypeError, OverflowError):
            pass
    return delay
