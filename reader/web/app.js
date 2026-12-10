"use strict";

const byId = (id) => document.getElementById(id);
const ui = Object.fromEntries([
  "volumes", "connection", "breadcrumbs", "folder-title", "count", "search", "upload",
  "file-picker", "transfers", "transfer-status", "percent", "progress", "notice", "listing",
  "drop-zone",
].map((id) => [id, byId(id)]));
const state = { volumes: [], volume: null, path: "", entries: [], loading: false, error: "", request: 0 };
const collator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "medium" });
let uploading = false;
let dragDepth = 0;

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function icon(className) {
  const node = element("span", className);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function action(text, handler, className = "") {
  const button = element("button", className, text);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function apiPath(endpoint, params) {
  return `/api/${endpoint}?${new URLSearchParams(params)}`;
}

async function checkedFetch(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Ошибка HTTP ${response.status}`);
  }
  return response;
}

async function getJSON(url) {
  return (await checkedFetch(url)).json();
}

function setConnection(connected) {
  ui.connection.textContent = connected ? "Ридер в сети" : "Нет соединения";
  ui.connection.parentElement.classList.toggle("online", connected);
}

function showNotice(message = "", error = false) {
  ui.notice.hidden = !message;
  ui.notice.textContent = message;
  ui.notice.classList.toggle("error", error);
}

function renderVolumes() {
  ui.volumes.replaceChildren(...state.volumes.map((volume) => {
    const button = action(volume.label, () => browse(volume, ""), "volume");
    button.prepend(icon("disk"));
    if (volume.id === state.volume?.id) button.setAttribute("aria-current", "true");
    return button;
  }));
}

function renderBreadcrumbs() {
  ui.breadcrumbs.replaceChildren();
  if (!state.volume) return;

  const parts = state.path ? state.path.split("/") : [];
  const labels = [state.volume.label, ...parts];
  labels.forEach((name, index) => {
    if (index > 0) ui.breadcrumbs.append(icon("separator"), document.createTextNode(" / "));
    if (index === labels.length - 1) {
      const current = element("span", "", name);
      current.setAttribute("aria-current", "page");
      ui.breadcrumbs.append(current);
    } else {
      ui.breadcrumbs.append(action(name, () => browse(state.volume, parts.slice(0, index).join("/"))));
    }
  });
  ui["folder-title"].textContent = parts.at(-1) || "Файлы";
}

function splitSize(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 ** 2).toLocaleString("ru", { maximumFractionDigits: 1 })} МБ`;
}

function fileRow(entry) {
  const row = element("tr");
  const path = [state.path, entry.name].filter(Boolean).join("/");
  const name = element("td");
  const download = element("td");
  const url = apiPath("download", { volume: state.volume.id, path });

  const link = entry.directory
    ? action("", () => browse(state.volume, path), "entry")
    : element("a", "entry");
  if (!entry.directory) {
    link.href = url;
    link.download = entry.name;
    const arrow = element("a", "download", "↓");
    arrow.href = url;
    arrow.download = entry.name;
    arrow.setAttribute("aria-label", `Скачать ${entry.name}`);
    download.append(arrow);
  }
  download.append(libraryActions(entry, path));
  link.append(icon(entry.directory ? "entry-icon folder" : "entry-icon"), element("span", "entry-name", entry.name));
  name.append(link);
  const updated = entry.modified ? new Date(entry.modified) : null;
  row.append(
    name,
    element("td", "meta", entry.directory ? "—" : splitSize(entry.size)),
    element("td", "meta", updated && !Number.isNaN(updated.valueOf()) ? dateFormat.format(updated) : "—"),
    download,
  );
  return row;
}

function placeholder(title, detail, retry) {
  const box = element("div", "empty");
  box.append(element("strong", "", title), element("p", "", detail));
  if (retry) box.append(action("Повторить", retry, "primary"));
  ui.listing.replaceChildren(box);
}

function renderFiles() {
  const query = ui.search.value.trim().toLocaleLowerCase("ru");
  const ready = Boolean(state.volume && !state.loading && !state.error);
  ui.upload.disabled = !ready || uploading;
  ui.search.disabled = !ready;
  ui.count.textContent = "";

  if (state.loading) {
    placeholder("Загрузка…", "Получаем список файлов.");
    return;
  }
  if (state.error) {
    placeholder("Не удалось открыть папку", state.error, () => {
      if (state.volume) browse(state.volume, state.path);
      else initialize();
    });
    return;
  }
  if (!state.volume) {
    placeholder("Накопители недоступны", "Проверьте память ридера и подключение карты.", initialize);
    return;
  }
  const visible = state.entries.filter((entry) => entry.name.toLocaleLowerCase("ru").includes(query));
  ui.count.textContent = String(visible.length);
  if (!visible.length) {
    placeholder(query ? "Совпадений нет" : "Папка пуста", query
      ? "Измените запрос поиска."
      : "Загрузите книгу кнопкой выше или перетащите файл в эту область.");
    return;
  }

  const table = element("table");
  const headers = table.createTHead().insertRow();
  ["Название", "Размер", "Изменён", ""].forEach((label) => {
    const header = element("th", "", label);
    header.scope = "col";
    if (!label) header.setAttribute("aria-label", "Скачивание");
    headers.append(header);
  });
  table.createTBody().append(...visible.map(fileRow));
  ui.listing.replaceChildren(table);
}

async function browse(volume, path, preserveSearch = false) {
  const request = ++state.request;
  Object.assign(state, { volume, path, entries: [], loading: true, error: "" });
  if (!preserveSearch) {
    ui.search.value = "";
    showNotice();
  }
  renderVolumes();
  renderBreadcrumbs();
  renderFiles();

  try {
    const items = await getJSON(apiPath("files", { volume: volume.id, path }));
    if (request !== state.request) return;
    state.entries = items.sort((a, b) => Number(b.directory) - Number(a.directory) || collator.compare(a.name, b.name));
    setConnection(true);
  } catch (error) {
    if (request !== state.request) return;
    state.error = error.message;
    if (error instanceof TypeError) setConnection(false);
  } finally {
    if (request === state.request) {
      state.loading = false;
      renderFiles();
    }
  }
}

function updateProgress(value) {
  const percentage = Math.round(value);
  ui.progress.value = percentage;
  ui.percent.textContent = `${percentage}%`;
}

function transfer(file, volume, path, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiPath("upload", { volume: volume.id, path, name: file.name }));
    xhr.setRequestHeader("X-PocketBook", "1");
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total) onProgress(event.loaded / event.total);
    });
    xhr.addEventListener("load", () => {
      if (xhr.status === 201) {
        resolve();
        return;
      }
      let message = `Ошибка HTTP ${xhr.status}`;
      try {
        message = JSON.parse(xhr.responseText).error || message;
      } catch {
        // A proxy or a disconnected server can return a plain-text response.
      }
      reject(new Error(message));
    });
    xhr.addEventListener("error", () => reject(new Error("Соединение с ридером прервано")));
    xhr.send(file);
  });
}

