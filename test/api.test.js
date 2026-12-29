"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");

const { createApp } = require("../src/app");
const { openDb } = require("../src/db");
const { hashPassword, verifyPassword } = require("../src/auth");

let server;
let baseUrl;
let db;

before(async () => {
  db = openDb(":memory:");
  const { app } = createApp(db, { sessionSecret: "test-secret" });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

/** A tiny cookie-keeping client, so each test user has its own session. */
function client() {
  let cookie = "";
  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(baseUrl + path, { ...options, headers });
    const setCookie = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    if (setCookie.length) {
      cookie = setCookie.map((value) => value.split(";")[0]).join("; ");
    }
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: response.status, body };
  }
  return {
    get: (path) => request(path),
    post: (path, body) => request(path, { method: "POST", body: JSON.stringify(body || {}) }),
    patch: (path, body) => request(path, { method: "PATCH", body: JSON.stringify(body || {}) }),
    delete: (path) => request(path, { method: "DELETE" }),
  };
}

async function newUser(name, email) {
  const api = client();
  const response = await api.post("/api/auth/register", {
    name,
    email,
    password: "a-strong-pass-2027",
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return { api, user: response.body.user };
}

test("password hashing is salted and verifiable", () => {
  const first = hashPassword("same-password");
  const second = hashPassword("same-password");
  assert.notEqual(first, second);
  assert.equal(verifyPassword("same-password", first), true);
  assert.equal(verifyPassword("wrong-password", first), false);
});

test("registration validates input and rejects duplicates", async () => {
  const api = client();
  const short = await api.post("/api/auth/register", { name: "A", email: "a@b.co", password: "short" });
  assert.equal(short.status, 400);
  const badEmail = await api.post("/api/auth/register", {
    name: "Ali",
    email: "not-an-email",
    password: "a-strong-pass-2027",
  });
  assert.equal(badEmail.status, 400);

  const ok = await api.post("/api/auth/register", {
    name: "Ali",
    email: "ali@example.com",
    password: "a-strong-pass-2027",
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.user.email, "ali@example.com");
  assert.equal(ok.body.user.password_hash, undefined);

  const duplicate = await client().post("/api/auth/register", {
    name: "Ali again",
    email: "ali@example.com",
    password: "a-strong-pass-2027",
  });
  assert.equal(duplicate.status, 409);
});

test("login rejects a wrong password and accepts the right one", async () => {
  await newUser("Nour", "nour@example.com");
  const api = client();
  const wrong = await api.post("/api/auth/login", { email: "nour@example.com", password: "nope" });
  assert.equal(wrong.status, 401);
  const good = await api.post("/api/auth/login", {
    email: "nour@example.com",
    password: "a-strong-pass-2027",
  });
  assert.equal(good.status, 200);
  const me = await api.get("/api/auth/me");
  assert.equal(me.body.user.email, "nour@example.com");
});

test("api routes require a session", async () => {
  const api = client();
  assert.equal((await api.get("/api/projects")).status, 401);
  assert.equal((await api.post("/api/projects", { name: "x" })).status, 401);
});

test("project, membership, tasks, comments and notifications", async () => {
  const owner = await newUser("Owner", "owner@example.com");
  const mate = await newUser("Mate", "mate@example.com");
  const outsider = await newUser("Outsider", "outsider@example.com");

  const created = await owner.api.post("/api/projects", {
    name: "Graduation project",
    description: "Final year work",
  });
  assert.equal(created.status, 201);
  const projectId = created.body.project.id;

  assert.equal((await outsider.api.get(`/api/projects/${projectId}`)).status, 404);

  const added = await owner.api.post(`/api/projects/${projectId}/members`, {
    email: "mate@example.com",
  });
  assert.equal(added.status, 201);
  assert.equal((await mate.api.get(`/api/projects/${projectId}`)).status, 200);

  const outsiderAdd = await outsider.api.post(`/api/projects/${projectId}/members`, {
    email: "outsider@example.com",
  });
  assert.equal(outsiderAdd.status, 404);

  const task = await mate.api.post(`/api/projects/${projectId}/tasks`, {
    title: "Design the schema",
    description: "Tables and indexes",
    status: "todo",
    assigneeId: owner.user.id,
  });
  assert.equal(task.status, 201);
  assert.equal(task.body.task.assignee_name, "Owner");

  const badAssignee = await mate.api.post(`/api/projects/${projectId}/tasks`, {
    title: "Sneaky",
    assigneeId: outsider.user.id,
  });
  assert.equal(badAssignee.status, 400);

  const moved = await mate.api.patch(`/api/tasks/${task.body.task.id}`, { status: "in_progress" });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.task.status, "in_progress");

  const outsiderMove = await outsider.api.patch(`/api/tasks/${task.body.task.id}`, {
    status: "done",
  });
  assert.equal(outsiderMove.status, 404);

  const comment = await owner.api.post(`/api/tasks/${task.body.task.id}/comments`, {
    body: "Looks good, add an index on project_id.",
  });
  assert.equal(comment.status, 201);
  assert.equal(comment.body.comment.author_name, "Owner");
  const list = await mate.api.get(`/api/tasks/${task.body.task.id}/comments`);
  assert.equal(list.body.comments.length, 1);

  const empty = await owner.api.post(`/api/tasks/${task.body.task.id}/comments`, { body: "  " });
  assert.equal(empty.status, 400);

  const ownerNotes = await owner.api.get("/api/notifications");
  assert.ok(ownerNotes.body.notifications.some((n) => n.message.includes("assigned you")));
  assert.ok(!ownerNotes.body.notifications.some((n) => n.message.includes("commented")));

  const mateNotes = await mate.api.get("/api/notifications");
  assert.ok(mateNotes.body.notifications.some((n) => n.message.includes("commented")));

  const read = await owner.api.post("/api/notifications/read", {});
  assert.equal(read.status, 200);
  const afterRead = await owner.api.get("/api/notifications");
  assert.equal(afterRead.body.unread, 0);

  const removed = await owner.api.delete(`/api/tasks/${task.body.task.id}`);
  assert.equal(removed.status, 200);
  const board = await owner.api.get(`/api/projects/${projectId}`);
  assert.equal(board.body.tasks.length, 0);
});
