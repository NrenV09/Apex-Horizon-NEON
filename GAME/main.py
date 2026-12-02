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
import hashlib
import json
import math
import mimetypes
import os
import re
import secrets
import signal
import socket
import struct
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
    try:
        cwd = os.getcwd()
        candidates.append(cwd)
        candidates.append(os.path.join(cwd, "GAME"))
    except OSError:
        pass
    home_docs = os.path.expanduser("~/Documents")
    candidates.append(home_docs)
    candidates.append(os.path.join(home_docs, "GAME"))
    for cand in candidates:
        if os.path.isdir(os.path.join(cand, "client")) and os.path.isdir(os.path.join(cand, "models")):
            return os.path.abspath(cand)
    return os.path.abspath(candidates[0]) if candidates else os.getcwd()


GAME_DIR = _resolve_game_dir()
CLIENT_DIR = os.path.join(GAME_DIR, "client")
MODELS_DIR = os.path.join(GAME_DIR, "models")

PROTOCOL_VERSION = 1
TICK_HZ = 20.0
TICK_INTERVAL = 1.0 / TICK_HZ
MAX_HTTP_HEADER_BYTES = 16_384
MAX_WS_FRAME_BYTES = 65_536
MAX_PACKET_BYTES = 16_384
WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

WS_OP_CONT, WS_OP_TEXT, WS_OP_CLOSE, WS_OP_PING, WS_OP_PONG = 0x0, 0x1, 0x8, 0x9, 0xA

MIME_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".py": "text/plain; charset=utf-8",
}

DEFAULT_LIVERIES: tuple[str, ...] = (
    "#e11d48", "#06b6d4", "#f59e0b", "#10b981",
    "#f8fafc", "#a855f7", "#fb7185", "#38bdf8",
)

VALID_CIRCUITS = ("coastal", "touge", "neon-city", "alpine", "canyon")
VALID_TOD_PRESETS = ("dusk", "night", "dawn", "noon")
VALID_WEATHERS = ("clear", "rain")
VALID_TUNINGS = ("balanced", "drift", "topspeed", "track")
VALID_MP_MODES = ("free_roam", "custom_race", "elimination")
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
    msg_type = obj.get("t")
    seq = obj.get("seq", 0)
    data = obj.get("d", {})
    if not isinstance(msg_type, str) or not msg_type or not isinstance(seq, int) or isinstance(seq, bool) or seq < 0 or not isinstance(data, dict):
        raise ProtocolError("Malformed packet fields")
    return msg_type, seq, data


