"use strict";

/** Small data helpers shared by the HTTP routes and the socket handlers. */

function membership(db, projectId, userId) {
  if (!projectId || !userId) return null;
  return db
    .prepare("SELECT * FROM memberships WHERE project_id = ? AND user_id = ?")
    .get(projectId, userId);
}

function projectSummary(db, projectId) {
  return db
    .prepare(
      `SELECT p.id, p.name, p.description, p.owner_id, p.created_at, u.name AS owner_name
         FROM projects p JOIN users u ON u.id = p.owner_id
        WHERE p.id = ?`
    )
    .get(projectId);
}

function taskRow(db, taskId) {
  return db
    .prepare(
      `SELECT t.*, u.name AS assignee_name, c.name AS creator_name,
              (SELECT COUNT(*) FROM comments cm WHERE cm.task_id = t.id) AS comment_count
         FROM tasks t
         LEFT JOIN users u ON u.id = t.assignee_id
         JOIN users c ON c.id = t.creator_id
        WHERE t.id = ?`
    )
    .get(taskId);
}

function commentRow(db, commentId) {
  return db
    .prepare(
      `SELECT cm.*, u.name AS author_name
         FROM comments cm JOIN users u ON u.id = cm.user_id
        WHERE cm.id = ?`
    )
    .get(commentId);
}

/** Push an event to everyone currently watching a project. No-op without a socket server. */
function emitToProject(io, projectId, event, payload) {
  if (!io) return;
  io.to(`project:${projectId}`).emit(event, payload);
}

function emitToUser(io, userId, event, payload) {
  if (!io) return;
  io.to(`user:${userId}`).emit(event, payload);
}

/** Store a notification and push it to the user if they are connected. */
function notify(db, { userId, projectId = null, taskId = null, message }) {
  const info = db
    .prepare(
      "INSERT INTO notifications (user_id, project_id, task_id, message) VALUES (?, ?, ?, ?)"
    )
    .run(userId, projectId, taskId, message);
  const row = db
    .prepare("SELECT * FROM notifications WHERE id = ?")
    .get(info.lastInsertRowid);
  return row;
}

/**
 * Wire Socket.IO to the same session as Express, put each socket in a room per
 * user and per project, and let a client subscribe to a project it belongs to.
 */
function registerRealtime(io, db) {
  io.use((socket, next) => {
    const session = socket.request.session;
    const userId = session && session.userId;
    if (!userId) {
      return next(new Error("not signed in"));
    }
    const user = db.prepare("SELECT id, name FROM users WHERE id = ?").get(userId);
    if (!user) {
      return next(new Error("not signed in"));
    }
    socket.data.user = user;
    next();
  });

  io.on("connection", (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);

    const projectIds = db
      .prepare("SELECT project_id FROM memberships WHERE user_id = ?")
      .all(user.id)
      .map((row) => row.project_id);
    projectIds.forEach((projectId) => socket.join(`project:${projectId}`));

    socket.on("project:subscribe", (projectId, ack) => {
      const id = Number(projectId);
      if (!membership(db, id, user.id)) {
        if (typeof ack === "function") ack({ ok: false });
        return;
      }
      socket.join(`project:${id}`);
      if (typeof ack === "function") ack({ ok: true, projectId: id });
    });

    socket.on("project:unsubscribe", (projectId) => {
      socket.leave(`project:${Number(projectId)}`);
    });
  });

  return io;
}

module.exports = {
  membership,
  projectSummary,
  taskRow,
  commentRow,
  emitToProject,
  emitToUser,
  notify,
  registerRealtime,
};
