"""Youju-compatible member auth (Aliyun PNVS SMS + Argon2id passwords),
credit ledger, shared WB- voucher redemption, local PM- cards, and admin APIs."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import logging
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
from typing import Any, Literal
import uuid

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from dotenv import dotenv_values
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
import httpx
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

try:
    from alibabacloud_dypnsapi20170525.client import Client as PnvsClient
    from alibabacloud_dypnsapi20170525.models import CheckSmsVerifyCodeRequest, SendSmsVerifyCodeRequest
    from alibabacloud_tea_openapi.exceptions import AlibabaCloudException
    from alibabacloud_tea_openapi.utils_models import Config as TeaConfig
except Exception:  # pragma: no cover - verified on live server venv
    PnvsClient = None  # type: ignore[assignment]
    AlibabaCloudException = Exception  # type: ignore[assignment,misc]


COOKIE = os.environ.get("PROMO_COOKIE_NAME", "").strip() or "promo_member_session"
ADMIN_ID = "admin"
ADMIN_USERNAME = "admin"
ADMIN_TTL = 12 * 3600
MEMBER_TTL = 7 * 86400

SHOP_URL = "https://wzyp.cn/shop/261BN7IY"
SIGNUP_GRANT_MICRO = 5_000_000       # 新用户注册送 5 积分
TRIAL_UNLOCK_POINTS = 10             # 累计充值满 10 积分（最低卡密面额）解锁 60fps 旗舰与全部高阶权益
TRIAL_UNLOCK_MICRO = TRIAL_UNLOCK_POINTS * 1_000_000
EXEMPT = {ADMIN_ID, "local", ""}

PRICE_AI_GEMINI_MICRO = 500_000      # 0.5 积分 / 次（Google Gemini AGY 智能编排）
PRICE_RENDER_30_MICRO = 1_000_000    # 1.0 积分 / 次（30fps 成片渲染）
PRICE_RENDER_60_MICRO = 2_000_000    # 2.0 积分 / 次（60fps 旗舰成片渲染）

EXHAUSTED_MSG = "您的积分已用完，暂时无法发起新任务。请点击右上角「充值与兑换」补充积分。"

hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)
_DUMMY_HASH = hasher.hash(secrets.token_urlsafe(32))
LOCAL_SMS_CONFIG = Path.home() / ".config" / "screenwriter-workbench" / "sms.env"

_SCHEMA = """
CREATE TABLE IF NOT EXISTS phone_accounts (
    phone TEXT PRIMARY KEY,
    created INTEGER NOT NULL,
    username TEXT UNIQUE,
    password_hash TEXT,
    disabled INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL DEFAULT 'member',
    last_login INTEGER,
    last_seen INTEGER
);
CREATE TABLE IF NOT EXISTS phone_challenges (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    ip TEXT NOT NULL,
    created INTEGER NOT NULL,
    attempts INTEGER NOT NULL,
    state TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'login'
);
CREATE TABLE IF NOT EXISTS phone_sessions (
    token_hash TEXT PRIMARY KEY,
    phone TEXT NOT NULL REFERENCES phone_accounts(phone),
    expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    expires INTEGER NOT NULL,
    created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS password_attempts (
    id TEXT PRIMARY KEY,
    subject TEXT NOT NULL,
    ip TEXT NOT NULL,
    at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pwd_attempts_at ON password_attempts(at);

CREATE TABLE IF NOT EXISTS credit_grants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount_micro INTEGER NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT 'system'
);
CREATE INDEX IF NOT EXISTS idx_credit_grants_user ON credit_grants(user_id);

CREATE TABLE IF NOT EXISTS usage_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    cost_micro INTEGER NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_events(user_id);

CREATE TABLE IF NOT EXISTS local_credit_cards (
    code_hash TEXT PRIMARY KEY,
    yuan INTEGER NOT NULL CHECK (yuan IN (10, 20, 30, 50, 100)),
    grant_id TEXT UNIQUE REFERENCES credit_grants(id),
    created_at TEXT NOT NULL
);
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _masked_phone(phone: str) -> str:
    return phone[:3] + "****" + phone[-4:] if len(phone) >= 7 else phone


class PromoDB:
    def __init__(self, path: Path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._conn.executescript(_SCHEMA)
            self._conn.commit()

    def query(self, sql: str, args: tuple = ()) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(sql, args).fetchall()
            return [dict(r) for r in rows]

    def query_one(self, sql: str, args: tuple = ()) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(sql, args).fetchone()
            return dict(row) if row else None

    def execute(self, sql: str, args: tuple = ()) -> int:
        with self._lock:
            cur = self._conn.execute(sql, args)
            self._conn.commit()
            return cur.rowcount

    @contextmanager
    def transaction(self):
        with self._lock:
            try:
                yield self._conn
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise


_DB: PromoDB | None = None


def init_db(data_dir: Path) -> PromoDB:
    global _DB
    _DB = PromoDB(data_dir / "promo_studio.db")
    return _DB


def get_db() -> PromoDB:
    if _DB is None:
        raise RuntimeError("auth_billing.init_db(DATA_DIR) must be called first")
    return _DB


# ---------------- SMS Verification Service (Aliyun PNVS) ----------------
def sms_settings() -> tuple[str, ...]:
    local = dotenv_values(LOCAL_SMS_CONFIG, interpolate=False) if LOCAL_SMS_CONFIG.is_file() else {}
    return tuple(
        (os.environ.get(k) or local.get(k) or "").strip()
        for k in (
            "ALIBABA_CLOUD_ACCESS_KEY_ID",
            "ALIBABA_CLOUD_ACCESS_KEY_SECRET",
            "WORKBENCH_SMS_SIGN_NAME",
            "WORKBENCH_SMS_TEMPLATE_CODE",
        )
    )


def _sms_provider_error(code: str | None, request_id: str | None) -> HTTPException:
    status, message, label = 502, "短信认证未获确认，请联系管理员查看阿里云调用记录", None
    for codes, http_status, hint in (
        (("Forbidden.RAM", "Forbidden.NoPermission", "Forbidden", "isv.RAM_PERMISSION_DENY"), 502, "阿里云拒绝授权，请管理员检查号码认证 RAM 权限"),
        (("FREQUENCY_FAIL", "Throttling", "LimitExceeded.SmsCode"), 429, "请求过于频繁，请稍后再试"),
        (("BUSINESS_LIMIT_CONTROL",), 429, "该号码短信次数已达上限，请勿连续重试"),
    ):
        if code in codes:
            status, message, label = http_status, hint, code
            break
    if label:
        message += f"（{label}）"
    return HTTPException(status, message)


class VerificationService:
    def __init__(self) -> None:
        key, secret, self.sign, self.template = sms_settings()
        self.dev_mode = os.environ.get("PROMO_DEV_SMS") == "1" and (
            PnvsClient is None or not all((key, secret, self.sign, self.template))
        )
        if self.dev_mode:
            self.client = None
            return
        if not all((key, secret, self.sign, self.template)) or PnvsClient is None:
            raise HTTPException(503, "短信认证尚未配置，请联系维护者")
        self.client = PnvsClient(
            TeaConfig(
                access_key_id=key,
                access_key_secret=secret,
                endpoint="dypnsapi.aliyuncs.com",
                connect_timeout=4000,
                read_timeout=8000,
            )
        )

    @staticmethod
    def _call(method, payload):
        try:
            result = method(payload).body
        except AlibabaCloudException as exc:
            raise _sms_provider_error(getattr(exc, "code", None), getattr(exc, "request_id", None)) from None
        except Exception as exc:
            logging.getLogger(__name__).warning("SMS request exception: %s", type(exc).__name__)
            raise HTTPException(502, "短信服务暂时不可用，请稍后重试") from None
        if getattr(result, "code", None) == "OK" and getattr(result, "success", False) is True:
            return result.model
        raise _sms_provider_error(getattr(result, "code", None), getattr(result, "request_id", None))

    def send(self, phone: str, challenge: str) -> None:
        if self.dev_mode:
            return
        self._call(
            self.client.send_sms_verify_code,
            SendSmsVerifyCodeRequest(
                country_code="86",
                phone_number=phone,
                out_id=challenge,
                sign_name=self.sign,
                template_code=self.template,
                template_param='{"code":"##code##","min":"5"}',
                code_length=6,
                code_type=1,
                interval=60,
                valid_time=300,
                duplicate_policy=1,
                return_verify_code=False,
            ),
        )

    def verify(self, phone: str, challenge: str, code: str) -> bool:
        if self.dev_mode:
            return code == "123456"
        model = self._call(
            self.client.check_sms_verify_code,
            CheckSmsVerifyCodeRequest(
                country_code="86",
                phone_number=phone,
                out_id=challenge,
                verify_code=code,
            ),
        )
        return bool(model and model.verify_result == "PASS" and (not model.out_id or model.out_id == challenge))


# ---------------- Sessions & Passwords ----------------
def _is_https(request: Request) -> bool:
    if request.url.scheme == "https":
        return True
    return request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower() == "https"


def _admin_hash() -> str:
    return os.environ.get("WORKBENCH_ADMIN_PASSWORD_HASH", "").strip()


def _is_member_admin(user_id: str) -> bool:
    if user_id == ADMIN_ID:
        return True
    row = get_db().query_one("SELECT role FROM phone_accounts WHERE phone = ?", (user_id,))
    return bool(row) and row["role"] == "admin"


def is_admin(member: dict[str, Any] | None) -> bool:
    return bool(member) and member.get("role") == "admin"


def _youju_db_path() -> Path | None:
    raw = os.environ.get("PROMO_YOUJU_DB_PATH", "").strip()
    if not raw:
        return None
    p = Path(raw)
    return p if p.is_file() else None


def _lookup_youju_admin(identifier: str) -> dict[str, Any] | None:
    """Strictly read-only lookup of existing Youju admin accounts (username/phone + password_hash)."""
    ident = identifier.strip()
    p = _youju_db_path()
    if not ident or p is None:
        return None
    conn: sqlite3.Connection | None = None
    try:
        try:
            conn = sqlite3.connect(f"file:{p}?mode=ro", uri=True, timeout=3.0)
        except sqlite3.OperationalError:
            conn = sqlite3.connect(f"file:{p}?mode=ro&immutable=1", uri=True, timeout=3.0)
        conn.row_factory = sqlite3.Row
        row = conn.execute(
            """SELECT phone, username, password_hash FROM phone_accounts
               WHERE (phone = ? OR lower(username) = lower(?))
                 AND role = 'admin' AND disabled = 0 AND password_hash IS NOT NULL
               LIMIT 1""",
            (ident, ident),
        ).fetchone()
        return dict(row) if row else None
    except Exception:
        return None
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _sync_youju_admin_local(row: dict[str, Any]) -> None:
    """Mirror verified Youju admin identity into promo_studio.db so local sessions & audit trails stay valid."""
    phone = str(row.get("phone") or "").strip()
    username = str(row.get("username") or "").strip()
    pw_hash = str(row.get("password_hash") or "").strip()
    if not phone or not username or not pw_hash:
        return
    now = int(time.time())
    with get_db().transaction() as conn:
        conn.execute(
            """INSERT INTO phone_accounts(phone, created, username, password_hash, disabled, role, last_seen)
               VALUES(?,?,?,?,0,'admin',?)
               ON CONFLICT(phone) DO UPDATE SET
                 username = excluded.username,
                 password_hash = excluded.password_hash,
                 disabled = 0,
                 role = 'admin',
                 last_seen = excluded.last_seen""",
            (phone, now, username, pw_hash, now),
        )


def current_member(request: Request) -> dict[str, Any] | None:
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    db, hashed, now = get_db(), _digest(token), int(time.time())
    row = db.query_one(
        """SELECT a.phone, a.username, a.created, a.last_seen, a.role FROM phone_sessions s
           JOIN phone_accounts a ON a.phone = s.phone
           WHERE s.token_hash = ? AND s.expires > ?
             AND a.username IS NOT NULL AND a.password_hash IS NOT NULL AND a.disabled = 0""",
        (hashed, now),
    )
    if row:
        if (row["last_seen"] or 0) < now - 60:
            db.execute("UPDATE phone_accounts SET last_seen = ? WHERE phone = ?", (now, row["phone"]))
        return {
            "id": row["phone"],
            "phone": row["phone"],
            "username": row["username"],
            "created": row["created"],
            "role": "admin" if row["role"] == "admin" else "member",
            "can_admin": row["role"] == "admin",
        }
    if db.query_one("SELECT 1 FROM admin_sessions WHERE token_hash = ? AND expires > ?", (hashed, now)):
        return {"id": ADMIN_ID, "phone": None, "username": ADMIN_USERNAME, "role": "admin", "can_admin": True}
    return None


def require_member(request: Request) -> dict[str, Any]:
    member = current_member(request)
    if not member:
        raise HTTPException(401, "请先登录工作台账号")
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.get("sec-fetch-site") in {"cross-site", "same-site"}:
        raise HTTPException(403, "请从工作台页面操作")
    return member


def require_admin(request: Request) -> dict[str, Any]:
    member = require_member(request)
    if not is_admin(member):
        raise HTTPException(403, "需要管理员权限")
    return member


def public_member(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    return {
        "id": row["id"],
        "phone": _masked_phone(row["phone"]) if row.get("phone") else "",
        "username": row["username"],
        "created": row.get("created"),
        "role": row.get("role", "member"),
        "can_admin": bool(row.get("can_admin")),
    }


def _set_cookie(request: Request, response: Response, token: str, ttl: int) -> None:
    response.set_cookie(
        COOKIE,
        token,
        max_age=ttl,
        httponly=True,
        samesite="lax",
        secure=_is_https(request),
        path="/",
    )


def _issue_session(phone: str, request: Request, response: Response) -> dict[str, Any]:
    db = get_db()
    now, token, ttl = int(time.time()), secrets.token_urlsafe(32), MEMBER_TTL
    old = _digest(request.cookies.get(COOKIE, ""))
    with db.transaction() as conn:
        row = conn.execute(
            "SELECT username, created, disabled, role FROM phone_accounts WHERE phone = ? AND password_hash IS NOT NULL",
            (phone,),
        ).fetchone()
        if not row or not row["username"]:
            raise HTTPException(403, "请先完成注册，绑定用户名和密码")
        if row["disabled"]:
            raise HTTPException(403, "该账号已被管理员停用，请联系管理员")
        conn.execute("DELETE FROM phone_sessions WHERE token_hash = ? OR expires <= ?", (old, now))
        conn.execute("DELETE FROM admin_sessions WHERE token_hash = ? OR expires <= ?", (old, now))
        conn.execute("INSERT INTO phone_sessions(token_hash, phone, expires) VALUES(?,?,?)", (_digest(token), phone, now + ttl))
        conn.execute("UPDATE phone_accounts SET last_login = ?, last_seen = ? WHERE phone = ?", (now, now, phone))
    _set_cookie(request, response, token, ttl)
    return {"id": phone, "phone": _masked_phone(phone), "username": row["username"], "created": row["created"], "role": row["role"], "can_admin": row["role"] == "admin"}


def _issue_admin_session(request: Request, response: Response) -> dict[str, Any]:
    db = get_db()
    now, token = int(time.time()), secrets.token_urlsafe(32)
    old = _digest(request.cookies.get(COOKIE, ""))
    with db.transaction() as conn:
        conn.execute("DELETE FROM phone_sessions WHERE token_hash = ?", (old,))
        conn.execute("DELETE FROM admin_sessions WHERE token_hash = ? OR expires <= ?", (old, now))
        conn.execute("INSERT INTO admin_sessions(token_hash, expires, created) VALUES(?,?,?)", (_digest(token), now + ADMIN_TTL, now))
    _set_cookie(request, response, token, ADMIN_TTL)
    return {"id": ADMIN_ID, "phone": "", "username": ADMIN_USERNAME, "role": "admin", "can_admin": True}


def _client_ip(request: Request) -> str:
    return request.headers.get("x-real-ip") or (request.client.host if request.client else "unknown")


def _reserve_attempt(subject: str, request: Request) -> str:
    db = get_db()
    ip = _digest(_client_ip(request))
    now, ticket = int(time.time()), secrets.token_hex(16)
    with db.transaction() as conn:
        conn.execute("DELETE FROM password_attempts WHERE at <= ?", (now - 900,))
        if (
            conn.execute("SELECT COUNT(*) FROM password_attempts WHERE subject = ?", (subject,)).fetchone()[0] >= 8
            or conn.execute("SELECT COUNT(*) FROM password_attempts WHERE ip = ?", (ip,)).fetchone()[0] >= 40
        ):
            raise HTTPException(429, "密码尝试次数过多，请在 15 分钟后再试")
        conn.execute("INSERT INTO password_attempts VALUES(?,?,?,?)", (ticket, subject, ip, now))
    return ticket


def _verify_hash(encoded_hash: str | None, subject: str, password: str, request: Request, error_detail: str) -> None:
    ticket = _reserve_attempt(subject, request)
    try:
        hasher.verify(encoded_hash or _DUMMY_HASH, password)
    except (InvalidHashError, VerifyMismatchError):
        raise HTTPException(401, error_detail) from None
    get_db().execute("DELETE FROM password_attempts WHERE id = ?", (ticket,))


# ---------------- Credit Ledger & Shared Voucher Redemption ----------------
def grant_credit(user_id: str, amount_micro: int, reason: str, by: str = "system") -> dict[str, Any]:
    row = {
        "id": _new_id("crd"),
        "user_id": user_id,
        "amount_micro": int(amount_micro),
        "reason": reason[:120],
        "created_at": _now_iso(),
        "created_by": by[:40],
    }
    get_db().execute(
        "INSERT INTO credit_grants(id, user_id, amount_micro, reason, created_at, created_by) VALUES(?,?,?,?,?,?)",
        tuple(row.values()),
    )
    return row


def record_usage(user_id: str, action: str, model: str, cost_micro: int, detail: str = "") -> dict[str, Any]:
    if not user_id or user_id in EXEMPT or cost_micro <= 0:
        return {}
    row = {
        "id": _new_id("usg"),
        "user_id": user_id,
        "action": action[:40],
        "model": model[:80],
        "cost_micro": int(cost_micro),
        "detail": detail[:160],
        "created_at": _now_iso(),
    }
    get_db().execute(
        "INSERT INTO usage_events(id, user_id, action, model, cost_micro, detail, created_at) VALUES(?,?,?,?,?,?,?)",
        tuple(row.values()),
    )
    return row


def credit_summary(user_id: str) -> dict[str, Any]:
    if not user_id or user_id in EXEMPT or _is_member_admin(user_id):
        return {"exempt": True, "granted_micro": None, "used_micro": None, "balance_micro": None, "since": None}
    db = get_db()
    g = db.query_one(
        "SELECT COALESCE(SUM(amount_micro), 0) AS granted, MIN(created_at) AS since FROM credit_grants WHERE user_id = ?",
        (user_id,),
    ) or {}
    since = g.get("since")
    used = 0
    if since:
        u = db.query_one(
            "SELECT COALESCE(SUM(cost_micro), 0) AS used FROM usage_events WHERE user_id = ? AND created_at >= ?",
            (user_id, since),
        ) or {}
        used = int(u.get("used") or 0)
    granted = int(g.get("granted") or 0)
    return {"exempt": False, "granted_micro": granted, "used_micro": used, "balance_micro": granted - used, "since": since}


def paid_recharge_micro(user_id: str) -> int:
    if not user_id or user_id in EXEMPT or _is_member_admin(user_id):
        return TRIAL_UNLOCK_MICRO
    row = get_db().query_one(
        """SELECT COALESCE(SUM(amount_micro), 0) AS total FROM credit_grants
           WHERE user_id = ? AND amount_micro > 0
             AND created_by NOT IN ('system', 'model')
             AND reason NOT LIKE '注册赠送%'
             AND reason NOT LIKE '分享得积分%'""",
        (user_id,),
    )
    return int((row or {}).get("total") or 0)


def trial_status(member: dict[str, Any] | None) -> dict[str, Any]:
    if not member or is_admin(member):
        return {"active": False, "unlock_points": TRIAL_UNLOCK_POINTS, "paid_micro": TRIAL_UNLOCK_MICRO}
    uid = str(member.get("id") or "")
    paid = paid_recharge_micro(uid)
    return {"active": paid < TRIAL_UNLOCK_MICRO, "unlock_points": TRIAL_UNLOCK_POINTS, "paid_micro": paid}


def can_spend(user_id: str | None) -> bool:
    if not user_id or user_id in EXEMPT or _is_member_admin(user_id):
        return True
    return int(credit_summary(user_id)["balance_micro"] or 0) > 0


def ensure_can_spend(member: dict[str, Any] | None, required_micro: int = 1) -> None:
    if not member or is_admin(member):
        return
    uid = str(member.get("id") or "")
    if not uid or uid in EXEMPT:
        return
    bal = int(credit_summary(uid)["balance_micro"] or 0)
    if bal <= 0 or bal < required_micro:
        raise HTTPException(402, EXHAUSTED_MSG)


def redeem_card(user_id: str, raw_code: str) -> tuple[int, dict[str, Any]]:
    if not user_id or user_id in EXEMPT:
        raise HTTPException(403, "请登录需要充值的手机号成员账号")
    cleaned = raw_code.strip().upper().replace("-", "")

    # 1) Shared Youju WB- voucher via internal loopback bridge
    if re.fullmatch(r"WB[0-9A-F]{32}", cleaned):
        vurl = os.environ.get("WORKBENCH_VOUCHER_URL", "").strip()
        vsec = os.environ.get("WORKBENCH_VOUCHER_SECRET", "").strip()
        if not vurl or not vsec:
            raise HTTPException(503, "跨工作台 WB- 兑换服务尚未配置，请联系管理员")
        try:
            with httpx.Client(trust_env=False, timeout=10.0) as cli:
                resp = cli.post(
                    vurl,
                    headers={"X-Voucher-Secret": vsec, "Content-Type": "application/json"},
                    json={"code": raw_code.strip(), "workbench": "promo-studio", "user_ref": _masked_phone(user_id)},
                )
        except Exception as exc:
            raise HTTPException(502, f"连接有剧总库核销失败：{exc}") from None
        if resp.status_code != 200:
            try:
                detail = resp.json().get("detail") or "兑换码无效或已使用"
            except Exception:
                detail = "兑换码无效或已使用"
            raise HTTPException(resp.status_code if resp.status_code < 500 else 502, str(detail))
        data = resp.json()
        yuan = int(data.get("yuan") or 0)
        amount = int(data.get("amount_micro") or yuan * 1_000_000)
        g = grant_credit(user_id, amount, f"{yuan} 元工作台通用积分卡兑换（WB）", by="shop-card")
        return amount, g

    # 2) Local Promo Studio PM- voucher
    if re.fullmatch(r"PM[0-9A-F]{24,32}", cleaned):
        code_h = _digest(cleaned)
        with get_db().transaction() as conn:
            card = conn.execute("SELECT yuan, grant_id FROM local_credit_cards WHERE code_hash = ?", (code_h,)).fetchone()
            if not card or card["grant_id"]:
                raise HTTPException(400, "兑换码无效或已使用，请核对卡密")
            yuan = int(card["yuan"])
            amount = yuan * 1_000_000
            gid = _new_id("crd")
            conn.execute(
                "INSERT INTO credit_grants(id, user_id, amount_micro, reason, created_at, created_by) VALUES(?,?,?,?,?,?)",
                (gid, user_id, amount, f"{yuan} 元大片工坊积分卡兑换（PM）", _now_iso(), "promo-card"),
            )
            conn.execute("UPDATE local_credit_cards SET grant_id = ? WHERE code_hash = ?", (gid, code_h))
        return amount, {"id": gid, "amount_micro": amount}

    raise HTTPException(400, "请输入有效的 WB- 或 PM- 兑换码")


def issue_local_cards(yuan: int, count: int) -> list[str]:
    if yuan not in (10, 20, 30, 50, 100):
        raise HTTPException(400, "面额仅支持 10 / 20 / 30 / 50 / 100")
    cnt = max(1, min(int(count), 50))
    codes: list[str] = []
    now = _now_iso()
    with get_db().transaction() as conn:
        for _ in range(cnt):
            raw = "PM" + secrets.token_hex(12).upper()
            formatted = "-".join([raw[:4], raw[4:10], raw[10:16], raw[16:]])
            conn.execute(
                "INSERT INTO local_credit_cards(code_hash, yuan, grant_id, created_at) VALUES(?,?,NULL,?)",
                (_digest(raw), yuan, now),
            )
            codes.append(formatted)
    return codes


# ---------------- Pydantic Inputs ----------------
class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CodeRequest(InputModel):
    phone: str = Field(pattern=r"^1[3-9][0-9]{9}$", max_length=11)
    purpose: Literal["register", "login", "reset"]


class Proof(InputModel):
    challenge: str = Field(pattern=r"^[a-f0-9]{32}$", max_length=32)
    code: str = Field(pattern=r"^[0-9]{6}$", max_length=6)


class SMSLogin(Proof):
    phone: str = Field(pattern=r"^1[3-9][0-9]{9}$", max_length=11)


class Registration(SMSLogin):
    username: str = Field(pattern=r"^[a-zA-Z\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff]{2,31}$", max_length=32)
    password: SecretStr = Field(min_length=6, max_length=128)


class PasswordLogin(InputModel):
    identifier: str = Field(min_length=1, max_length=32)
    password: SecretStr = Field(min_length=1, max_length=128)


class AdminLogin(InputModel):
    username: str = Field(min_length=1, max_length=32)
    password: SecretStr = Field(min_length=1, max_length=128)


class PasswordReset(SMSLogin):
    password: SecretStr = Field(min_length=6, max_length=128)


class PasswordChange(InputModel):
    new_password: SecretStr = Field(min_length=6, max_length=128)
    current_password: SecretStr | None = Field(default=None, min_length=1, max_length=128)
    phone: str | None = Field(default=None, pattern=r"^1[3-9][0-9]{9}$", max_length=11)
    challenge: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$", max_length=32)
    code: str | None = Field(default=None, pattern=r"^[0-9]{6}$", max_length=6)

    @model_validator(mode="after")
    def _check(self):
        if self.current_password is not None and not any((self.phone, self.challenge, self.code)):
            return self
        if self.current_password is None and all((self.phone, self.challenge, self.code)):
            return self
        raise ValueError("请提供原密码，或使用完整的手机验证码校验")


class RedeemIn(BaseModel):
    code: str = Field(min_length=1, max_length=100)


class AdminCreditIn(InputModel):
    amount_yuan: float = Field(ge=-10000, le=10000)
    note: str = Field(default="", max_length=100)


class AdminUserPatch(InputModel):
    disabled: bool | None = None
    role: Literal["member", "admin"] | None = None


class IssueCardsIn(InputModel):
    yuan: int = 10
    count: int = Field(default=1, ge=1, le=50)


# ---------------- Route Registration ----------------
def register_routes(app: FastAPI) -> None:
    auth_router = APIRouter(prefix="/api/auth", tags=["auth"])
    billing_router = APIRouter(prefix="/api/credits", tags=["credits"])
    admin_router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])

    def _mutation_guard(request: Request) -> None:
        loopback = {"127.0.0.1", "::1", "localhost", "testclient"}
        client_host = request.client.host if request.client else ""
        if not _is_https(request) and client_host not in loopback:
            raise HTTPException(403, "公网认证操作需要使用 HTTPS")
        if request.headers.get("content-type", "").split(";")[0].lower() != "application/json":
            raise HTTPException(403, "请通过工作台页面提交")
        if request.headers.get("sec-fetch-site") == "cross-site":
            raise HTTPException(403, "禁止跨站提交")

    def _consume_sms(phone: str, body: Proof, purpose: str) -> None:
        svc = VerificationService()
        db = get_db()
        ident = (body.challenge, phone, purpose)
        cutoff = int(time.time()) - 300
        if not db.execute(
            "UPDATE phone_challenges SET attempts = attempts - 1 WHERE id = ? AND phone = ? AND purpose = ? AND state = 'ready' AND attempts > 0 AND created > ?",
            (*ident, cutoff),
        ):
            raise HTTPException(400, "验证码无效、已使用或已过期")
        if not svc.verify(phone, body.challenge, body.code):
            raise HTTPException(400, "验证码错误，请重新核对")
        if not db.execute(
            "UPDATE phone_challenges SET state = 'used' WHERE id = ? AND phone = ? AND purpose = ? AND state = 'ready' AND created > ?",
            (*ident, cutoff),
        ):
            raise HTTPException(400, "验证码无效或已使用")

    @auth_router.get("/session")
    def auth_session(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        member = current_member(request)
        cred = credit_summary(member["id"]) if member else None
        if cred is not None and member is not None:
            cred["trial"] = trial_status(member)
        return {
            "user": public_member(member),
            "credit": cred,
            "configured": all(sms_settings()) and PnvsClient is not None,
            "voucher_configured": bool(os.environ.get("WORKBENCH_VOUCHER_SECRET", "").strip()),
            "shop_url": SHOP_URL,
        }

    @auth_router.post("/code", dependencies=[Depends(_mutation_guard)])
    def send_code(body: CodeRequest, request: Request):
        svc = VerificationService()
        phone = body.phone
        now = int(time.time())
        ip_hash = _digest(_client_ip(request))
        challenge = secrets.token_hex(16)
        db = get_db()
        with db.transaction() as conn:
            conn.execute("DELETE FROM phone_challenges WHERE created <= ?", (now - 86400,))
            last, daily = conn.execute(
                "SELECT MAX(created), COUNT(*) FROM phone_challenges WHERE phone = ?", (phone,)
            ).fetchone()
            if last is not None and last + 60 > now:
                wait = last + 60 - now
                raise HTTPException(429, f"请在 {wait} 秒后重发", {"Retry-After": str(wait)})
            if daily >= 5 or conn.execute("SELECT COUNT(*) FROM phone_challenges WHERE ip = ? AND created > ?", (ip_hash, now - 3600)).fetchone()[0] >= 15:
                raise HTTPException(429, "短信请求已达上限，请稍后再试")
            conn.execute("UPDATE phone_challenges SET state = 'closed' WHERE phone = ?", (phone,))
            conn.execute(
                "INSERT INTO phone_challenges(id, phone, ip, created, attempts, state, purpose) VALUES(?,?,?,?,5,'pending',?)",
                (challenge, phone, ip_hash, now, body.purpose),
            )
        svc.send(phone, challenge)
        db.execute("UPDATE phone_challenges SET state = 'ready' WHERE id = ? AND state = 'pending'", (challenge,))
        out: dict[str, Any] = {"challenge": challenge, "retry_after": 60}
        if svc.dev_mode:
            out["dev_code"] = "123456"
        return out

    @auth_router.post("/register", status_code=201, dependencies=[Depends(_mutation_guard)])
    def register(body: Registration, request: Request, response: Response):
        if body.username.lower() == ADMIN_USERNAME:
            raise HTTPException(409, "该用户名为系统保留")
        _consume_sms(body.phone, body, "register")
        encoded = hasher.hash(body.password.get_secret_value())
        try:
            with get_db().transaction() as conn:
                res = conn.execute(
                    """INSERT INTO phone_accounts(phone, created, username, password_hash) VALUES(?,?,?,?)
                       ON CONFLICT(phone) DO UPDATE SET username = excluded.username, password_hash = excluded.password_hash
                       WHERE phone_accounts.username IS NULL AND phone_accounts.password_hash IS NULL""",
                    (body.phone, int(time.time()), body.username, encoded),
                )
                if not res.rowcount:
                    raise HTTPException(409, "该手机号已注册，请直接登录")
                conn.execute("DELETE FROM phone_sessions WHERE phone = ?", (body.phone,))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "用户名已被占用，请换一个") from None
        if not get_db().query_one("SELECT 1 FROM credit_grants WHERE user_id = ?", (body.phone,)):
            grant_credit(body.phone, SIGNUP_GRANT_MICRO, "新用户注册赠送 5 积分")
        return _issue_session(body.phone, request, response)

    @auth_router.post("/verify", dependencies=[Depends(_mutation_guard)])
    def sms_login(body: SMSLogin, request: Request, response: Response):
        _consume_sms(body.phone, body, "login")
        youju_adm = _lookup_youju_admin(body.phone)
        if youju_adm:
            _sync_youju_admin_local(youju_adm)
        return _issue_session(body.phone, request, response)

    @auth_router.post("/password", dependencies=[Depends(_mutation_guard)])
    def password_login(body: PasswordLogin, request: Request, response: Response):
        ident = body.identifier.strip()
        if ident.lower() == ADMIN_USERNAME:
            h = _admin_hash()
            _verify_hash(h or _DUMMY_HASH, f"admin:{ADMIN_USERNAME}", body.password.get_secret_value(), request, "管理员密码错误或未配置")
            if not h:
                raise HTTPException(401, "管理员密码错误")
            return _issue_admin_session(request, response)
        youju_adm = _lookup_youju_admin(ident)
        if youju_adm:
            _verify_hash(youju_adm["password_hash"], f"member:{ident.lower()}", body.password.get_secret_value(), request, "手机号/用户名或密码错误")
            _sync_youju_admin_local(youju_adm)
            return _issue_session(str(youju_adm["phone"]), request, response)
        row = get_db().query_one(
            "SELECT phone, password_hash, disabled FROM phone_accounts WHERE (phone = ? OR lower(username) = lower(?)) AND password_hash IS NOT NULL",
            (ident, ident),
        )
        _verify_hash(row["password_hash"] if row else None, f"member:{ident.lower()}", body.password.get_secret_value(), request, "手机号/用户名或密码错误")
        if row["disabled"]:  # type: ignore[index]
            raise HTTPException(403, "该账号已被停用，请联系管理员")
        return _issue_session(row["phone"], request, response)  # type: ignore[index]

    @auth_router.post("/password/reset", dependencies=[Depends(_mutation_guard)])
    def reset_password(body: PasswordReset, request: Request, response: Response):
        _consume_sms(body.phone, body, "reset")
        encoded = hasher.hash(body.password.get_secret_value())
        with get_db().transaction() as conn:
            res = conn.execute("UPDATE phone_accounts SET password_hash = ? WHERE phone = ? AND username IS NOT NULL", (encoded, body.phone))
            if not res.rowcount:
                raise HTTPException(404, "该手机号尚未注册")
            conn.execute("DELETE FROM phone_sessions WHERE phone = ?", (body.phone,))
        return _issue_session(body.phone, request, response)

    @auth_router.post("/password/change", dependencies=[Depends(_mutation_guard)])
    def change_password(body: PasswordChange, request: Request, response: Response):
        member = require_member(request)
        if not member.get("phone"):
            raise HTTPException(400, "内置管理员密码由服务器配置管理")
        phone = str(member["phone"])
        if body.current_password is not None:
            row = get_db().query_one("SELECT password_hash FROM phone_accounts WHERE phone = ?", (phone,))
            _verify_hash(row["password_hash"] if row else None, f"member:{phone}", body.current_password.get_secret_value(), request, "当前密码错误")
        else:
            if body.phone != phone:
                raise HTTPException(400, "手机号与当前账号不一致")
            _consume_sms(phone, Proof(challenge=body.challenge or "", code=body.code or ""), "reset")
        encoded = hasher.hash(body.new_password.get_secret_value())
        cur_hash = _digest(request.cookies.get(COOKIE, ""))
        with get_db().transaction() as conn:
            conn.execute("UPDATE phone_accounts SET password_hash = ? WHERE phone = ?", (encoded, phone))
            conn.execute("DELETE FROM phone_sessions WHERE phone = ? AND token_hash != ?", (phone, cur_hash))
        return {"ok": True}

    @auth_router.post("/admin", dependencies=[Depends(_mutation_guard)])
    def admin_login(body: AdminLogin, request: Request, response: Response):
        ident = body.username.strip()
        if ident.lower() == ADMIN_USERNAME:
            h = _admin_hash()
            if not h:
                _verify_hash(_DUMMY_HASH, f"admin:{ADMIN_USERNAME}", body.password.get_secret_value(), request, "管理员账号或密码错误")
            _verify_hash(h, f"admin:{ADMIN_USERNAME}", body.password.get_secret_value(), request, "管理员账号或密码错误")
            return _issue_admin_session(request, response)

        youju_adm = _lookup_youju_admin(ident)
        if youju_adm:
            _verify_hash(youju_adm["password_hash"], f"admin:{youju_adm['phone']}", body.password.get_secret_value(), request, "管理员账号或密码错误")
            _sync_youju_admin_local(youju_adm)
            return _issue_session(str(youju_adm["phone"]), request, response)

        local_adm = get_db().query_one(
            "SELECT phone, password_hash, disabled FROM phone_accounts WHERE (phone = ? OR lower(username) = lower(?)) AND role = 'admin' AND password_hash IS NOT NULL",
            (ident, ident),
        )
        _verify_hash(local_adm["password_hash"] if local_adm else None, f"admin:{ident.lower()}", body.password.get_secret_value(), request, "管理员账号或密码错误")
        if local_adm and local_adm["disabled"]:
            raise HTTPException(403, "该管理员账号已停用")
        return _issue_session(str(local_adm["phone"]), request, response)  # type: ignore[index]

    @auth_router.post("/logout", status_code=204, dependencies=[Depends(_mutation_guard)])
    def logout(request: Request, response: Response):
        hashed = _digest(request.cookies.get(COOKIE, ""))
        get_db().execute("DELETE FROM phone_sessions WHERE token_hash = ?", (hashed,))
        get_db().execute("DELETE FROM admin_sessions WHERE token_hash = ?", (hashed,))
        response.delete_cookie(COOKIE, path="/", httponly=True, samesite="lax", secure=_is_https(request))

    # ---- Billing & Credits ----
    @billing_router.get("/me")
    def my_credits(member=Depends(require_member)):
        data = credit_summary(member["id"])
        data["trial"] = trial_status(member)
        data["pricing"] = {
            "ai_gemini": PRICE_AI_GEMINI_MICRO,
            "render_30fps": PRICE_RENDER_30_MICRO,
            "render_60fps": PRICE_RENDER_60_MICRO,
        }
        return data

    @billing_router.get("/redemptions")
    def redemptions_and_usage(member=Depends(require_member)):
        uid = member["id"]
        grants = get_db().query(
            "SELECT id, amount_micro, reason, created_at, created_by FROM credit_grants WHERE user_id = ? ORDER BY created_at DESC LIMIT 40",
            (uid,),
        )
        usages = get_db().query(
            "SELECT id, action, model, cost_micro, detail, created_at FROM usage_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 40",
            (uid,),
        )
        return {"grants": grants, "usages": usages}

    @billing_router.get("/usage")
    def billing_usage(days: int = Query(30, ge=1, le=365), member=Depends(require_member)):
        uid = member["id"]
        bj_tz = timezone(timedelta(hours=8))
        since_dt = datetime.now(timezone.utc) - timedelta(days=days)
        cutoff = since_dt.isoformat(timespec="seconds")
        rows = get_db().query(
            "SELECT id, action, model, cost_micro, detail, created_at FROM usage_events WHERE user_id = ? AND created_at >= ? ORDER BY created_at DESC",
            (uid, cutoff),
        )
        by_action_map: dict[str, dict[str, Any]] = {}
        by_day_map: dict[str, dict[str, Any]] = {}
        total_cost = 0
        for r in rows:
            act = r["action"] or "other"
            cost = int(r["cost_micro"] or 0)
            total_cost += cost
            a_item = by_action_map.setdefault(act, {"action": act, "calls": 0, "cost_micro": 0})
            a_item["calls"] += 1
            a_item["cost_micro"] += cost
            try:
                day_key = datetime.fromisoformat(str(r["created_at"])).astimezone(bj_tz).strftime("%Y-%m-%d")
            except Exception:
                day_key = str(r["created_at"])[:10]
            d_item = by_day_map.setdefault(day_key, {"day": day_key, "calls": 0, "cost_micro": 0})
            d_item["calls"] += 1
            d_item["cost_micro"] += cost
        grants = get_db().query(
            "SELECT id, amount_micro, reason, created_at, created_by FROM credit_grants WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
            (uid,),
        )
        cred = credit_summary(uid)
        cred["trial"] = trial_status(member)
        return {
            "days": days,
            "credit": cred,
            "total": {"calls": len(rows), "cost_micro": total_cost},
            "by_action": sorted(by_action_map.values(), key=lambda x: (-x["cost_micro"], -x["calls"])),
            "by_day": sorted(by_day_map.values(), key=lambda x: x["day"], reverse=True),
            "recent": rows[:50],
            "grants": grants,
        }

    @billing_router.post("/redemptions")
    def redeem_voucher(body: RedeemIn, member=Depends(require_member)):
        amount, _ = redeem_card(member["id"], body.code)
        data = credit_summary(member["id"])
        data["trial"] = trial_status(member)
        return {"amount_micro": amount, "credit": data}

    # ---- Admin Console ----
    @admin_router.get("/overview")
    def admin_overview():
        db, now = get_db(), int(time.time())
        one = lambda sql, args=(): (db.query_one(sql, args) or {}).get("n") or 0  # noqa: E731
        users = {
            "total": one("SELECT COUNT(*) AS n FROM phone_accounts WHERE username IS NOT NULL"),
            "online": one("SELECT COUNT(*) AS n FROM phone_accounts WHERE disabled = 0 AND last_seen > ?", (now - 300,)),
            "disabled": one("SELECT COUNT(*) AS n FROM phone_accounts WHERE disabled = 1"),
        }
        usage_total = one("SELECT COALESCE(SUM(cost_micro), 0) AS n FROM usage_events")
        usage_calls = one("SELECT COUNT(*) AS n FROM usage_events")
        granted_total = one("SELECT COALESCE(SUM(amount_micro), 0) AS n FROM credit_grants")
        cards_unused = one("SELECT COUNT(*) AS n FROM local_credit_cards WHERE grant_id IS NULL")
        cards_used = one("SELECT COUNT(*) AS n FROM local_credit_cards WHERE grant_id IS NOT NULL")
        recent_usages = db.query(
            """SELECT u.id, u.user_id, COALESCE(a.username, u.user_id) AS username, u.action, u.model, u.cost_micro, u.detail, u.created_at
               FROM usage_events u
               LEFT JOIN phone_accounts a ON a.phone = u.user_id
               ORDER BY u.created_at DESC LIMIT 40"""
        )
        return {
            "users": users,
            "usage_total_micro": usage_total,
            "usage_calls": usage_calls,
            "granted_total_micro": granted_total,
            "cards_unused": cards_unused,
            "cards_used": cards_used,
            "youju_sync_ready": bool(_youju_db_path()),
            "recent_usages": recent_usages,
        }

    @admin_router.get("/users")
    def admin_users():
        now = int(time.time())
        rows = get_db().query("SELECT phone, username, created, disabled, last_seen, last_login, role FROM phone_accounts WHERE username IS NOT NULL ORDER BY COALESCE(last_seen, created) DESC")
        out = []
        for r in rows:
            item = dict(r)
            item["status"] = "disabled" if item["disabled"] else ("online" if item["last_seen"] and item["last_seen"] > now - 300 else "offline")
            item["credit"] = credit_summary(item["phone"])
            out.append(item)
        return out

    @admin_router.post("/users/{phone}/credits")
    def admin_add_credit(phone: str, body: AdminCreditIn, admin=Depends(require_admin)):
        acc = get_db().query_one("SELECT phone FROM phone_accounts WHERE phone = ?", (phone,))
        if not acc:
            raise HTTPException(404, "用户不存在")
        micro = int(round(body.amount_yuan * 1_000_000))
        if micro == 0:
            raise HTTPException(422, "金额不能为 0")
        grant_credit(phone, micro, body.note.strip() or ("管理员充值" if micro > 0 else "管理员扣减"), by=admin["id"])
        return {"ok": True, "credit": credit_summary(phone)}

    @admin_router.patch("/users/{phone}")
    def admin_patch_user(phone: str, body: AdminUserPatch):
        acc = get_db().query_one("SELECT phone FROM phone_accounts WHERE phone = ?", (phone,))
        if not acc:
            raise HTTPException(404, "用户不存在")
        if body.disabled is not None:
            get_db().execute("UPDATE phone_accounts SET disabled = ? WHERE phone = ?", (1 if body.disabled else 0, phone))
            if body.disabled:
                get_db().execute("DELETE FROM phone_sessions WHERE phone = ?", (phone,))
        if body.role is not None:
            get_db().execute("UPDATE phone_accounts SET role = ? WHERE phone = ?", (body.role, phone))
        return {"ok": True}

    @admin_router.post("/users/{phone}/logout")
    def admin_force_logout(phone: str):
        acc = get_db().query_one("SELECT phone FROM phone_accounts WHERE phone = ?", (phone,))
        if not acc:
            raise HTTPException(404, "用户不存在")
        get_db().execute("DELETE FROM phone_sessions WHERE phone = ?", (phone,))
        return {"ok": True}

    @admin_router.get("/cards")
    def admin_cards():
        rows = get_db().query(
            """SELECT c.code_hash, c.yuan, c.grant_id, c.created_at,
                      g.created_at AS redeemed_at, COALESCE(a.username, g.user_id) AS redeemed_by
               FROM local_credit_cards c
               LEFT JOIN credit_grants g ON g.id = c.grant_id
               LEFT JOIN phone_accounts a ON a.phone = g.user_id
               ORDER BY c.created_at DESC LIMIT 100"""
        )
        return [
            {
                "code_preview": str(r["code_hash"])[:8],
                "yuan": r["yuan"],
                "status": "used" if r["grant_id"] else "unused",
                "created_at": r["created_at"],
                "redeemed_at": r["redeemed_at"],
                "redeemed_by": r["redeemed_by"],
            }
            for r in rows
        ]

    @admin_router.post("/cards/issue")
    def admin_issue_cards(body: IssueCardsIn):
        codes = issue_local_cards(body.yuan, body.count)
        return {"ok": True, "yuan": body.yuan, "codes": codes}

    app.include_router(auth_router)
    app.include_router(billing_router)
    app.include_router(admin_router)
