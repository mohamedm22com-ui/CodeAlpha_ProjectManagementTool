"use strict";

const path = require("path");
const { openDb } = require("./db");
const { hashPassword } = require("./auth");

const db = openDb(process.env.DB_FILE || path.join(__dirname, "..", "data", "app.db"));
const PASSWORD = "CodeAlpha-demo-2027";

const users = [
  ["Mahmoud Mohamed", "mahmoud@example.com"],
  ["Sara Adel", "sara@example.com"],
];

const ids = {};
for (const [name, email] of users) {
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    ids[email] = existing.id;
  } else {
    const info = db
      .prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)")
      .run(name, email, hashPassword(PASSWORD));
    ids[email] = Number(info.lastInsertRowid);
  }
}

let project = db
  .prepare("SELECT id FROM projects WHERE name = ?")
  .get("Graduation project board");

if (!project) {
  const info = db
    .prepare("INSERT INTO projects (name, description, owner_id) VALUES (?, ?, ?)")
    .run(
      "Graduation project board",
      "Planning board for the final year project.",
      ids["mahmoud@example.com"]
    );
  project = { id: Number(info.lastInsertRowid) };
  const addMember = db.prepare(
    "INSERT OR IGNORE INTO memberships (project_id, user_id, role) VALUES (?, ?, ?)"
  );
  addMember.run(project.id, ids["mahmoud@example.com"], "owner");
  addMember.run(project.id, ids["sara@example.com"], "member");

  const insertTask = db.prepare(
    `INSERT INTO tasks (project_id, title, description, status, assignee_id, creator_id, position)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertTask.run(
    project.id,
    "Write the requirements document",
    "Scope, user stories and acceptance criteria.",
    "done",
    ids["mahmoud@example.com"],
    ids["mahmoud@example.com"],
    1
  );
  insertTask.run(
    project.id,
    "Design the database schema",
    "Tables, relationships and indexes.",
    "in_progress",
    ids["sara@example.com"],
    ids["mahmoud@example.com"],
    1
  );
  insertTask.run(
    project.id,
    "Build the authentication flow",
    "Register, log in and session handling.",
    "todo",
    ids["mahmoud@example.com"],
    ids["mahmoud@example.com"],
    1
  );
}

console.log("Seed complete. Demo accounts:");
for (const [name, email] of users) {
  console.log(`  ${name} <${email}> / ${PASSWORD}`);
}
db.close();
