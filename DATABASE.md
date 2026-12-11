# Accounts and favorites database

The professor's requested database portion is implemented with **Flask + SQLite**. It stores actual user accounts and each user's favorite drivers and teams. SQLite is a relational SQL database in one file; no separate MySQL installation is required.

Run `python app.py` after installing `requirements.txt` as described in the README. Startup creates `instance/f1.sqlite3`, applies `schema.sql`, and inserts/updates the reference roster from `catalog.json`. Restarting preserves accounts, sessions, and favorites. Keep the same IDs when editing the roster; removing a seed entry does not delete existing database entries or users' picks.

## Request flow

```mermaid
sequenceDiagram
    participant B as Browser (account.js)
    participant F as Flask (app.py)
    participant D as SQLite
    B->>F: GET /api/session
    F->>D: Read/create session
    F-->>B: User, favorites, CSRF token + HttpOnly cookie
    B->>F: POST /api/login (username, password, CSRF)
    F->>D: Find user and check password hash
    F->>D: Replace session
    F-->>B: Signed-in user and saved favorites
    B->>F: PUT /api/favorites/drivers/norris (cookie + CSRF)
    F->>D: Insert favorite for session's user_id
    F-->>B: Updated favorites
    Note over B: Update star after save succeeds
```

## Tables and relationships

| Table | Purpose / keys |
| --- | --- |
| `users` | Integer primary key; unique case-insensitive username; salted password hash; creation timestamp. |
| `drivers` | Stable driver ID primary key, display name, image path. |
| `teams` | Stable team ID primary key, display name, image path. |
| `favorite_drivers` | Joins a user to a driver with two foreign keys. `(user_id, driver_id)` is the composite primary key. |
| `favorite_teams` | Joins a user to a team. `(user_id, team_id)` is the composite primary key. |
| `sessions` | Session token digest primary key, optional user foreign key, CSRF token, expiration. A guest session supports protected registration/login. |
| `auth_attempts` | Time, username, and source IP used for a 15-minute authentication request limit. Old attempts are cleaned on subsequent attempts. |

```mermaid
erDiagram
    users ||--o{ favorite_drivers : saves
    drivers ||--o{ favorite_drivers : selected_by
    users ||--o{ favorite_teams : saves
    teams ||--o{ favorite_teams : selected_by
    users |o--o{ sessions : signs_in_with
```

Both favorites relationships are **many-to-many**: one user can choose several drivers/teams, and many users can choose the same driver/team. Composite keys prevent duplicate selections. Foreign keys prevent references to nonexistent users or roster entries. Every database connection enables foreign-key enforcement.

The server reads `user_id` from the session, never from the request body. A user cannot select another user's ID to view or alter their favorites. Driver/team IDs are shared across seasons, so picks stay consistent between pages. The catalog includes the 22 main 2026 drivers, three additional participants (including the 2027 replacement), and 11 teams.

## API routes

All responses are JSON and account responses are not cached. Writes require the `X-CSRF-Token` header obtained from `/api/session` and the session cookie. Sign-in/registration replace both tokens; the frontend uses the new response automatically.

| Method / route | Behavior |
| --- | --- |
| `GET /api/session` | Read signed-in user and favorites, or create an anonymous session. |
| `GET /api/catalog` | Read available drivers and teams from SQLite. |
| `POST /api/register` | Validate username/password, create a user, and sign in. |
| `POST /api/login` | Verify the password hash and create a new session. |
| `POST /api/logout` | Delete the current session and replace it with a guest session. |
| `PUT /api/favorites/drivers/<id>` | Add a driver for the signed-in user; repeated requests do not duplicate it. |
| `DELETE /api/favorites/drivers/<id>` | Remove that user's driver favorite. |
| `PUT /api/favorites/teams/<id>` | Add a team for the signed-in user. |
| `DELETE /api/favorites/teams/<id>` | Remove that user's team favorite. |

## Demonstrate the saved data

1. Register through **My Account**, then star a driver and a team.
2. Reload to show the saved selections. Sign out and sign in again; the picks return.
3. Create another account. Its favorites start empty; its actions do not change the first account.
4. Stop and restart `python app.py`, then sign in to show the database survives a server restart.
5. Open `instance/f1.sqlite3` with a SQLite viewer, or `sqlite3 instance/f1.sqlite3` if the SQLite CLI is installed. Run these read-only queries:

```sql
-- Accounts, without exposing password hashes or session secrets.
SELECT id, username, created_at FROM users ORDER BY id;

-- Driver favorites: join the relationship table with users and drivers.
SELECT u.username, d.name AS favorite_driver, f.created_at
FROM favorite_drivers AS f
JOIN users AS u ON u.id = f.user_id
JOIN drivers AS d ON d.id = f.driver_id
ORDER BY u.username, d.name;

-- Team favorites.
SELECT u.username, t.name AS favorite_team, f.created_at
FROM favorite_teams AS f
JOIN users AS u ON u.id = f.user_id
JOIN teams AS t ON t.id = f.team_id
ORDER BY u.username, t.name;

PRAGMA foreign_key_check;
```

Unstar an item, run its query again, and show that its row is gone. This demonstrates create/read/delete operations. Startup also updates catalog names and image paths through SQL upserts.

The database is private: `.gitignore` excludes it, and Flask serves only an allowlist of public pages/scripts and the assets folder. Keep backups outside public web folders. Account data is not bundled into JavaScript or saved in localStorage.
