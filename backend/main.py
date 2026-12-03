
import os
import time
import uuid
import json
import hmac
import base64
import secrets
import hashlib
from contextlib import contextmanager

import psycopg
from fastapi import FastAPI, HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, Field

app = FastAPI(title="اوستا یار", version="1.0.0")
security = HTTPBearer()

DATABASE_URL = os.getenv("DATABASE_URL")
TOKEN_SECRET = os.getenv("TOKEN_SECRET")


@contextmanager
def db():
    if not DATABASE_URL:
        raise HTTPException(503, "Database not configured")
    url = DATABASE_URL.replace("postgres://", "postgresql://", 1)
    conn = psycopg.connect(url)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.on_event("startup")
def startup():
    if not DATABASE_URL:
        return
    with db() as conn:
        conn.execute("""
        CREATE TABLE IF NOT EXISTS tenants (
            id UUID PRIMARY KEY,
            invite_code TEXT UNIQUE NOT NULL
        )""")
        conn.execute("""
        CREATE TABLE IF NOT EXISTS app_users (
            id SERIAL PRIMARY KEY,
            tenant_id UUID NOT NULL REFERENCES tenants(id),
            name TEXT NOT NULL,
            phone TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )""")
        conn.execute("""
        CREATE TABLE IF NOT EXISTS projects (
            id SERIAL PRIMARY KEY,
            tenant_id UUID NOT NULL REFERENCES tenants(id),
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            contract_amount BIGINT DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )""")
        conn.execute("""
        CREATE TABLE IF NOT EXISTS attendance (
            id SERIAL PRIMARY KEY,
            tenant_id UUID NOT NULL,
            project_id INTEGER REFERENCES projects(id),
            worker_id INTEGER NOT NULL REFERENCES app_users(id),
            work_date DATE NOT NULL,
            status TEXT NOT NULL,
            work_hours NUMERIC(5,2) DEFAULT 8,
            daily_wage BIGINT DEFAULT 0,
            description TEXT DEFAULT ''
        )""")
        conn.execute("""
        CREATE TABLE IF NOT EXISTS payments (
            id SERIAL PRIMARY KEY,
            tenant_id UUID NOT NULL,
            project_id INTEGER REFERENCES projects(id),
            worker_id INTEGER NOT NULL REFERENCES app_users(id),
            amount BIGINT NOT NULL,
            payment_type TEXT NOT NULL,
            payment_date DATE NOT NULL,
            description TEXT DEFAULT ''
        )""")


class RegisterData(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=8, max_length=20)
    password: str = Field(min_length=8)
    role: str
    invite_code: str | None = None


class LoginData(BaseModel):
    phone: str
    password: str


class ProjectData(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str = ""
    contract_amount: int = Field(default=0, ge=0)


class AttendanceData(BaseModel):
    project_id: int | None = None
    worker_id: int
    work_date: str
    status: str
    work_hours: float = Field(default=8, ge=0, le=24)
    daily_wage: int = Field(default=0, ge=0)
    description: str = ""


class PaymentData(BaseModel):
    project_id: int | None = None
    worker_id: int
    amount: int = Field(gt=0)
    payment_type: str
    payment_date: str
    description: str = ""


def hash_password(password):
    salt = secrets.token_hex(16)
    hashed = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), salt.encode(), 300000
    ).hex()
    return salt + "$" + hashed


def verify_password(password, stored):
    try:
        salt, hashed = stored.split("$", 1)
        check = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), salt.encode(), 300000
        ).hex()
        return hmac.compare_digest(check, hashed)
    except Exception:
        return False


def make_token(user_id, tenant_id, role):
    if not TOKEN_SECRET:
        raise HTTPException(503, "Server security not configured")
    payload = {
        "user": user_id,
        "tenant": str(tenant_id),
        "role": role,
        "exp": int(time.time()) + 86400
    }
    body = base64.urlsafe_b64encode(
        json.dumps(payload).encode()
    ).decode().rstrip("=")
    signature = hmac.new(
        TOKEN_SECRET.encode(), body.encode(), hashlib.sha256
    ).hexdigest()
    return body + "." + signature


