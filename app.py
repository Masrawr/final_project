"""Serve the F1 site and its SQLite-backed account API. Run: python app.py."""

import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time

from flask import Flask, abort, g, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

ROOT = Path(__file__).resolve().parent
COOKIE = "f1_session"
# Table/column names come only from this allowlist, never from request data.
KINDS = {"drivers": ("favorite_drivers", "driver_id"),
         "teams": ("favorite_teams", "team_id")}


def create_app(test_config=None):
    app = Flask(__name__, static_folder=None)
    app.config.update(
        DATABASE=str(ROOT / "instance" / "f1.sqlite3"),
        MAX_CONTENT_LENGTH=4096,
        COOKIE_SECURE=os.environ.get("F1_COOKIE_SECURE") == "1",
        SESSION_SECONDS=7 * 24 * 60 * 60,
        AUTH_LIMIT=20,
    )
    if test_config:
        app.config.update(test_config)

    def db():
        if "db" not in g:
            g.db = sqlite3.connect(app.config["DATABASE"], timeout=10)
            g.db.row_factory = sqlite3.Row
            g.db.execute("PRAGMA foreign_keys = ON")
        return g.db

    @app.teardown_appcontext
    def close_db(_error):
        connection = g.pop("db", None)
        if connection is not None:
            connection.close()

    with app.app_context():
        Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
        db().execute("PRAGMA journal_mode = WAL")
        db().executescript((ROOT / "schema.sql").read_text())
        catalog = json.loads((ROOT / "catalog.json").read_text())
        for kind in KINDS:
            db().executemany(
                f"INSERT INTO {kind} (id, name, image) VALUES (?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET name=excluded.name, image=excluded.image",
                [(item["id"], item["name"], item["image"]) for item in catalog[kind]],
            )
        db().commit()

    def session_hash():
        token = request.cookies.get(COOKIE, "")
        return hashlib.sha256(token.encode()).hexdigest()

    def current_session():
        if "account_session" not in g:
            g.account_session = db().execute(
                "SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?",
                (session_hash(), int(time.time())),
            ).fetchone()
        return g.account_session

    def require_user():
        session = current_session()
        if not session or session["user_id"] is None:
            abort(401, description="Please sign in to save favorites.")
        return session["user_id"]

    def favorites(user_id):
        return {kind: [row[0] for row in db().execute(
            f"SELECT {column} FROM {table} WHERE user_id = ? ORDER BY {column}",
            (user_id,),
        )] for kind, (table, column) in KINDS.items()}

    def account_payload(session):
        user = None
        if session["user_id"] is not None:
            row = db().execute("SELECT id, username FROM users WHERE id = ?",
                               (session["user_id"],)).fetchone()
            user = dict(row) if row else None
        return {"user": user, "csrfToken": session["csrf_token"],
                "favorites": favorites(user["id"]) if user else {"drivers": [], "teams": []}}

    def new_session(user_id=None, status=200):
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        csrf = secrets.token_urlsafe(32)
        duration = app.config["SESSION_SECONDS"] if user_id else 3600
        expires = int(time.time()) + duration
        with db():
            db().execute("DELETE FROM sessions WHERE token_hash = ? OR expires_at <= ?",
                         (session_hash(), int(time.time())))
            db().execute("INSERT INTO sessions VALUES (?, ?, ?, ?)",
                         (token_hash, user_id, csrf, expires))
        response = jsonify(account_payload({"user_id": user_id, "csrf_token": csrf}))
        response.status_code = status
        response.set_cookie(COOKIE, token, max_age=duration, httponly=True,
                            secure=app.config["COOKIE_SECURE"], samesite="Lax", path="/")
        return response

    @app.before_request
    def protect_writes():
        if not request.path.startswith("/api/") or request.method in {"GET", "HEAD", "OPTIONS"}:
            return
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            abort(403, description="Please submit this request from the F1 site.")
        origin = request.headers.get("Origin")
        if origin and origin != request.host_url.rstrip("/"):
            abort(403, description="Please submit this request from the F1 site.")
        session = current_session()
        if not session:
            abort(401, description="Your session expired. Reload the page and sign in again.")
        supplied = request.headers.get("X-CSRF-Token", "")
        if not secrets.compare_digest(supplied.encode(), session["csrf_token"].encode()):
            abort(403, description="Your session changed. Reload the page and try again.")

    @app.after_request
    def response_headers(response):
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        return response

    @app.errorhandler(HTTPException)
    def http_error(error):
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error

    @app.get("/api/session")
    def get_session():
        session = current_session()
        return jsonify(account_payload(session)) if session else new_session()

    @app.get("/api/catalog")
    def get_catalog():
        return jsonify({kind: [dict(row) for row in db().execute(
            f"SELECT id, name, image FROM {kind} ORDER BY name"
        )] for kind in KINDS})

    def credentials():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            abort(400, description="Send a username and password.")
        username, password = body.get("username"), body.get("password")
        if not isinstance(username, str) or not isinstance(password, str):
            abort(400, description="Enter a username and password.")
        username = username.strip()
        if not re.fullmatch(r"[A-Za-z0-9_]{3,30}", username):
            abort(400, description="Use 3–30 letters, numbers, or underscores for your username.")
        if not 10 <= len(password) <= 128:
            abort(400, description="Use a password between 10 and 128 characters.")
        return username, password

    def throttle(username):
        now = int(time.time())
        ip = request.remote_addr or "unknown"
        # Persistent limits cover both an account and a source address.
        with db():
            db().execute("DELETE FROM auth_attempts WHERE attempted_at < ?", (now - 900,))
            count = db().execute(
                "SELECT COUNT(*) FROM auth_attempts WHERE ip = ? OR username = ?",
                (ip, username.lower()),
            ).fetchone()[0]
            if count >= app.config["AUTH_LIMIT"]:
                abort(429, description="Too many sign-in attempts. Try again in 15 minutes.")
            db().execute("INSERT INTO auth_attempts (ip, username, attempted_at) VALUES (?, ?, ?)",
                         (ip, username.lower(), now))

    @app.post("/api/register")
    def register():
        username, password = credentials()
        throttle(username)
        password_hash = generate_password_hash(password, method="scrypt")
        try:
            with db():
                user_id = db().execute(
                    "INSERT INTO users (username, password_hash) VALUES (?, ?)",
                    (username, password_hash),
                ).lastrowid
        except sqlite3.IntegrityError:
            abort(409, description="That username is already taken. Choose another or sign in.")
        return new_session(user_id, 201)

    # A missing username still performs password hashing to reduce timing differences.
    dummy_hash = generate_password_hash(secrets.token_urlsafe(32), method="scrypt")

    @app.post("/api/login")
    def login():
        username, password = credentials()
        throttle(username)
        user = db().execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        valid = check_password_hash(user["password_hash"] if user else dummy_hash, password)
        if not user or not valid:
            abort(401, description="Incorrect username or password.")
        return new_session(user["id"])

    @app.post("/api/logout")
    def logout():
        return new_session()

    @app.route("/api/favorites/<kind>/<item_id>", methods=["PUT", "DELETE"])
    def change_favorite(kind, item_id):
        user_id = require_user()
        if kind not in KINDS:
            abort(404, description="Unknown favorite type.")
        if not db().execute(f"SELECT id FROM {kind} WHERE id = ?", (item_id,)).fetchone():
            abort(404, description="That driver or team is not in the catalog.")
        table, column = KINDS[kind]
        with db():
            if request.method == "PUT":
                db().execute(f"INSERT OR IGNORE INTO {table} (user_id, {column}) VALUES (?, ?)",
                             (user_id, item_id))
            else:
                db().execute(f"DELETE FROM {table} WHERE user_id = ? AND {column} = ?",
                             (user_id, item_id))
        return jsonify(favorites=favorites(user_id))

    # Never expose the project directory wholesale: the database and source are private.
    @app.get("/")
    def home():
        return send_from_directory(ROOT, "index.html")

    @app.get("/<name>")
    def page(name):
        if name not in {"index.html", "current-season.html", "2027-season.html",
                        "account.html", "style.css", "data.js", "script.js", "account.js"}:
            abort(404)
        return send_from_directory(ROOT, name)

    @app.get("/assets/<path:name>")
    def asset(name):
        return send_from_directory(ROOT / "assets", name)

    return app


if __name__ == "__main__":
    create_app().run(host="127.0.0.1", port=int(os.environ.get("PORT", "5500")), debug=False)
