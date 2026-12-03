#!/usr/bin/env python3
"""IDCai Tokyo speedtest backend server (Python 3 stdlib only).

Listens strictly on 127.0.0.1:18921 and provides:
  - GET  /api/health
  - GET  /api/ping
  - GET  /api/ip
  - GET  /api/traceroute   (from this host to the visitor public IP only)
  - GET  /api/download?bytes=N
  - POST /api/upload
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
import re
import signal
import socket
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"
PORT = 18921

BUFFER_SIZE = 4 * 1024 * 1024  # 4 MiB
MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024  # 128 MiB
MAX_UPLOAD_BYTES = 256 * 1024 * 1024  # 256 MiB
CHUNK_SIZE = 256 * 1024  # 256 KiB

RANDOM_BUFFER = os.urandom(BUFFER_SIZE)
RANDOM_VIEW = memoryview(RANDOM_BUFFER)

TRACEROUTE_BIN = "/usr/sbin/traceroute"
TRACEROUTE6_BIN = "/usr/bin/traceroute6"
DIG_BIN = "/usr/bin/dig"
SHARED_CGNAT = ipaddress.ip_network("100.64.0.0/10")

_isp_cache = {}
_isp_cache_lock = threading.Lock()
_isp_cache_ttl = 600  # successful lookups
_isp_neg_cache_ttl = 30  # failed/empty lookups (local stub DNS can be flaky)
_DNS_RESOLVERS = ("8.8.8.8", "1.1.1.1", "9.9.9.9")

_trace_lock = threading.Lock()
_trace_last = {}  # ip -> timestamp
_trace_state = {"running": False}
_TRACE_COOLDOWN = 20
_TRACE_MAX_HOPS = 18
_TRACE_TIMEOUT = 40


def _now() -> float:
    return time.time()


class SpeedTestHandler(BaseHTTPRequestHandler):
    """HTTP/1.1 handler for IDCai Tokyo speedtest endpoints."""

    protocol_version = "HTTP/1.1"
    server_version = "idcai-speed/1.1"

    def setup(self) -> None:
        super().setup()
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass

    def log_message(self, format: str, *args) -> None:
        timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
        sys.stderr.write(
            f"[{timestamp}] {self.client_address[0]}:{self.client_address[1]} "
            + (format % args)
            + "\n"
        )
        sys.stderr.flush()

    def _send_json(
        self,
        status: int,
        payload: dict,
        head_only: bool = False,
        extra_headers: dict | None = None,
    ) -> None:
        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, str(v))
        self.end_headers()
        if not head_only:
            self.wfile.write(body)
            self.wfile.flush()

    def _client_ip(self) -> str:
        """Visitor IP as seen by nginx ($remote_addr via X-Real-IP).

        Prefer X-Real-IP because X-Forwarded-For can be prepended by the client.
        """
        real_ip = self.headers.get("X-Real-IP", "").strip()
        if real_ip:
            return real_ip
        xff = self.headers.get("X-Forwarded-For", "")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            if parts:
                return parts[-1]
        return self.client_address[0]

    def _handle_ping(self, head_only: bool = False) -> None:
        now_ms = int(time.time() * 1000)
        self._send_json(200, {"t": now_ms}, head_only=head_only)

    def _handle_health(self, head_only: bool = False) -> None:
        self._send_json(200, {"ok": True, "service": "idcai-speed"}, head_only=head_only)

    def _lookup_isp(self, ip_str: str) -> dict:
        with _isp_cache_lock:
            cached = _isp_cache.get(ip_str)
            if cached:
                ts, info = cached
                ttl = _isp_cache_ttl if (info.get("isp") or info.get("asn")) else _isp_neg_cache_ttl
                if _now() - ts < ttl:
                    return info
        info: dict = {}
        try:
            addr = ipaddress.ip_address(ip_str)
        except ValueError:
            return info
        try:
            if addr.version == 4:
                rev = ".".join(reversed(ip_str.split(".")))
                qname = f"{rev}.origin.asn.cymru.com"
            else:
                exploded = addr.exploded.replace(":", "")
                rev6 = ".".join(reversed(list(exploded)))
                qname = f"{rev6}.origin6.asn.cymru.com"
            asn = _origin_asn(_dns_txt_records(qname))
            if asn:
                info["asn"] = f"AS{asn}"
                name_records = _dns_txt_records(f"AS{asn}.asn.cymru.com")
                if name_records:
                    org = _org_from_cymru_name(name_records[0])
                    if org:
                        info["isp"] = org
            if not info.get("isp"):
                whois_info = _whois_cymru(ip_str)
                if whois_info.get("asn") and not info.get("asn"):
                    info["asn"] = whois_info["asn"]
                if whois_info.get("isp"):
                    info["isp"] = whois_info["isp"]
        except Exception:
            pass
        with _isp_cache_lock:
            _isp_cache[ip_str] = (_now(), info)
        return info

    def _handle_ip(self, head_only: bool = False) -> None:
        ip_str = self._client_ip()
        version = "unknown"
        try:
            version = f"IPv{ipaddress.ip_address(ip_str).version}"
        except ValueError:
            pass
        payload = {
            "ip": ip_str,
            "ip_version": version,
            "node": "tokyo",
            "node_label": "东京",
            "node_ipv6": False,
        }
        if not head_only:
            payload.update(self._lookup_isp(ip_str))
        self._send_json(200, payload, head_only=head_only)

    def _handle_traceroute(self, head_only: bool = False) -> None:
        ip_str = self._client_ip()
        if not _is_allowed_trace_target(ip_str):
            self._send_json(
                400,
                {
                    "ok": False,
                    "code": "non_public_ip",
                    "error": "无法对当前地址发起路由追踪（非公网地址）",
                    "target": ip_str,
                },
                head_only=head_only,
            )
            return
        if head_only:
            self._send_json(200, {"ok": True}, head_only=True)
            return

        now = _now()
        with _trace_lock:
            if _trace_state["running"]:
                self._send_json(
                    429,
                    {
                        "ok": False,
                        "code": "trace_busy",
                        "error": "已有路由追踪在进行，请稍后再试",
                        "target": ip_str,
                        "retry_after": 5,
                    },
                    extra_headers={"Retry-After": "5"},
                )
                return
            last = _trace_last.get(ip_str, 0)
            if now - last < _TRACE_COOLDOWN:
                wait = int(_TRACE_COOLDOWN - (now - last)) + 1
                self._send_json(
                    429,
                    {
                        "ok": False,
                        "code": "rate_limited",
                        "error": f"请求过于频繁，请 {wait} 秒后再试",
                        "target": ip_str,
                        "retry_after": wait,
                    },
                    extra_headers={"Retry-After": str(wait)},
                )
                return
            _trace_state["running"] = True
            _trace_last[ip_str] = now

        try:
            hops, raw_error = _run_traceroute(ip_str)
            if raw_error and not hops:
                self._send_json(
                    502,
                    {"ok": False, "error": raw_error, "target": ip_str, "hops": []},
                )
                return
            self._send_json(
                200,
                {
                    "ok": True,
                    "target": ip_str,
                    "source": "tokyo",
                    "source_label": "东京",
                    "hops": hops,
                },
            )
        finally:
            with _trace_lock:
                _trace_state["running"] = False

    def _handle_download(self, query: str, head_only: bool = False) -> None:
        params = parse_qs(query, keep_blank_values=True)
        raw_values = params.get("bytes")
        if not raw_values or len(raw_values) != 1 or not raw_values[0].strip():
            self._send_json(400, {"ok": False, "error": "missing bytes parameter"}, head_only=head_only)
            return

        try:
            total_bytes = int(raw_values[0].strip())
        except ValueError:
            self._send_json(400, {"ok": False, "error": "invalid bytes parameter"}, head_only=head_only)
            return

        if total_bytes <= 0 or total_bytes > MAX_DOWNLOAD_BYTES:
            self._send_json(
                400,
                {
                    "ok": False,
                    "error": f"bytes must be between 1 and {MAX_DOWNLOAD_BYTES}",
                },
                head_only=head_only,
            )
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(total_bytes))
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Accept-Ranges", "none")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()

        if head_only:
            return

        remaining = total_bytes
        offset = 0
        try:
            while remaining > 0:
                to_send = min(remaining, CHUNK_SIZE, BUFFER_SIZE - offset)
                self.wfile.write(RANDOM_VIEW[offset : offset + to_send])
                remaining -= to_send
                offset = (offset + to_send) % BUFFER_SIZE
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True

    def _drain_chunked_body(self) -> int:
        received = 0
        while True:
            line = self.rfile.readline(65536)
            if not line:
                raise EOFError("unexpected EOF reading chunk size")
            size_str = line.split(b";", 1)[0].strip()
            chunk_len = int(size_str, 16)
            if chunk_len == 0:
                while True:
                    trailer = self.rfile.readline(65536)
                    if not trailer or trailer in (b"\r\n", b"\n"):
                        break
                break
            if received + chunk_len > MAX_UPLOAD_BYTES:
                raise ValueError("payload too large")
            remaining = chunk_len
            while remaining > 0:
                data = self.rfile.read(min(remaining, CHUNK_SIZE))
                if not data:
                    raise EOFError("unexpected EOF inside chunk")
                received += len(data)
                remaining -= len(data)
            crlf = self.rfile.read(2)
            if crlf != b"\r\n":
                raise ValueError("malformed chunk terminator")
        return received

    def _handle_upload(self) -> None:
        transfer_encoding = self.headers.get("Transfer-Encoding", "").lower()
        content_length_hdr = self.headers.get("Content-Length")

        try:
            if "chunked" in transfer_encoding:
                received = self._drain_chunked_body()
            elif content_length_hdr is not None:
                try:
                    content_length = int(content_length_hdr.strip())
                except ValueError:
                    self._send_json(400, {"ok": False, "error": "invalid Content-Length"})
                    return
                if content_length < 0:
                    self._send_json(400, {"ok": False, "error": "negative Content-Length"})
                    return
                if content_length > MAX_UPLOAD_BYTES:
                    self.close_connection = True
                    self._send_json(413, {"ok": False, "error": "payload too large"})
                    return

                received = 0
                remaining = content_length
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, CHUNK_SIZE))
                    if not chunk:
                        self.close_connection = True
                        return
                    received += len(chunk)
                    remaining -= len(chunk)
            else:
                self._send_json(411, {"ok": False, "error": "Content-Length required"})
                return
        except ValueError as exc:
            self.close_connection = True
            status = 413 if "large" in str(exc) else 400
            self._send_json(status, {"ok": False, "error": str(exc)})
            return
        except (BrokenPipeError, ConnectionResetError, EOFError, TimeoutError):
            self.close_connection = True
            return

        try:
            self._send_json(200, {"ok": True, "received": received})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/ping":
            self._handle_ping()
        elif parsed.path == "/api/download":
            self._handle_download(parsed.query)
        elif parsed.path == "/api/health":
            self._handle_health()
        elif parsed.path == "/api/ip":
            self._handle_ip()
        elif parsed.path == "/api/traceroute":
            self._handle_traceroute()
        else:
            self._send_json(404, {"ok": False, "error": "not found"})

    def do_HEAD(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/ping":
            self._handle_ping(head_only=True)
        elif parsed.path == "/api/download":
            self._handle_download(parsed.query, head_only=True)
        elif parsed.path == "/api/health":
            self._handle_health(head_only=True)
        elif parsed.path == "/api/ip":
            self._handle_ip(head_only=True)
        elif parsed.path == "/api/traceroute":
            self._handle_traceroute(head_only=True)
        else:
            self._send_json(404, {"ok": False, "error": "not found"}, head_only=True)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/upload":
            self._handle_upload()
        else:
            self.close_connection = True
            self._send_json(404, {"ok": False, "error": "not found"})

    def do_OPTIONS(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path in (
            "/api/ping",
            "/api/download",
            "/api/upload",
            "/api/health",
            "/api/ip",
            "/api/traceroute",
        ):
            self.send_response(204)
            self.send_header("Allow", "GET, HEAD, POST, OPTIONS")
            self.send_header("Content-Length", "0")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
        else:
            self._send_json(404, {"ok": False, "error": "not found"})


def _strip_txt(value: str) -> str:
    value = (value or "").strip()
    if len(value) >= 2 and value.startswith('"') and value.endswith('"'):
        value = value[1:-1]
    return value.strip()


def _dns_txt_records(name: str) -> list[str]:
    """Query Team Cymru TXT records via public resolvers.

    The host stub resolver at 127.0.0.53 periodically times out, which used
    to leave /api/ip without isp/asn and then cache that empty result.
    """
    if not name.endswith("."):
        name = f"{name}."
    for resolver in _DNS_RESOLVERS:
        try:
            proc = subprocess.run(
                [
                    DIG_BIN,
                    f"@{resolver}",
                    "+short",
                    "+time=1",
                    "+tries=1",
                    "+nodnssec",
                    name,
                    "TXT",
                ],
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        records = []
        for line in (proc.stdout or "").splitlines():
            text_line = _strip_txt(line)
            if text_line and not text_line.startswith(";;"):
                records.append(text_line)
        if records:
            return records
    return []


def _origin_asn(records: list[str]) -> str | None:
    """Choose the most specific prefix's origin ASN from Cymru origin TXT."""
    best_len = -1
    best_asn = None
    for text_line in records:
        parts = [p.strip() for p in text_line.split("|")]
        if not parts or not parts[0]:
            continue
        asn = parts[0].split()[0]
        if not asn.isdigit():
            continue
        plen = -1
        if len(parts) > 1 and "/" in parts[1]:
            try:
                plen = int(parts[1].rsplit("/", 1)[1])
            except ValueError:
                plen = -1
        if best_asn is None or plen > best_len:
            best_len = plen
            best_asn = asn
    return best_asn


