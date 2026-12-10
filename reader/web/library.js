"use strict";

function libraryActions(entry, path) {
  const button = action("⋯", () => openLibraryActions(entry, path), "download library-row-action");
  button.setAttribute("aria-label", `Действия с ${entry.name}`);
  button.setAttribute("aria-haspopup", "dialog");
  return button;
}

function openLibraryActions(entry, sourcePath) {
  const sourceVolume = state.volume;
  const sourceFolder = state.path;
  const dialog = element("dialog");
  dialog.id = "library-dialog";
  dialog.setAttribute("aria-labelledby", "library-dialog-title");

  const header = element("header", "save-header");
  const description = element("div");
  const heading = element("h2", "", "Управление библиотекой");
  heading.id = "library-dialog-title";
  description.append(heading, element("p", "", entry.name));
  const close = action("×", () => dialog.close(), "dismiss");
  close.setAttribute("aria-label", "Закрыть");
  header.append(description, close);

  const fields = element("div", "save-fields");
  const status = element("p", "notice error");
  status.setAttribute("role", "alert");
  status.hidden = true;
  const footer = element("div", "save-actions");
  const back = action("Отмена", () => dialog.close(), "secondary");
  const submit = element("button", "primary");
  submit.type = "submit";
  footer.append(back, submit);

  const form = element("form");
  form.append(header, fields, status, footer);
  dialog.append(form);
  let execute = null;
  let busy = false;

  function setStatus(message = "") {
    status.textContent = message;
    status.hidden = !message;
  }

  function showForm(title, content, submitLabel, operation) {
    heading.textContent = title;
    fields.replaceChildren(content);
    submit.textContent = submitLabel;
    submit.disabled = false;
    submit.hidden = false;
    execute = operation;
    setStatus();
  }

  function rename() {
    const label = element("label", "field-label", "Новое имя");
    const input = element("input");
    input.value = entry.name;
    input.required = true;
    input.maxLength = 255;
    label.append(input);
    showForm("Переименовать", label, "Сохранить", () => ({
      endpoint: "rename",
      values: { name: input.value },
      success: "Имя изменено",
    }));
    input.focus();
    input.select();
  }

  function move() {
    const label = element("label", "field-label", "Накопитель");
    const volumes = element("select");
    volumes.replaceChildren(...state.volumes.map(({ id, label }) => new Option(label, id)));
    volumes.value = sourceVolume.id;
    label.append(volumes);

    const picker = element("div", "folder-picker");
    const location = element("p");
    const folders = element("div", "library-folders");
    picker.append(location, folders);
    const controls = document.createDocumentFragment();
    controls.append(label, picker);
    let destination = sourceFolder;
    let request = 0;

    showForm("Переместить", controls, "Переместить сюда", () => ({
      endpoint: "move",
      values: { toVolume: volumes.value, toPath: destination },
      success: "Перемещено",
    }));

    async function listFolders(path) {
      const current = ++request;
      const volume = volumes.value;
      destination = path;
      submit.disabled = true;
      location.textContent = path || "Корень накопителя";
      folders.replaceChildren(element("p", "", "Загрузка папок…"));
      setStatus();

      try {
        const entries = await getJSON(apiPath("files", { volume, path }));
        if (current !== request || !dialog.open) return;
        const buttons = entries
          .filter((item) => item.directory)
          .sort((a, b) => collator.compare(a.name, b.name))
          .flatMap((item) => {
            const next = [path, item.name].filter(Boolean).join("/");
            if (volume === sourceVolume.id && entry.directory && next === sourcePath) return [];
            return [action(item.name, () => listFolders(next), "secondary")];
          });
        if (path) {
          const parent = path.split("/").slice(0, -1).join("/");
          buttons.unshift(action("↑ На уровень выше", () => listFolders(parent), "secondary"));
        }
        folders.replaceChildren(...(buttons.length ? buttons : [element("p", "", "Вложенных папок нет.")]));
        submit.disabled = volume === sourceVolume.id && path === sourceFolder;
      } catch (error) {
        if (current !== request || !dialog.open) return;
        setStatus(error.message);
        folders.replaceChildren(action("К корню накопителя", () => listFolders(""), "secondary"));
      }
    }

    volumes.addEventListener("change", () => listFolders(""));
    listFolders(sourceFolder);
    volumes.focus();
  }

  function remove() {
    const warning = entry.directory
      ? "Папка и всё её содержимое будут удалены без возможности восстановления."
      : "Файл будет удалён без возможности восстановления.";
    showForm("Удалить", element("p", "notice error", warning), "Удалить", () => ({
      endpoint: "delete",
      values: {},
      success: entry.directory ? "Папка удалена" : "Файл удалён",
    }));
    back.focus();
  }

  const choices = element("div", "library-dialog-choices");
  choices.append(
    action("Переименовать", rename, "secondary"),
    action("Переместить", move, "secondary"),
    action("Удалить", remove, "secondary"),
  );
  fields.append(choices);
  submit.hidden = true;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!execute || busy || submit.disabled) return;
    const { endpoint, values, success } = execute();
    const controls = [...fields.querySelectorAll("button, input, select")].filter((node) => !node.disabled);
    busy = true;
    for (const node of [...controls, submit, close, back]) node.disabled = true;
    setStatus();

    try {
      await checkedFetch(apiPath(endpoint, { volume: sourceVolume.id, path: sourcePath, ...values }), {
        method: "POST",
        headers: { "X-PocketBook": "1" },
      });
      dialog.close();
      await browse(sourceVolume, sourceFolder, true);
      showNotice(success);
    } catch (error) {
      setStatus(error.message);
    } finally {
      busy = false;
      for (const node of [...controls, submit, close, back]) node.disabled = false;
    }
  });

  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
