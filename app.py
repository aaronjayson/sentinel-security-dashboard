"""Sentinel: a local-first system and network visibility dashboard.

This application reads telemetry from the machine on which it runs. It does not
scan remote hosts, capture packet contents, modify firewall rules, or block traffic.
"""

from __future__ import annotations

import os
import platform
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import psutil
from flask import Flask, jsonify, render_template

APP_ROOT = Path(__file__).resolve().parent


class SnapshotCollector:
    """Collect a small, read-only snapshot of local machine telemetry."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last_net = psutil.net_io_counters()
        self._last_time = time.monotonic()
        # Prime CPU sampling so the first dashboard refresh is meaningful.
        psutil.cpu_percent(interval=None)

    @staticmethod
    def _address_parts(address: Any) -> tuple[str, int]:
        if not address:
            return "—", 0
        try:
            return str(address.ip), int(address.port)
        except AttributeError:
            try:
                return str(address[0]), int(address[1])
            except (IndexError, TypeError, ValueError):
                return "—", 0

    @staticmethod
    def _process_name(pid: int | None) -> str:
        if pid is None:
            return "Unknown"
        try:
            return psutil.Process(pid).name() or "Unknown"
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            return "Unavailable"

    def _network_rates(self) -> dict[str, float]:
        with self._lock:
            now = time.monotonic()
            current = psutil.net_io_counters()
            elapsed = max(now - self._last_time, 0.001)
            received = max(current.bytes_recv - self._last_net.bytes_recv, 0)
            sent = max(current.bytes_sent - self._last_net.bytes_sent, 0)
            self._last_net = current
            self._last_time = now
        return {
            "download_bps": round(received / elapsed, 1),
            "upload_bps": round(sent / elapsed, 1),
            "bytes_recv": int(current.bytes_recv),
            "bytes_sent": int(current.bytes_sent),
        }

    def _connections(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int, int]:
        rows: list[dict[str, Any]] = []
        listeners: dict[tuple[str, int, str], dict[str, Any]] = {}
        established = 0
        listening = 0
        try:
            connections = psutil.net_connections(kind="inet")
        except (psutil.AccessDenied, PermissionError, OSError):
            return rows, [], established, listening

        for conn in connections:
            local_ip, local_port = self._address_parts(conn.laddr)
            remote_ip, remote_port = self._address_parts(conn.raddr)
            status = conn.status or "UNKNOWN"
            process = self._process_name(conn.pid)

            if status == psutil.CONN_ESTABLISHED:
                established += 1
            if status == psutil.CONN_LISTEN:
                listening += 1
                key = (local_ip, local_port, process)
                listeners[key] = {
                    "address": local_ip,
                    "port": local_port,
                    "process": process,
                    "exposure": "All interfaces" if local_ip in {"0.0.0.0", "::", ""} else "Specific interface",
                }

            # Keep the table useful and avoid exposing usernames or payload data.
            rows.append({
                "pid": conn.pid if conn.pid is not None else "—",
                "process": process,
                "local": f"{local_ip}:{local_port}" if local_port else local_ip,
                "remote": f"{remote_ip}:{remote_port}" if remote_port else (remote_ip if remote_ip != "—" else "—"),
                "status": status,
            })

        priority = {"ESTABLISHED": 0, "LISTEN": 1, "SYN_SENT": 2, "TIME_WAIT": 3}
        rows.sort(key=lambda row: (priority.get(row["status"], 4), str(row["process"]).lower()))
        listener_rows = sorted(listeners.values(), key=lambda row: (row["port"], row["address"]))
        return rows[:60], listener_rows[:30], established, listening

    def snapshot(self) -> dict[str, Any]:
        cpu = psutil.cpu_percent(interval=None)
        memory = psutil.virtual_memory()
        try:
            disk_root = os.environ.get("SystemDrive", "C:") + os.sep if os.name == "nt" else "/"
            disk = psutil.disk_usage(disk_root)
        except (OSError, PermissionError):
            disk = psutil.disk_usage(str(APP_ROOT))

        net = self._network_rates()
        connection_rows, listeners, established, listening = self._connections()

        processes: list[dict[str, Any]] = []
        for proc in psutil.process_iter(["pid", "name", "memory_info", "cpu_percent"]):
            try:
                info = proc.info
                mem_info = info.get("memory_info")
                rss = int(mem_info.rss) if mem_info else 0
                processes.append({
                    "pid": int(info.get("pid") or 0),
                    "name": info.get("name") or "Unknown",
                    "memory_mb": round(rss / (1024 * 1024), 1),
                    "cpu_percent": round(float(info.get("cpu_percent") or 0), 1),
                })
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                continue
        processes.sort(key=lambda item: item["memory_mb"], reverse=True)

        alerts: list[dict[str, str]] = []
        for listener in listeners:
            if listener["exposure"] == "All interfaces":
                alerts.append({
                    "severity": "review",
                    "title": f"Port {listener['port']} listens on all interfaces",
                    "detail": f"{listener['process']} is bound to {listener['address']}. Confirm this service should be reachable from your network.",
                })
        if memory.percent >= 90:
            alerts.append({"severity": "warning", "title": "Memory usage is high", "detail": f"RAM utilization is {memory.percent:.0f}%. Check processes using the most memory."})
        if disk.percent >= 90:
            alerts.append({"severity": "warning", "title": "Disk space is running low", "detail": f"The system drive is {disk.percent:.0f}% full."})
        if cpu >= 90:
            alerts.append({"severity": "warning", "title": "CPU utilization is high", "detail": f"CPU usage is {cpu:.0f}%. Check whether a process is consuming unusual resources."})
        if not alerts:
            alerts.append({"severity": "info", "title": "No review items detected", "detail": "No high resource thresholds or wildcard listening sockets were detected in this snapshot. This is not a guarantee that the device is secure."})

        return {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "host": {"platform": platform.system(), "release": platform.release(), "python": os.sys.version.split()[0]},
            "metrics": {
                "cpu_percent": round(cpu, 1),
                "memory_percent": round(memory.percent, 1),
                "memory_used_gb": round(memory.used / (1024 ** 3), 2),
                "memory_total_gb": round(memory.total / (1024 ** 3), 2),
                "disk_percent": round(disk.percent, 1),
                "disk_used_gb": round(disk.used / (1024 ** 3), 2),
                "disk_total_gb": round(disk.total / (1024 ** 3), 2),
                "download_bps": net["download_bps"],
                "upload_bps": net["upload_bps"],
                "bytes_recv": net["bytes_recv"],
                "bytes_sent": net["bytes_sent"],
            },
            "connections": {"established": established, "listening": listening, "rows": connection_rows},
            "listeners": listeners,
            "processes": processes[:8],
            "alerts": alerts,
            "permissions_note": "Some operating systems restrict visibility into processes or network sockets. Missing rows may require running the app with appropriate local permissions.",
        }


app = Flask(__name__, template_folder="templates", static_folder="static")
app.config["JSON_SORT_KEYS"] = False
collector = SnapshotCollector()


@app.after_request
def add_security_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
        "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/snapshot")
def api_snapshot():
    try:
        return jsonify(collector.snapshot())
    except (psutil.Error, OSError) as exc:
        app.logger.exception("Unable to collect system snapshot")
        return jsonify({"error": "Unable to collect local system information", "detail": str(exc)}), 503


@app.get("/health")
def health():
    return jsonify({"status": "ok", "service": "Sentinel local dashboard"})


if __name__ == "__main__":
    print("\n  SENTINEL // Local Security Dashboard")
    print("  Open http://127.0.0.1:5000 in your browser")
    print("  Local-only server. Press Ctrl+C to stop.\n")
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
