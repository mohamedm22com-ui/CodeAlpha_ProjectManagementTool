"use strict";

const express = require("express");
const { requireAuth } = require("../auth");
const { membership, projectSummary, taskRow, emitToProject, notify } = require("../realtime");

const STATUSES = ["todo", "in_progress", "done"];

module.exports = function projectRoutes(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  /** Projects the signed-in user belongs to. */
  router.get("/", (req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, u.name AS owner_name,
                (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
                (SELECT COUNT(*) FROM memberships m2 WHERE m2.project_id = p.id) AS member_count
           FROM projects p
           JOIN users u ON u.id = p.owner_id
           JOIN memberships m ON m.project_id = p.id AND m.user_id = ?
          ORDER BY p.created_at DESC`
      )
      .all(req.user.id);
    res.json({ projects: rows });
  });

  router.post("/", (req, res) => {
    const name = String(req.body.name || "").trim();
    const description = String(req.body.description || "").trim();
    if (name.length < 2) {
      return res.status(400).json({ error: "A project needs a name." });
    }
    const info = db
      .prepare("INSERT INTO projects (name, description, owner_id) VALUES (?, ?, ?)")
      .run(name, description, req.user.id);
    const projectId = Number(info.lastInsertRowid);
    db.prepare(
      "INSERT INTO memberships (project_id, user_id, role) VALUES (?, ?, 'owner')"
    ).run(projectId, req.user.id);
    res.status(201).json({ project: projectSummary(db, projectId) });
  });

  router.get("/:id", (req, res) => {
    const projectId = Number(req.params.id);
    if (!membership(db, projectId, req.user.id)) {
      return res.status(404).json({ error: "Project not found." });
    }
    const project = projectSummary(db, projectId);
    const tasks = db
      .prepare(
        `SELECT t.*, u.name AS assignee_name, c.name AS creator_name,
                (SELECT COUNT(*) FROM comments cm WHERE cm.task_id = t.id) AS comment_count
           FROM tasks t
           LEFT JOIN users u ON u.id = t.assignee_id
           JOIN users c ON c.id = t.creator_id
          WHERE t.project_id = ?
          ORDER BY t.position, t.id`
      )
      .all(projectId);
    const members = db
      .prepare(
        `SELECT u.id, u.name, u.email, m.role
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.project_id = ?
          ORDER BY m.role = 'owner' DESC, u.name`
      )
      .all(projectId);
    res.json({ project, tasks, members, statuses: STATUSES });
  });

  router.post("/:id/members", (req, res) => {
    const projectId = Number(req.params.id);
    if (!membership(db, projectId, req.user.id)) {
      return res.status(404).json({ error: "Project not found." });
    }
    const email = String(req.body.email || "").trim().toLowerCase();
    const user = db.prepare("SELECT id, name, email FROM users WHERE email = ?").get(email);
    if (!user) {
      return res.status(404).json({ error: "No account uses that email." });
    }
    if (membership(db, projectId, user.id)) {
      return res.status(409).json({ error: `${user.name} is already a member.` });
    }
    db.prepare("INSERT INTO memberships (project_id, user_id) VALUES (?, ?)").run(
      projectId,
      user.id
    );
    emitToProject(req.app.get("io"), projectId, "member:added", {
      projectId,
      user: { id: user.id, name: user.name, email: user.email },
    });
    notify(db, {
      userId: user.id,
      projectId,
      message: `${req.user.name} added you to the project "${projectSummary(db, projectId).name}".`,
    });
    res.status(201).json({ member: user });
  });

  router.delete("/:id/members/:userId", (req, res) => {
    const projectId = Number(req.params.id);
    const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
    if (!project || !membership(db, projectId, req.user.id)) {
      return res.status(404).json({ error: "Project not found." });
    }
    if (project.owner_id === req.user.id && Number(req.params.userId) === req.user.id) {
      return res.status(400).json({ error: "The owner cannot leave their own project." });
    }
    const target = Number(req.params.userId);
    if (target !== req.user.id && project.owner_id !== req.user.id) {
      return res.status(403).json({ error: "Only the owner can remove other members." });
    }
    db.prepare("DELETE FROM memberships WHERE project_id = ? AND user_id = ?").run(projectId, target);
    db.prepare("UPDATE tasks SET assignee_id = NULL WHERE project_id = ? AND assignee_id = ?").run(
      projectId,
      target
    );
    emitToProject(req.app.get("io"), projectId, "member:removed", { projectId, userId: target });
    res.json({ ok: true });
  });

  router.post("/:id/tasks", (req, res) => {
    const projectId = Number(req.params.id);
    if (!membership(db, projectId, req.user.id)) {
      return res.status(404).json({ error: "Project not found." });
    }
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const status = STATUSES.includes(req.body.status) ? req.body.status : "todo";
    const assigneeId = req.body.assigneeId ? Number(req.body.assigneeId) : null;

    if (title.length < 2) {
      return res.status(400).json({ error: "A task needs a title." });
    }
    if (assigneeId && !membership(db, projectId, assigneeId)) {
      return res.status(400).json({ error: "You can only assign tasks to project members." });
    }

    const position =
      db
        .prepare("SELECT COALESCE(MAX(position), 0) + 1 AS next FROM tasks WHERE project_id = ? AND status = ?")
        .get(projectId, status).next || 1;

    const info = db
      .prepare(
        `INSERT INTO tasks (project_id, title, description, status, assignee_id, creator_id, position)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(projectId, title, description, status, assigneeId, req.user.id, position);

    const task = taskRow(db, Number(info.lastInsertRowid));
    emitToProject(req.app.get("io"), projectId, "task:created", { projectId, task });
    if (assigneeId && assigneeId !== req.user.id) {
      notify(db, {
        userId: assigneeId,
        projectId,
        taskId: task.id,
        message: `${req.user.name} assigned you the task "${task.title}".`,
      });
    }
    res.status(201).json({ task });
  });

  return router;
};