async function uploadFiles(files) {
  if (ui.upload.disabled || !files.length) return;
  const { volume, path } = state;
  const destination = [volume.label, path].filter(Boolean).join(" / ");
  const failures = [];
  uploading = true;
  ui.transfers.hidden = false;
  showNotice();
  renderFiles();

  let index = 0;
  for (const file of files) {
    ui["transfer-status"].textContent = `${file.name} · ${index + 1} из ${files.length}`;
    updateProgress(index / files.length * 100);
    try {
      await transfer(file, volume, path, (fraction) => updateProgress((index + fraction) / files.length * 100));
    } catch (error) {
      failures.push(`${file.name} — ${error.message}`);
    }
    index++;
  }

  if (state.volume?.id === volume.id && state.path === path && !state.loading) {
    await browse(volume, path, true);
  }
  uploading = false;
  ui.transfers.hidden = true;
  const summary = `Загружено ${files.length - failures.length} из ${files.length} · ${destination}`;
  showNotice([summary, ...failures].join("\n"), failures.length > 0);
  renderFiles();
}

async function initialize() {
  state.loading = true;
  renderFiles();
  try {
    state.volumes = await getJSON("/api/volumes");
    renderVolumes();
    setConnection(true);
    if (state.volumes.length) {
      await browse(state.volumes[0], "");
      return;
    }
  } catch (error) {
    state.error = error.message;
    setConnection(false);
  }
  state.loading = false;
  renderFiles();
}

ui.search.addEventListener("input", renderFiles);
ui.upload.addEventListener("click", () => ui["file-picker"].click());
ui["file-picker"].addEventListener("change", (event) => {
  const files = Array.from(event.target.files);
  event.target.value = "";
  uploadFiles(files);
});

function isFileDrag(event) {
  return event.dataTransfer?.types.includes("Files");
}

window.addEventListener("dragover", (event) => {
  if (isFileDrag(event)) event.preventDefault();
});
window.addEventListener("drop", (event) => {
  if (isFileDrag(event)) event.preventDefault();
});
ui["drop-zone"].addEventListener("dragenter", (event) => {
  if (!isFileDrag(event)) return;
  dragDepth++;
  ui["drop-zone"].classList.toggle("dragging", !ui.upload.disabled);
});
ui["drop-zone"].addEventListener("dragover", (event) => {
  if (isFileDrag(event)) event.dataTransfer.dropEffect = ui.upload.disabled ? "none" : "copy";
});
ui["drop-zone"].addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) ui["drop-zone"].classList.remove("dragging");
});
ui["drop-zone"].addEventListener("drop", (event) => {
  if (!isFileDrag(event)) return;
  dragDepth = 0;
  ui["drop-zone"].classList.remove("dragging");
  uploadFiles(Array.from(event.dataTransfer.files));
});

initialize();
