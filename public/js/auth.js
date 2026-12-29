"use strict";

const errorBox = document.getElementById("auth-error");

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    document
      .getElementById("login-form")
      .classList.toggle("hidden", tab.dataset.tab !== "login");
    document
      .getElementById("register-form")
      .classList.toggle("hidden", tab.dataset.tab !== "register");
    errorBox.textContent = "";
  });
});

async function submitJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Something went wrong.");
  }
  return data;
}

function wire(formId, url) {
  const form = document.getElementById(formId);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorBox.textContent = "";
    const payload = Object.fromEntries(new FormData(form).entries());
    try {
      await submitJson(url, payload);
      window.location.href = "/app";
    } catch (error) {
      errorBox.textContent = error.message;
    }
  });
}

wire("login-form", "/api/auth/login");
wire("register-form", "/api/auth/register");

// If a session is already open, skip the form.
fetch("/api/auth/me", { credentials: "same-origin" })
  .then((response) => {
    if (response.ok) window.location.href = "/app";
  })
  .catch(() => {});