def current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security)
):
    if not TOKEN_SECRET:
        raise HTTPException(503, "Server security not configured")
    try:
        body, signature = credentials.credentials.split(".")
        expected = hmac.new(
            TOKEN_SECRET.encode(), body.encode(), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError()
        payload = json.loads(base64.urlsafe_b64decode(
            body + "=" * (-len(body) % 4)
        ))
        if payload["exp"] < time.time():
            raise ValueError()
        return payload
    except Exception:
        raise HTTPException(401, "Invalid or expired token")


def require_owner(user):
    if user["role"] not in ["master", "contractor"]:
        raise HTTPException(403, "Access denied")


def check_worker(conn, tenant, worker_id):
    row = conn.execute("""
        SELECT id FROM app_users
        WHERE id=%s AND tenant_id=%s AND role='worker'
    """, (worker_id, tenant)).fetchone()
    if not row:
        raise HTTPException(404, "Worker not found")


def check_project(conn, tenant, project_id):
    if project_id is None:
        return
    row = conn.execute("""
        SELECT id FROM projects
        WHERE id=%s AND tenant_id=%s
    """, (project_id, tenant)).fetchone()
    if not row:
        raise HTTPException(404, "Project not found")


@app.get("/")
def home():
    return {"message": "به اوستا یار خوش آمدی", "version": "1.0.0"}


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/register")
def register(data: RegisterData):
    if data.role not in ["master", "worker", "contractor"]:
        raise HTTPException(400, "Invalid role")

    with db() as conn:
        existing = conn.execute(
            "SELECT id FROM app_users WHERE phone=%s",
            (data.phone,)
        ).fetchone()
        if existing:
            raise HTTPException(409, "Phone already registered")

        if data.role == "worker":
            if not data.invite_code:
                raise HTTPException(400, "Invite code required")
            tenant = conn.execute(
                "SELECT id FROM tenants WHERE invite_code=%s",
                (data.invite_code,)
            ).fetchone()
            if not tenant:
                raise HTTPException(400, "Invalid invite code")
            tenant_id = tenant[0]
            invite_code = None
        else:
            tenant_id = uuid.uuid4()
            invite_code = secrets.token_urlsafe(9)
            conn.execute(
                "INSERT INTO tenants (id, invite_code) VALUES (%s,%s)",
                (tenant_id, invite_code)
            )

        user = conn.execute("""
            INSERT INTO app_users
            (tenant_id,name,phone,password_hash,role)
            VALUES (%s,%s,%s,%s,%s) RETURNING id
        """, (
            tenant_id, data.name, data.phone,
            hash_password(data.password), data.role
        )).fetchone()

        result = {"message": "ثبت نام موفق", "user_id": user[0],
                  "role": data.role}
        if invite_code:
            result["invite_code"] = invite_code
        return result


@app.post("/login")
def login(data: LoginData):
    with db() as conn:
        user = conn.execute("""
            SELECT id,name,password_hash,role,tenant_id
            FROM app_users WHERE phone=%s
        """, (data.phone,)).fetchone()

    if not user or not verify_password(data.password, user[2]):
        raise HTTPException(401, "شماره یا رمز اشتباه است")

    return {
        "access_token": make_token(user[0], user[4], user[3]),
        "token_type": "bearer",
        "name": user[1],
        "role": user[3]
    }


@app.get("/me")
def me(user=Depends(current_user)):
    return user


@app.get("/workers")
def workers(user=Depends(current_user)):
    require_owner(user)
    with db() as conn:
        rows = conn.execute("""
            SELECT id,name,phone FROM app_users
            WHERE tenant_id=%s AND role='worker'
            ORDER BY id DESC
        """, (user["tenant"],)).fetchall()
    return [{"id": r[0], "name": r[1], "phone": r[2]} for r in rows]


@app.post("/projects")
def create_project(data: ProjectData, user=Depends(current_user)):
    require_owner(user)
    with db() as conn:
        row = conn.execute("""
            INSERT INTO projects
            (tenant_id,name,description,contract_amount)
            VALUES (%s,%s,%s,%s) RETURNING id
        """, (
            user["tenant"], data.name,
            data.description, data.contract_amount
        )).fetchone()
    return {"message": "پروژه ثبت شد", "project_id": row[0]}


@app.get("/projects")
def list_projects(user=Depends(current_user)):
    with db() as conn:
        rows = conn.execute("""
            SELECT id,name,description,contract_amount
            FROM projects WHERE tenant_id=%s ORDER BY id DESC
        """, (user["tenant"],)).fetchall()
    return [
        {"id": r[0], "name": r[1],
         "description": r[2], "contract_amount": r[3]}
        for r in rows
    ]


@app.post("/attendance")
def add_attendance(data: AttendanceData, user=Depends(current_user)):
    require_owner(user)
    if data.status not in ["present", "absent", "half_day", "holiday"]:
        raise HTTPException(400, "Invalid status")

    with db() as conn:
        check_worker(conn, user["tenant"], data.worker_id)
        check_project(conn, user["tenant"], data.project_id)
        row = conn.execute("""
            INSERT INTO attendance
            (tenant_id,project_id,worker_id,work_date,status,
             work_hours,daily_wage,description)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
            RETURNING id
        """, (
            user["tenant"], data.project_id, data.worker_id,
            data.work_date, data.status, data.work_hours,
            data.daily_wage, data.description
        )).fetchone()
    return {"message": "کارکرد ثبت شد", "id": row[0]}


@app.get("/attendance")
def list_attendance(user=Depends(current_user)):
    with db() as conn:
        if user["role"] == "worker":
            rows = conn.execute("""
                SELECT id,project_id,work_date,status,work_hours,
                       daily_wage,description
                FROM attendance
                WHERE tenant_id=%s AND worker_id=%s
                ORDER BY work_date DESC
            """, (user["tenant"], user["user"])).fetchall()
        else:
            rows = conn.execute("""
                SELECT id,project_id,worker_id,work_date,status,
                       work_hours,daily_wage,description
                FROM attendance WHERE tenant_id=%s
                ORDER BY work_date DESC
            """, (user["tenant"],)).fetchall()

    return [list(r) for r in rows]


@app.post("/payments")
def add_payment(data: PaymentData, user=Depends(current_user)):
    require_owner(user)
    if data.payment_type not in ["advance", "payment", "settlement"]:
        raise HTTPException(400, "Invalid payment type")

    with db() as conn:
        check_worker(conn, user["tenant"], data.worker_id)
        check_project(conn, user["tenant"], data.project_id)
        row = conn.execute("""
            INSERT INTO payments
            (tenant_id,project_id,worker_id,amount,payment_type,
             payment_date,description)
            VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id
        """, (
            user["tenant"], data.project_id, data.worker_id,
            data.amount, data.payment_type, data.payment_date,
            data.description
        )).fetchone()
    return {"message": "پرداخت ثبت شد", "id": row[0]}


@app.get("/payments")
def list_payments(user=Depends(current_user)):
    with db() as conn:
        if user["role"] == "worker":
            rows = conn.execute("""
                SELECT id,amount,payment_type,payment_date,description
                FROM payments
                WHERE tenant_id=%s AND worker_id=%s
                ORDER BY payment_date DESC
            """, (user["tenant"], user["user"])).fetchall()
        else:
            rows = conn.execute("""
                SELECT id,worker_id,project_id,amount,payment_type,
                       payment_date,description
                FROM payments WHERE tenant_id=%s
                ORDER BY payment_date DESC
            """, (user["tenant"],)).fetchall()
    return [list(r) for r in rows]


@app.get("/report")
def report(user=Depends(current_user)):
    with db() as conn:
        if user["role"] == "worker":
            worker_id = user["user"]
            earned = conn.execute("""
                SELECT COALESCE(SUM(daily_wage),0)
                FROM attendance
                WHERE tenant_id=%s AND worker_id=%s
                  AND status IN ('present','half_day')
            """, (user["tenant"], worker_id)).fetchone()[0]
            paid = conn.execute("""
                SELECT COALESCE(SUM(amount),0)
                FROM payments
                WHERE tenant_id=%s AND worker_id=%s
            """, (user["tenant"], worker_id)).fetchone()[0]
        else:
            earned = conn.execute("""
                SELECT COALESCE(SUM(daily_wage),0)
                FROM attendance WHERE tenant_id=%s
                  AND status IN ('present','half_day')
            """, (user["tenant"],)).fetchone()[0]
            paid = conn.execute("""
                SELECT COALESCE(SUM(amount),0)
                FROM payments WHERE tenant_id=%s
            """, (user["tenant"],)).fetchone()[0]

    return {
        "total_wages": int(earned),
        "total_payments": int(paid),
        "remaining": int(earned - paid)
    }
