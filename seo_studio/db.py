"""Local SQLite storage. No server, no login, no setup — the database file is
created automatically next to the package on first use.

Override the location with the SEO_STUDIO_HOME environment variable.
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import uuid
from typing import Any, Dict, Iterable, List, Optional

_LOCK = threading.Lock()
_HOME: Optional[str] = None


def data_home() -> str:
    """Base directory for the local database and generated reports."""
    global _HOME
    if _HOME is None:
        _HOME = os.environ.get("SEO_STUDIO_HOME") or os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"
        )
    os.makedirs(_HOME, exist_ok=True)
    return _HOME


def set_data_home(path: str) -> None:
    global _HOME
    _HOME = os.path.abspath(path)
    os.makedirs(_HOME, exist_ok=True)


def db_path() -> str:
    return os.path.join(data_home(), "seostudio.db")


def reports_dir() -> str:
    p = os.path.join(data_home(), "reports")
    os.makedirs(p, exist_ok=True)
    return p


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(db_path(), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS audits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    max_pages INTEGER NOT NULL DEFAULT 25,
    status TEXT NOT NULL DEFAULT 'pending',
    progress INTEGER NOT NULL DEFAULT 0,
    progress_total INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    score REAL,
    grade TEXT,
    created_at REAL NOT NULL,
    completed_at REAL,
    data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS keyword_sets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    seed TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'seed',
    created_at REAL NOT NULL,
    data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    keyword TEXT NOT NULL DEFAULT '',
    meta_desc TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    score REAL,
    data TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS plan_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    cluster TEXT NOT NULL,
    title TEXT NOT NULL,
    keywords TEXT NOT NULL DEFAULT '[]',
    item_type TEXT NOT NULL DEFAULT 'supporting',
    stage TEXT NOT NULL DEFAULT 'planned',
    due_date TEXT,
    order_index INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS monetization_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
    inputs TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL,
    data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    fmt TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    progress INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    result_id INTEGER,
    error TEXT,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
"""


def init_db() -> None:
    with _LOCK:
        conn = get_conn()
        try:
            conn.executescript(SCHEMA)
            conn.commit()
        finally:
            conn.close()


def _now() -> float:
    return time.time()


# ── projects ─────────────────────────────────────────────────────────────────

def create_project(name: str, url: str, notes: str = "") -> Dict[str, Any]:
    init_db()
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO projects (name, url, notes, created_at) VALUES (?,?,?,?)",
            (name.strip(), url.strip(), notes.strip(), _now()),
        )
        conn.commit()
        pid = cur.lastrowid
    finally:
        conn.close()
    return get_project(pid)  # type: ignore[return-value]


def update_project(pid: int, name: Optional[str] = None, url: Optional[str] = None, notes: Optional[str] = None) -> bool:
    conn = get_conn()
    try:
        fields, vals = [], []
        if name is not None:
            fields.append("name=?")
            vals.append(name)
        if url is not None:
            fields.append("url=?")
            vals.append(url)
        if notes is not None:
            fields.append("notes=?")
            vals.append(notes)
        if not fields:
            return False
        vals.append(pid)
        conn.execute(f"UPDATE projects SET {', '.join(fields)} WHERE id=?", vals)
        conn.commit()
        return True
    finally:
        conn.close()


def delete_project(pid: int) -> bool:
    conn = get_conn()
    try:
        conn.execute("DELETE FROM projects WHERE id=?", (pid,))
        conn.commit()
        return True
    finally:
        conn.close()


def get_project(pid: int) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def list_projects() -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM projects ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ── audits ───────────────────────────────────────────────────────────────────

def create_audit(project_id: Optional[int], target: str, max_pages: int) -> int:
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO audits (project_id, target, max_pages, status, progress, progress_total, created_at) "
            "VALUES (?,?,?,'running',0,0,?)",
            (project_id, target, max_pages, _now()),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def update_audit_progress(audit_id: int, progress: int, total: int, message: str = "") -> None:
    with _LOCK:
        conn = get_conn()
        try:
            conn.execute(
                "UPDATE audits SET progress=?, progress_total=?, message=? WHERE id=?",
                (progress, total, message, audit_id),
            )
            conn.commit()
        finally:
            conn.close()


