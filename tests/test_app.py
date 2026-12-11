"""Account/database integration tests; each test uses an isolated temporary database."""

from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from app import COOKIE, create_app


class AccountTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.database = str(Path(self.temp.name) / "test.sqlite3")
        self.config = {"TESTING": True, "DATABASE": self.database, "AUTH_LIMIT": 100}
        self.app = create_app(self.config)
        self.client = self.app.test_client()

    def tearDown(self):
        self.temp.cleanup()

    def session(self, client=None):
        return (client or self.client).get("/api/session").get_json()

    def write(self, path, method="POST", body=None, client=None, csrf=None, headers=None):
        client = client or self.client
        csrf = self.session(client)["csrfToken"] if csrf is None else csrf
        return client.open("/api/" + path, method=method, json=body,
                           headers={"X-CSRF-Token": csrf, **(headers or {})})

    def register(self, username="race_fan", client=None):
        return self.write("register", body={"username": username, "password": "my-long-password"}, client=client)

    def test_registration_hash_cookie_and_duplicate_username(self):
        response = self.register()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["user"]["username"], "race_fan")
        cookie = response.headers["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        with closing(sqlite3.connect(self.database)) as db, db:
            hashed = db.execute("SELECT password_hash FROM users").fetchone()[0]
        self.assertTrue(hashed.startswith("scrypt:"))
        self.assertNotIn("my-long-password", hashed)
        self.assertEqual(self.register("RACE_FAN").status_code, 409)

    def test_login_case_insensitive_and_invalid_credentials(self):
        self.register()
        self.write("logout")
        failed = self.write("login", body={"username": "race_fan", "password": "wrong-password"})
        missing = self.write("login", body={"username": "missing", "password": "wrong-password"})
        self.assertEqual((failed.status_code, failed.json), (missing.status_code, missing.json))
        response = self.write("login", body={"username": "RACE_FAN", "password": "my-long-password"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["user"]["username"], "race_fan")

    def test_guest_cannot_write_favorites(self):
        self.assertEqual(self.write("favorites/drivers/norris", "PUT").status_code, 401)

    def test_favorites_add_duplicate_remove_and_database_rows(self):
        self.register()
        for _ in range(2):
            response = self.write("favorites/drivers/norris", "PUT")
            self.assertEqual(response.json["favorites"]["drivers"], ["norris"])
        self.write("favorites/teams/ferrari", "PUT")
        with closing(sqlite3.connect(self.database)) as db, db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM favorite_drivers").fetchone()[0], 1)
        self.assertEqual(self.session()["favorites"], {"drivers": ["norris"], "teams": ["ferrari"]})
        self.write("favorites/drivers/norris", "DELETE")
        self.assertEqual(self.session()["favorites"]["drivers"], [])
        self.assertEqual(self.write("favorites/drivers/norris", "DELETE").status_code, 200)

    def test_two_users_cannot_read_or_remove_each_others_favorites(self):
        first_id = self.register().json["user"]["id"]
        self.write("favorites/drivers/norris", "PUT")
        other = self.app.test_client()
        self.register("second_fan", other)
        self.assertEqual(self.session(other)["favorites"]["drivers"], [])
        self.write("favorites/drivers/norris", "DELETE", {"user_id": first_id}, other)
        self.write("favorites/teams/mclaren", "PUT", client=other)
        self.assertEqual(self.session()["favorites"], {"drivers": ["norris"], "teams": []})

    def test_persistence_across_logout_login_and_server_restart(self):
        self.register()
        self.write("favorites/drivers/rafael_camara", "PUT")
        self.write("favorites/teams/haas", "PUT")
        self.write("logout")
        restarted = create_app(self.config).test_client()
        self.write("login", body={"username": "race_fan", "password": "my-long-password"}, client=restarted)
        self.assertEqual(self.session(restarted)["favorites"], {"drivers": ["rafael_camara"], "teams": ["haas"]})

    def test_logout_revokes_session_and_rotates_csrf(self):
        login = self.register().json
        old_token = self.client.get_cookie(COOKIE).value
        logout = self.write("logout").json
        self.assertNotEqual(login["csrfToken"], logout["csrfToken"])
        replay = self.app.test_client()
        replay.set_cookie(COOKIE, old_token)
        self.assertEqual(self.write("favorites/drivers/norris", "PUT", client=replay, csrf=login["csrfToken"]).status_code, 401)

    def test_registration_rotates_guest_session(self):
        self.session()
        guest_token = self.client.get_cookie(COOKIE).value
        self.register()
        self.assertNotEqual(guest_token, self.client.get_cookie(COOKIE).value)
        replay = self.app.test_client()
        replay.set_cookie(COOKIE, guest_token)
        self.assertIsNone(self.session(replay)["user"])

    def test_expired_session_rejected(self):
        self.register()
        csrf = self.session()["csrfToken"]
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("UPDATE sessions SET expires_at = 0")
        self.assertEqual(self.write("favorites/teams/mclaren", "PUT", csrf=csrf).status_code, 401)
        self.assertIsNone(self.session()["user"])

    def test_csrf_required_including_registration(self):
        self.session()
        for csrf in ["", "incorrect", "é"]:
            response = self.write("register", body={"username": "attacker", "password": "long-password"}, csrf=csrf)
            self.assertEqual(response.status_code, 403)
        self.register()
        self.assertEqual(self.write("favorites/teams/ferrari", "PUT", csrf="incorrect").status_code, 403)

    def test_cross_origin_write_blocked(self):
        self.register()
        response = self.write("favorites/teams/ferrari", "PUT", headers={"Origin": "https://other.example"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.session()["favorites"]["teams"], [])

    def test_input_validation_unknown_ids_and_sql_injection(self):
        for username, password in [("ab", "long-password"), ("race fan", "long-password"),
                                   ("fan", "short"), ("fan", "a" * 129),
                                   ("' OR 1=1 --", "long-password"), ([], {})]:
            self.assertEqual(self.write("register", body={"username": username, "password": password}).status_code, 400)
        self.assertEqual(self.write("register", body=[]).status_code, 400)
        self.register()
        self.assertEqual(self.write("favorites/drivers/unknown", "PUT").status_code, 404)
        self.assertEqual(self.write("favorites/users/norris", "PUT").status_code, 404)
        self.assertEqual(self.write("favorites/drivers/norris%27%20OR%201=1", "PUT").status_code, 404)

    def test_rate_limit(self):
        self.app.config["AUTH_LIMIT"] = 2
        for _ in range(2):
            self.assertEqual(self.write("login", body={"username": "missing", "password": "long-password"}).status_code, 401)
        self.assertEqual(self.write("login", body={"username": "missing", "password": "long-password"}).status_code, 429)

    def test_catalog_and_static_private_files(self):
        catalog = self.client.get("/api/catalog").json
        self.assertEqual(len(catalog["drivers"]), 25)
        self.assertEqual(len(catalog["teams"]), 11)
        for path in ["/", "/index.html", "/account.html", "/current-season.html", "/2027-season.html", "/account.js", "/assets/favicon.svg"]:
            with self.client.get(path) as response:
                self.assertEqual(response.status_code, 200, path)
        for path in ["/app.py", "/schema.sql", "/catalog.json", "/instance/f1.sqlite3", "/.git/config", "/assets/../app.py"]:
            self.assertEqual(self.client.get(path).status_code, 404, path)

    def test_foreign_keys_enforced(self):
        self.register()
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("PRAGMA foreign_keys = ON")
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("INSERT INTO favorite_drivers (user_id, driver_id) VALUES (9999, 'norris')")

    def test_secure_cookie_configuration(self):
        secure_client = create_app({**self.config, "COOKIE_SECURE": True}).test_client()
        self.assertIn("Secure;", secure_client.get("/api/session").headers["Set-Cookie"])


if __name__ == "__main__":
    unittest.main()