def _org_from_cymru_name(text_line: str) -> str:
    # "13335 | US | arin | 2010-07-14 | CLOUDFLARENET - Cloudflare, Inc., US"
    parts = [p.strip() for p in text_line.split("|")]
    if not parts:
        return ""
    org = re.sub(r",\s*[A-Z]{2}$", "", parts[-1]).strip()
    if org.upper() in {"NA", "N/A", "UNKNOWN", "-"}:
        return ""
    return org


def _whois_cymru(ip_str: str) -> dict:
    """Fallback IP-to-ASN via Team Cymru whois (TCP/43)."""
    info: dict = {}
    try:
        with socket.create_connection(("whois.cymru.com", 43), timeout=3) as sock:
            sock.settimeout(3)
            sock.sendall(f" -v {ip_str}\n".encode("ascii"))
            chunks: list[bytes] = []
            while True:
                try:
                    buf = sock.recv(4096)
                except (TimeoutError, OSError):
                    break
                if not buf:
                    break
                chunks.append(buf)
        body = b"".join(chunks).decode("utf-8", "replace")
    except (OSError, TimeoutError, UnicodeError, ValueError):
        return info
    data_lines = []
    for ln in body.splitlines():
        raw = ln.strip()
        if not raw or raw.lower().startswith("bulk") or "AS Name" in raw:
            continue
        if "|" not in raw:
            continue
        data_lines.append(raw)
    if not data_lines:
        return info
    parts = [p.strip() for p in data_lines[0].split("|")]
    if not parts or not parts[0] or not parts[0].split()[0].isdigit():
        return info
    info["asn"] = f"AS{parts[0].split()[0]}"
    # verbose: AS | IP | BGP Prefix | CC | Registry | Allocated | AS Name
    # short:    AS | IP | AS Name
    org = _org_from_cymru_name(parts[6] if len(parts) >= 7 else parts[-1])
    if org:
        info["isp"] = org
    return info


