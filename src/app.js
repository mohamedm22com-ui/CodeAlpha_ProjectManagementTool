"use strict";

const path = require("path");
const express = require("express");
const session = require("express-session");

const authRoutes = require("./routes/auth");
const projectRoutes = require("./routes/projects");
const taskRoutes = require("./routes/tasks");
const notificationRoutes = require("./routes/notifications");
const { requireAuth } = require("./auth");

/**
 * Build the Express app around an open database.
 * Returned with the session middleware so Socket.IO can share the same session.
 */
function createApp(db, options = {}) {
  const app = express();

  const sessionMiddleware = session({
    name: "pmsid",
    secret: options.sessionSecret || process.env.SESSION_SECRET || "dev-only-session-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 1000 * 60 * 60 * 24 * 7,
      secure: options.secureCookies === true,
    },
  });

  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(sessionMiddleware);
  app.use(express.static(path.join(__dirname, "..", "public")));

  app.get("/api/health", (req, res) => res.json({ ok: true }));

  app.use("/api/auth", authRoutes(db));
  app.use("/api/projects", projectRoutes(db));
  app.use("/api", taskRoutes(db));
  app.use("/api/notifications", notificationRoutes(db));

  app.get("/api/me", requireAuth(db), (req, res) => res.json({ user: req.user }));

  // Anything unmatched under /api is a JSON 404 rather than the HTML shell.
  app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));

  app.get("/", (req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));
  app.get("/app", (req, res) => res.sendFile(path.join(__dirname, "..", "public", "app.html")));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server." });
  });

  return { app, sessionMiddleware };
}

module.exports = { createApp };
