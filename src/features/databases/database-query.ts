import { getPropertyOptions, isImplementedPropertyType, validatePropertyValue } from "./database-validation";

export type QueryProperty = { id: string; name?: string; type: string; config: unknown };
export type FilterRule = { propertyId: string; operator: string; value?: string | number | boolean | string[] };
export type FilterGroup = { conjunction: "and" | "or"; children: Array<FilterRule | FilterGroup> };
export type SortRule = { propertyId: string; direction: "asc" | "desc" };
export type ViewQuery = { version: 1; filter: FilterGroup; sorts: SortRule[]; groupBy: string | null; collapsedGroups: string[]; groupOrder: string[] };
export const emptyQuery = (): ViewQuery => ({ version: 1, filter: { conjunction: "and", children: [] }, sorts: [], groupBy: null, collapsedGroups: [], groupOrder: [] });
export const operatorLabels: Record<string, string> = { contains: "Enthält", not_contains: "Enthält nicht", eq: "Ist gleich", neq: "Ist nicht gleich", starts_with: "Beginnt mit", ends_with: "Endet mit", empty: "Ist leer", not_empty: "Ist nicht leer", gt: "Größer / nach", gte: "Größer gleich / am oder nach", lt: "Kleiner / vor", lte: "Kleiner gleich / am oder vor", any: "Enthält einen der Werte", checked: "Aktiviert", unchecked: "Nicht aktiviert" };
export function operatorsFor(type: string) {
  if (["TITLE", "TEXT"].includes(type)) return ["contains", "not_contains", "eq", "neq", "starts_with", "ends_with", "empty", "not_empty"];
  if (["NUMBER", "DATE"].includes(type)) return ["eq", "neq", "gt", "gte", "lt", "lte", "empty", "not_empty"];
  if (["SELECT", "STATUS"].includes(type)) return ["eq", "neq", "empty", "not_empty"];
  if (type === "MULTI_SELECT") return ["contains", "not_contains", "any", "empty", "not_empty"];
  if (type === "CHECKBOX") return ["checked", "unchecked"];
  if (["URL", "EMAIL"].includes(type)) return ["eq", "contains", "empty", "not_empty"];
  return [];
}
export function isFilterGroup(value: FilterRule | FilterGroup): value is FilterGroup { return "children" in value; }
function object(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
export function queryFromConfig(config: unknown): ViewQuery {
  const query = object(config) && object(config.query) ? config.query : null;
  return query && object(query.filter) && Array.isArray(query.filter.children) && Array.isArray(query.sorts) && Array.isArray(query.collapsedGroups) && Array.isArray(query.groupOrder) ? query as unknown as ViewQuery : emptyQuery();
}
export function validateViewQuery(value: unknown, properties: readonly QueryProperty[]): value is ViewQuery {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.sorts) || value.sorts.length > 5 || !Array.isArray(value.collapsedGroups) || !Array.isArray(value.groupOrder)) return false;
  const groups = properties.filter((property) => ["STATUS", "SELECT", "CHECKBOX"].includes(property.type));
  if (value.groupBy !== null && !groups.some((property) => property.id === value.groupBy)) return false;
  const groupProperty = groups.find((property) => property.id === value.groupBy);
  const groupIds = new Set(["unassigned", ...(groupProperty?.type === "CHECKBOX" ? ["true", "false"] : groupProperty && isImplementedPropertyType(groupProperty.type) ? getPropertyOptions(groupProperty.type, groupProperty.config).map((option) => option.id) : [])]);
  for (const keys of [value.collapsedGroups, value.groupOrder]) if (keys.length > 1001 || !keys.every((key) => typeof key === "string" && groupIds.has(key)) || new Set(keys).size !== keys.length) return false;
  if (!value.sorts.every((sort) => object(sort) && (sort.direction === "asc" || sort.direction === "desc") && properties.some((property) => property.id === sort.propertyId && operatorsFor(property.type).length && property.type !== "MULTI_SELECT")) || new Set(value.sorts.map((sort) => (sort as Record<string, unknown>).propertyId)).size !== value.sorts.length) return false;
  let count = 0;
  let nodes = 0;
  function visit(node: unknown, depth: number): boolean {
    nodes += 1;
    if (nodes > 64) return false;
    if (!object(node)) return false;
    if ("children" in node) return depth <= 3 && (node.conjunction === "and" || node.conjunction === "or") && Array.isArray(node.children) && node.children.length <= 32 && node.children.every((child) => visit(child, depth + 1));
    count += 1;
    if (count > 32) return false;
    const property = properties.find((item) => item.id === node.propertyId);
    if (!property || !isImplementedPropertyType(property.type) || typeof node.operator !== "string" || !operatorsFor(property.type).includes(node.operator)) return false;
    if (["empty", "not_empty", "checked", "unchecked"].includes(node.operator)) return node.value === undefined;
    if (property.type === "MULTI_SELECT") {
      const options = getPropertyOptions(property.type, property.config);
      return node.operator === "any" ? Array.isArray(node.value) && node.value.length > 0 && node.value.length <= 100 && node.value.every((id) => options.some((option) => option.id === id)) : typeof node.value === "string" && options.some((option) => option.id === node.value);
    }
    if (["TITLE", "TEXT", "URL", "EMAIL"].includes(property.type)) return typeof node.value === "string" && node.value.length > 0 && node.value.length <= 1000;
    return node.value !== null && node.value !== undefined && validatePropertyValue(property.type, property.config, node.value).ok;
  }
  return object(value.filter) && "children" in value.filter && visit(value.filter, 0);
}

export function recordGroups<Row extends { values: Record<string, unknown> }>(records: readonly Row[], property: QueryProperty | undefined, query: ViewQuery) {
  if (!property) return [{ id: "all", name: "Alle Einträge", records: [...records], color: "gray" }];
  const options = property.type === "CHECKBOX" ? [{ id: "true", name: "Aktiviert", color: "green" }, { id: "false", name: "Nicht aktiviert", color: "gray" }] : isImplementedPropertyType(property.type) ? getPropertyOptions(property.type, property.config) : [];
  const groups = [...options, { id: "unassigned", name: "Ohne Wert", color: "gray" }].map((option) => ({ ...option, records: [] as Row[] }));
  const byId = new Map(groups.map((group) => [group.id, group]));
  for (const record of records) {
    const value = record.values[property.id];
    const key = typeof value === "boolean" ? String(value) : typeof value === "string" ? value : "unassigned";
    (byId.get(key) ?? byId.get("unassigned"))!.records.push(record);
  }
  return groups.sort((left, right) => {
    const leftIndex = query.groupOrder.indexOf(left.id); const rightIndex = query.groupOrder.indexOf(right.id);
    return (leftIndex < 0 ? 102 : leftIndex) - (rightIndex < 0 ? 102 : rightIndex);
  });
}
export function queryReferencesProperty(query: ViewQuery, propertyId: string) {
  const visit = (node: FilterGroup | FilterRule): boolean => isFilterGroup(node) ? node.children.some(visit) : node.propertyId === propertyId;
  return query.groupBy === propertyId || query.sorts.some((sort) => sort.propertyId === propertyId) || visit(query.filter);
}