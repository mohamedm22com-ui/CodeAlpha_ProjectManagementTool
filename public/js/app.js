"use strict";

/* ProjectHub board. Talks to the JSON API and keeps itself in sync over
   Socket.IO: anything another member does arrives as an event and re-renders. */

const state = {
  user: null,
  projects: [],
  project: null,
  tasks: [],
  members: [],
  editingTask: null,
  socket: null,
};

const el = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

/* ---------------------------------------------------------------- rendering */

function renderProjects() {
  const list = el("project-list");
  list.innerHTML = "";
  state.projects.forEach((project) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "project-link" + (state.project && state.project.id === project.id ? " active" : "");
    button.innerHTML = `<span>${escapeHtml(project.name)}</span><small>${project.task_count} tasks</small>`;
    button.addEventListener("click", () => openProject(project.id));
    li.appendChild(button);
    list.appendChild(li);
  });
}

function renderMembers() {
  const chips = el("member-chips");
  chips.innerHTML = "";
  state.members.forEach((member) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = member.name + (member.role === "owner" ? " (owner)" : "");
    if (state.project && state.user.id === state.project.owner_id && member.id !== state.user.id) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "chip-x";
      remove.textContent = "\u00d7";
      remove.title = "Remove member";
      remove.addEventListener("click", async () => {
        await api(`/api/projects/${state.project.id}/members/${member.id}`, { method: "DELETE" });
        await openProject(state.project.id);
      });
      chip.appendChild(remove);
    }
    chips.appendChild(chip);
  });
}

function renderBoard() {
  document.querySelectorAll(".column").forEach((column) => {
    const status = column.dataset.status;
    const cards = column.querySelector(".cards");
    cards.innerHTML = "";
    const items = state.tasks.filter((task) => task.status === status);
    column.querySelector(".count").textContent = items.length;
    items.forEach((task) => cards.appendChild(taskCard(task)));
  });
}

function taskCard(task) {
  const card = document.createElement("article");
  card.className = "card";
  card.draggable = true;
  card.dataset.taskId = task.id;
  card.innerHTML = `
    <h3>${escapeHtml(task.title)}</h3>
    ${task.description ? `<p class="muted small">${escapeHtml(task.description).slice(0, 120)}</p>` : ""}
    <footer>
      <span class="assignee">${task.assignee_name ? escapeHtml(task.assignee_name) : "Unassigned"}</span>
      <span class="muted small">${task.comment_count} comments</span>
    </footer>`;
  card.addEventListener("click", () => openTask(task));
  card.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData("text/plain", String(task.id));
    event.dataTransfer.effectAllowed = "move";
  });
  return card;
}

function escapeHtml(text) {
  return String(text == null ? "" : text).replace(/[&<>"']/g, (character) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
  });
}

/* ------------------------------------------------------------------ loading */

async function loadProjects() {
  const data = await api("/api/projects");
  state.projects = data.projects;
  renderProjects();
}

async function openProject(projectId) {
  const data = await api(`/api/projects/${projectId}`);
  state.project = data.project;
  state.tasks = data.tasks;
  state.members = data.members;
  el("empty-state").classList.add("hidden");
  el("project-view").classList.remove("hidden");
  el("project-name").textContent = data.project.name;
  el("project-desc").textContent = data.project.description || "";
  renderMembers();
  renderBoard();
  renderProjects();
  if (state.socket) {
    state.socket.emit("project:subscribe", projectId);
  }
}

/* --------------------------------------------------------------- task dialog */

function fillAssigneeSelect(selectedId) {
  const select = el("task-form").elements.assigneeId;
  select.innerHTML = '<option value="">Unassigned</option>';
  state.members.forEach((member) => {
    const option = document.createElement("option");
    option.value = member.id;
    option.textContent = member.name;
    if (selectedId && Number(selectedId) === member.id) option.selected = true;
    select.appendChild(option);
  });
}

function openTask(task) {
  state.editingTask = task || null;
  const form = el("task-form");
  form.reset();
  el("task-error").textContent = "";
  el("dialog-title").textContent = task ? "Edit task" : "New task";
  el("delete-task").classList.toggle("hidden", !task);
  el("comments-section").classList.toggle("hidden", !task);

  if (task) {
    form.elements.title.value = task.title;
    form.elements.description.value = task.description || "";
    form.elements.status.value = task.status;
    fillAssigneeSelect(task.assignee_id);
    loadComments(task.id);
  } else {
    fillAssigneeSelect(null);
    const status = document.querySelector(".column:hover")?.dataset.status || "todo";
    form.elements.status.value = status;
  }
  el("task-dialog").showModal();
}

async function loadComments(taskId) {
  const data = await api(`/api/tasks/${taskId}/comments`);
  const list = el("comment-list");
  list.innerHTML = "";
  if (data.comments.length === 0) {
    list.innerHTML = '<li class="muted small">No comments yet.</li>';
  }
  data.comments.forEach((comment) => {
    const li = document.createElement("li");
    li.innerHTML = `<strong>${escapeHtml(comment.author_name)}</strong>
      <span class="muted small">${escapeHtml(comment.created_at)}</span>
      <p>${escapeHtml(comment.body)}</p>`;
    list.appendChild(li);
  });
}

