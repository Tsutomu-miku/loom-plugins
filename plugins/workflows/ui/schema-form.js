import { escape } from "./view.js";

const templated = value => typeof value === "string" && value.includes("{{");
const simple = ["boolean", "string", "number", "integer"];
const exists = (input, key) => Object.hasOwn(input ?? {}, key);
export function schemaForm(schema, values, ui) {
  let complex = false;
  const markup = Object.entries(schema?.properties ?? {}).map(([key, field]) => {
    if (!field || typeof field !== "object") return "";
    const value = exists(values, key) ? values[key] : undefined;
    const required = schema.required?.includes(key);
    const label = (field.title || key) + (required ? " · " + ui.t("required") : "");
    const attrs = 'data-schema-field="' + escape(key) + '"';
    let control;
    if (Array.isArray(field.enum) && field.enum.every(item => item === null || ["string", "boolean", "number"].includes(typeof item)) && !templated(value)) {
      const index = field.enum.findIndex(item => item === value);
      control = '<select class="lm-select" ' + attrs + ' data-schema-kind="enum">' +
        ui.options([["", "—"], ...field.enum.map((item, i) => [String(i), String(item)])], index < 0 ? "" : String(index)) + "</select>";
    } else if (templated(value)) {
      control = '<input class="lm-input" ' + attrs + ' data-schema-kind="string" value="' + escape(value) + '">';
    } else if (field.type === "boolean") {
      return '<label class="lm-switch wf-schema-switch"><input type="checkbox" class="lm-toggle" role="switch" ' + attrs + ' data-schema-kind="boolean"' +
        ((value ?? field.default) === true ? " checked" : "") + '><span>' + escape(label) + "</span></label>";
    } else if (simple.includes(field.type)) {
      const numeric = field.type !== "string";
      control = '<input class="lm-input" ' + attrs + ' data-schema-kind="' + field.type +
        '" type="' + (numeric ? "number" : "text") + '"' +
        (numeric ? ' step="' + (field.type === "integer" ? "1" : "any") + '"' : "") +
        ' value="' + escape(value) + '" placeholder="' + escape(field.default) + '">';
    } else {
      complex = true;
      return "";
    }
    return '<label class="lm-field"><span class="lm-label">' + escape(label) + "</span>" + control +
      (field.description ? '<small class="lm-help">' + escape(field.description) + "</small>" : "") + "</label>";
  }).join("");
  return markup + (complex ? '<p class="lm-help">' + ui.t("useJson") + "</p>" : "");
}

export function setSchemaValue(input, schema, field, kind, value) {
  const next = { ...input };
  const numeric = kind === "number" || kind === "integer";
  if ((numeric || kind === "enum") && value === "") {
    delete next[field];
    return next;
  }
  const parsed = numeric ? Number(value) : kind === "enum" ? schema.properties[field].enum[Number(value)] : value;
  Object.defineProperty(next, field, { value: parsed, writable: true, enumerable: true, configurable: true });
  return next;
}
