"use strict";

const express = require("express");
const { requireAuth } = require("../auth");
const {
  membership,
  taskRow,
  commentRow,
  emitToProject,
  emitToUser,
  notify,
} = require("../realtime");

const STATUSES = ["todo", "in_progress", "done"];

module.exports = function taskRoutes(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  function loadTask(req, res) {
    const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(Number(req.params.id));
    if (!task) {
      res.status(404).json({ error: "Task not found." });
      return null;
    }
    if (!membership(db, task.project_id, req.user.id)) {
      res.status(404).json({ error: "Task not found." });
      return null;
    }
    return task;
  }

  router.patch("/tasks/:id", (req, res) => {
    const existing = loadTask(req, res);
    if (!existing) return;

    const title = req.body.title === undefined ? existing.title : String(req.body.title).trim();
    const description =
      req.body.description === undefined ? existing.description : String(req.body.description);
    const status =
      req.body.status === undefined
        ? existing.status
        : STATUSES.includes(req.body.status)
          ? req.body.status
          : existing.status;
    let assigneeId = existing.assignee_id;
    if (req.body.assigneeId !== undefined) {
      assigneeId = req.body.assigneeId === null ? null : Number(req.body.assigneeId);
      if (assigneeId && !membership(db, existing.project_id, assigneeId)) {
        return res.status(400).json({ error: "You can only assign tasks to project members." });
      }
    }
    if (title.length < 2) {
      return res.status(400).json({ error: "A task needs a title." });
    }

    db.prepare(
      `UPDATE tasks
          SET title = ?, description = ?, status = ?, assignee_id = ?, updated_at = datetime('now')
        WHERE id = ?`
    ).run(title, description, status, assigneeId, existing.id);

    const task = taskRow(db, existing.id);
    emitToProject(req.app.get("io"), existing.project_id, "task:updated", {
      projectId: existing.project_id,
      task,
    });

    if (assigneeId && assigneeId !== existing.assignee_id && assigneeId !== req.user.id) {
      const row = notify(db, {
        userId: assigneeId,
        projectId: existing.project_id,
        taskId: task.id,
        message: `${req.user.name} assigned you the task "${task.title}".`,
      });
      emitToUser(req.app.get("io"), assigneeId, "notification", row);
    }
    res.json({ task });
  });

  router.delete("/tasks/:id", (req, res) => {
    const existing = loadTask(req, res);
    if (!existing) return;
    db.prepare("DELETE FROM tasks WHERE id = ?").run(existing.id);
    emitToProject(req.app.get("io"), existing.project_id, "task:deleted", {
      projectId: existing.project_id,
      taskId: existing.id,
    });
    res.json({ ok: true });
  });

  router.get("/tasks/:id/comments", (req, res) => {
    const task = loadTask(req, res);
    if (!task) return;
    const comments = db
      .prepare(
        `SELECT cm.*, u.name AS author_name
           FROM comments cm JOIN users u ON u.id = cm.user_id
          WHERE cm.task_id = ? ORDER BY cm.created_at, cm.id`
      )
      .all(task.id);
    res.json({ comments });
  });

  router.post("/tasks/:id/comments", (req, res) => {
    const task = loadTask(req, res);
    if (!task) return;
    const body = String(req.body.body || "").trim();
    if (body.length < 1) {
      return res.status(400).json({ error: "Write something before posting." });
    }
    const info = db
      .prepare("INSERT INTO comments (task_id, user_id, body) VALUES (?, ?, ?)")
      .run(task.id, req.user.id, body);
    const comment = commentRow(db, Number(info.lastInsertRowid));

    emitToProject(req.app.get("io"), task.project_id, "comment:created", {
      projectId: task.project_id,
      taskId: task.id,
      comment,
    });

    // Tell the assignee and the task creator, but never the person who commented.
    const recipients = new Set([task.assignee_id, task.creator_id].filter(Boolean));
    recipients.delete(req.user.id);
    for (const userId of recipients) {
      const row = notify(db, {
        userId,
        projectId: task.project_id,
        taskId: task.id,
        message: `${req.user.name} commented on "${task.title}".`,
      });
      emitToUser(req.app.get("io"), userId, "notification", row);
    }
    res.status(201).json({ comment });
  });

  return router;
};