/* ------------------------------------------------------------------- events */

el("task-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const payload = {
    title: form.elements.title.value,
    description: form.elements.description.value,
    status: form.elements.status.value,
    assigneeId: form.elements.assigneeId.value ? Number(form.elements.assigneeId.value) : null,
  };
  try {
    if (state.editingTask) {
      await api(`/api/tasks/${state.editingTask.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      await api(`/api/projects/${state.project.id}/tasks`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    el("task-dialog").close();
    await openProject(state.project.id);
  } catch (error) {
    el("task-error").textContent = error.message;
  }
});

el("delete-task").addEventListener("click", async () => {
  if (!state.editingTask) return;
  if (!window.confirm("Delete this task?")) return;
  await api(`/api/tasks/${state.editingTask.id}`, { method: "DELETE" });
  el("task-dialog").close();
  await openProject(state.project.id);
});

el("comment-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.editingTask) return;
  const input = event.target.elements.body;
  await api(`/api/tasks/${state.editingTask.id}/comments`, {
    method: "POST",
    body: JSON.stringify({ body: input.value }),
  });
  input.value = "";
  await loadComments(state.editingTask.id);
});

document.querySelectorAll(".add-card").forEach((button) => {
  button.addEventListener("click", () => {
    openTask(null);
    el("task-form").elements.status.value = button.dataset.add;
  });
});

document.querySelectorAll(".column").forEach((column) => {
  column.addEventListener("dragover", (event) => {
    event.preventDefault();
    column.classList.add("drop-target");
  });
  column.addEventListener("dragleave", () => column.classList.remove("drop-target"));
  column.addEventListener("drop", async (event) => {
    event.preventDefault();
    column.classList.remove("drop-target");
    const taskId = Number(event.dataTransfer.getData("text/plain"));
    const task = state.tasks.find((item) => item.id === taskId);
    if (!task || task.status === column.dataset.status) return;
    await api(`/api/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: column.dataset.status }),
    });
    await openProject(state.project.id);
  });
});

el("project-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const project = await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({
      name: form.elements.name.value,
      description: form.elements.description.value,
    }),
  });
  form.reset();
  await loadProjects();
  await openProject(project.project.id);
});

el("member-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    await api(`/api/projects/${state.project.id}/members`, {
      method: "POST",
      body: JSON.stringify({ email: form.elements.email.value }),
    });
    form.reset();
    await openProject(state.project.id);
  } catch (error) {
    window.alert(error.message);
  }
});

el("logout-btn").addEventListener("click", async () => {
  await api("/api/auth/logout", { method: "POST" });
  window.location.href = "/";
});

/* ------------------------------------------------------------ notifications */

async function loadNotifications() {
  const data = await api("/api/notifications");
  const badge = el("notif-count");
  badge.textContent = data.unread;
  badge.classList.toggle("hidden", data.unread === 0);
  const list = el("notif-list");
  list.innerHTML = "";
  if (data.notifications.length === 0) {
    list.innerHTML = '<li class="muted small">Nothing yet.</li>';
  }
  data.notifications.forEach((item) => {
    const li = document.createElement("li");
    li.className = item.is_read ? "read" : "";
    li.innerHTML = `<p>${escapeHtml(item.message)}</p><span class="muted small">${escapeHtml(item.created_at)}</span>`;
    list.appendChild(li);
  });
}

el("notif-btn").addEventListener("click", () => {
  el("notif-panel").classList.toggle("hidden");
  loadNotifications();
});
el("notif-close").addEventListener("click", () => el("notif-panel").classList.add("hidden"));
el("notif-read").addEventListener("click", async () => {
  await api("/api/notifications/read", { method: "POST", body: JSON.stringify({}) });
  await loadNotifications();
});

/* --------------------------------------------------------------- real-time */

function connectSocket() {
  const socket = io({ withCredentials: true });
  state.socket = socket;

  socket.on("connect", () => {
    el("connection").textContent = "live";
    el("connection").classList.add("on");
    if (state.project) socket.emit("project:subscribe", state.project.id);
  });
  socket.on("disconnect", () => {
    el("connection").textContent = "offline";
    el("connection").classList.remove("on");
  });

  const refresh = () => {
    if (state.project) openProject(state.project.id);
  };
  socket.on("task:created", refresh);
  socket.on("task:updated", refresh);
  socket.on("task:deleted", refresh);
  socket.on("member:added", refresh);
  socket.on("member:removed", refresh);
  socket.on("comment:created", (payload) => {
    if (state.editingTask && payload.taskId === state.editingTask.id) {
      loadComments(payload.taskId);
    }
    refresh();
  });
  socket.on("notification", () => loadNotifications());
}

/* -------------------------------------------------------------------- boot */

(async function boot() {
  try {
    const me = await api("/api/auth/me");
    state.user = me.user;
  } catch (error) {
    window.location.href = "/";
    return;
  }
  el("who").textContent = state.user.name;
  await loadProjects();
  await loadNotifications();
  connectSocket();
  if (state.projects.length > 0) {
    await openProject(state.projects[0].id);
  }
})();
