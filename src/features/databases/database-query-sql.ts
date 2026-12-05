import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { getPropertyOptions, isImplementedPropertyType } from "./database-validation";
import { isFilterGroup, validateViewQuery, type FilterGroup, type QueryProperty, type ViewQuery } from "./database-query";

export function buildRecordQuery(databaseId: string, workspaceId: string, query: ViewQuery, properties: readonly QueryProperty[]) {
  if (!validateViewQuery(query, properties)) throw new Error("Ungültige Query-Konfiguration.");
  const propertyMap = new Map(properties.map((property) => [property.id, property]));
  const referenced = new Set(query.sorts.map((sort) => sort.propertyId));
  const collect = (group: FilterGroup) => { for (const node of group.children) { if (isFilterGroup(node)) collect(node); else referenced.add(node.propertyId); } };
  collect(query.filter);
  const valueIds = [...referenced].filter((id) => propertyMap.get(id)?.type !== "TITLE");
  const projection = valueIds.length ? Prisma.sql`LEFT JOIN LATERAL (SELECT jsonb_object_agg(v.property_id::text, v.value_json) AS value_map FROM database_property_values v WHERE v.workspace_id = r.workspace_id AND v.database_id = r.database_id AND v.record_id = r.id AND v.property_id IN (${Prisma.join(valueIds)})) props ON true` : Prisma.empty;
  function jsonValue(property: QueryProperty) {
    return property.type === "TITLE" ? Prisma.sql`to_jsonb(p.title)` : Prisma.sql`(props.value_map -> ${property.id})`;
  }
  function scalar(property: QueryProperty) { return Prisma.sql`(${jsonValue(property)} #>> '{}')`; }
  function empty(property: QueryProperty) { return Prisma.sql`(${jsonValue(property)} IS NULL OR ${jsonValue(property)} = 'null'::jsonb OR ${jsonValue(property)} = '""'::jsonb OR ${jsonValue(property)} = '[]'::jsonb)`; }
  function comparable(property: QueryProperty) {
    if (property.type === "NUMBER") return Prisma.sql`(CASE WHEN jsonb_typeof(${jsonValue(property)}) = 'number' THEN ${scalar(property)}::numeric ELSE NULL END)`;
    if (property.type === "CHECKBOX") return Prisma.sql`(CASE WHEN ${jsonValue(property)} = 'true'::jsonb THEN 1 ELSE 0 END)`;
    return Prisma.sql`NULLIF(${scalar(property)}, '')`;
  }
  function filter(group: FilterGroup): Prisma.Sql | null {
    const clauses = group.children.flatMap((node): Prisma.Sql[] => {
      if (isFilterGroup(node)) { const nested = filter(node); return nested ? [nested] : []; }
      const property = propertyMap.get(node.propertyId)!;
      if (node.operator === "empty") return [empty(property)];
      if (node.operator === "not_empty") return [Prisma.sql`NOT ${empty(property)}`];
      if (node.operator === "checked") return [Prisma.sql`COALESCE(${jsonValue(property)} = 'true'::jsonb, false)`];
      if (node.operator === "unchecked") return [Prisma.sql`NOT COALESCE(${jsonValue(property)} = 'true'::jsonb, false)`];
      if (property.type === "MULTI_SELECT") {
        const ids = Array.isArray(node.value) ? node.value : [node.value as string];
        const member = Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(${jsonValue(property)}) = 'array' THEN ${jsonValue(property)} ELSE '[]'::jsonb END) selected(value) WHERE selected.value IN (${Prisma.join(ids)}))`;
        return [node.operator === "not_contains" ? Prisma.sql`NOT (${member})` : member];
      }
      const text = ["TITLE", "TEXT", "URL", "EMAIL"].includes(property.type);
      const left = text ? Prisma.sql`lower(COALESCE(${scalar(property)}, ''))` : comparable(property);
      const right = text ? Prisma.sql`lower(${String(node.value)})` : property.type === "NUMBER" ? Prisma.sql`${Number(node.value)}::numeric` : Prisma.sql`${String(node.value)}`;
      if (node.operator === "contains" || node.operator === "not_contains") {
        const contained = Prisma.sql`strpos(${left}, ${right}) > 0`;
        return [node.operator === "not_contains" ? Prisma.sql`NOT (${contained})` : contained];
      }
      if (node.operator === "starts_with") return [Prisma.sql`left(${left}, char_length(${right})) = ${right}`];
      if (node.operator === "ends_with") return [Prisma.sql`right(${left}, char_length(${right})) = ${right}`];
      if (node.operator === "neq") return [Prisma.sql`(${left} IS NULL OR ${left} <> ${right})`];
      if (node.operator === "gt") return [Prisma.sql`${left} > ${right}`];
      if (node.operator === "gte") return [Prisma.sql`${left} >= ${right}`];
      if (node.operator === "lt") return [Prisma.sql`${left} < ${right}`];
      if (node.operator === "lte") return [Prisma.sql`${left} <= ${right}`];
      return [Prisma.sql`${left} = ${right}`];
    });
    return clauses.length ? Prisma.sql`(${Prisma.join(clauses, group.conjunction === "and" ? " AND " : " OR ")})` : null;
  }
  const sorts = query.sorts.map((sort) => {
    const property = propertyMap.get(sort.propertyId)!;
    let expression = comparable(property);
    if (["TITLE", "TEXT", "URL", "EMAIL"].includes(property.type)) expression = Prisma.sql`lower(${expression}) COLLATE "default"`;
    if ((property.type === "SELECT" || property.type === "STATUS") && isImplementedPropertyType(property.type)) {
      const options = getPropertyOptions(property.type, property.config);
      expression = options.length ? Prisma.sql`CASE ${scalar(property)} ${Prisma.join(options.map((option, index) => Prisma.sql`WHEN ${option.id} THEN ${index}::integer`), " ")} ELSE NULL END` : Prisma.sql`NULL::integer`;
    }
    expression = Prisma.sql`CASE WHEN ${empty(property)} THEN NULL ELSE ${expression} END`;
    return sort.direction === "asc" ? Prisma.sql`${expression} ASC NULLS LAST` : Prisma.sql`${expression} DESC NULLS LAST`;
  });
  return Prisma.sql`SELECT r.id FROM database_records r JOIN pages p ON p.id = r.page_id AND p.workspace_id = r.workspace_id JOIN databases d ON d.id = r.database_id AND d.workspace_id = r.workspace_id JOIN pages container ON container.id = d.page_id AND container.workspace_id = d.workspace_id ${projection} WHERE r.workspace_id = ${workspaceId}::uuid AND r.database_id = ${databaseId}::uuid AND p.deleted_at IS NULL AND d.deleted_at IS NULL AND container.deleted_at IS NULL AND ${filter(query.filter) ?? Prisma.sql`true`} ORDER BY ${Prisma.join([...sorts, Prisma.sql`r.position ASC`, Prisma.sql`r.id ASC`])}`;
}