"use strict";

const crypto = require("crypto");

/** scrypt with a random per-user salt, stored as "salt:hash". */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored.includes(":")) {
    return false;
  }
  const [salt, hash] = stored.split(":");
  const expected = Buffer.from(hash, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function publicUser(row) {
  if (!row) return null;
  return { id: row.id, name: row.name, email: row.email };
}

function findUserById(db, id) {
  return db.prepare("SELECT id, name, email FROM users WHERE id = ?").get(id);
}

/** Express middleware: 401 unless the session holds a valid user. */
function requireAuth(db) {
  return function (req, res, next) {
    if (!req.session || !req.session.userId) {
      return res.status(401).json({ error: "You need to sign in first." });
    }
    const user = findUserById(db, req.session.userId);
    if (!user) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: "You need to sign in first." });
    }
    req.user = user;
    next();
  };
}

module.exports = { hashPassword, verifyPassword, publicUser, findUserById, requireAuth };
