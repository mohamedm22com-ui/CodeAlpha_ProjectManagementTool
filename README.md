# CodeAlpha_ProjectManagementTool

Task 3 of the CodeAlpha Full Stack Development internship: a collaborative
project management tool (Trello/Asana style) with group projects, task cards,
assignment, comments, an authentication system and **real-time updates over
WebSockets** (the task's bonus item).

Stack: Node.js + Express, Socket.IO, SQLite (better-sqlite3), and a plain
HTML/CSS/JavaScript front end (no build step).

## Features

- **Accounts**: register, log in, log out. Passwords are hashed with scrypt and
  a per-user salt; the session lives in a signed, httpOnly cookie.
- **Group projects**: create a project, add members by email, remove them.
  Only members can see or change a project.
- **Boards**: every project has three columns (To do, In progress, Done).
  Cards can be dragged between columns and the change is saved immediately.
- **Task cards**: title, description, status, assignee, creator.
- **Comments** inside a task, with author and timestamp.
- **Notifications** when a task is assigned to you or someone comments on a
  task you are involved in.
- **Real-time**: Socket.IO pushes task creation, updates, moves, deletes and new
  comments to every other member viewing the project, so two browsers stay in
  sync without a refresh.

## Requirements

- Node.js 18+ (tested on Node 22)
- No database server: SQLite file in `data/`

## Run it

```bash
npm install
npm run seed        # optional: two demo users and a sample project
npm start           # http://localhost:3000
```

Environment variables (all optional):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_FILE` | `data/app.db` | SQLite file path |
| `SESSION_SECRET` | dev value | Cookie signing secret, set this in any real deployment |

`npm run seed` creates two accounts and prints their passwords.

## Tests

```bash
npm test
```

The suite runs the API against an in-memory database and also opens two real
Socket.IO clients to prove that an event emitted by one member arrives at the
other. It covers registration and login, password hashing, project membership
rules (a non-member gets 403/404), task creation and moves, comments,
notifications, and the real-time broadcast.

## Screenshots

Taken from a local run of this code (`docs/screenshots/`):

| File | Page |
|---|---|
| `07-pm-login.png` | sign-in page |
| `08-pm-board.png` | board with three columns, member chips and the live indicator |
| `09-pm-task.png` | task dialog with status, assignee, delete and comments |

## Project layout

```
src/
  server.js        HTTP server, Socket.IO wiring, session sharing
  app.js           Express app factory (routes, session, static files)
  db.js            SQLite connection and schema
  auth.js          password hashing, session guard, user helpers
  realtime.js      Socket.IO rooms and event forwarding
  routes/          auth, projects, tasks, notifications
public/            index.html (sign in), app.html (board), css, js
test/              API and real-time tests (node:test)
data/              SQLite database file (git-ignored)
```

## Notes

- Sessions use Express's in-memory store, which is fine for one process. A
  multi-instance deployment should use a shared store (Redis, or a SQLite
  session store) and a sticky-session load balancer for Socket.IO.
- Uploads and attachments are out of scope for this task.
