"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { Server } = require("socket.io");
const { io: ioClient } = require("socket.io-client");

const { createApp } = require("../src/app");
const { openDb } = require("../src/db");
const { registerRealtime } = require("../src/realtime");

let server;
let io;
let baseUrl;
let db;

before(async () => {
  db = openDb(":memory:");
  const { app, sessionMiddleware } = createApp(db, { sessionSecret: "test-secret" });
  server = http.createServer(app);
  io = new Server(server);
  io.engine.use(sessionMiddleware);
  registerRealtime(io, db);
  app.set("io", io);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  io.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function signUp(name, email) {
  const response = await fetch(baseUrl + "/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, email, password: "a-strong-pass-2027" }),
  });
  const cookie = response.headers.getSetCookie()[0].split(";")[0];
  const body = await response.json();
  return { cookie, user: body.user };
}

async function call(cookie, path, options = {}) {
  const response = await fetch(baseUrl + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      ...(options.headers || {}),
    },
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

function connect(cookie) {
  const socket = ioClient(baseUrl, {
    extraHeaders: { Cookie: cookie },
    transports: ["websocket"],
    forceNew: true,
  });
  return new Promise((resolve, reject) => {
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", reject);
    setTimeout(() => reject(new Error("socket connect timeout")), 4000);
  });
}

test("a task created by one member reaches the other member in real time", async () => {
  const owner = await signUp("Real Owner", "real-owner@example.com");
  const mate = await signUp("Real Mate", "real-mate@example.com");

  const project = await call(owner.cookie, "/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "Realtime board" }),
  });
  const projectId = project.body.project.id;
  await call(owner.cookie, `/api/projects/${projectId}/members`, {
    method: "POST",
    body: JSON.stringify({ email: "real-mate@example.com" }),
  });

  const ownerSocket = await connect(owner.cookie);
  const mateSocket = await connect(mate.cookie);

  const received = new Promise((resolve, reject) => {
    mateSocket.on("task:created", resolve);
    setTimeout(() => reject(new Error("no task:created event")), 4000);
  });

  const created = await call(owner.cookie, `/api/projects/${projectId}/tasks`, {
    method: "POST",
    body: JSON.stringify({ title: "Pushed over websockets" }),
  });
  assert.equal(created.status, 201);

  const event = await received;
  assert.equal(event.task.title, "Pushed over websockets");
  assert.equal(event.projectId, projectId);

  const moved = new Promise((resolve, reject) => {
    ownerSocket.on("task:updated", resolve);
    setTimeout(() => reject(new Error("no task:updated event")), 4000);
  });
  await call(mate.cookie, `/api/tasks/${created.body.task.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "done" }),
  });
  const update = await moved;
  assert.equal(update.task.status, "done");

  ownerSocket.close();
  mateSocket.close();
});

test("a socket without a session is refused", async () => {
  await assert.rejects(connect("pmsid=nothing"));
});