def _is_allowed_trace_target(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return False
    if ip.version == 4 and ip in SHARED_CGNAT:
        return True
    return bool(ip.is_global)


def _run_traceroute(ip_str: str) -> tuple[list, str | None]:
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return [], "无效地址"
    binary = TRACEROUTE6_BIN if addr.version == 6 else TRACEROUTE_BIN
    if addr.version == 6:
        return [], "本节点暂无公网 IPv6，无法发起 IPv6 路由追踪"
    cmd = [
        binary,
        "-n",
        "-q",
        "1",
        "-w",
        "1.5",
        "-m",
        str(_TRACE_MAX_HOPS),
        "-N",
        "4",
        ip_str,
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=_TRACE_TIMEOUT,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return [], "路由追踪超时"
    except OSError as exc:
        return [], f"无法启动 traceroute：{exc}"

    hops = _parse_traceroute((proc.stdout or "") + "\n" + (proc.stderr or ""))
    if not hops and proc.returncode not in (0, 1, 2):
        err = (proc.stderr or proc.stdout or "traceroute 失败").strip().splitlines()
        return [], err[-1] if err else "traceroute 失败"
    return hops, None


def _parse_traceroute(text: str) -> list:
    hops = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.lower().startswith("traceroute"):
            continue
        parts = line.split()
        if not parts or not parts[0].isdigit():
            continue
        ttl = int(parts[0])
        # timeout hop: "5  *"
        if len(parts) == 2 and parts[1] == "*":
            hops.append({"ttl": ttl, "ip": None, "rtt_ms": None})
            continue
        # "5  1.2.3.4  2.3 ms" or "5  1.2.3.4  2.3 ms  2.4 ms"
        ip = None
        rtt = None
        for i, tok in enumerate(parts[1:], start=1):
            if tok == "*":
                continue
            if re.fullmatch(r"\d+(?:\.\d+)?", tok) and i + 1 < len(parts) and parts[i + 1] == "ms":
                try:
                    rtt = float(tok)
                except ValueError:
                    pass
                continue
            # IP or hostname
            if ip is None and tok not in {"ms", "*"} and not tok.startswith("!"):
                ip = tok
        hops.append({"ttl": ttl, "ip": ip, "rtt_ms": rtt})
    return hops


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64


def main() -> None:
    server = ReusableThreadingHTTPServer((HOST, PORT), SpeedTestHandler)

    def handle_signal(signum, _frame):
        sys.stderr.write(f"Received signal {signum}, shutting down...\n")
        sys.stderr.flush()
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    sys.stderr.write(f"IDCai Tokyo speedtest backend listening on http://{HOST}:{PORT}\n")
    sys.stderr.flush()
    try:
        server.serve_forever()
    except SystemExit:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