def complete_audit(audit_id: int, data: Dict[str, Any], score: Optional[float], grade: Optional[str], error: Optional[str] = None) -> None:
    payload = json.dumps(data)
    with _LOCK:
        conn = get_conn()
        try:
            if error:
                conn.execute(
                    "UPDATE audits SET status='failed', message=?, completed_at=?, data=? WHERE id=?",
                    (error, _now(), payload, audit_id),
                )
            else:
                conn.execute(
                    "UPDATE audits SET status='completed', score=?, grade=?, message='', progress=?, "
                    "progress_total=?, completed_at=?, data=? WHERE id=?",
                    (score, grade, data.get("progress_total", data.get("progress", 0)), data.get("progress", 0), _now(), payload, audit_id),
                )
            conn.commit()
        finally:
            conn.close()


def get_audit(audit_id: int) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM audits WHERE id=?", (audit_id,)).fetchone()
        if not row:
            return None
        audit = dict(row)
        audit["data"] = json.loads(audit["data"] or "{}")
        return audit
    finally:
        conn.close()


def list_audits(project_id: Optional[int] = None, limit: int = 50) -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        if project_id:
            rows = conn.execute(
                "SELECT id, project_id, target, status, progress, progress_total, message, score, grade, "
                "created_at, completed_at, max_pages FROM audits WHERE project_id=? ORDER BY created_at DESC LIMIT ?",
                (project_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, project_id, target, status, progress, progress_total, message, score, grade, "
                "created_at, completed_at, max_pages FROM audits ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ── keyword sets ─────────────────────────────────────────────────────────────

def save_keyword_set(project_id: Optional[int], seed: str, source: str, data: Dict[str, Any]) -> int:
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO keyword_sets (project_id, seed, source, created_at, data) VALUES (?,?,?,?,?)",
            (project_id, seed, source, _now(), json.dumps(data)),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def list_keyword_sets(project_id: Optional[int] = None, limit: int = 25) -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        if project_id:
            rows = conn.execute(
                "SELECT * FROM keyword_sets WHERE project_id=? ORDER BY created_at DESC LIMIT ?",
                (project_id, limit),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM keyword_sets ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["data"] = json.loads(d["data"] or "{}")
            out.append(d)
        return out
    finally:
        conn.close()


# ── articles ─────────────────────────────────────────────────────────────────

def save_article(
    project_id: Optional[int], title: str, content: str, keyword: str, meta_desc: str,
    score: Optional[float], data: Dict[str, Any], article_id: Optional[int] = None
) -> int:
    """Insert or update an article. This is the working save the optimizer uses."""
    conn = get_conn()
    try:
        if article_id:
            conn.execute(
                "UPDATE articles SET title=?, content=?, keyword=?, meta_desc=?, score=?, data=?, updated_at=? WHERE id=?",
                (title, content, keyword, meta_desc, score, json.dumps(data), _now(), article_id),
            )
            conn.commit()
            return article_id
        cur = conn.execute(
            "INSERT INTO articles (project_id, title, keyword, meta_desc, content, score, data, created_at, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (project_id, title, keyword, meta_desc, content, score, json.dumps(data), _now(), _now()),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def get_article(article_id: int) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM articles WHERE id=?", (article_id,)).fetchone()
        if not row:
            return None
        a = dict(row)
        a["data"] = json.loads(a["data"] or "{}")
        return a
    finally:
        conn.close()


def list_articles(project_id: Optional[int] = None) -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        if project_id:
            rows = conn.execute(
                "SELECT id, project_id, title, keyword, meta_desc, score, created_at, updated_at, length(content) AS content_len "
                "FROM articles WHERE project_id=? ORDER BY updated_at DESC",
                (project_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, project_id, title, keyword, meta_desc, score, created_at, updated_at, length(content) AS content_len "
                "FROM articles ORDER BY updated_at DESC"
            ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def delete_article(article_id: int) -> bool:
    conn = get_conn()
    try:
        conn.execute("DELETE FROM articles WHERE id=?", (article_id,))
        conn.commit()
        return True
    finally:
        conn.close()


# ── plan items ───────────────────────────────────────────────────────────────

def save_plan_items(project_id: int, items: Iterable[Dict[str, Any]], replace: bool = True) -> List[int]:
    conn = get_conn()
    ids: List[int] = []
    try:
        if replace:
            conn.execute("DELETE FROM plan_items WHERE project_id=?", (project_id,))
        for i, it in enumerate(items):
            cur = conn.execute(
                "INSERT INTO plan_items (project_id, cluster, title, keywords, item_type, stage, due_date, order_index, notes, created_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?)",
                (
                    project_id, it["cluster"], it["title"], json.dumps(it.get("keywords", [])),
                    it.get("item_type", "supporting"), it.get("stage", "planned"),
                    it.get("due_date"), i, it.get("notes", ""), _now(),
                ),
            )
            ids.append(int(cur.lastrowid))
        conn.commit()
        return ids
    finally:
        conn.close()


def list_plan_items(project_id: int) -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM plan_items WHERE project_id=? ORDER BY order_index", (project_id,)
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["keywords"] = json.loads(d["keywords"] or "[]")
            out.append(d)
        return out
    finally:
        conn.close()


def update_plan_item(item_id: int, stage: Optional[str] = None, due_date: Optional[str] = None, notes: Optional[str] = None) -> bool:
    conn = get_conn()
    try:
        fields, vals = [], []
        if stage is not None:
            fields.append("stage=?")
            vals.append(stage)
        if due_date is not None:
            fields.append("due_date=?")
            vals.append(due_date)
        if notes is not None:
            fields.append("notes=?")
            vals.append(notes)
        if not fields:
            return False
        vals.append(item_id)
        conn.execute(f"UPDATE plan_items SET {', '.join(fields)} WHERE id=?", vals)
        conn.commit()
        return True
    finally:
        conn.close()


def delete_plan_item(item_id: int) -> bool:
    conn = get_conn()
    try:
        conn.execute("DELETE FROM plan_items WHERE id=?", (item_id,))
        conn.commit()
        return True
    finally:
        conn.close()


# ── monetization reports ─────────────────────────────────────────────────────

def save_monetization_report(project_id: Optional[int], audit_id: Optional[int], inputs: Dict[str, Any], data: Dict[str, Any]) -> int:
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO monetization_reports (project_id, audit_id, inputs, created_at, data) VALUES (?,?,?,?,?)",
            (project_id, audit_id, json.dumps(inputs), _now(), json.dumps(data)),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def list_monetization_reports(project_id: Optional[int] = None, limit: int = 10) -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        if project_id:
            rows = conn.execute(
                "SELECT * FROM monetization_reports WHERE project_id=? ORDER BY created_at DESC LIMIT ?",
                (project_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM monetization_reports ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["data"] = json.loads(d["data"] or "{}")
            d["inputs"] = json.loads(d["inputs"] or "{}")
            out.append(d)
        return out
    finally:
        conn.close()


# ── reports (generated files) ────────────────────────────────────────────────

def register_report(project_id: Optional[int], audit_id: Optional[int], kind: str, fmt: str, path: str) -> int:
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO reports (project_id, audit_id, kind, fmt, path, created_at) VALUES (?,?,?,?,?,?)",
            (project_id, audit_id, kind, fmt, path, _now()),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def list_reports(project_id: Optional[int] = None, limit: int = 100) -> List[Dict[str, Any]]:
    init_db()
    conn = get_conn()
    try:
        if project_id:
            rows = conn.execute(
                "SELECT * FROM reports WHERE project_id=? ORDER BY created_at DESC LIMIT ?", (project_id, limit)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM reports ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ── jobs ─────────────────────────────────────────────────────────────────────

def create_job(kind: str, total: int = 0) -> str:
    jid = str(uuid.uuid4())
    conn = get_conn()
    try:
        conn.execute(
            "INSERT INTO jobs (id, kind, status, progress, total, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
            (jid, kind, "running", 0, total, _now(), _now()),
        )
        conn.commit()
    finally:
        conn.close()
    return jid


def update_job(jid: str, progress: Optional[int] = None, total: Optional[int] = None,
               message: Optional[str] = None, status: Optional[str] = None,
               result_id: Optional[int] = None, error: Optional[str] = None) -> None:
    with _LOCK:
        conn = get_conn()
        try:
            fields = ["updated_at=?"]
            vals: List[Any] = [_now()]
            if progress is not None:
                fields.append("progress=?")
                vals.append(progress)
            if total is not None:
                fields.append("total=?")
                vals.append(total)
            if message is not None:
                fields.append("message=?")
                vals.append(message)
            if status is not None:
                fields.append("status=?")
                vals.append(status)
            if result_id is not None:
                fields.append("result_id=?")
                vals.append(result_id)
            if error is not None:
                fields.append("error=?")
                vals.append(error)
            vals.append(jid)
            conn.execute(f"UPDATE jobs SET {', '.join(fields)} WHERE id=?", vals)
            conn.commit()
        finally:
            conn.close()


def get_job(jid: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM jobs WHERE id=?", (jid,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()
