"use strict";

const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const { createApp } = require("./app");
const { openDb } = require("./db");
const { registerRealtime } = require("./realtime");

const dbFile = process.env.DB_FILE || path.join(__dirname, "..", "data", "app.db");
const db = openDb(dbFile);

const { app, sessionMiddleware } = createApp(db);
const server = http.createServer(app);

const io = new Server(server);
io.engine.use(sessionMiddleware); // the socket sees the same session cookie as the app
registerRealtime(io, db);
app.set("io", io);

const port = Number(process.env.PORT || 3000);
server.listen(port, () => {
  console.log(`ProjectHub running at http://localhost:${port}`);
});

function shutdown() {
  io.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
