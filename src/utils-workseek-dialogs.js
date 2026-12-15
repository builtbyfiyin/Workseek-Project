// Workseek inline action messages. These stay in the page flow: no browser alerts,
// no modal overlays, and no floating confirmation popups.
let activeCleanup = null;
function openInlineAction({ title, message, kind = "confirm", value = "", placeholder = "", confirmText, danger = false }) {
  if (activeCleanup) activeCleanup(null);
  return new Promise((resolve) => {
    const root = document.getElementById("root") || document.body;
    const panel = document.createElement("section");
    panel.className = "workseek-inline-action";
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", title);
    const heading = document.createElement("h3"); heading.textContent = title;
    const body = document.createElement("p"); body.textContent = message;
    panel.append(heading, body);
    let field;
    if (kind === "prompt") {
      field = document.createElement("textarea");
      field.className = "workseek-inline-action-input";
      field.value = value || "";
      field.placeholder = placeholder;
      field.rows = 3;
      field.setAttribute("aria-label", title);
      panel.append(field);
    }
    const actions = document.createElement("div"); actions.className = "workseek-inline-action-buttons";
    const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "button button-outline"; cancel.textContent = "Cancel";
    const accept = document.createElement("button"); accept.type = "button"; accept.className = danger ? "button button-danger" : "button button-orange"; accept.textContent = confirmText || (kind === "prompt" ? "Save" : "Continue");
    actions.append(cancel, accept); panel.append(actions);
    const first = root.firstElementChild;
    if (first) root.insertBefore(panel, first); else root.append(panel);
    const finish = (result) => { panel.remove(); document.removeEventListener("keydown", onKey); activeCleanup = null; resolve(result); };
    const onKey = (event) => { if (event.key === "Escape") finish(kind === "prompt" ? null : false); if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && kind === "prompt") finish(field.value); };
    cancel.addEventListener("click", () => finish(kind === "prompt" ? null : false));
    accept.addEventListener("click", () => finish(kind === "prompt" ? field.value : true));
    document.addEventListener("keydown", onKey);
    activeCleanup = finish;
    (field || accept).focus();
    panel.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  });
}
export const workseekConfirm = (message, options = {}) => {
  const text = String(message || "").toLowerCase();
  const title = options.title || (text.includes("delete your workseek account") ? "Delete your Workseek account" : text.includes("remove") ? "Remove this item" : text.includes("delete") ? "Delete this item" : text.includes("cancel") ? "Cancel this action" : "Confirm this action");
  const confirmText = options.confirmText || (text.includes("delete") ? "Delete" : text.includes("remove") ? "Remove" : text.includes("cancel") ? "Yes, cancel" : "Continue");
  return openInlineAction({ title, message, confirmText, danger: options.danger ?? (text.includes("delete") || text.includes("remove")) });
};
export const workseekPrompt = (message, value = "", options = {}) => openInlineAction({ title: options.title || "Provide details", message, value, placeholder: options.placeholder || "Enter details here", kind: "prompt", confirmText: options.confirmText || "Save" });
