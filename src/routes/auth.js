"use strict";

const express = require("express");
const { hashPassword, verifyPassword, publicUser } = require("../auth");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = function authRoutes(db) {
  const router = express.Router();

  router.post("/register", (req, res) => {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (name.length < 2) {
      return res.status(400).json({ error: "Please enter your name." });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "The password needs at least 8 characters." });
    }
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    const info = db
      .prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)")
      .run(name, email, hashPassword(password));
    const user = db
      .prepare("SELECT id, name, email FROM users WHERE id = ?")
      .get(info.lastInsertRowid);

    req.session.userId = user.id;
    res.status(201).json({ user: publicUser(user) });
  });

  router.post("/login", (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const row = db.prepare("SELECT * FROM users WHERE email = ?").get(email);

    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: "Wrong email or password." });
    }
    req.session.userId = row.id;
    res.json({ user: publicUser(row) });
  });

  router.post("/logout", (req, res) => {
    req.session.destroy(() => {
      res.clearCookie("pmsid");
      res.json({ ok: true });
    });
  });

  router.get("/me", (req, res) => {
    if (!req.session.userId) {
      return res.status(401).json({ error: "Not signed in." });
    }
    const user = db
      .prepare("SELECT id, name, email FROM users WHERE id = ?")
      .get(req.session.userId);
    if (!user) {
      return res.status(401).json({ error: "Not signed in." });
    }
    res.json({ user: publicUser(user) });
  });

  return router;
};
