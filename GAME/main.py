#!/usr/bin/env python3
"""
Apex Horizon — Session 12 Lightweight Pure-Python LAN Server (`GAME/main.py`)
Serves all models, tuning presets, and vanilla client files directly from `GAME/`
and runs the authoritative RFC 6455 WebSocket multiplayer, 5-circuit sync, 6-car Autoshow,
Horizon Arcade Live co-op blitz, Pro Tuning, Paint Studio, Barn Finds, and Driver Level/CR/FP records.

Usage:
  python3 GAME/main.py --test
  python3 GAME/main.py --port 8080
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import gzip
import hashlib
import ipaddress
import json
import math
import mimetypes
import os
import re
import secrets
import signal
import socket
import struct
import subprocess
import sys
import threading
import time
import unittest
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import unquote, urlsplit

# ------------------------------------------------------------------------------
# CONSTANTS & DIRECTORY RESOLUTION (`GAME/`)
# ------------------------------------------------------------------------------

def _resolve_game_dir() -> str:
    """Resolve `GAME/` reliably across desktop CLI, containers, and mobile CodePad runtimes."""
    candidates: list[str] = []
    if "__file__" in globals() and __file__:
        candidates.append(os.path.dirname(os.path.abspath(__file__)))
    if sys.argv and sys.argv[0]:
        candidates.append(os.path.dirname(os.path.abspath(sys.argv[0])))
    try:
        cwd = os.getcwd()
        candidates.append(cwd)
        candidates.append(os.path.join(cwd, "GAME"))
        candidates.append(os.path.join(cwd, "game"))
    except OSError:
        pass
    home_docs = os.path.expanduser("~/Documents")
    candidates.append(home_docs)
    candidates.append(os.path.join(home_docs, "GAME"))
    candidates.append(os.path.join(home_docs, "game"))
    for cand in candidates:
        if os.path.isdir(os.path.join(cand, "client")) and os.path.isdir(os.path.join(cand, "models")):
            return os.path.abspath(cand)
    return os.path.abspath(candidates[0]) if candidates else os.getcwd()


GAME_DIR = _resolve_game_dir()
CLIENT_DIR = os.path.join(GAME_DIR, "client")
MODELS_DIR = os.path.join(GAME_DIR, "models")

PROTOCOL_VERSION = 1
TICK_HZ = 30.0
TICK_INTERVAL = 1.0 / TICK_HZ
MAX_ROOM_PLAYERS = 8
LOBBY_COUNTDOWN_MS = 5_000
SPAWN_MIN_RADIUS_M = 6.0
SPAWN_GHOST_MS = 3000
MAP_LOAD_TIMEOUT_MS = 15_000
MAX_HTTP_HEADER_BYTES = 16_384
MAX_WS_FRAME_BYTES = 65_536
MAX_PACKET_BYTES = 16_384
WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

WS_OP_CONT, WS_OP_TEXT, WS_OP_CLOSE, WS_OP_PING, WS_OP_PONG = 0x0, 0x1, 0x8, 0x9, 0xA

MIME_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ttf": "font/ttf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".txt": "text/plain; charset=utf-8",
    ".py": "text/plain; charset=utf-8",
}

DEFAULT_LIVERIES: tuple[str, ...] = (
    "#e11d48", "#06b6d4", "#f59e0b", "#10b981",
    "#f8fafc", "#a855f7", "#fb7185", "#38bdf8",
)

VALID_CIRCUITS = ("coastal", "touge", "neon-city", "alpine", "canyon", "proving-grounds")
VALID_TOD_PRESETS = ("dusk", "night", "dawn", "noon")
VALID_WEATHERS = ("clear", "rain")
VALID_TUNINGS = ("balanced", "drift", "topspeed", "track")
VALID_MP_MODES = ("free_roam", "custom_race", "sprint", "drift", "elimination", "arena")
VALID_BOOSTERS = ("nitro_starter", "tuning_kit", "extra_tank")
MIN_CUSTOM_LAPS = 1
MAX_CUSTOM_LAPS = 10
MIN_ELIM_INTERVAL_S = 15
MAX_ELIM_INTERVAL_S = 60
DEFAULT_ELIM_INTERVAL_S = 30
QUICK_EMOTES: dict[str, str] = {
    "nice": "Nice Driving!",
    "watch": "Watch Out!",
    "drift": "Let's Drift!",
    "gg": "Good Race!",
}


def enable_tcp_nodelay(target: Any) -> bool:
    """Disable Nagle buffering on TCP client sockets immediately upon WebSocket handshake."""
    sock = target.get_extra_info("socket") if hasattr(target, "get_extra_info") else target
    if sock is None:
        return False
    applied = False
    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        applied = True
    except (OSError, AttributeError):
        pass
    if hasattr(socket, "TCP_QUICKACK"):
        try:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_QUICKACK, 1)
        except (OSError, AttributeError):
            pass
    return applied


def yaw_to_quat(yaw: float) -> list[float]:
    half = yaw * 0.5
    return [0.0, round(math.sin(half), 5), 0.0, round(math.cos(half), 5)]


def get_spawn_pads(circuit: str, mp_mode: str = "free_roam") -> list[tuple[float, float, float, float]]:
    """Deterministic staggered spawn pads (>=10m apart) per map & mode."""
    if circuit == "proving-grounds":
        pads: list[tuple[float, float, float, float]] = []
        radius = 195.0 if mp_mode == "arena" else 348.0
        for i in range(12):
            ang = (i / 12.0) * math.tau
            x = math.cos(ang) * radius
            z = math.sin(ang) * radius
            yaw = math.atan2(-x, -z) if mp_mode == "arena" else math.atan2(-math.sin(ang), math.cos(ang))
            pads.append((round(x, 2), 0.0, round(z, 2), round(yaw, 4)))
        return pads
    # Side-by-side 2-column motorsport starting grid (6.8m lateral separation, 9.5m row spacing)
    return [
        (round(-3.4 if i % 2 == 0 else 3.4, 2), 0.0, round(8.0 - (i // 2) * 9.5, 2), 0.0)
        for i in range(12)
    ]


def resolve_safe_spawn_pad(
    preferred_index: int,
    circuit: str,
    mp_mode: str,
    occupied_positions: list[list[float]],
    min_radius: float = SPAWN_MIN_RADIUS_M,
) -> tuple[int, tuple[float, float, float], float]:
    """Check radial proximity (< 6m) against active vehicles and pick the next free pad."""
    pads = get_spawn_pads(circuit, mp_mode)
    n = len(pads)
    start_idx = max(0, preferred_index) % n
    for offset in range(n):
        idx = (start_idx + offset) % n
        px, py, pz, yaw = pads[idx]
        blocked = False
        for op in occupied_positions:
            if len(op) >= 3 and math.hypot(px - op[0], pz - op[2]) < min_radius:
                blocked = True
                break
        if not blocked:
            return idx, (px, py, pz), yaw
    # Fallback: expand outward along the pad vector so vehicles never overlap
    px, py, pz, yaw = pads[start_idx]
    return start_idx, (px + min_radius * 1.5, py, pz - min_radius * 1.5), yaw


def load_livery_palette() -> tuple[str, ...]:
    """Load car livery palette from `GAME/models/cars.json` if present."""
    cars_json = os.path.join(MODELS_DIR, "cars.json")
    try:
        with open(cars_json, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        palette = data.get("liveryPalette")
        if isinstance(palette, list) and palette:
            return tuple(str(c) for c in palette)
    except (OSError, json.JSONDecodeError):
        pass
    return DEFAULT_LIVERIES


def resolve_game_file(url_path: str) -> str | None:
    """Safely resolve HTTP paths against `GAME/models/` and `GAME/client/`."""
    decoded = unquote(url_path)
    if decoded in ("", "/"):
        decoded = "/index.html"
    elif decoded == "/apple-touch-icon-precomposed.png":
        decoded = "/apple-touch-icon.png"

    if decoded.startswith("/models/"):
        base_dir = MODELS_DIR
        rel = decoded[len("/models/"):]
    else:
        base_dir = CLIENT_DIR
        rel = decoded.lstrip("/")

    base_abs = os.path.abspath(base_dir)
    target = os.path.abspath(os.path.join(base_abs, rel))
    try:
        if os.path.commonpath([base_abs, target]) != base_abs:
            return None
    except ValueError:
        return None
    return target if os.path.isfile(target) else None


# ------------------------------------------------------------------------------
# WIRE PROTOCOL & VALIDATION
# ------------------------------------------------------------------------------

class ProtocolError(ValueError):
    """Raised when a WebSocket payload violates the wire schema."""


def sanitize_token(raw: Any, pattern: str, max_len: int, fallback: str, upper: bool = False) -> str:
    if not isinstance(raw, str):
        return fallback
    val = raw.upper() if upper else raw
    cleaned = re.sub(r"\s+", " ", re.sub(pattern, "", val).strip()).strip("-")
    return cleaned[:max_len] if cleaned else fallback


def _fnum(val: Any, default: float = 0.0, lo: float = -1e6, hi: float = 1e6) -> float:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, num)) if math.isfinite(num) else default


def encode_packet(msg_type: str, data: dict[str, Any] | None = None, seq: int = 0) -> str:
    return json.dumps({"v": PROTOCOL_VERSION, "t": msg_type, "seq": int(seq), "d": data or {}}, separators=(",", ":"))


def decode_packet(raw_text: str) -> tuple[str, int, dict[str, Any]]:
    if len(raw_text.encode("utf-8")) > MAX_PACKET_BYTES:
        raise ProtocolError("Packet exceeds limit")
    try:
        obj = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ProtocolError(f"Invalid JSON: {exc}") from exc
    if not isinstance(obj, dict) or obj.get("v", PROTOCOL_VERSION) != PROTOCOL_VERSION:
        raise ProtocolError("Invalid packet envelope")
    msg_type = obj.get("t") if "t" in obj else obj.get("type")
    seq = obj.get("seq", 0)
    data = obj.get("d") if "d" in obj else {k: v for k, v in obj.items() if k not in ("v", "t", "type", "seq")}
    if not isinstance(msg_type, str) or not msg_type or not isinstance(seq, int) or isinstance(seq, bool) or seq < 0 or not isinstance(data, dict):
        raise ProtocolError("Malformed packet fields")
    return msg_type, seq, data


def validate_vehicle_state(data: dict[str, Any]) -> dict[str, Any]:
    pos = data.get("p", data.get("pos", [0.0, 0.0, 0.0]))
    vel = data.get("v", data.get("vel", [0.0, 0.0, 0.0]))
    if not isinstance(pos, list) or len(pos) != 3:
        pos = [0.0, 0.0, 0.0]
    if not isinstance(vel, list) or len(vel) != 3:
        vel = [0.0, 0.0, 0.0]
    raw_q = data.get("q")
    yaw = _fnum(data.get("y", data.get("yaw", 0.0)), 0, -1000, 1000)
    if isinstance(raw_q, list) and len(raw_q) == 4:
        qx, qy, qz, qw = (_fnum(raw_q[i], 0.0 if i < 3 else 1.0, -1.0, 1.0) for i in range(4))
        qlen = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
        quat = [qx / qlen, qy / qlen, qz / qlen, qw / qlen] if qlen > 1e-4 else yaw_to_quat(yaw)
    else:
        quat = yaw_to_quat(yaw)
    gear_raw = data.get("g", data.get("gear", 1))
    gear = max(-1, min(8, gear_raw)) if isinstance(gear_raw, int) and not isinstance(gear_raw, bool) else 1
    lap_raw = data.get("lap", data.get("lp", 1))
    lap = max(1, min(999, lap_raw)) if isinstance(lap_raw, int) and not isinstance(lap_raw, bool) else 1
    cp_raw = data.get("cp", data.get("checkpoint_index", 0))
    cp = max(0, min(999, int(cp_raw))) if isinstance(cp_raw, (int, float)) and not isinstance(cp_raw, bool) else 0
    arena_score = data.get("as", data.get("arena_score", 0))
    arena_score = max(0, min(9_999_999, int(arena_score))) if isinstance(arena_score, (int, float)) and not isinstance(arena_score, bool) else 0
    drift_score = data.get("ds", data.get("drift_score", 0))
    drift_score = max(0, min(9_999_999, int(drift_score))) if isinstance(drift_score, (int, float)) and not isinstance(drift_score, bool) else 0
    brake_val = _fnum(data.get("br", data.get("brake", 0.0)), 0, 0.0, 1.0)
    drift_raw = data.get("dr", data.get("drifting", False))
    drift_angle = _fnum(data.get("da", data.get("drift_angle", 0.0)), 0, -3.2, 3.2)
    t_raw = data.get("t", 0)
    telemetry_ts = int(t_raw) if isinstance(t_raw, (int, float)) and not isinstance(t_raw, bool) and t_raw > 0 else 0
    ping_raw = data.get("pm", data.get("ping_ms", 0))
    ping_ms = max(1, min(999, int(ping_raw))) if isinstance(ping_raw, (int, float)) and not isinstance(ping_raw, bool) and ping_raw > 0 else 0
    return {
        "t": telemetry_ts,
        "pos": [_fnum(pos[0], 0, -50_000, 50_000), _fnum(pos[1], 0, -500, 5_000), _fnum(pos[2], 0, -50_000, 50_000)],
        "vel": [_fnum(vel[0], 0, -220, 220), _fnum(vel[1], 0, -100, 100), _fnum(vel[2], 0, -220, 220)],
        "q": quat,
        "yaw": yaw,
        "pitch": _fnum(data.get("pt", data.get("pitch", 0.0)), 0, -1.6, 1.6),
        "roll": _fnum(data.get("rl", data.get("roll", 0.0)), 0, -1.6, 1.6),
        "steer": _fnum(data.get("st", data.get("steer", 0.0)), 0, -1.0, 1.0),
        "wheel_spin": _fnum(data.get("ws", data.get("wheel_spin", 0.0)), 0, -1e6, 1e6),
        "brake_lights": bool(data.get("bl", data.get("brake_lights", brake_val > 0.1))),
        "throttle": _fnum(data.get("th", data.get("throttle", 0.0)), 0, 0.0, 1.0),
        "brake": brake_val,
        "handbrake": bool(data.get("hb", data.get("handbrake", False))),
        "nitro": bool(data.get("ni", data.get("nitro", False))),
        "drifting": bool(drift_raw) if not isinstance(drift_raw, (int, float)) else (abs(float(drift_raw)) > 0.01 or abs(drift_angle) > 0.18),
        "rpm": _fnum(data.get("rpm", 950.0), 950.0, 0.0, 14_000.0),
        "gear": gear,
        "drift_angle": drift_angle,
        "lap": lap,
        "cp": cp,
        "progress": _fnum(data.get("pr", data.get("progress", 0.0)), 0.0, 0.0, 1000.0),
        "arena_score": arena_score,
        "has_crown": bool(data.get("cr", data.get("has_crown", False))),
        "drift_score": drift_score,
        "best_lap_sec": _fnum(data.get("bl_sec", data.get("best_lap_sec", 0.0)), 0.0, 0.0, 3600.0),
        "finish_time_sec": _fnum(data.get("ft_sec", data.get("finish_time_sec", 0.0)), 0.0, 0.0, 7200.0),
        "ping_ms": ping_ms,
    }


# ------------------------------------------------------------------------------
# AUTHORITATIVE LOBBY, ROOMS, LEADERBOARD & ANTI-CHEAT
# ------------------------------------------------------------------------------

@dataclass(frozen=True)
class AntiCheatConfig:
    max_speed_mps: float = 142.0
    teleport_slack_m: float = 18.0
    min_dt_s: float = 0.015
    max_violations_before_reset: int = 6


@dataclass
class PlayerSession:
    player_id: str
    callsign: str
    livery: str
    slot: int
    spawn: tuple[float, float, float]
    vehicle: str = "apex-v10"
    tuning: str = "balanced"
    is_host: bool = False
    ready: bool = False
    pfp_id: str = "apex-cyan"
    boosters: list[str] = field(default_factory=list)
    track_vote: str = ""
    customization: dict[str, Any] = field(default_factory=dict)
    joined_at: float = field(default_factory=time.monotonic)
    last_packet_at: float = field(default_factory=time.monotonic)
    last_seq: int = 0
    pos: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    vel: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    quat: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0, 1.0])
    yaw: float = 0.0
    pitch: float = 0.0
    roll: float = 0.0
    steer: float = 0.0
    wheel_spin: float = 0.0
    brake_lights: bool = False
    throttle: float = 0.0
    brake: float = 0.0
    handbrake: bool = False
    nitro: bool = False
    drifting: bool = False
    rpm: float = 950.0
    gear: int = 1
    drift_angle: float = 0.0
    speed_mps: float = 0.0
    best_speed_trap_kmh: float = 0.0
    best_speed_zone_kmh: float = 0.0
    best_drift_zone: int = 0
    best_jump_m: float = 0.0
    boards_smashed: int = 0
    best_lap_sec: float = 0.0
    finish_time_sec: float = 0.0
    skill_score: int = 0
    driver_level: int = 0
    credits: int = 0
    pi_rating: int = 980
    ping_ms: int = 12
    last_telemetry_ts: int = 0
    violations: int = 0
    lap: int = 1
    checkpoint_index: int = 0
    race_progress: float = 0.0
    eliminated: bool = False
    eliminated_place: int = 0
    spawn_index: int = 0
    spawn_yaw: float = 0.0
    ghost_until_ms: int = 0
    arena_score: int = 0
    has_crown: bool = False
    drift_score: int = 0

    def reset_spawn(self, now_ms: int | None = None) -> None:
        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        self.pos = [self.spawn[0], self.spawn[1], self.spawn[2]]
        self.vel = [0.0, 0.0, 0.0]
        self.yaw = self.spawn_yaw
        self.quat = yaw_to_quat(self.spawn_yaw)
        self.pitch = self.roll = self.speed_mps = self.steer = self.wheel_spin = 0.0
        self.brake_lights = False
        self.drifting = False
        self.gear, self.rpm = 1, 950.0
        self.lap = 1
        self.checkpoint_index = 0
        self.race_progress = 0.0
        self.finish_time_sec = 0.0
        self.eliminated = False
        self.eliminated_place = 0
        self.ghost_until_ms = ts + SPAWN_GHOST_MS
        self.arena_score = 0
        self.has_crown = False
        self.drift_score = 0

    def to_lobby(self) -> dict[str, Any]:
        return {
            "id": self.player_id,
            "callsign": self.callsign,
            "pfp_id": self.pfp_id,
            "livery": self.livery,
            "vehicle": self.vehicle,
            "tuning": self.tuning,
            "customization": self.customization,
            "boosters": list(self.boosters),
            "track_vote": self.track_vote,
            "ready": self.ready,
            "is_host": self.is_host,
            "lan_tag": "LAN",
            "slot": self.slot,
            "spawn_index": self.spawn_index,
            "spawn": [round(v, 2) for v in self.spawn],
            "spawn_yaw": round(self.spawn_yaw, 4),
            "ghost_until_ms": self.ghost_until_ms,
            "eliminated": self.eliminated,
            "eliminated_place": self.eliminated_place,
            "lap": self.lap,
            "cp": self.checkpoint_index,
            "progress": round(self.race_progress, 4),
            "arena_score": self.arena_score,
            "has_crown": self.has_crown,
            "drift_score": self.drift_score,
            "best_trap": round(self.best_speed_trap_kmh, 1),
            "best_speed_zone": round(self.best_speed_zone_kmh, 1),
            "best_drift_zone": self.best_drift_zone,
            "best_jump_m": round(self.best_jump_m, 1),
            "boards_smashed": self.boards_smashed,
            "best_lap": round(self.best_lap_sec, 3),
            "finish_time": round(self.finish_time_sec, 3),
            "skill_score": self.skill_score,
            "driver_level": self.driver_level,
            "credits": self.credits,
            "pi_rating": self.pi_rating,
            "ping_ms": self.ping_ms,
        }

    def to_snapshot(self, now_ms: int = 0) -> dict[str, Any]:
        """Compact 30 Hz live telemetry frame (zero static metadata repeated inside the tick loop)."""
        gh_rem = max(0, self.ghost_until_ms - now_ms) if now_ms > 0 else 0
        return {
            "t": now_ms if now_ms > 0 else self.last_telemetry_ts,
            "id": self.player_id,
            "p": [round(v, 3) for v in self.pos],
            "q": [round(v, 4) for v in self.quat],
            "v": [round(v, 3) for v in self.vel],
            "y": round(self.yaw, 4),
            "pt": round(self.pitch, 4),
            "rl": round(self.roll, 4),
            "st": round(self.steer, 3),
            "dr": 1 if self.drifting else 0,
            "ni": 1 if self.nitro else 0,
            "lap": self.lap,
            "cp": self.checkpoint_index,
            "ws": round(self.wheel_spin, 2),
            "bl": 1 if self.brake_lights else 0,
            "pr": round(self.race_progress, 4),
            "el": 1 if self.eliminated else 0,
            "si": self.spawn_index,
            "gh": gh_rem,
            "as": self.arena_score,
            "cr": 1 if self.has_crown else 0,
            "ds": self.drift_score,
            "bl_sec": round(self.best_lap_sec, 3),
            "ft_sec": round(self.finish_time_sec, 3),
            "pm": self.ping_ms,
        }


class GameRoom:
    def __init__(self, code: str, palette: tuple[str, ...], max_players: int = MAX_ROOM_PLAYERS) -> None:
        self.code = code
        self.palette = palette
        self.max_players = max_players
        self.players: dict[str, PlayerSession] = {}
        self.phase = "free_roam"
        self.mp_mode = "free_roam"
        self.include_bots = True
        self.custom_laps = 3
        self.elim_interval_ms = DEFAULT_ELIM_INTERVAL_S * 1000
        self.next_elim_ts = 0
        self.elim_round = 0
        self.elim_winner_id = ""
        self.circuit = "coastal"
        self.tod = 17.5
        self.tod_preset = "dusk"
        self.weather = "clear"
        self.race_start_ts = 0
        self.lobby_countdown_ts = 0
        self.loaded_players: set[str] = set()
        self.load_deadline_ms = 0
        self.load_token = 0
        self.chat_history: list[dict[str, Any]] = []

    def host_player_id(self) -> str:
        for p in self.players.values():
            if p.is_host:
                return p.player_id
        return ""

    def track_vote_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {k: 0 for k in VALID_CIRCUITS}
        for p in self.players.values():
            if p.track_vote in counts:
                counts[p.track_vote] += 1
        return counts

    def resolve_voted_circuit(self) -> str:
        counts = self.track_vote_counts()
        best_count = max(counts.values(), default=0)
        if best_count <= 0:
            return self.circuit
        if counts.get(self.circuit, 0) == best_count:
            return self.circuit
        for ckey in VALID_CIRCUITS:
            if counts.get(ckey, 0) == best_count:
                return ckey
        return self.circuit

    def assign_player_spawn(self, p: PlayerSession, now_ms: int | None = None) -> None:
        occupied = [other.pos for oid, other in self.players.items() if oid != p.player_id]
        idx, pos_tuple, yaw = resolve_safe_spawn_pad(p.slot, self.circuit, self.mp_mode, occupied)
        p.spawn_index = idx
        p.spawn = pos_tuple
        p.spawn_yaw = yaw
        p.reset_spawn(now_ms=now_ms)

    def reassign_all_spawns(self, now_ms: int | None = None) -> None:
        placed: list[list[float]] = []
        ordered = sorted(self.players.values(), key=lambda x: x.slot)
        for p in ordered:
            idx, pos_tuple, yaw = resolve_safe_spawn_pad(p.slot, self.circuit, self.mp_mode, placed)
            p.spawn_index = idx
            p.spawn = pos_tuple
            p.spawn_yaw = yaw
            p.reset_spawn(now_ms=now_ms)
            placed.append(list(pos_tuple))

    def add_player(
        self,
        pid: str,
        callsign: str,
        vehicle: str = "apex-v10",
        livery: str | None = None,
        tuning: str = "balanced",
        pfp_id: str | None = None,
        driver_level: int | None = None,
        pi_rating: int | None = None,
        boosters: list[str] | None = None,
        customization: dict[str, Any] | None = None,
    ) -> PlayerSession:
        clean_livery = livery if (isinstance(livery, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", livery)) else None
        clean_tuning = tuning if tuning in VALID_TUNINGS else "balanced"
        clean_pfp = sanitize_token(pfp_id, r"[^a-zA-Z0-9\-_]", 24, "apex-cyan").lower() if pfp_id else None
        clean_boosters = [b for b in (boosters or []) if isinstance(b, str) and b in VALID_BOOSTERS][:3] if isinstance(boosters, list) else None
        if pid in self.players:
            p = self.players[pid]
            p.callsign = callsign
            p.vehicle = vehicle
            p.tuning = clean_tuning
            if clean_livery:
                p.livery = clean_livery
            if clean_pfp:
                p.pfp_id = clean_pfp
            if isinstance(driver_level, int) and not isinstance(driver_level, bool):
                p.driver_level = max(0, min(999, driver_level))
            if isinstance(pi_rating, int) and not isinstance(pi_rating, bool):
                p.pi_rating = max(400, min(2500, pi_rating))
            if clean_boosters is not None:
                p.boosters = clean_boosters
            if isinstance(customization, dict):
                p.customization = {k: v for k, v in customization.items() if isinstance(k, str) and len(k) <= 24}
            return p
        if len(self.players) >= self.max_players:
            raise ValueError(f"Room '{self.code}' is full (max {self.max_players} players)")
        used = {p.slot for p in self.players.values()}
        slot = next(i for i in range(self.max_players + 1) if i not in used)
        occupied = [other.pos for other in self.players.values()]
        spawn_index, spawn, spawn_yaw = resolve_safe_spawn_pad(slot, self.circuit, self.mp_mode, occupied)
        chosen_livery = clean_livery or self.palette[slot % len(self.palette)]
        init_lvl = max(0, min(999, driver_level)) if isinstance(driver_level, int) and not isinstance(driver_level, bool) else 0
        init_pi = max(400, min(2500, pi_rating)) if isinstance(pi_rating, int) and not isinstance(pi_rating, bool) else 980
        player = PlayerSession(
            pid, callsign, chosen_livery, slot, spawn, vehicle, clean_tuning,
            is_host=not self.players,
            ready=False,
            pfp_id=clean_pfp or "apex-cyan",
            boosters=clean_boosters or [],
            customization={k: v for k, v in customization.items() if isinstance(k, str) and len(k) <= 24} if isinstance(customization, dict) else {},
            driver_level=init_lvl,
            pi_rating=init_pi,
            spawn_index=spawn_index, spawn_yaw=spawn_yaw,
        )
        player.reset_spawn()
        self.players[pid] = player
        self.lobby_countdown_ts = 0
        return player

    def remove_player(self, pid: str) -> tuple[PlayerSession | None, str | None]:
        removed = self.players.pop(pid, None)
        self.loaded_players.discard(pid)
        if removed:
            self.lobby_countdown_ts = 0
        new_host = None
        if removed and removed.is_host and self.players:
            nxt = min(self.players.values(), key=lambda p: p.joined_at)
            nxt.is_host = True
            new_host = nxt.player_id
        return removed, new_host

    def loading_payload(self) -> dict[str, Any]:
        ordered = sorted(self.players.values(), key=lambda x: x.slot)
        loaded_ids = [p.player_id for p in ordered if p.player_id in self.loaded_players]
        return {
            "mapId": self.circuit,
            "circuit": self.circuit,
            "mp_mode": self.mp_mode,
            "includeBots": self.include_bots,
            "include_bots": self.include_bots,
            "host_id": self.host_player_id(),
            "laps": self.custom_laps,
            "elim_interval_ms": self.elim_interval_ms,
            "deadline_ms": self.load_deadline_ms,
            "load_token": self.load_token,
            "loaded_ids": loaded_ids,
            "loaded_count": len(loaded_ids),
            "total_players": len(ordered),
            "players": [
                {
                    "id": p.player_id,
                    "callsign": p.callsign,
                    "loaded": p.player_id in self.loaded_players,
                    "is_host": p.is_host,
                }
                for p in ordered
            ],
        }

    def summary_payload(self) -> dict[str, Any]:
        return {
            "room": self.code,
            "circuit": self.circuit,
            "mp_mode": self.mp_mode,
            "include_bots": self.include_bots,
            "phase": self.phase,
            "locked": self.phase == "loading",
            "players": len(self.players),
            "max_players": self.max_players,
        }

    def state_payload(self) -> dict[str, Any]:
        players_out: list[dict[str, Any]] = []
        for p in sorted(self.players.values(), key=lambda x: x.slot):
            entry = p.to_lobby()
            if p.eliminated:
                entry["status"] = "OUT"
            elif self.phase == "loading":
                entry["status"] = "LOADED" if p.player_id in self.loaded_players else "LOADING"
            elif self.phase in ("racing", "countdown"):
                entry["status"] = "RACING"
            elif p.ready:
                entry["status"] = "READY"
            elif p.is_host:
                entry["status"] = "HOST"
            else:
                entry["status"] = "LOBBY"
            players_out.append(entry)
        return {
            "room": self.code,
            "phase": self.phase,
            "room_locked": self.phase == "loading",
            "host_id": self.host_player_id(),
            "mp_mode": self.mp_mode,
            "include_bots": self.include_bots,
            "custom_laps": self.custom_laps,
            "elim_interval_ms": self.elim_interval_ms,
            "next_elim_ts": self.next_elim_ts,
            "elim_round": self.elim_round,
            "elim_winner_id": self.elim_winner_id,
            "circuit": self.circuit,
            "track_votes": self.track_vote_counts(),
            "max_players": self.max_players,
            "time_of_day": round(self.tod, 3),
            "tod_preset": self.tod_preset,
            "weather": self.weather,
            "race_start_ts": self.race_start_ts,
            "lobby_countdown_ts": self.lobby_countdown_ts,
            "loaded_players": sorted(pid for pid in self.loaded_players if pid in self.players),
            "load_deadline_ms": self.load_deadline_ms,
            "load_token": self.load_token,
            "chat": self.chat_history[-20:],
            "players": players_out,
        }

    def snapshot_payload(self, ts_ms: int) -> dict[str, Any]:
        """Lightweight 30 Hz world telemetry packet with zero static metadata strings."""
        return {
            "t": ts_ms,
            "ts": ts_ms,
            "room": self.code,
            "next_elim_ts": self.next_elim_ts,
            "elim_round": self.elim_round,
            "players": [p.to_snapshot(ts_ms) for p in self.players.values()],
        }


class LobbyManager:
    def __init__(self, anti_cheat: AntiCheatConfig | None = None) -> None:
        self.rooms: dict[str, GameRoom] = {}
        self.player_to_room: dict[str, str] = {}
        self.anti_cheat = anti_cheat or AntiCheatConfig()
        self.palette = load_livery_palette()

    def generate_room_code(self) -> str:
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ"
        for _ in range(64):
            code = "".join(secrets.choice(alphabet) for _ in range(4))
            if code not in self.rooms:
                return code
        return "".join(secrets.choice(alphabet) for _ in range(4))

    def host_room(
        self,
        pid: str,
        raw_callsign: str,
        vehicle: str = "apex-v10",
        livery: str | None = None,
        tuning: str = "balanced",
        circuit: str | None = None,
        mp_mode: str | None = None,
        pfp_id: str | None = None,
        driver_level: int | None = None,
        pi_rating: int | None = None,
        boosters: list[str] | None = None,
        customization: dict[str, Any] | None = None,
        include_bots: bool | None = None,
    ) -> tuple[GameRoom, PlayerSession]:
        if pid in self.player_to_room:
            self.leave_room(pid)
        code = self.generate_room_code()
        room, player = self.join_room(
            pid, code, raw_callsign, vehicle, livery, tuning,
            pfp_id=pfp_id, driver_level=driver_level, pi_rating=pi_rating,
            boosters=boosters, customization=customization,
        )
        if circuit in VALID_CIRCUITS:
            room.circuit = circuit
        if mp_mode in VALID_MP_MODES:
            room.mp_mode = mp_mode
        if isinstance(include_bots, bool):
            room.include_bots = include_bots
        room.reassign_all_spawns()
        return room, player

    def join_room(
        self,
        pid: str,
        raw_room: str,
        raw_callsign: str,
        vehicle: str = "apex-v10",
        livery: str | None = None,
        tuning: str = "balanced",
        pfp_id: str | None = None,
        driver_level: int | None = None,
        pi_rating: int | None = None,
        boosters: list[str] | None = None,
        customization: dict[str, Any] | None = None,
    ) -> tuple[GameRoom, PlayerSession]:
        code = sanitize_token(raw_room, r"[^A-Za-z0-9\-]", 12, "HORIZON-1", upper=True)
        callsign = sanitize_token(raw_callsign, r"[^A-Za-z0-9 _\-]", 18, "DRIVER")
        prev = self.player_to_room.get(pid)
        if prev and prev != code:
            self.leave_room(pid)
        room = self.rooms.setdefault(code, GameRoom(code, self.palette))
        if room.phase == "loading" and pid not in room.players:
            raise ValueError(f"Room '{room.code}' is locked while loading race")
        player = room.add_player(
            pid, callsign, vehicle[:28], livery, tuning,
            pfp_id=pfp_id, driver_level=driver_level, pi_rating=pi_rating,
            boosters=boosters, customization=customization,
        )
        self.player_to_room[pid] = code
        return room, player

    def update_player_profile(
        self,
        pid: str,
        callsign: str | None = None,
        vehicle: str | None = None,
        livery: str | None = None,
        tuning: str | None = None,
        pfp_id: str | None = None,
        driver_level: int | None = None,
        pi_rating: int | None = None,
        boosters: list[str] | None = None,
        customization: dict[str, Any] | None = None,
    ) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p:
            return None
        if isinstance(callsign, str) and callsign.strip():
            p.callsign = sanitize_token(callsign, r"[^A-Za-z0-9 _\-]", 18, p.callsign)
        if isinstance(vehicle, str) and vehicle.strip():
            p.vehicle = vehicle.strip()[:28]
        if isinstance(livery, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", livery):
            p.livery = livery
        if tuning in VALID_TUNINGS:
            p.tuning = tuning
        if isinstance(pfp_id, str) and pfp_id.strip():
            p.pfp_id = sanitize_token(pfp_id, r"[^a-zA-Z0-9\-_]", 24, p.pfp_id).lower()
        if isinstance(driver_level, int) and not isinstance(driver_level, bool):
            p.driver_level = max(0, min(999, driver_level))
        if isinstance(pi_rating, int) and not isinstance(pi_rating, bool):
            p.pi_rating = max(400, min(2500, pi_rating))
        if isinstance(boosters, list):
            p.boosters = [b for b in boosters if isinstance(b, str) and b in VALID_BOOSTERS][:3]
        if isinstance(customization, dict):
            p.customization = {k: v for k, v in customization.items() if isinstance(k, str) and len(k) <= 24}
        return room

    def set_player_ready(self, pid: str, ready: bool | None = None, now_ms: int | None = None) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p:
            return None
        p.ready = (not p.ready) if ready is None else bool(ready)
        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        if len(room.players) >= 2 and all(op.ready for op in room.players.values()):
            if room.lobby_countdown_ts <= 0:
                room.lobby_countdown_ts = ts + LOBBY_COUNTDOWN_MS
        elif not p.ready:
            room.lobby_countdown_ts = 0
        return room

    def vote_track(self, pid: str, circuit: str) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p or circuit not in VALID_CIRCUITS:
            return None
        p.track_vote = circuit
        chosen = room.resolve_voted_circuit()
        if chosen != room.circuit:
            room.circuit = chosen
            room.reassign_all_spawns()
        return room

    def add_lobby_chat(self, pid: str, raw_text: str, now_ms: int | None = None) -> tuple[GameRoom | None, dict[str, Any] | None]:
        room, p = self.get_player(pid)
        if not room or not p or not isinstance(raw_text, str):
            return None, None
        clean = re.sub(r"[\x00-\x1f\x7f<>]", "", raw_text).strip()[:140]
        if not clean:
            return None, None
        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        entry = {
            "id": f"c_{ts}_{p.slot}",
            "player_id": p.player_id,
            "callsign": p.callsign,
            "pfp_id": p.pfp_id,
            "text": clean,
            "ts": ts,
        }
        room.chat_history.append(entry)
        if len(room.chat_history) > 40:
            room.chat_history = room.chat_history[-40:]
        return room, entry

    def set_room_env(
        self,
        pid: str,
        tod_preset: str | None = None,
        weather: str | None = None,
        circuit: str | None = None,
    ) -> GameRoom | None:
        room, _ = self.get_player(pid)
        if not room:
            return None
        if tod_preset in VALID_TOD_PRESETS:
            room.tod_preset = tod_preset
        if weather in VALID_WEATHERS:
            room.weather = weather
        if circuit in VALID_CIRCUITS:
            room.circuit = circuit
            room.reassign_all_spawns()
        return room

    def set_room_mode(
        self,
        pid: str,
        mp_mode: str | None = None,
        custom_laps: int | None = None,
        elim_interval_s: int | None = None,
        include_bots: bool | None = None,
    ) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p or not p.is_host:
            return None
        if mp_mode in VALID_MP_MODES:
            room.mp_mode = mp_mode
        if isinstance(custom_laps, int) and not isinstance(custom_laps, bool):
            room.custom_laps = max(MIN_CUSTOM_LAPS, min(MAX_CUSTOM_LAPS, custom_laps))
        if isinstance(elim_interval_s, int) and not isinstance(elim_interval_s, bool):
            room.elim_interval_ms = max(MIN_ELIM_INTERVAL_S, min(MAX_ELIM_INTERVAL_S, elim_interval_s)) * 1000
        if isinstance(include_bots, bool):
            room.include_bots = include_bots
        return room

    def set_include_bots(self, pid: str, include_bots: bool) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p or not p.is_host:
            return None
        room.include_bots = bool(include_bots)
        return room

    def finalize_race_start(self, room: GameRoom, now_ms: int | None = None) -> GameRoom:
        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        room.loaded_players.clear()
        room.load_deadline_ms = 0
        room.lobby_countdown_ts = 0
        room.reassign_all_spawns(now_ms=ts)

        if room.mp_mode == "free_roam":
            room.phase = "free_roam"
            room.race_start_ts = 0
            room.next_elim_ts = 0
            room.elim_round = 0
            room.elim_winner_id = ""
        elif room.mp_mode == "elimination":
            room.phase = "countdown"
            room.race_start_ts = ts + 3200
            room.elim_round = 1
            room.next_elim_ts = room.race_start_ts + room.elim_interval_ms
            room.elim_winner_id = ""
        else:
            room.phase = "countdown"
            room.race_start_ts = ts + 3200
            room.next_elim_ts = 0
            room.elim_round = 0
            room.elim_winner_id = ""
        return room

    def begin_map_load(
        self,
        pid: str,
        now_ms: int | None = None,
        mp_mode: str | None = None,
        custom_laps: int | None = None,
        elim_interval_s: int | None = None,
        timeout_ms: int = MAP_LOAD_TIMEOUT_MS,
        include_bots: bool | None = None,
    ) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p or not p.is_host:
            return None
        if mp_mode in VALID_MP_MODES:
            room.mp_mode = mp_mode
        elif room.mp_mode not in ("custom_race", "sprint", "drift", "elimination", "arena"):
            room.mp_mode = "custom_race"
        if isinstance(custom_laps, int) and not isinstance(custom_laps, bool):
            room.custom_laps = max(MIN_CUSTOM_LAPS, min(MAX_CUSTOM_LAPS, custom_laps))
        if isinstance(elim_interval_s, int) and not isinstance(elim_interval_s, bool):
            room.elim_interval_ms = max(MIN_ELIM_INTERVAL_S, min(MAX_ELIM_INTERVAL_S, elim_interval_s)) * 1000
        if isinstance(include_bots, bool):
            room.include_bots = include_bots
        if room.mp_mode == "arena" and "proving-grounds" in VALID_CIRCUITS:
            room.circuit = "proving-grounds"
        else:
            voted = room.resolve_voted_circuit()
            if voted in VALID_CIRCUITS:
                room.circuit = voted

        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        room.reassign_all_spawns(now_ms=ts)
        room.phase = "loading"
        room.lobby_countdown_ts = 0
        room.loaded_players.clear()
        room.load_token += 1
        room.load_deadline_ms = ts + max(2000, int(timeout_ms))
        room.race_start_ts = 0
        room.next_elim_ts = 0
        room.elim_round = 0
        room.elim_winner_id = ""
        return room

    def mark_player_map_loaded(
        self,
        pid: str,
        now_ms: int | None = None,
        load_token: int | None = None,
        circuit: str | None = None,
    ) -> tuple[GameRoom | None, bool]:
        room, p = self.get_player(pid)
        if not room or not p or room.phase != "loading":
            return room, False
        if isinstance(load_token, int) and load_token > 0 and load_token != room.load_token:
            return room, False
        if isinstance(circuit, str) and circuit and circuit != room.circuit:
            return room, False
        room.loaded_players.add(pid)
        if room.players and all(oid in room.loaded_players for oid in room.players):
            self.finalize_race_start(room, now_ms=now_ms)
            return room, True
        return room, False

    def check_map_load_ready(self, room: GameRoom, now_ms: int) -> bool:
        if room.phase != "loading":
            return False
        if not room.players:
            room.phase = "free_roam"
            room.loaded_players.clear()
            room.load_deadline_ms = 0
            return False
        all_loaded = all(oid in room.loaded_players for oid in room.players)
        timed_out = room.load_deadline_ms > 0 and now_ms >= room.load_deadline_ms
        if all_loaded or timed_out:
            self.finalize_race_start(room, now_ms=now_ms)
            return True
        return False

    def trigger_race_start(
        self,
        pid: str,
        now_ms: int | None = None,
        mp_mode: str | None = None,
        custom_laps: int | None = None,
        elim_interval_s: int | None = None,
    ) -> GameRoom | None:
        room, _ = self.get_player(pid)
        if not room:
            return None
        if mp_mode in VALID_MP_MODES:
            room.mp_mode = mp_mode
        elif room.mp_mode not in ("custom_race", "sprint", "drift", "elimination", "arena"):
            room.mp_mode = "custom_race"
        if isinstance(custom_laps, int) and not isinstance(custom_laps, bool):
            room.custom_laps = max(MIN_CUSTOM_LAPS, min(MAX_CUSTOM_LAPS, custom_laps))
        if isinstance(elim_interval_s, int) and not isinstance(elim_interval_s, bool):
            room.elim_interval_ms = max(MIN_ELIM_INTERVAL_S, min(MAX_ELIM_INTERVAL_S, elim_interval_s)) * 1000
        return self.finalize_race_start(room, now_ms=now_ms)

    def list_rooms(self) -> list[dict[str, Any]]:
        return [r.summary_payload() for r in sorted(self.rooms.values(), key=lambda x: (-len(x.players), x.code))]

    def reset_player_vehicle(
        self,
        pid: str,
        pos: list[float] | None = None,
        yaw: float | None = None,
        now_ms: int | None = None,
    ) -> tuple[GameRoom | None, PlayerSession | None]:
        room, p = self.get_player(pid)
        if not room or not p:
            return None, None
        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        if isinstance(pos, list) and len(pos) == 3:
            nx, ny, nz = _fnum(pos[0], 0, -50_000, 50_000), _fnum(pos[1], 0, -500, 5_000), _fnum(pos[2], 0, -50_000, 50_000)
            # Only nudge laterally if directly overlapping (< 3.5m); preserve side-by-side 6.8m grid alignment
            for oid, other in room.players.items():
                if oid != pid and math.hypot(nx - other.pos[0], nz - other.pos[2]) < 3.5:
                    nx += 6.8
            p.pos = [nx, ny, nz]
        else:
            p.pos = [p.spawn[0], p.spawn[1], p.spawn[2]]
        p.vel = [0.0, 0.0, 0.0]
        p.yaw = _fnum(yaw, p.spawn_yaw, -1000, 1000) if yaw is not None else p.spawn_yaw
        p.quat = yaw_to_quat(p.yaw)
        p.pitch = p.roll = p.speed_mps = p.steer = 0.0
        p.violations = 0
        p.ghost_until_ms = ts + SPAWN_GHOST_MS
        p.last_packet_at = time.monotonic()
        return room, p

    def step_elimination(self, room: GameRoom, now_ms: int) -> list[dict[str, Any]]:
        """Authoritative Asphalt-style elimination tick: eliminate last-place active driver when timer hits 0."""
        events: list[dict[str, Any]] = []
        if room.mp_mode != "elimination" or room.phase != "racing" or room.next_elim_ts <= 0:
            return events
        if now_ms < room.next_elim_ts:
            return events
        alive = [p for p in room.players.values() if not p.eliminated]
        if len(alive) < 2:
            # Solo tester runs local AI-filled elimination; keep server peaceful
            room.next_elim_ts = now_ms + room.elim_interval_ms
            return events
        alive.sort(key=lambda p: (p.race_progress, -p.slot))
        loser = alive[0]
        loser.eliminated = True
        loser.eliminated_place = len(alive)
        remaining = [p for p in alive if not p.eliminated]
        if len(remaining) == 1:
            winner = remaining[0]
            room.phase = "finished"
            room.elim_winner_id = winner.player_id
            room.next_elim_ts = 0
            events.append({
                "event": "elimination_knockout",
                "eliminated_id": loser.player_id,
                "eliminated_callsign": loser.callsign,
                "place": loser.eliminated_place,
                "remaining_count": 1,
                "elim_round": room.elim_round,
                "next_elim_ts": 0,
            })
            events.append({
                "event": "elimination_winner",
                "winner_id": winner.player_id,
                "winner_callsign": winner.callsign,
                "room": room.code,
            })
        else:
            room.elim_round += 1
            room.next_elim_ts = now_ms + room.elim_interval_ms
            events.append({
                "event": "elimination_knockout",
                "eliminated_id": loser.player_id,
                "eliminated_callsign": loser.callsign,
                "place": loser.eliminated_place,
                "remaining_count": len(remaining),
                "elim_round": room.elim_round,
                "next_elim_ts": room.next_elim_ts,
            })
        return events

    def record_telemetry_best(
        self,
        pid: str,
        best_trap_kmh: float | None = None,
        best_lap_sec: float | None = None,
        skill_score: int | None = None,
        best_drift_zone: int | None = None,
        best_jump_m: float | None = None,
        boards_smashed: int | None = None,
        best_speed_zone_kmh: float | None = None,
        driver_level: int | None = None,
        credits: int | None = None,
        pi_rating: int | None = None,
    ) -> GameRoom | None:
        room, p = self.get_player(pid)
        if not room or not p:
            return None
        if best_trap_kmh is not None:
            trap = _fnum(best_trap_kmh, 0.0, 0.0, 500.0)
            if trap > p.best_speed_trap_kmh:
                p.best_speed_trap_kmh = trap
        if best_speed_zone_kmh is not None:
            sz = _fnum(best_speed_zone_kmh, 0.0, 0.0, 500.0)
            if sz > p.best_speed_zone_kmh:
                p.best_speed_zone_kmh = sz
        if best_lap_sec is not None:
            lap = _fnum(best_lap_sec, 0.0, 5.0, 900.0)
            if lap >= 5.0 and (p.best_lap_sec <= 0.0 or lap < p.best_lap_sec):
                p.best_lap_sec = lap
        if isinstance(skill_score, int) and not isinstance(skill_score, bool):
            p.skill_score = max(p.skill_score, min(9_999_999, max(0, skill_score)))
        if isinstance(best_drift_zone, int) and not isinstance(best_drift_zone, bool):
            p.best_drift_zone = max(p.best_drift_zone, min(9_999_999, max(0, best_drift_zone)))
        if best_jump_m is not None:
            jmp = _fnum(best_jump_m, 0.0, 0.0, 1200.0)
            if jmp > p.best_jump_m:
                p.best_jump_m = jmp
        if isinstance(boards_smashed, int) and not isinstance(boards_smashed, bool):
            p.boards_smashed = max(p.boards_smashed, min(50, max(0, boards_smashed)))
        if isinstance(driver_level, int) and not isinstance(driver_level, bool):
            p.driver_level = max(p.driver_level, min(999, max(0, driver_level)))
        if isinstance(credits, int) and not isinstance(credits, bool):
            p.credits = min(99_999_999, max(0, credits))
        if isinstance(pi_rating, int) and not isinstance(pi_rating, bool):
            p.pi_rating = min(2500, max(400, pi_rating))
        return room

    def leave_room(self, pid: str) -> tuple[GameRoom | None, PlayerSession | None, str | None]:
        code = self.player_to_room.pop(pid, None)
        room = self.rooms.get(code) if code else None
        if not room:
            return None, None, None
        removed, new_host = room.remove_player(pid)
        if not room.players:
            self.rooms.pop(code, None)
        return room, removed, new_host

    def get_player(self, pid: str) -> tuple[GameRoom | None, PlayerSession | None]:
        code = self.player_to_room.get(pid)
        room = self.rooms.get(code) if code else None
        return (room, room.players.get(pid)) if room else (None, None)

    def apply_state(self, pid: str, seq: int, raw: dict[str, Any], now: float | None = None) -> tuple[bool, str | None]:
        _, p = self.get_player(pid)
        if not p or (seq > 0 and seq <= p.last_seq):
            return False, None
        c = validate_vehicle_state(raw)
        t = now if now is not None else time.monotonic()
        dt = max(self.anti_cheat.min_dt_s, t - p.last_packet_at)

        nx, ny, nz = c["pos"]
        vx, vy, vz = c["vel"]
        dx, dy, dz = nx - p.pos[0], ny - p.pos[1], nz - p.pos[2]
        dist = math.sqrt(dx * dx + dy * dy + dz * dz)
        max_dist = self.anti_cheat.max_speed_mps * dt + self.anti_cheat.teleport_slack_m
        speed = math.sqrt(vx * vx + vy * vy + vz * vz)

        reason: str | None = None
        if dist > max_dist and dist > 1e-6:
            s = max_dist / dist
            nx, ny, nz = p.pos[0] + dx * s, p.pos[1] + dy * s, p.pos[2] + dz * s
            p.violations += 1
            reason = "Teleport/speed clamp applied"
        if speed > self.anti_cheat.max_speed_mps:
            r = self.anti_cheat.max_speed_mps / speed
            vx, vy, vz, speed = vx * r, vy * r, vz * r, self.anti_cheat.max_speed_mps
            p.violations += 1
            reason = reason or "Velocity clamped"

        if reason and p.violations >= self.anti_cheat.max_violations_before_reset:
            p.reset_spawn()
            p.violations = 0
            p.last_packet_at, p.last_seq = t, seq
            return True, "Repeated violations — reset to grid"
        if not reason and p.violations > 0:
            p.violations -= 1

        p.pos, p.vel = [nx, ny, nz], [vx, vy, vz]
        p.quat = c["q"]
        p.yaw, p.pitch, p.roll, p.steer = c["yaw"], c["pitch"], c["roll"], c["steer"]
        p.wheel_spin = c["wheel_spin"]
        p.brake_lights = c["brake_lights"]
        p.throttle, p.brake, p.handbrake, p.nitro = c["throttle"], c["brake"], c["handbrake"], c["nitro"]
        p.drifting = c["drifting"]
        p.rpm, p.gear, p.drift_angle, p.speed_mps = c["rpm"], c["gear"], c["drift_angle"], speed
        p.lap = c["lap"]
        p.checkpoint_index = c["cp"]
        p.race_progress = c["progress"]
        p.arena_score = max(p.arena_score, c["arena_score"])
        p.has_crown = c["has_crown"]
        p.drift_score = max(p.drift_score, c["drift_score"])
        if c["best_lap_sec"] > 1.0 and (p.best_lap_sec <= 0.0 or c["best_lap_sec"] < p.best_lap_sec):
            p.best_lap_sec = c["best_lap_sec"]
        if c["finish_time_sec"] > 0.0:
            p.finish_time_sec = c["finish_time_sec"]
        if c["ping_ms"] > 0:
            p.ping_ms = c["ping_ms"]
        if c["t"] > 0:
            p.last_telemetry_ts = c["t"]
        p.last_packet_at = t
        if seq > 0:
            p.last_seq = seq
        return True, reason


# ------------------------------------------------------------------------------
# RFC 6455 WEBSOCKET & HTTP/1.1 STATIC SERVER (`GAME/`)
# ------------------------------------------------------------------------------

def compute_ws_accept(key: str) -> str:
    return base64.b64encode(hashlib.sha1((key.strip() + WS_MAGIC_GUID).encode("ascii")).digest()).decode("ascii")


def build_ws_frame(payload: bytes, opcode: int = WS_OP_TEXT) -> bytes:
    head = bytearray([0x80 | (opcode & 0x0F)])
    n = len(payload)
    if n < 126:
        head.append(n)
    elif n < 65_536:
        head.append(126)
        head.extend(struct.pack("!H", n))
    else:
        head.append(127)
        head.extend(struct.pack("!Q", n))
    return bytes(head) + payload


async def read_ws_frame(reader: asyncio.StreamReader) -> tuple[bool, int, bytes]:
    b1, b2 = await reader.readexactly(2)
    fin, op, masked, n = bool(b1 & 0x80), b1 & 0x0F, bool(b2 & 0x80), b2 & 0x7F
    if n == 126:
        n = struct.unpack("!H", await reader.readexactly(2))[0]
    elif n == 127:
        n = struct.unpack("!Q", await reader.readexactly(8))[0]
    if n > MAX_WS_FRAME_BYTES:
        raise ProtocolError("WebSocket frame too large")
    mask = await reader.readexactly(4) if masked else b""
    raw = await reader.readexactly(n) if n else b""
    return fin, op, bytes(b ^ mask[i & 3] for i, b in enumerate(raw)) if masked and raw else raw


def _ip_priority(ip_str: str) -> tuple[int, str]:
    try:
        addr = ipaddress.IPv4Address(ip_str)
    except ValueError:
        return (9, ip_str)
    if addr.is_loopback or addr.is_unspecified:
        return (8, ip_str)
    if addr.is_link_local:
        if ip_str.startswith("169.254.169."):
            return (7, ip_str)
        return (4, ip_str)
    if addr.is_private:
        if ip_str.startswith("192.168."):
            return (0, ip_str)
        if ip_str.startswith("10."):
            return (1, ip_str)
        return (2, ip_str)
    return (3, ip_str)


def detect_lan_ips() -> list[str]:
    """Discover offline LAN IPv4 addresses without requiring internet connectivity."""
    found: set[str] = set()
    # 1. UDP routing-table probes (sends zero packets; checks OS routing for common LAN subnets)
    for target in ("192.168.1.255", "192.168.0.255", "192.168.43.1", "172.16.0.1", "10.255.255.255", "224.0.0.251"):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((target, 9))
            ip = str(s.getsockname()[0])
            if ip and not ip.startswith("127.") and ip != "0.0.0.0":
                found.add(ip)
        except OSError:
            pass
        finally:
            s.close()

    # 2. Local hostname resolution (offline /etc/hosts & OS interface resolver)
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = str(info[4][0])
            if ip and not ip.startswith("127.") and ip != "0.0.0.0":
                found.add(ip)
    except OSError:
        pass

    # 3. OS interface command fallback (fast, zero-internet, skipped silently if unavailable)
    if not any(_ip_priority(ip)[0] <= 2 for ip in found):
        for cmd in (["hostname", "-I"], ["ifconfig"]):
            try:
                out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=0.35, text=True)
                for m in re.findall(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", out):
                    try:
                        addr = ipaddress.IPv4Address(m)
                    except ValueError:
                        continue
                    if not addr.is_loopback and not addr.is_unspecified and not addr.is_multicast and not m.endswith(".255"):
                        found.add(m)
                if found:
                    break
            except (OSError, subprocess.SubprocessError):
                continue

    ordered = sorted(found, key=_ip_priority)
    return ordered if ordered else ["127.0.0.1"]


def detect_lan_ip() -> str:
    return detect_lan_ips()[0]


class WSConnection:
    def __init__(self, pid: str, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.player_id = pid
        self.reader = reader
        self.writer = writer
        self.closed = False
        self._lock = asyncio.Lock()
        self.seq = 0

    async def send_frame(self, payload: bytes, op: int = WS_OP_TEXT) -> None:
        if self.closed:
            return
        frame = build_ws_frame(payload, op)
        async with self._lock:
            if self.closed:
                return
            try:
                self.writer.write(frame)
                await self.writer.drain()
            except (ConnectionError, OSError):
                self.closed = True

    async def send_packet(self, msg_type: str, data: dict[str, Any]) -> None:
        self.seq += 1
        await self.send_frame(encode_packet(msg_type, data, self.seq).encode("utf-8"), WS_OP_TEXT)

    async def close(self, code: int = 1000) -> None:
        if self.closed:
            return
        self.closed = True
        try:
            self.writer.write(build_ws_frame(struct.pack("!H", code), WS_OP_CLOSE))
            await self.writer.drain()
        except (ConnectionError, OSError):
            pass
        finally:
            try:
                self.writer.close()
                await self.writer.wait_closed()
            except (ConnectionError, OSError):
                pass


class ApexHorizonServer:
    def __init__(self, host: str = "0.0.0.0", port: int = 8080) -> None:
        self.host, self.port = host, port
        self.bound_port = port
        self.lan_ips: list[str] = []
        self.lobby = LobbyManager()
        self.conns: dict[str, WSConnection] = {}
        self._running = False
        self._server: asyncio.AbstractServer | None = None
        self._tick_task: asyncio.Task[None] | None = None

    async def start(self) -> None:
        self._running = True
        srv_kwargs: dict[str, Any] = {}
        if os.name != "nt":
            srv_kwargs["reuse_address"] = True
        self._server = await asyncio.start_server(self._on_client, self.host, self.port, **srv_kwargs)
        if self._server.sockets:
            self.bound_port = int(self._server.sockets[0].getsockname()[1])
        self._tick_task = asyncio.create_task(self._tick_loop())
        self.lan_ips = detect_lan_ips()
        print(f"\nAPEX HORIZON — Offline & LAN Server ({GAME_DIR})", flush=True)
        print(f"  Local : http://127.0.0.1:{self.bound_port}/", flush=True)
        for ip in self.lan_ips:
            if ip != "127.0.0.1":
                print(f"  LAN   : http://{ip}:{self.bound_port}/  |  WS: ws://{ip}:{self.bound_port}/ws", flush=True)
        print("", flush=True)

    async def stop(self) -> None:
        self._running = False
        if self._tick_task:
            self._tick_task.cancel()
        for c in list(self.conns.values()):
            await c.close(1001)
        self.conns.clear()
        if self._server:
            self._server.close()
            await self._server.wait_closed()

    async def _send_http(
        self,
        writer: asyncio.StreamWriter,
        status: int,
        ctype: str,
        body: bytes,
        head_only: bool = False,
        cache_control: str = "no-cache",
        accept_encoding: str = "",
    ) -> None:
        reason = {200: "OK", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed"}.get(status, "OK")
        compressible = ctype.startswith(("text/", "application/javascript", "application/json", "image/svg+xml"))
        use_gzip = bool(compressible and len(body) >= 512 and "gzip" in accept_encoding.lower())
        payload = gzip.compress(body, compresslevel=6) if use_gzip else body
        enc_hdr = "Content-Encoding: gzip\r\nVary: Accept-Encoding\r\n" if use_gzip else ""
        hdr = (
            f"HTTP/1.1 {status} {reason}\r\n"
            f"Content-Type: {ctype}\r\n"
            f"Content-Length: {len(payload)}\r\n"
            f"{enc_hdr}"
            f"Cache-Control: {cache_control}\r\n"
            f"X-Content-Type-Options: nosniff\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("ascii")
        try:
            writer.write(hdr if head_only else hdr + payload)
            await writer.drain()
        except Exception:
            pass
        finally:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass

    async def _on_client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            raw = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10.0)
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ConnectionError):
            writer.close()
            return
        lines = raw[:MAX_HTTP_HEADER_BYTES].decode("iso-8859-1", errors="replace").split("\r\n")
        parts = lines[0].split(" ") if lines else []
        if len(parts) < 3:
            await self._send_http(writer, 400, "text/plain; charset=utf-8", b"Bad Request")
            return
        method, raw_path = parts[0].upper(), parts[1]
        headers = {k.strip().lower(): v.strip() for line in lines[1:] if ":" in line for k, v in [line.split(":", 1)]}
        accept_enc = headers.get("accept-encoding", "")
        path = urlsplit(raw_path).path

        if method == "GET" and path == "/ws" and headers.get("upgrade", "").lower() == "websocket" and "sec-websocket-key" in headers:
            await self._handle_ws(reader, writer, headers["sec-websocket-key"])
            return
        if method not in ("GET", "HEAD"):
            await self._send_http(writer, 405, "text/plain; charset=utf-8", b"Method Not Allowed")
            return

        head_only = method == "HEAD"
        lan_ips = self.lan_ips or detect_lan_ips()
        lan_urls = [f"http://{ip}:{self.bound_port}/" for ip in lan_ips]
        if path == "/health":
            body = encode_packet("health", {
                "status": "ok",
                "offline": True,
                "rooms": len(self.lobby.rooms),
                "players": len(self.conns),
                "lan_urls": lan_urls,
            }).encode("utf-8")
            await self._send_http(writer, 200, "application/json; charset=utf-8", body, head_only, accept_encoding=accept_enc)
            return
        if path == "/api/rooms":
            body = json.dumps({
                "rooms": self.lobby.list_rooms(),
                "online": len(self.conns),
                "lan_urls": lan_urls,
            }, separators=(",", ":")).encode("utf-8")
            await self._send_http(writer, 200, "application/json; charset=utf-8", body, head_only, accept_encoding=accept_enc)
            return

        file_path = resolve_game_file(path)
        if not file_path:
            await self._send_http(writer, 404, "text/plain; charset=utf-8", b"404 Not Found", head_only)
            return
        ext = os.path.splitext(file_path)[1].lower()
        ctype = MIME_TYPES.get(ext) or mimetypes.guess_type(file_path)[0] or "application/octet-stream"
        cache_ctl = "public, max-age=3600" if path.startswith(("/fonts/", "/assets/", "/vendor/")) else "no-cache"
        with open(file_path, "rb") as fh:
            await self._send_http(writer, 200, ctype, fh.read(), head_only, cache_control=cache_ctl, accept_encoding=accept_enc)

    async def _handle_ws(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, ws_key: str) -> None:
        enable_tcp_nodelay(writer)
        writer.write(f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {compute_ws_accept(ws_key)}\r\n\r\n".encode("ascii"))
        await writer.drain()
        pid = f"p_{secrets.token_hex(4)}"
        conn = WSConnection(pid, reader, writer)
        self.conns[pid] = conn
        await conn.send_packet("welcome", {"player_id": pid, "tick_hz": TICK_HZ, "server_ts": int(time.time() * 1000)})

        frag_buf, frag_op = bytearray(), None
        try:
            while self._running and not conn.closed:
                fin, op, payload = await read_ws_frame(reader)
                if op == WS_OP_CLOSE:
                    break
                if op == WS_OP_PING:
                    await conn.send_frame(payload, WS_OP_PONG)
                    continue
                if op == WS_OP_PONG:
                    continue
                if op == WS_OP_CONT and frag_op is not None:
                    frag_buf.extend(payload)
                    if not fin:
                        continue
                    op, payload, frag_op = frag_op, bytes(frag_buf), None
                    frag_buf.clear()
                elif not fin:
                    frag_op, frag_buf = op, bytearray(payload)
                    continue
                if op == WS_OP_TEXT:
                    await self._dispatch(conn, payload.decode("utf-8"))
        except (asyncio.IncompleteReadError, ConnectionError, OSError, ProtocolError, UnicodeDecodeError):
            pass
        finally:
            await self._disconnect(pid)

    async def _dispatch(self, conn: WSConnection, text: str) -> None:
        mtype, seq, data = decode_packet(text)
        if mtype == "ping":
            rtt_raw = data.get("rtt_ms")
            if isinstance(rtt_raw, (int, float)) and not isinstance(rtt_raw, bool) and rtt_raw > 0:
                _, p = self.lobby.get_player(conn.player_id)
                if p:
                    p.ping_ms = max(1, min(999, int(round(rtt_raw))))
            await conn.send_packet("pong", {"client_ts": data.get("client_ts", 0), "server_ts": int(time.time() * 1000)})
        elif mtype == "host_room":
            try:
                bots_arg = data.get("include_bots") if isinstance(data.get("include_bots"), bool) else (
                    data.get("includeBots") if isinstance(data.get("includeBots"), bool) else None
                )
                room, _ = self.lobby.host_room(
                    conn.player_id,
                    str(data.get("callsign", "DRIVER")),
                    str(data.get("vehicle", "apex-v10")),
                    str(data.get("livery", "")) or None,
                    str(data.get("tuning", "balanced")),
                    str(data.get("circuit", "")) or None,
                    str(data.get("mp_mode", "")) or None,
                    pfp_id=str(data.get("pfp_id", "")) or None,
                    driver_level=data.get("driver_level") if isinstance(data.get("driver_level"), int) else None,
                    pi_rating=data.get("pi_rating") if isinstance(data.get("pi_rating"), int) else None,
                    boosters=data.get("boosters") if isinstance(data.get("boosters"), list) else None,
                    customization=data.get("customization") if isinstance(data.get("customization"), dict) else None,
                    include_bots=bots_arg,
                )
                await self._broadcast(room.code, "room_state", room.state_payload())
                await conn.send_packet("rooms_list", {"rooms": self.lobby.list_rooms(), "online": len(self.conns)})
            except ValueError as exc:
                await conn.send_packet("error", {"message": str(exc)})
        elif mtype == "leave_room":
            room, removed, new_host = self.lobby.leave_room(conn.player_id)
            if room and removed and room.players:
                await self._broadcast(room.code, "race_event", {"event": "peer_left", "player_id": conn.player_id})
                await self._broadcast(room.code, "room_state", room.state_payload())
                if new_host:
                    await self._broadcast(room.code, "race_event", {"event": "host_migrated", "host_id": new_host})
        elif mtype == "join_room":
            try:
                room, _ = self.lobby.join_room(
                    conn.player_id,
                    str(data.get("room", "HORIZON-1")),
                    str(data.get("callsign", "DRIVER")),
                    str(data.get("vehicle", "apex-v10")),
                    str(data.get("livery", "")) or None,
                    str(data.get("tuning", "balanced")),
                    pfp_id=str(data.get("pfp_id", "")) or None,
                    driver_level=data.get("driver_level") if isinstance(data.get("driver_level"), int) else None,
                    pi_rating=data.get("pi_rating") if isinstance(data.get("pi_rating"), int) else None,
                    boosters=data.get("boosters") if isinstance(data.get("boosters"), list) else None,
                    customization=data.get("customization") if isinstance(data.get("customization"), dict) else None,
                )
                await self._broadcast(room.code, "room_state", room.state_payload())
            except ValueError as exc:
                await conn.send_packet("error", {"message": str(exc)})
        elif mtype in ("update_profile", "set_boosters"):
            room = self.lobby.update_player_profile(
                conn.player_id,
                callsign=data.get("callsign") if isinstance(data.get("callsign"), str) else None,
                vehicle=data.get("vehicle") if isinstance(data.get("vehicle"), str) else None,
                livery=data.get("livery") if isinstance(data.get("livery"), str) else None,
                tuning=data.get("tuning") if isinstance(data.get("tuning"), str) else None,
                pfp_id=data.get("pfp_id") if isinstance(data.get("pfp_id"), str) else None,
                driver_level=data.get("driver_level") if isinstance(data.get("driver_level"), int) else None,
                pi_rating=data.get("pi_rating") if isinstance(data.get("pi_rating"), int) else None,
                boosters=data.get("boosters") if isinstance(data.get("boosters"), list) else None,
                customization=data.get("customization") if isinstance(data.get("customization"), dict) else None,
            )
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype == "set_ready":
            ready_arg = data.get("ready") if isinstance(data.get("ready"), bool) else None
            room = self.lobby.set_player_ready(conn.player_id, ready_arg)
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype == "vote_track":
            room = self.lobby.vote_track(conn.player_id, str(data.get("circuit", "")))
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype == "lobby_chat":
            room, entry = self.lobby.add_lobby_chat(conn.player_id, str(data.get("text", "")))
            if room and entry:
                await self._broadcast(room.code, "race_event", {"event": "lobby_chat", **entry})
        elif mtype == "set_env":
            room = self.lobby.set_room_env(
                conn.player_id,
                str(data.get("tod_preset", "")) or None,
                str(data.get("weather", "")) or None,
                str(data.get("circuit", "")) or None,
            )
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype in ("set_bots", "set_include_bots", "SET_INCLUDE_BOTS"):
            raw_bots = data.get("include_bots", data.get("includeBots"))
            if isinstance(raw_bots, bool):
                room = self.lobby.set_include_bots(conn.player_id, raw_bots)
                if room:
                    await self._broadcast(room.code, "room_state", room.state_payload())
                    await self._broadcast(room.code, "race_event", {
                        "event": "bots_toggled",
                        "include_bots": room.include_bots,
                        "includeBots": room.include_bots,
                    })
                else:
                    await conn.send_packet("error", {"message": "Only the room host can toggle AI bot cars"})
        elif mtype == "set_mode":
            bots_arg = data.get("include_bots") if isinstance(data.get("include_bots"), bool) else (
                data.get("includeBots") if isinstance(data.get("includeBots"), bool) else None
            )
            room = self.lobby.set_room_mode(
                conn.player_id,
                str(data.get("mp_mode", "")) or None,
                data.get("custom_laps") if isinstance(data.get("custom_laps"), int) else None,
                data.get("elim_interval_s") if isinstance(data.get("elim_interval_s"), int) else None,
                include_bots=bots_arg,
            )
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype in ("start_race", "START_RACE"):
            req_mode = str(data.get("mp_mode", "")) or "custom_race"
            req_laps = data.get("custom_laps") if isinstance(data.get("custom_laps"), int) else None
            req_elim_s = data.get("elim_interval_s") if isinstance(data.get("elim_interval_s"), int) else None
            bots_arg = data.get("include_bots") if isinstance(data.get("include_bots"), bool) else (
                data.get("includeBots") if isinstance(data.get("includeBots"), bool) else None
            )
            room = self.lobby.begin_map_load(
                conn.player_id,
                mp_mode=req_mode,
                custom_laps=req_laps,
                elim_interval_s=req_elim_s,
                include_bots=bots_arg,
            )
            if room:
                # Lock room and broadcast LOAD_MAP / map_loading barrier so every client initializes circuit & grid before countdown
                await self._broadcast(room.code, "room_state", room.state_payload())
                await self._broadcast(room.code, "race_event", {
                    "event": "map_loading",
                    "type": "LOAD_MAP",
                    **room.loading_payload(),
                })
            else:
                _, p_sender = self.lobby.get_player(conn.player_id)
                if p_sender and not p_sender.is_host:
                    await conn.send_packet("error", {"message": "Only the room host can start the race"})
        elif mtype in ("map_loaded", "MAP_LOADED"):
            req_token = data.get("load_token") if isinstance(data.get("load_token"), int) else None
            req_circuit = str(data.get("circuit", data.get("mapId", ""))) or None
            room, launched = self.lobby.mark_player_map_loaded(
                conn.player_id,
                load_token=req_token,
                circuit=req_circuit,
            )
            if room:
                if launched:
                    await self._broadcast_race_launch(room)
                elif room.phase == "loading":
                    await self._broadcast(room.code, "room_state", room.state_payload())
                    await self._broadcast(room.code, "race_event", {
                        "event": "map_load_progress",
                        "type": "LOAD_MAP_PROGRESS",
                        **room.loading_payload(),
                    })
        elif mtype == "submit_result":
            room = self.lobby.record_telemetry_best(
                conn.player_id,
                data.get("best_trap_kmh"),
                data.get("best_lap_sec"),
                data.get("skill_score"),
                data.get("best_drift_zone"),
                data.get("best_jump_m"),
                data.get("boards_smashed"),
                data.get("best_speed_zone_kmh"),
                data.get("driver_level"),
                data.get("credits"),
                data.get("pi_rating"),
            )
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype == "chat_emote":
            room, p = self.lobby.get_player(conn.player_id)
            key = str(data.get("key", ""))
            if room and p and key in QUICK_EMOTES:
                await self._broadcast(room.code, "race_event", {
                    "event": "chat_emote",
                    "player_id": p.player_id,
                    "callsign": p.callsign,
                    "text": QUICK_EMOTES[key],
                })
        elif mtype == "arcade_start":
            room, p = self.lobby.get_player(conn.player_id)
            if room and p:
                await self._broadcast(room.code, "race_event", {
                    "event": "arcade_start",
                    "player_id": p.player_id,
                    "callsign": p.callsign,
                    "circuit": room.circuit,
                    "ts": int(time.time() * 1000),
                })
        elif mtype == "arcade_progress":
            room, p = self.lobby.get_player(conn.player_id)
            delta = max(0, min(500, int(data.get("delta", 0) or 0)))
            round_idx = max(0, min(2, int(data.get("round_index", 0) or 0)))
            if room and p and delta > 0:
                await self._broadcast(room.code, "race_event", {
                    "event": "arcade_progress",
                    "player_id": p.player_id,
                    "callsign": p.callsign,
                    "delta": delta,
                    "round_index": round_idx,
                })
        elif mtype == "eliminator_start":
            room, p = self.lobby.get_player(conn.player_id)
            if room and p:
                await self._broadcast(room.code, "race_event", {
                    "event": "eliminator_start",
                    "player_id": p.player_id,
                    "callsign": p.callsign,
                    "circuit": room.circuit,
                    "ts": int(time.time() * 1000),
                })
        elif mtype == "eliminator_win":
            room, p = self.lobby.get_player(conn.player_id)
            if room and p:
                await self._broadcast(room.code, "race_event", {
                    "event": "eliminator_win",
                    "player_id": p.player_id,
                    "callsign": p.callsign,
                    "circuit": room.circuit,
                    "ts": int(time.time() * 1000),
                })
        elif mtype == "list_rooms":
            await conn.send_packet("rooms_list", {"rooms": self.lobby.list_rooms(), "online": len(self.conns)})
        elif mtype == "reset_vehicle":
            room, p = self.lobby.reset_player_vehicle(
                conn.player_id,
                data.get("pos") if isinstance(data.get("pos"), list) else None,
                data.get("yaw") if isinstance(data.get("yaw"), (int, float)) else None,
            )
            if room and p:
                await self._broadcast(room.code, "race_event", {
                    "event": "player_reset",
                    "player_id": p.player_id,
                    "pos": p.pos,
                    "yaw": p.yaw,
                    "ghost_until_ms": p.ghost_until_ms,
                })
        elif mtype == "vehicle_state":
            ok, note = self.lobby.apply_state(conn.player_id, seq, data)
            if ok and note:
                _, p = self.lobby.get_player(conn.player_id)
                if p:
                    await conn.send_packet("race_event", {"event": "position_correction", "reason": note, "pos": p.pos, "yaw": p.yaw})

    async def _broadcast_race_launch(self, room: GameRoom) -> None:
        await self._broadcast(room.code, "room_state", room.state_payload())
        if room.mp_mode == "free_roam":
            await self._broadcast(room.code, "race_event", {
                "event": "mp_mode_start",
                "mp_mode": "free_roam",
                "circuit": room.circuit,
                "mapId": room.circuit,
                "includeBots": room.include_bots,
                "include_bots": room.include_bots,
            })
        else:
            await self._broadcast(room.code, "race_event", {
                "event": "race_countdown",
                "type": "START_COUNTDOWN",
                "start_ts": room.race_start_ts,
                "startAtServerTime": room.race_start_ts,
                "circuit": room.circuit,
                "mapId": room.circuit,
                "includeBots": room.include_bots,
                "include_bots": room.include_bots,
                "mp_mode": room.mp_mode,
                "laps": room.custom_laps,
                "elim_interval_ms": room.elim_interval_ms,
                "next_elim_ts": room.next_elim_ts,
            })

    async def _disconnect(self, pid: str) -> None:
        conn = self.conns.pop(pid, None)
        if conn:
            await conn.close()
        room, removed, new_host = self.lobby.leave_room(pid)
        if room and removed and room.players:
            await self._broadcast(room.code, "race_event", {"event": "peer_left", "player_id": pid})
            if new_host:
                await self._broadcast(room.code, "race_event", {"event": "host_migrated", "host_id": new_host})
            if room.phase == "loading":
                if self.lobby.check_map_load_ready(room, int(time.time() * 1000)):
                    await self._broadcast_race_launch(room)
                    return
                await self._broadcast(room.code, "room_state", room.state_payload())
                await self._broadcast(room.code, "race_event", {
                    "event": "map_load_progress",
                    **room.loading_payload(),
                })
                return
            await self._broadcast(room.code, "room_state", room.state_payload())

    async def _broadcast(self, room_code: str, mtype: str, payload: dict[str, Any]) -> None:
        room = self.lobby.rooms.get(room_code)
        if not room:
            return
        tasks = [self.conns[p].send_packet(mtype, payload) for p in list(room.players) if p in self.conns and not self.conns[p].closed]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _tick_loop(self) -> None:
        last = time.monotonic()
        while self._running:
            t0 = time.monotonic()
            dt = min(0.25, t0 - last)
            last = t0
            now_ms = int(time.time() * 1000)
            for room in list(self.lobby.rooms.values()):
                room.tod = (room.tod + dt / 60.0) % 24.0
                if room.phase in ("free_roam", "lobby", "finished") and room.lobby_countdown_ts > 0 and now_ms >= room.lobby_countdown_ts:
                    host_id = next((p.player_id for p in room.players.values() if p.is_host), None) or next(iter(room.players), None)
                    if host_id:
                        req_mode = room.mp_mode if room.mp_mode != "free_roam" else "custom_race"
                        self.lobby.begin_map_load(host_id, now_ms=now_ms, mp_mode=req_mode)
                        await self._broadcast(room.code, "room_state", room.state_payload())
                        await self._broadcast(room.code, "race_event", {
                            "event": "map_loading",
                            **room.loading_payload(),
                        })
                    else:
                        room.lobby_countdown_ts = 0
                if room.phase == "loading" and self.lobby.check_map_load_ready(room, now_ms):
                    await self._broadcast_race_launch(room)
                if room.phase == "countdown" and now_ms >= room.race_start_ts:
                    room.phase = "racing"
                elim_events = self.lobby.step_elimination(room, now_ms)
                for ev in elim_events:
                    await self._broadcast(room.code, "race_event", ev)
                if elim_events:
                    await self._broadcast(room.code, "room_state", room.state_payload())
                if room.players:
                    await self._broadcast(room.code, "world_snapshot", room.snapshot_payload(now_ms))
            await asyncio.sleep(max(0.002, TICK_INTERVAL - (time.monotonic() - t0)))


# ------------------------------------------------------------------------------
# BUILT-IN SELF-TESTS & CLI
# ------------------------------------------------------------------------------

class _SelfTests(unittest.TestCase):
    def test_ws_handshake_and_frames(self) -> None:
        self.assertEqual(compute_ws_accept("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
        async def check() -> None:
            raw = b"APEX-HORIZON" * 16
            mask = b"\x37\xfa\x21\x3d"
            frame = bytes([0x81, 0xFE]) + struct.pack("!H", len(raw)) + mask + bytes(b ^ mask[i & 3] for i, b in enumerate(raw))
            r = asyncio.StreamReader()
            r.feed_data(frame)
            r.feed_eof()
            fin, op, out = await read_ws_frame(r)
            self.assertTrue(fin and op == WS_OP_TEXT and out == raw)
        asyncio.run(check())

    def test_game_folder_assets_and_security(self) -> None:
        required_urls = (
            "/",
            "/favicon.svg",
            "/favicon.ico",
            "/apple-touch-icon.png",
            "/apple-touch-icon-precomposed.png",
            "/css/hud.css",
            "/css/shop.css",
            "/css/apex-theme.css",
            "/fonts/Rajdhani-Medium.ttf",
            "/fonts/Rajdhani-SemiBold.ttf",
            "/fonts/Rajdhani-Bold.ttf",
            "/fonts/Exo2-Variable.ttf",
            "/vendor/three-bundle.js",
            "/js/textures.js",
            "/js/track.js",
            "/js/physics.js",
            "/js/traffic.js",
            "/js/garage.js",
            "/js/graphicsPresets.js",
            "/js/profilePfp.js",
            "/js/carCatalog.js",
            "/js/engine.js",
            "/js/audio.js",
            "/js/net.js",
            "/js/input.js",
            "/js/main.js",
            "/assets/models/dodge_dart_gt.glb",
            "/assets/models/audi_r8_v10.glb",
            "/assets/models/corvette_c7_z06.glb",
            "/assets/models/nissan_gtr_r35.glb",
            "/assets/models/porsche_911_gt3_rs.glb",
            "/assets/models/mclaren_p1.glb",
            "/assets/models/ferrari_laferrari.glb",
            "/assets/models/lamborghini_veneno.glb",
            "/assets/models/fenyr_supersport.glb",
            "/assets/models/bugatti_bolide.glb",
            "/models/cars.json",
            "/models/world.json",
            "/models/tuning.json",
        )
        for url in required_urls:
            resolved = resolve_game_file(url)
            self.assertIsNotNone(resolved, f"Missing asset for {url}")
            self.assertTrue(os.path.isfile(str(resolved)))
            self.assertGreater(os.path.getsize(str(resolved)), 0, f"Empty asset for {url}")

        # Verify zero external http/https/CDN references in any shipped client runtime file
        allowed_ns = ("http://www.w3.org/2000/svg", "http://www.w3.org/1999/xhtml")
        for root_dir, _, files in os.walk(CLIENT_DIR):
            for fname in files:
                if fname.endswith(".test.mjs"):
                    continue
                if not fname.endswith((".html", ".css", ".js", ".mjs", ".svg")):
                    continue
                fpath = os.path.join(root_dir, fname)
                with open(fpath, "r", encoding="utf-8", errors="ignore") as fh:
                    text = fh.read()
                for m in re.findall(r"https?://[^\s'\"`<>)]+", text):
                    self.assertIn(m, allowed_ns, f"External URL {m} found in {fpath}")
                self.assertNotIn("fonts.googleapis.com", text, f"External Google Fonts link in {fpath}")
                self.assertNotIn("fonts.gstatic.com", text, f"External Google Fonts static link in {fpath}")

        # Verify every <link>/<script> asset inside index.html and every url(...) in CSS exists locally
        with open(os.path.join(CLIENT_DIR, "index.html"), "r", encoding="utf-8") as fh:
            index_html = fh.read()
        for ref in re.findall(r"""(?:src|href)=["'](/[^"']+)["']""", index_html):
            self.assertIsNotNone(resolve_game_file(ref), f"index.html asset missing: {ref}")
        for css_name in ("css/hud.css", "css/shop.css", "css/apex-theme.css"):
            with open(os.path.join(CLIENT_DIR, css_name), "r", encoding="utf-8") as fh:
                css_text = fh.read()
            for u in re.findall(r"""url\(["']?([^)"']+)["']?\)""", css_text):
                if not u.startswith("data:"):
                    self.assertIsNotNone(resolve_game_file(u), f"{css_name} url missing: {u}")

        # Verify local JSON models load cleanly offline
        with open(os.path.join(MODELS_DIR, "cars.json"), "r", encoding="utf-8") as fh:
            cars_data = json.load(fh)
        cars = cars_data.get("vehicles", {})
        self.assertIn("raiden-rally", cars)
        self.assertIn("titan-v12", cars)
        self.assertGreaterEqual(len(cars), 6)
        with open(os.path.join(MODELS_DIR, "world.json"), "r", encoding="utf-8") as fh:
            world_data = json.load(fh)
        circuits = world_data.get("circuits", {})
        for ckey in VALID_CIRCUITS:
            self.assertIn("barnFind", circuits.get(ckey, {}))
        with open(os.path.join(MODELS_DIR, "tuning.json"), "r", encoding="utf-8") as fh:
            tuning_data = json.load(fh)
        self.assertIn("presets", tuning_data)
        self.assertIsNone(resolve_game_file("/../main.py"))
        self.assertIsNone(resolve_game_file("/models/../../etc/passwd"))

    def test_offline_lan_ip_and_http_asset_responses(self) -> None:
        ips = detect_lan_ips()
        self.assertGreaterEqual(len(ips), 1)
        for ip in ips:
            ipaddress.IPv4Address(ip)

        async def check_http() -> None:
            srv = ApexHorizonServer("127.0.0.1", 0)
            await srv.start()
            try:
                port = srv.bound_port
                self.assertGreater(port, 0)
                checks = [
                    ("/", "text/html"),
                    ("/favicon.svg", "image/svg+xml"),
                    ("/favicon.ico", "image/x-icon"),
                    ("/apple-touch-icon.png", "image/png"),
                    ("/css/hud.css", "text/css"),
                    ("/css/apex-theme.css", "text/css"),
                    ("/js/profilePfp.js", "application/javascript"),
                    ("/js/carCatalog.js", "application/javascript"),
                    ("/vendor/three-bundle.js", "application/javascript"),
                    ("/fonts/Rajdhani-Bold.ttf", "font/ttf"),
                    ("/models/world.json", "application/json"),
                    ("/api/rooms", "application/json"),
                ]
                for path, expected_ctype in checks:
                    r, w = await asyncio.open_connection("127.0.0.1", port)
                    w.write(f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n".encode("ascii"))
                    await w.drain()
                    raw = await r.read()
                    w.close()
                    head, _, body = raw.partition(b"\r\n\r\n")
                    head_txt = head.decode("iso-8859-1")
                    self.assertIn("200 OK", head_txt, f"Expected 200 OK for {path}, got {head_txt}")
                    self.assertIn(expected_ctype, head_txt, f"Unexpected Content-Type for {path}")
                    self.assertGreater(len(body), 0, f"Empty HTTP body for {path}")
                # Verify gzip compression for text/JS assets when client accepts gzip
                r, w = await asyncio.open_connection("127.0.0.1", port)
                w.write(f"GET /vendor/three-bundle.js HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept-Encoding: gzip\r\n\r\n".encode("ascii"))
                await w.drain()
                raw_gz = await r.read()
                w.close()
                gz_head, _, gz_body = raw_gz.partition(b"\r\n\r\n")
                self.assertIn("Content-Encoding: gzip", gz_head.decode("iso-8859-1"))
                self.assertIn(b"GLTFLoader", gzip.decompress(gz_body))
            finally:
                await srv.stop()

        asyncio.run(check_http())

    def test_lobby_circuits_race_and_anticheat(self) -> None:
        lm = LobbyManager(AntiCheatConfig(max_speed_mps=100.0, teleport_slack_m=10.0))
        room, p1 = lm.join_room("p1", "coastal-1", "Host", "touge-rx", "#06b6d4", "drift")
        _, p2 = lm.join_room("p2", "coastal-1", "Guest")
        self.assertTrue(p1.is_host and room.code == "COASTAL-1" and p1.vehicle == "touge-rx" and p1.tuning == "drift")
        lm.set_room_env("p1", "night", "rain", "canyon")
        self.assertEqual((room.tod_preset, room.weather, room.circuit), ("night", "rain", "canyon"))
        lm.trigger_race_start("p1", now_ms=10_000)
        self.assertEqual(room.phase, "countdown")
        self.assertEqual(room.race_start_ts, 13_200)
        lm.record_telemetry_best(
            "p1",
            best_trap_kmh=284.5,
            best_lap_sec=41.23,
            skill_score=8400,
            best_drift_zone=3650,
            best_jump_m=92.4,
            boards_smashed=3,
            best_speed_zone_kmh=214.8,
            driver_level=5,
            credits=18500,
            pi_rating=968,
        )
        self.assertEqual(
            (p1.best_speed_trap_kmh, p1.best_speed_zone_kmh, p1.best_lap_sec, p1.skill_score, p1.best_drift_zone, p1.best_jump_m, p1.boards_smashed, p1.driver_level, p1.credits, p1.pi_rating),
            (284.5, 214.8, 41.23, 8400, 3650, 92.4, 3, 5, 18500, 968),
        )
        self.assertIn("drift", QUICK_EMOTES)
        t0 = p1.last_packet_at
        ok, note = lm.apply_state("p1", 1, {"pos": [p1.pos[0], 0, p1.pos[2] + 400], "vel": [0, 0, 50]}, now=t0 + 0.1)
        self.assertTrue(ok and note is not None and p1.pos[2] < 40.0)
        # Session 12 & 13 packet encode/decode checks for Horizon Arcade Live & The Eliminator
        pkt = encode_packet("arcade_progress", {"delta": 140, "round_index": 1}, seq=7)
        mtype, seq_n, payload = decode_packet(pkt)
        self.assertEqual((mtype, seq_n, payload["delta"], payload["round_index"]), ("arcade_progress", 7, 140, 1))
        epkt = encode_packet("eliminator_start", {"circuit": "coastal"}, seq=8)
        emtype, eseq, epayload = decode_packet(epkt)
        self.assertEqual((emtype, eseq, epayload["circuit"]), ("eliminator_start", 8, "coastal"))
        _, _, new_host = lm.leave_room("p1")
        self.assertEqual(new_host, "p2")

    def test_multiplayer_three_modes_freeroam_custom_laps_and_elimination(self) -> None:
        lm = LobbyManager()
        room, p1 = lm.join_room("p1", "ASPHALT-1", "Host")
        _, p2 = lm.join_room("p2", "ASPHALT-1", "Racer2")
        _, p3 = lm.join_room("p3", "ASPHALT-1", "Racer3")

        # 1. Actual Free Roam
        lm.trigger_race_start("p1", now_ms=1_000, mp_mode="free_roam")
        self.assertEqual(room.mp_mode, "free_roam")
        self.assertEqual(room.phase, "free_roam")
        self.assertEqual(room.race_start_ts, 0)

        # 2. Race with Custom Laps (clamped 1..10)
        lm.trigger_race_start("p1", now_ms=5_000, mp_mode="custom_race", custom_laps=7)
        self.assertEqual(room.mp_mode, "custom_race")
        self.assertEqual(room.custom_laps, 7)
        self.assertEqual(room.phase, "countdown")
        lm.set_room_mode("p1", "custom_race", custom_laps=99)
        self.assertEqual(room.custom_laps, MAX_CUSTOM_LAPS)

        # 3. Asphalt-style Elimination Race
        lm.trigger_race_start("p1", now_ms=10_000, mp_mode="elimination", elim_interval_s=20)
        self.assertEqual(room.mp_mode, "elimination")
        self.assertEqual(room.elim_interval_ms, 20_000)
        self.assertEqual(room.next_elim_ts, 33_200)
        room.phase = "racing"
        p1.race_progress = 1.45
        p2.race_progress = 0.85
        p3.race_progress = 1.15
        ev1 = lm.step_elimination(room, 33_200)
        self.assertEqual(len(ev1), 1)
        self.assertEqual(ev1[0]["event"], "elimination_knockout")
        self.assertEqual(ev1[0]["eliminated_id"], "p2")
        self.assertTrue(p2.eliminated and p2.eliminated_place == 3)
        self.assertEqual(room.next_elim_ts, 53_200)
        # Second knockout crowns p1 as winner
        p1.race_progress = 2.60
        p3.race_progress = 2.10
        ev2 = lm.step_elimination(room, 53_200)
        self.assertEqual(len(ev2), 2)
        self.assertEqual(ev2[0]["eliminated_id"], "p3")
        self.assertEqual(ev2[1]["event"], "elimination_winner")
        self.assertEqual(ev2[1]["winner_id"], "p1")
        self.assertEqual(room.phase, "finished")

    def test_serve_runs_in_worker_thread_without_signal_error(self) -> None:
        errors: list[BaseException] = []
        ready = threading.Event()
        stop_ref: list[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = []

        def worker() -> None:
            async def run_once() -> None:
                stop = asyncio.Event()
                stop_ref.append((asyncio.get_running_loop(), stop))
                ready.set()
                await _serve("127.0.0.1", 0, stop_event=stop)
            try:
                asyncio.run(run_once())
            except BaseException as exc:
                errors.append(exc)
                ready.set()

        t = threading.Thread(target=worker, daemon=True)
        t.start()
        self.assertTrue(ready.wait(timeout=3.0))
        time.sleep(0.08)
        if stop_ref:
            loop, stop = stop_ref[0]
            loop.call_soon_threadsafe(stop.set)
        t.join(timeout=3.0)
        self.assertFalse(t.is_alive())
        self.assertEqual(errors, [])

    def test_spawn_grid_overlap_ghost_and_proving_grounds(self) -> None:
        lm = LobbyManager()
        room, p1 = lm.join_room("p1", "ARENA-1", "Alpha")
        lm.set_room_env("p1", "dusk", "clear", "proving-grounds")
        lm.trigger_race_start("p1", now_ms=20_000, mp_mode="arena")
        self.assertEqual((room.circuit, room.mp_mode, room.phase), ("proving-grounds", "arena", "countdown"))
        self.assertEqual(p1.ghost_until_ms, 20_000 + SPAWN_GHOST_MS)
        # Move p1 directly onto pad 1 so p2 must automatically shift to pad 2 (>= 6m separation)
        pads = get_spawn_pads("proving-grounds", "arena")
        p1.pos = [pads[1][0], pads[1][1], pads[1][2]]
        _, p2 = lm.join_room("p2", "ARENA-1", "Bravo")
        self.assertNotEqual(p2.spawn_index, 1)
        self.assertGreaterEqual(math.hypot(p2.pos[0] - p1.pos[0], p2.pos[2] - p1.pos[2]), SPAWN_MIN_RADIUS_M)
        # Disconnecting p1 frees slot 0 for p3
        lm.leave_room("p1")
        _, p3 = lm.join_room("p3", "ARENA-1", "Charlie")
        self.assertEqual(p3.slot, 0)
        # Reset vehicle grants 3s ghost protection without anti-cheat violation
        _, p3_after = lm.reset_player_vehicle("p3", [42.0, 4.2, -12.0], 1.2, now_ms=30_000)
        self.assertIsNotNone(p3_after)
        self.assertEqual(p3_after.ghost_until_ms, 30_000 + SPAWN_GHOST_MS)
        self.assertEqual(p3_after.violations, 0)
        rooms = lm.list_rooms()
        self.assertEqual(len(rooms), 1)
        self.assertEqual(rooms[0]["room"], "ARENA-1")
        self.assertEqual(rooms[0]["players"], 2)

    def test_host_room_4_letter_code_status_and_side_by_side_grid(self) -> None:
        lm = LobbyManager()
        room, host = lm.host_room("p1", "KAI_APEX", "apex-v10", "#e11d48", "balanced", "coastal", "custom_race")
        self.assertRegex(room.code, r"^[A-Z]{4}$")
        self.assertTrue(host.is_host)
        self.assertEqual(host.driver_level, 0)
        _, guest = lm.join_room("p2", room.code, "RIVAL_TWO", "porsche-911", "#00f0ff", "track")
        state = room.state_payload()
        self.assertEqual(len(state["players"]), 2)
        self.assertEqual(state["players"][0]["callsign"], "KAI_APEX")
        self.assertEqual(state["players"][0]["status"], "HOST")
        self.assertEqual(state["players"][1]["callsign"], "RIVAL_TWO")
        self.assertEqual(state["players"][1]["status"], "LOBBY")
        lm.set_player_ready("p2", True, now_ms=40_000)
        self.assertEqual(room.state_payload()["players"][1]["status"], "READY")
        # Road starting grid pads 0 and 1 sit cleanly side-by-side (same z, 6.8m apart)
        pads = get_spawn_pads("coastal", "custom_race")
        self.assertEqual(pads[0][2], pads[1][2])
        self.assertAlmostEqual(abs(pads[1][0] - pads[0][0]), 6.8, places=2)
        # Side-by-side track-space grid sync via reset_player_vehicle preserves exact coordinates
        lm.reset_player_vehicle("p1", [240.0, 0.0, 12.0], 0.0, now_ms=50_000)
        lm.reset_player_vehicle("p2", [246.8, 0.0, 12.0], 0.0, now_ms=50_000)
        self.assertEqual(host.pos, [240.0, 0.0, 12.0])
        self.assertEqual(guest.pos, [246.8, 0.0, 12.0])
        ok, note = lm.apply_state("p2", 1, {"pos": [246.8, 0.0, 13.0], "vel": [0, 0, 25]}, now=guest.last_packet_at + 0.05)
        self.assertTrue(ok and note is None)

    def test_session17_ws_tcp_nodelay_30hz_static_separation_and_8_player_lobby(self) -> None:
        self.assertEqual(TICK_HZ, 30.0)
        self.assertEqual(MAX_ROOM_PLAYERS, 8)
        lm = LobbyManager()
        room, p1 = lm.host_room(
            "p1", "HOST_ALPHA", "dodge-dart-gt", "#e11d48", "balanced", "coastal", "custom_race",
            pfp_id="cobalt-pro", driver_level=0, pi_rating=980, boosters=["nitro_starter", "tuning_kit"],
        )
        self.assertEqual((room.max_players, p1.driver_level, p1.pfp_id), (8, 0, "cobalt-pro"))
        for i in range(2, 9):
            lm.join_room(f"p{i}", room.code, f"RACER_{i}", pfp_id="apex-cyan", driver_level=0, pi_rating=1050 + i * 20)
        with self.assertRaises(ValueError):
            lm.join_room("p9", room.code, "OVER_CAP")

        # Track voting switches winning circuit; boosters & chat sync via lobby state only
        lm.vote_track("p2", "alpine")
        lm.vote_track("p3", "alpine")
        self.assertEqual(room.circuit, "alpine")
        _, chat_msg = lm.add_lobby_chat("p1", "See you at T1!")
        self.assertIsNotNone(chat_msg)
        self.assertEqual(chat_msg["text"], "See you at T1!")

        # All 8 ready -> starts server lobby countdown; unready cancels
        for i in range(1, 9):
            lm.set_player_ready(f"p{i}", True, now_ms=10_000)
        self.assertEqual(room.lobby_countdown_ts, 15_000)
        lm.set_player_ready("p4", False, now_ms=11_000)
        self.assertEqual(room.lobby_countdown_ts, 0)

        # Compact 30 Hz telemetry snapshot excludes static metadata strings
        lm.apply_state("p1", 1, {
            "p": [12.5, 0.0, 28.0], "v": [18.0, 0.0, 24.0],
            "q": [0.0, 0.1, 0.0, 0.995], "st": 0.22, "dr": 1, "ni": 1, "lap": 2, "cp": 5,
        }, now=p1.last_packet_at + 0.033)
        snap = room.snapshot_payload(20_000)
        self.assertIn("t", snap)
        p1_snap = next(item for item in snap["players"] if item["id"] == "p1")
        for k in ("p", "q", "v", "st", "dr", "ni", "lap", "cp"):
            self.assertIn(k, p1_snap)
        for static_k in ("callsign", "pfp_id", "vehicle", "livery", "boosters", "track_vote", "customization"):
            self.assertNotIn(static_k, p1_snap)

        # Real asyncio WebSocket handshake verifies TCP_NODELAY = 1 on client socket & finally cleanup
        async def check_ws_nodelay() -> None:
            srv = ApexHorizonServer("127.0.0.1", 0)
            await srv.start()
            try:
                r, w = await asyncio.open_connection("127.0.0.1", srv.bound_port)
                key = base64.b64encode(b"session17-nodelay").decode("ascii")
                w.write((
                    f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{srv.bound_port}\r\n"
                    f"Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ).encode("ascii"))
                await w.drain()
                resp = await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), timeout=2.0)
                self.assertIn(b"101 Switching Protocols", resp)
                _, op, raw_welcome = await asyncio.wait_for(read_ws_frame(r), timeout=2.0)
                self.assertEqual(op, WS_OP_TEXT)
                mtype, _, welcome_d = decode_packet(raw_welcome.decode("utf-8"))
                self.assertEqual(mtype, "welcome")
                self.assertEqual(welcome_d["tick_hz"], 30.0)
                pid = welcome_d["player_id"]
                conn = srv.conns[pid]
                sock = conn.writer.get_extra_info("socket")
                self.assertEqual(sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY), 1)
                w.close()
                await asyncio.sleep(0.05)
                self.assertNotIn(pid, srv.conns)
            finally:
                await srv.stop()
        asyncio.run(check_ws_nodelay())

    def test_multiplayer_map_loading_sync_barrier_disconnect_and_timeout(self) -> None:
        lm = LobbyManager()
        room, _ = lm.host_room("p1", "FAST_IPAD", "apex-v10", "#e11d48", "balanced", "coastal", "custom_race")
        lm.join_room("p2", room.code, "SLOW_IPAD", "porsche-911", "#00f0ff", "track")

        # 1. Initiating start enters 'loading' phase instead of immediately starting countdown
        lm.begin_map_load("p1", now_ms=10_000, mp_mode="custom_race", custom_laps=4, timeout_ms=15_000)
        self.assertEqual(room.phase, "loading")
        self.assertEqual(room.race_start_ts, 0)
        self.assertEqual(room.load_deadline_ms, 25_000)
        lp0 = room.loading_payload()
        self.assertEqual((lp0["loaded_count"], lp0["total_players"]), (0, 2))

        # 2. Fast iPad finishes loading first -> still waiting for slow iPad
        _, launched1 = lm.mark_player_map_loaded("p1", now_ms=11_200, load_token=room.load_token, circuit="coastal")
        self.assertFalse(launched1)
        self.assertEqual(room.phase, "loading")
        self.assertEqual(room.loading_payload()["loaded_count"], 1)
        # Duplicate map_loaded from fast iPad is idempotent
        _, launched1b = lm.mark_player_map_loaded("p1", now_ms=11_300, load_token=room.load_token, circuit="coastal")
        self.assertFalse(launched1b)
        self.assertEqual(room.loading_payload()["loaded_count"], 1)
        # Stale token is ignored
        _, launched_stale = lm.mark_player_map_loaded("p2", now_ms=11_400, load_token=999, circuit="coastal")
        self.assertFalse(launched_stale)
        self.assertEqual(room.phase, "loading")

        # 3. Slow iPad finishes loading -> both launch simultaneously into synchronized countdown
        _, launched2 = lm.mark_player_map_loaded("p2", now_ms=15_500, load_token=room.load_token, circuit="coastal")
        self.assertTrue(launched2)
        self.assertEqual(room.phase, "countdown")
        self.assertEqual(room.race_start_ts, 18_700)

        # 4. Disconnect of slow peer while loading immediately unblocks loaded peers
        lm.begin_map_load("p1", now_ms=30_000, mp_mode="sprint", timeout_ms=15_000)
        _, l_p1 = lm.mark_player_map_loaded("p1", now_ms=30_800, load_token=room.load_token, circuit="coastal")
        self.assertFalse(l_p1)
        lm.leave_room("p2")
        self.assertTrue(lm.check_map_load_ready(room, now_ms=31_000))
        self.assertEqual(room.phase, "countdown")
        self.assertEqual(room.race_start_ts, 34_200)

        # 5. Safety timeout auto-launches if a peer stalls past load_deadline_ms (default 15s)
        lm.join_room("p3", room.code, "STALLED_IPAD")
        lm.begin_map_load("p1", now_ms=50_000, mp_mode="free_roam", timeout_ms=10_000)
        lm.mark_player_map_loaded("p1", now_ms=50_500, load_token=room.load_token, circuit="coastal")
        self.assertFalse(lm.check_map_load_ready(room, now_ms=59_999))
        self.assertTrue(lm.check_map_load_ready(room, now_ms=60_000))
        self.assertEqual(room.phase, "free_roam")

    def test_host_only_race_start_bot_toggle_and_15s_barrier_promotion(self) -> None:
        self.assertEqual(MAP_LOAD_TIMEOUT_MS, 15_000)
        lm = LobbyManager()
        room, p1 = lm.host_room("p1", "HOST_ONE", "apex-v10", "#e11d48", "balanced", "coastal", "custom_race")
        _, p2 = lm.join_room("p2", room.code, "GUEST_TWO", "porsche-911", "#00f0ff", "track")
        self.assertTrue(p1.is_host and not p2.is_host)
        self.assertTrue(room.include_bots)

        # Non-host cannot toggle bots or start the race
        self.assertIsNone(lm.set_include_bots("p2", False))
        self.assertTrue(room.include_bots)
        self.assertIsNone(lm.begin_map_load("p2", now_ms=1_000, mp_mode="custom_race"))
        self.assertEqual(room.phase, "free_roam")

        # Host toggles bots OFF and locks room for race load with 15s default safety timeout
        self.assertIsNotNone(lm.set_include_bots("p1", False))
        self.assertFalse(room.include_bots)
        started = lm.begin_map_load("p1", now_ms=10_000, mp_mode="custom_race")
        self.assertIsNotNone(started)
        self.assertEqual(room.phase, "loading")
        self.assertEqual(room.load_deadline_ms, 25_000)
        self.assertFalse(room.loading_payload()["includeBots"])
        self.assertFalse(room.state_payload()["include_bots"])
        # Room locked during loading prevents late third client join mid-barrier
        with self.assertRaises(ValueError):
            lm.join_room("p3", room.code, "LATE_PEER")

        # Protocol alias { type: "MAP_LOADED" } works via decode_packet
        mt, _, d = decode_packet(json.dumps({"type": "MAP_LOADED", "mapId": "coastal", "load_token": room.load_token}))
        self.assertEqual((mt, d["mapId"]), ("MAP_LOADED", "coastal"))

        # Host disconnects -> p2 is automatically promoted to host and can start next race
        _, _, new_host = lm.leave_room("p1")
        self.assertEqual(new_host, "p2")
        self.assertTrue(p2.is_host)
        lm.finalize_race_start(room, now_ms=12_000)
        self.assertIsNotNone(lm.set_include_bots("p2", True))
        self.assertTrue(room.include_bots)


async def _serve(host: str, port: int, stop_event: asyncio.Event | None = None) -> None:
    srv = ApexHorizonServer(host, port)
    await srv.start()
    stop = stop_event or asyncio.Event()
    if threading.current_thread() is threading.main_thread():
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(sig, stop.set)
            except (NotImplementedError, RuntimeError, ValueError, OSError):
                pass
    try:
        await stop.wait()
    except (asyncio.CancelledError, KeyboardInterrupt):
        pass
    finally:
        await srv.stop()


def main() -> None:
    ap = argparse.ArgumentParser(description="Apex Horizon Lightweight Python LAN Server")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--test", action="store_true", help="Run built-in unit tests and exit")
    args, _ = ap.parse_known_args()
    if args.test:
        res = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(_SelfTests))
        raise SystemExit(0 if res.wasSuccessful() else 1)
    try:
        asyncio.run(_serve(args.host, args.port))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
