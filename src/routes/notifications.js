"use strict";

const express = require("express");
const { requireAuth } = require("../auth");

module.exports = function notificationRoutes(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  router.get("/", (req, res) => {
    const notifications = db
      .prepare(
        `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`
      )
      .all(req.user.id);
    const unread = notifications.filter((row) => !row.is_read).length;
    res.json({ notifications, unread });
  });

  router.post("/read", (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number) : [];
    if (ids.length === 0) {
      db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(req.user.id);
    } else {
      const statement = db.prepare(
        "UPDATE notifications SET is_read = 1 WHERE user_id = ? AND id = ?"
      );
      ids.forEach((id) => statement.run(req.user.id, id));
    }
    res.json({ ok: true });
  });

  return router;
};