def validate_vehicle_state(data: dict[str, Any]) -> dict[str, Any]:
    pos = data.get("pos", [0.0, 0.0, 0.0])
    vel = data.get("vel", [0.0, 0.0, 0.0])
    if not isinstance(pos, list) or len(pos) != 3:
        pos = [0.0, 0.0, 0.0]
    if not isinstance(vel, list) or len(vel) != 3:
        vel = [0.0, 0.0, 0.0]
    gear = data.get("gear", 1)
    gear = max(-1, min(8, gear)) if isinstance(gear, int) and not isinstance(gear, bool) else 1
    lap = data.get("lap", 1)
    lap = max(1, min(999, lap)) if isinstance(lap, int) and not isinstance(lap, bool) else 1
    return {
        "pos": [_fnum(pos[0], 0, -50_000, 50_000), _fnum(pos[1], 0, -500, 5_000), _fnum(pos[2], 0, -50_000, 50_000)],
        "vel": [_fnum(vel[0], 0, -220, 220), _fnum(vel[1], 0, -100, 100), _fnum(vel[2], 0, -220, 220)],
        "yaw": _fnum(data.get("yaw", 0.0), 0, -1000, 1000),
        "pitch": _fnum(data.get("pitch", 0.0), 0, -1.6, 1.6),
        "roll": _fnum(data.get("roll", 0.0), 0, -1.6, 1.6),
        "steer": _fnum(data.get("steer", 0.0), 0, -1.0, 1.0),
        "throttle": _fnum(data.get("throttle", 0.0), 0, 0.0, 1.0),
        "brake": _fnum(data.get("brake", 0.0), 0, 0.0, 1.0),
        "handbrake": bool(data.get("handbrake", False)),
        "nitro": bool(data.get("nitro", False)),
        "rpm": _fnum(data.get("rpm", 950.0), 950.0, 0.0, 14_000.0),
        "gear": gear,
        "drift_angle": _fnum(data.get("drift_angle", 0.0), 0, -3.2, 3.2),
        "lap": lap,
        "progress": _fnum(data.get("progress", 0.0), 0.0, 0.0, 1000.0),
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
    joined_at: float = field(default_factory=time.monotonic)
    last_packet_at: float = field(default_factory=time.monotonic)
    last_seq: int = 0
    pos: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    vel: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    yaw: float = 0.0
    pitch: float = 0.0
    roll: float = 0.0
    steer: float = 0.0
    throttle: float = 0.0
    brake: float = 0.0
    handbrake: bool = False
    nitro: bool = False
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
    skill_score: int = 0
    driver_level: int = 1
    credits: int = 0
    pi_rating: int = 900
    violations: int = 0
    lap: int = 1
    race_progress: float = 0.0
    eliminated: bool = False
    eliminated_place: int = 0

    def reset_spawn(self) -> None:
        self.pos = [self.spawn[0], self.spawn[1], self.spawn[2]]
        self.vel = [0.0, 0.0, 0.0]
        self.yaw = self.pitch = self.roll = self.speed_mps = 0.0
        self.gear, self.rpm = 1, 950.0
        self.lap = 1
        self.race_progress = 0.0
        self.eliminated = False
        self.eliminated_place = 0

    def to_lobby(self) -> dict[str, Any]:
        return {
            "id": self.player_id,
            "callsign": self.callsign,
            "livery": self.livery,
            "vehicle": self.vehicle,
            "tuning": self.tuning,
            "ready": self.ready,
            "is_host": self.is_host,
            "slot": self.slot,
            "eliminated": self.eliminated,
            "eliminated_place": self.eliminated_place,
            "lap": self.lap,
            "progress": round(self.race_progress, 4),
            "best_trap": round(self.best_speed_trap_kmh, 1),
            "best_speed_zone": round(self.best_speed_zone_kmh, 1),
            "best_drift_zone": self.best_drift_zone,
            "best_jump_m": round(self.best_jump_m, 1),
            "boards_smashed": self.boards_smashed,
            "best_lap": round(self.best_lap_sec, 2),
            "skill_score": self.skill_score,
            "driver_level": self.driver_level,
            "credits": self.credits,
            "pi_rating": self.pi_rating,
        }

    def to_snapshot(self) -> dict[str, Any]:
        return {
            "id": self.player_id,
            "p": [round(v, 3) for v in self.pos],
            "v": [round(v, 3) for v in self.vel],
            "y": round(self.yaw, 4), "pt": round(self.pitch, 4), "rl": round(self.roll, 4),
            "st": round(self.steer, 3), "th": round(self.throttle, 2), "br": round(self.brake, 2),
            "hb": self.handbrake, "no": self.nitro, "rpm": round(self.rpm, 1),
            "g": self.gear, "da": round(self.drift_angle, 3), "sp": round(self.speed_mps, 2),
            "lp": self.lap, "pr": round(self.race_progress, 4), "el": self.eliminated,
        }


class GameRoom:
    def __init__(self, code: str, palette: tuple[str, ...], max_players: int = 12) -> None:
        self.code = code
        self.palette = palette
        self.max_players = max_players
        self.players: dict[str, PlayerSession] = {}
        self.phase = "free_roam"
        self.mp_mode = "free_roam"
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

    def add_player(
        self,
        pid: str,
        callsign: str,
        vehicle: str = "apex-v10",
        livery: str | None = None,
        tuning: str = "balanced",
    ) -> PlayerSession:
        clean_livery = livery if (isinstance(livery, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", livery)) else None
        clean_tuning = tuning if tuning in VALID_TUNINGS else "balanced"
        if pid in self.players:
            p = self.players[pid]
            p.callsign = callsign
            p.vehicle = vehicle
            p.tuning = clean_tuning
            if clean_livery:
                p.livery = clean_livery
            return p
        if len(self.players) >= self.max_players:
            raise ValueError(f"Room '{self.code}' is full")
        used = {p.slot for p in self.players.values()}
        slot = next(i for i in range(self.max_players + 1) if i not in used)
        spawn = (-3.4 if slot % 2 == 0 else 3.4, 0.0, 6.0 - (slot // 2) * 9.5)
        chosen_livery = clean_livery or self.palette[slot % len(self.palette)]
        player = PlayerSession(pid, callsign, chosen_livery, slot, spawn, vehicle, clean_tuning, is_host=not self.players)
        player.reset_spawn()
        self.players[pid] = player
        return player

    def remove_player(self, pid: str) -> tuple[PlayerSession | None, str | None]:
        removed = self.players.pop(pid, None)
        new_host = None
        if removed and removed.is_host and self.players:
            nxt = min(self.players.values(), key=lambda p: p.joined_at)
            nxt.is_host = True
            new_host = nxt.player_id
        return removed, new_host

    def state_payload(self) -> dict[str, Any]:
        return {
            "room": self.code,
            "phase": self.phase,
            "mp_mode": self.mp_mode,
            "custom_laps": self.custom_laps,
            "elim_interval_ms": self.elim_interval_ms,
            "next_elim_ts": self.next_elim_ts,
            "elim_round": self.elim_round,
            "elim_winner_id": self.elim_winner_id,
            "circuit": self.circuit,
            "max_players": self.max_players,
            "time_of_day": round(self.tod, 3),
            "tod_preset": self.tod_preset,
            "weather": self.weather,
            "race_start_ts": self.race_start_ts,
            "players": [p.to_lobby() for p in self.players.values()],
        }

    def snapshot_payload(self, ts_ms: int) -> dict[str, Any]:
        return {
            "room": self.code,
            "ts": ts_ms,
            "circuit": self.circuit,
            "mp_mode": self.mp_mode,
            "custom_laps": self.custom_laps,
            "next_elim_ts": self.next_elim_ts,
            "elim_round": self.elim_round,
            "tod": round(self.tod, 3),
            "tod_preset": self.tod_preset,
            "weather": self.weather,
            "players": [p.to_snapshot() for p in self.players.values()],
        }


class LobbyManager:
    def __init__(self, anti_cheat: AntiCheatConfig | None = None) -> None:
        self.rooms: dict[str, GameRoom] = {}
        self.player_to_room: dict[str, str] = {}
        self.anti_cheat = anti_cheat or AntiCheatConfig()
        self.palette = load_livery_palette()

    def join_room(
        self,
        pid: str,
        raw_room: str,
        raw_callsign: str,
        vehicle: str = "apex-v10",
        livery: str | None = None,
        tuning: str = "balanced",
    ) -> tuple[GameRoom, PlayerSession]:
        code = sanitize_token(raw_room, r"[^A-Za-z0-9\-]", 12, "HORIZON-1", upper=True)
        callsign = sanitize_token(raw_callsign, r"[^A-Za-z0-9 _\-]", 18, "DRIVER")
        prev = self.player_to_room.get(pid)
        if prev and prev != code:
            self.leave_room(pid)
        room = self.rooms.setdefault(code, GameRoom(code, self.palette))
        player = room.add_player(pid, callsign, vehicle[:24], livery, tuning)
        self.player_to_room[pid] = code
        return room, player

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
            for p in room.players.values():
                p.reset_spawn()
        return room

    def set_room_mode(
        self,
        pid: str,
        mp_mode: str | None = None,
        custom_laps: int | None = None,
        elim_interval_s: int | None = None,
    ) -> GameRoom | None:
        room, _ = self.get_player(pid)
        if not room:
            return None
        if mp_mode in VALID_MP_MODES:
            room.mp_mode = mp_mode
        if isinstance(custom_laps, int) and not isinstance(custom_laps, bool):
            room.custom_laps = max(MIN_CUSTOM_LAPS, min(MAX_CUSTOM_LAPS, custom_laps))
        if isinstance(elim_interval_s, int) and not isinstance(elim_interval_s, bool):
            room.elim_interval_ms = max(MIN_ELIM_INTERVAL_S, min(MAX_ELIM_INTERVAL_S, elim_interval_s)) * 1000
        return room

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
        elif room.mp_mode not in ("custom_race", "elimination"):
            room.mp_mode = "custom_race"
        if isinstance(custom_laps, int) and not isinstance(custom_laps, bool):
            room.custom_laps = max(MIN_CUSTOM_LAPS, min(MAX_CUSTOM_LAPS, custom_laps))
        if isinstance(elim_interval_s, int) and not isinstance(elim_interval_s, bool):
            room.elim_interval_ms = max(MIN_ELIM_INTERVAL_S, min(MAX_ELIM_INTERVAL_S, elim_interval_s)) * 1000

        ts = now_ms if now_ms is not None else int(time.time() * 1000)
        for p in room.players.values():
            p.reset_spawn()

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
            room.mp_mode = "custom_race"
            room.phase = "countdown"
            room.race_start_ts = ts + 3200
            room.next_elim_ts = 0
            room.elim_round = 0
            room.elim_winner_id = ""
        return room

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
            p.driver_level = max(p.driver_level, min(999, max(1, driver_level)))
        if isinstance(credits, int) and not isinstance(credits, bool):
            p.credits = min(99_999_999, max(0, credits))
        if isinstance(pi_rating, int) and not isinstance(pi_rating, bool):
            p.pi_rating = min(999, max(500, pi_rating))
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
        p.yaw, p.pitch, p.roll, p.steer = c["yaw"], c["pitch"], c["roll"], c["steer"]
        p.throttle, p.brake, p.handbrake, p.nitro = c["throttle"], c["brake"], c["handbrake"], c["nitro"]
        p.rpm, p.gear, p.drift_angle, p.speed_mps = c["rpm"], c["gear"], c["drift_angle"], speed
        p.lap = c["lap"]
        p.race_progress = c["progress"]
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


def detect_lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return str(s.getsockname()[0])
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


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
        self.lobby = LobbyManager()
        self.conns: dict[str, WSConnection] = {}
        self._running = False
        self._server: asyncio.AbstractServer | None = None
        self._tick_task: asyncio.Task[None] | None = None

    async def start(self) -> None:
        self._running = True
        self._server = await asyncio.start_server(self._on_client, self.host, self.port, reuse_address=True)
        self._tick_task = asyncio.create_task(self._tick_loop())
        ip = detect_lan_ip()
        print(f"\nAPEX HORIZON — Lightweight Server ({GAME_DIR})", flush=True)
        print(f"  Local : http://127.0.0.1:{self.port}/", flush=True)
        print(f"  LAN   : http://{ip}:{self.port}/  |  WS: ws://{ip}:{self.port}/ws\n", flush=True)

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

    async def _send_http(self, writer: asyncio.StreamWriter, status: int, ctype: str, body: bytes, head_only: bool = False) -> None:
        reason = {200: "OK", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed"}.get(status, "OK")
        hdr = f"HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n".encode("ascii")
        try:
            writer.write(hdr if head_only else hdr + body)
            await writer.drain()
        except (ConnectionError, OSError):
            pass
        finally:
            writer.close()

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
        path = urlsplit(raw_path).path

        if method == "GET" and path == "/ws" and headers.get("upgrade", "").lower() == "websocket" and "sec-websocket-key" in headers:
            await self._handle_ws(reader, writer, headers["sec-websocket-key"])
            return
        if method not in ("GET", "HEAD"):
            await self._send_http(writer, 405, "text/plain; charset=utf-8", b"Method Not Allowed")
            return

        head_only = method == "HEAD"
        if path == "/health":
            body = encode_packet("health", {"status": "ok", "rooms": len(self.lobby.rooms), "players": len(self.conns)}).encode("utf-8")
            await self._send_http(writer, 200, "application/json; charset=utf-8", body, head_only)
            return
        if path == "/source/main.py":
            src_path = os.path.abspath(__file__) if "__file__" in globals() and __file__ else os.path.join(GAME_DIR, "main.py")
            if os.path.isfile(src_path):
                with open(src_path, "rb") as fh:
                    await self._send_http(writer, 200, "text/plain; charset=utf-8", fh.read(), head_only)
            else:
                await self._send_http(writer, 404, "text/plain; charset=utf-8", b"404 Not Found", head_only)
            return

        file_path = resolve_game_file(path)
        if not file_path:
            await self._send_http(writer, 404, "text/plain; charset=utf-8", b"404 Not Found", head_only)
            return
        ext = os.path.splitext(file_path)[1].lower()
        ctype = MIME_TYPES.get(ext) or mimetypes.guess_type(file_path)[0] or "application/octet-stream"
        with open(file_path, "rb") as fh:
            await self._send_http(writer, 200, ctype, fh.read(), head_only)

    async def _handle_ws(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, ws_key: str) -> None:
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
            await conn.send_packet("pong", {"client_ts": data.get("client_ts", 0), "server_ts": int(time.time() * 1000)})
        elif mtype == "join_room":
            try:
                room, _ = self.lobby.join_room(
                    conn.player_id,
                    str(data.get("room", "HORIZON-1")),
                    str(data.get("callsign", "DRIVER")),
                    str(data.get("vehicle", "apex-v10")),
                    str(data.get("livery", "")) or None,
                    str(data.get("tuning", "balanced")),
                )
                await self._broadcast(room.code, "room_state", room.state_payload())
            except ValueError as exc:
                await conn.send_packet("error", {"message": str(exc)})
        elif mtype == "set_env":
            room = self.lobby.set_room_env(
                conn.player_id,
                str(data.get("tod_preset", "")) or None,
                str(data.get("weather", "")) or None,
                str(data.get("circuit", "")) or None,
            )
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype == "set_mode":
            room = self.lobby.set_room_mode(
                conn.player_id,
                str(data.get("mp_mode", "")) or None,
                data.get("custom_laps") if isinstance(data.get("custom_laps"), int) else None,
                data.get("elim_interval_s") if isinstance(data.get("elim_interval_s"), int) else None,
            )
            if room:
                await self._broadcast(room.code, "room_state", room.state_payload())
        elif mtype == "start_race":
            req_mode = str(data.get("mp_mode", "")) or "custom_race"
            req_laps = data.get("custom_laps") if isinstance(data.get("custom_laps"), int) else None
            req_elim_s = data.get("elim_interval_s") if isinstance(data.get("elim_interval_s"), int) else None
            room = self.lobby.trigger_race_start(
                conn.player_id,
                mp_mode=req_mode,
                custom_laps=req_laps,
                elim_interval_s=req_elim_s,
            )
            if room:
                if room.mp_mode == "free_roam":
                    await self._broadcast(room.code, "race_event", {
                        "event": "mp_mode_start",
                        "mp_mode": "free_roam",
                        "circuit": room.circuit,
                    })
                else:
                    await self._broadcast(room.code, "race_event", {
                        "event": "race_countdown",
                        "start_ts": room.race_start_ts,
                        "circuit": room.circuit,
                        "mp_mode": room.mp_mode,
                        "laps": room.custom_laps,
                        "elim_interval_ms": room.elim_interval_ms,
                        "next_elim_ts": room.next_elim_ts,
                    })
                await self._broadcast(room.code, "room_state", room.state_payload())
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
        elif mtype == "vehicle_state":
            ok, note = self.lobby.apply_state(conn.player_id, seq, data)
            if ok and note:
                _, p = self.lobby.get_player(conn.player_id)
                if p:
                    await conn.send_packet("race_event", {"event": "position_correction", "reason": note, "pos": p.pos, "yaw": p.yaw})

    async def _disconnect(self, pid: str) -> None:
        conn = self.conns.pop(pid, None)
        if conn:
            await conn.close()
        room, removed, new_host = self.lobby.leave_room(pid)
        if room and removed and room.players:
            await self._broadcast(room.code, "room_state", room.state_payload())
            if new_host:
                await self._broadcast(room.code, "race_event", {"event": "host_migrated", "host_id": new_host})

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
            "/css/hud.css",
            "/vendor/three-bundle.js",
            "/js/textures.js",
            "/js/track.js",
            "/js/physics.js",
            "/js/traffic.js",
            "/js/engine.js",
            "/js/audio.js",
            "/js/net.js",
            "/js/main.js",
            "/models/cars.json",
            "/models/world.json",
            "/models/tuning.json",
        )
        for url in required_urls:
            resolved = resolve_game_file(url)
            self.assertIsNotNone(resolved, f"Missing asset for {url}")
            self.assertTrue(os.path.isfile(str(resolved)))
        with open(os.path.join(CLIENT_DIR, "index.html"), "r", encoding="utf-8") as fh:
            index_html = fh.read()
        self.assertNotIn("http://", index_html)
        self.assertNotIn("https://", index_html)
        with open(os.path.join(MODELS_DIR, "cars.json"), "r", encoding="utf-8") as fh:
            cars = json.load(fh).get("vehicles", {})
        self.assertIn("raiden-rally", cars)
        self.assertIn("titan-v12", cars)
        with open(os.path.join(MODELS_DIR, "world.json"), "r", encoding="utf-8") as fh:
            circuits = json.load(fh).get("circuits", {})
        for ckey in VALID_CIRCUITS:
            self.assertIn("barnFind", circuits.get(ckey, {}))
        self.assertIsNone(resolve_game_file("/../main.py"))
        with open(os.path.join(MODELS_DIR, "cars.json"), "r", encoding="utf-8") as fh:
            cars_data = json.load(fh)
        self.assertIn("raiden-rally", cars_data["vehicles"])
        self.assertIn("titan-v12", cars_data["vehicles"])
        self.assertGreaterEqual(len(cars_data["vehicles"]), 6)
        with open(os.path.join(MODELS_DIR, "world.json"), "r", encoding="utf-8") as fh:
            world_data = json.load(fh)
        for ckey in VALID_CIRCUITS:
            self.assertIn("barnFind", world_data["circuits"][ckey])
        self.assertIsNone(resolve_game_file("/models/../../etc/passwd"))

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
