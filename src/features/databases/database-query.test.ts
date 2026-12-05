import { describe, expect, it } from "vitest";
import { emptyQuery, operatorsFor, recordGroups, validateViewQuery } from "./database-query";
const properties = [
  { id: "text", type: "TEXT", config: {} }, { id: "number", type: "NUMBER", config: {} }, { id: "date", type: "DATE", config: {} }, { id: "check", type: "CHECKBOX", config: {} },
  { id: "select", type: "SELECT", config: { options: [{ id: "00000000-0000-4000-8000-000000000002", name: "Offen", color: "gray" }] } },
];
describe("Database query contract", () => {
  it.each([["text", "contains", "Wort"], ["number", "gt", 3], ["date", "lte", "2026-10-31"], ["check", "checked", undefined], ["select", "eq", "00000000-0000-4000-8000-000000000002"]])("validates typed %s rules", (propertyId, operator, value) => {
    expect(validateViewQuery({ ...emptyQuery(), filter: { conjunction: "and", children: [{ propertyId, operator, ...(value === undefined ? {} : { value }) }] } }, properties)).toBe(true);
  });
  it("rejects foreign properties, invalid operators, invalid values and excessive complexity", () => {
    for (const rule of [{ propertyId: "foreign", operator: "eq", value: "x" }, { propertyId: "number", operator: "contains", value: "3" }, { propertyId: "date", operator: "eq", value: "2026-02-30" }]) expect(validateViewQuery({ ...emptyQuery(), filter: { conjunction: "and", children: [rule] } }, properties)).toBe(false);
    const rule = { propertyId: "text", operator: "eq", value: "x" };
    expect(validateViewQuery({ ...emptyQuery(), filter: { conjunction: "and", children: Array.from({ length: 33 }, () => rule) } }, properties)).toBe(false);
    let node: unknown = rule;
    for (let index = 0; index < 5; index++) node = { conjunction: "or", children: [node] };
    expect(validateViewQuery({ ...emptyQuery(), filter: node }, properties)).toBe(false);
  });
  it("supports nested AND/OR and deterministic group ordering without changing records", () => {
    const query = { ...emptyQuery(), groupBy: "check", groupOrder: ["false", "true", "unassigned"], filter: { conjunction: "and" as const, children: [{ conjunction: "or" as const, children: [{ propertyId: "text", operator: "empty" }, { propertyId: "number", operator: "gte", value: 2 }] }] } };
    expect(validateViewQuery(query, properties)).toBe(true);
    const records = [{ values: { check: true } }, { values: {} }];
    const groups = recordGroups(records, properties[3], query);
    expect(groups.map((group) => group.id)).toEqual(["false", "true", "unassigned"]);
    expect(groups.map((group) => group.records.length)).toEqual([0, 1, 1]);
    expect(records).toHaveLength(2);
    expect(operatorsFor("CHECKBOX")).toEqual(["checked", "unchecked"]);
  });
  it("allows ordered and collapsed groups for the validated maximum of 1000 status options", () => {
    const options = Array.from({ length: 100 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, name: `Option ${index}`, color: "gray" }));
    const secondOptions = Array.from({ length: 100 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index + 101).padStart(12, "0")}`, name: `Option ${index + 100}`, color: "blue" }));
    const status = { id: "00000000-0000-4000-8000-999999999999", type: "STATUS", config: { groups: [
      { id: "00000000-0000-4000-8000-999999999998", name: "One", color: "gray", options },
      { id: "00000000-0000-4000-8000-999999999997", name: "Two", color: "blue", options: secondOptions },
    ] } };
    const keys = [...options, ...secondOptions].map((option) => option.id);
    expect(validateViewQuery({ ...emptyQuery(), groupBy: status.id, groupOrder: keys, collapsedGroups: keys }, [...properties, status])).toBe(true);
  });
});