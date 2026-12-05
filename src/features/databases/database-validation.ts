export const implementedPropertyTypes = [
  "TITLE",
  "TEXT",
  "NUMBER",
  "DATE",
  "CHECKBOX",
  "SELECT",
  "MULTI_SELECT",
  "STATUS",
  "RELATION",
  "URL",
  "EMAIL",
] as const;

export type ImplementedPropertyType = (typeof implementedPropertyTypes)[number];
export type PropertyOption = { id: string; name: string; color: string };
export type StatusGroup = { id: string; name: string; color: string; options: PropertyOption[] };
export type PropertyConfig = Record<string, unknown>;
export type PropertyValidation = { ok: true; value: unknown | null } | { ok: false; error: string };

const colors = new Set(["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOption(value: unknown): value is PropertyOption {
  return isRecord(value) && typeof value.id === "string" && uuidPattern.test(value.id) &&
    typeof value.name === "string" && value.name.trim().length > 0 && value.name.length <= 80 &&
    typeof value.color === "string" && colors.has(value.color);
}

function validateOptions(value: unknown): value is PropertyOption[] {
  if (!Array.isArray(value) || value.length > 100 || !value.every(isOption)) return false;
  const ids = value.map((option) => option.id);
  return new Set(ids).size === ids.length;
}

function flattenStatusOptions(config: unknown): PropertyOption[] | null {
  if (!isRecord(config) || !Array.isArray(config.groups) || config.groups.length > 10) return null;
  const groupIds = new Set<string>();
  const options: PropertyOption[] = [];
  for (const group of config.groups) {
    if (!isRecord(group) || typeof group.id !== "string" || !uuidPattern.test(group.id) || groupIds.has(group.id) ||
      typeof group.name !== "string" || group.name.trim().length === 0 || group.name.length > 80 ||
      typeof group.color !== "string" || !colors.has(group.color) || !validateOptions(group.options)) return null;
    groupIds.add(group.id);
    options.push(...group.options);
  }
  if (new Set(options.map((option) => option.id)).size !== options.length) return null;
  return options;
}

export function isImplementedPropertyType(value: unknown): value is ImplementedPropertyType {
  return typeof value === "string" && implementedPropertyTypes.some((type) => type === value);
}

export function validatePropertyConfig(type: ImplementedPropertyType, value: unknown): value is PropertyConfig {
  if (value === undefined || value === null) return true;
  if (!isRecord(value)) return false;
  if (type === "SELECT" || type === "MULTI_SELECT") return validateOptions(value.options);
  if (type === "STATUS") return flattenStatusOptions(value) !== null;
  if (type === "NUMBER") return value.format === undefined || ["number", "percent", "currency"].includes(String(value.format));
  if (type === "DATE") return value.includeTime === undefined || typeof value.includeTime === "boolean";
  return Object.keys(value).length === 0;
}

export function getPropertyOptions(type: ImplementedPropertyType, config: unknown): PropertyOption[] {
  if (type === "STATUS") return flattenStatusOptions(config) ?? [];
  if ((type === "SELECT" || type === "MULTI_SELECT") && isRecord(config) && validateOptions(config.options)) {
    return config.options;
  }
  return [];
}

function parseDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validatePropertyValue(
  type: ImplementedPropertyType,
  config: unknown,
  input: unknown,
): PropertyValidation {
  if (type === "RELATION") return { ok: false, error: "Relationswerte müssen über die Relationsoperation gespeichert werden." };
  if (input === null || input === undefined) return { ok: true, value: null };
  if (!validatePropertyConfig(type, config)) return { ok: false, error: "Property-Konfiguration ist ungültig." };

  switch (type) {
    case "TITLE":
      return typeof input === "string" && input.trim().length > 0 && input.trim().length <= 160
        ? { ok: true, value: input.trim() }
        : { ok: false, error: "Der Titel muss zwischen 1 und 160 Zeichen enthalten." };
    case "TEXT":
      return typeof input === "string" && input.length <= 10000
        ? { ok: true, value: input || null }
        : { ok: false, error: "Text darf höchstens 10000 Zeichen enthalten." };
    case "NUMBER": {
      const number = typeof input === "number"
        ? input
        : typeof input === "string" && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(input.trim())
          ? Number(input)
          : Number.NaN;
      return Number.isFinite(number)
        ? { ok: true, value: number }
        : { ok: false, error: "Es muss eine endliche Zahl angegeben werden." };
    }
    case "DATE":
      return parseDate(input)
        ? { ok: true, value: input }
        : { ok: false, error: "Das Datum muss im Format JJJJ-MM-TT gültig sein." };
    case "CHECKBOX":
      return typeof input === "boolean"
        ? { ok: true, value: input }
        : { ok: false, error: "Der Checkbox-Wert muss boolesch sein." };
    case "SELECT":
    case "STATUS": {
      const options = getPropertyOptions(type, config);
      return typeof input === "string" && options.some((option) => option.id === input)
        ? { ok: true, value: input }
        : { ok: false, error: "Die Auswahl gehört nicht zu den konfigurierten Optionen." };
    }
    case "MULTI_SELECT": {
      const options = getPropertyOptions(type, config);
      return Array.isArray(input) && input.length <= 100 && input.every((item) => typeof item === "string" && options.some((option) => option.id === item)) &&
        new Set(input).size === input.length
        ? { ok: true, value: input }
        : { ok: false, error: "Die Mehrfachauswahl enthält ungültige oder doppelte Optionen." };
    }
    case "URL": {
      if (typeof input !== "string" || input.length > 2048) return { ok: false, error: "Die URL ist ungültig." };
      try {
        const url = new URL(input);
        return ["http:", "https:"].includes(url.protocol)
          ? { ok: true, value: url.toString() }
          : { ok: false, error: "Nur HTTP- und HTTPS-URLs sind zulässig." };
      } catch {
        return { ok: false, error: "Die URL ist ungültig." };
      }
    }
    case "EMAIL":
      return typeof input === "string" && input.length <= 320 && emailPattern.test(input)
        ? { ok: true, value: input.trim() }
        : { ok: false, error: "Die E-Mail-Adresse ist ungültig." };
  }
}

export function convertPropertyValue(
  oldType: ImplementedPropertyType,
  oldConfig: unknown,
  newType: ImplementedPropertyType,
  newConfig: unknown,
  value: unknown,
): PropertyValidation {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (oldType === newType) return validatePropertyValue(newType, newConfig, value);

  const oldOptions = getPropertyOptions(oldType, oldConfig);
  const newOptions = getPropertyOptions(newType, newConfig);
  let candidate: unknown = value;

  if ((oldType === "SELECT" || oldType === "STATUS") && typeof value === "string") {
    const oldOption = oldOptions.find((option) => option.id === value);
    if (oldOption && (newType === "SELECT" || newType === "STATUS")) {
      candidate = newOptions.find((option) => option.name.toLowerCase() === oldOption.name.toLowerCase())?.id;
    } else if (oldOption && newType === "TEXT") {
      candidate = oldOption.name;
    }
  } else if (oldType === "MULTI_SELECT" && Array.isArray(value) && newType === "TEXT") {
    candidate = value.map((id) => oldOptions.find((option) => option.id === id)?.name ?? "").filter(Boolean).join(", ");
  } else if (newType === "TEXT") {
    if (oldType === "CHECKBOX") candidate = String(value);
    else if (oldType === "DATE" || oldType === "NUMBER" || oldType === "URL" || oldType === "EMAIL") candidate = String(value);
  } else if (oldType === "TEXT" && newType === "CHECKBOX" && typeof value === "string") {
    if (/^(true|false)$/i.test(value.trim())) candidate = value.trim().toLowerCase() === "true";
  } else if (oldType === "TEXT" && (newType === "SELECT" || newType === "STATUS") && typeof value === "string") {
    candidate = newOptions.find((option) => option.name.toLowerCase() === value.trim().toLowerCase())?.id;
  }

  return validatePropertyValue(newType, newConfig, candidate);
}
