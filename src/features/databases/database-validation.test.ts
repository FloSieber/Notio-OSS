import { describe, expect, it } from "vitest";
import {
  convertPropertyValue,
  getPropertyOptions,
  isImplementedPropertyType,
  validatePropertyConfig,
  validatePropertyValue,
  type PropertyConfig,
} from "./database-validation";

const selectConfig: PropertyConfig = {
  options: [
    { id: "20000000-0000-4000-8000-000000000001", name: "Offen", color: "blue" },
    { id: "20000000-0000-4000-8000-000000000002", name: "Erledigt", color: "green" },
  ],
};

const statusConfig: PropertyConfig = {
  groups: [{
    id: "20000000-0000-4000-8000-000000000003",
    name: "Aktiv",
    color: "blue",
    options: [{ id: "20000000-0000-4000-8000-000000000004", name: "In Arbeit", color: "blue" }],
  }],
};

describe("database property validation", () => {
  it("validates the implemented scalar types", () => {
    expect(validatePropertyValue("TITLE", {}, "  Plan  ")).toEqual({ ok: true, value: "Plan" });
    expect(validatePropertyValue("TEXT", {}, "Notiz")).toEqual({ ok: true, value: "Notiz" });
    expect(validatePropertyValue("NUMBER", {}, "-12.5")).toEqual({ ok: true, value: -12.5 });
    expect(validatePropertyValue("DATE", {}, "2026-10-13")).toEqual({ ok: true, value: "2026-10-13" });
    expect(validatePropertyValue("CHECKBOX", {}, false)).toEqual({ ok: true, value: false });
    expect(validatePropertyValue("URL", {}, "https://example.com")).toMatchObject({ ok: true });
    expect(validatePropertyValue("EMAIL", {}, "dev@example.com")).toEqual({ ok: true, value: "dev@example.com" });
  });

  it("rejects malformed scalar values and unsafe URL schemes", () => {
    expect(validatePropertyValue("TITLE", {}, " ").ok).toBe(false);
    expect(validatePropertyValue("NUMBER", {}, Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(validatePropertyValue("DATE", {}, "2026-02-30").ok).toBe(false);
    expect(validatePropertyValue("CHECKBOX", {}, "true").ok).toBe(false);
    expect(validatePropertyValue("URL", {}, "javascript:alert(1)").ok).toBe(false);
    expect(validatePropertyValue("EMAIL", {}, "not-an-email").ok).toBe(false);
  });

  it("keeps Relation out of scalar JSON property values", () => {
    expect(isImplementedPropertyType("RELATION")).toBe(true);
    expect(validatePropertyValue("RELATION", {}, ["record-id"]).ok).toBe(false);
    expect(validatePropertyValue("RELATION", {}, null).ok).toBe(false);
  });

  it("requires select, multi-select and status values to reference configured options", () => {
    const selectedId = "20000000-0000-4000-8000-000000000001";
    expect(validatePropertyConfig("SELECT", selectConfig)).toBe(true);
    expect(validatePropertyValue("SELECT", selectConfig, selectedId)).toEqual({ ok: true, value: selectedId });
    expect(validatePropertyValue("SELECT", selectConfig, "invalid").ok).toBe(false);
    expect(validatePropertyValue("MULTI_SELECT", selectConfig, [selectedId]).ok).toBe(true);
    expect(validatePropertyValue("MULTI_SELECT", selectConfig, [selectedId, selectedId]).ok).toBe(false);
    expect(getPropertyOptions("STATUS", statusConfig)).toHaveLength(1);
    expect(validatePropertyValue("STATUS", statusConfig, "20000000-0000-4000-8000-000000000004").ok).toBe(true);
  });

  it("converts supported values and rejects lossy conversions", () => {
    expect(convertPropertyValue("TEXT", {}, "NUMBER", {}, "42")).toEqual({ ok: true, value: 42 });
    expect(convertPropertyValue("NUMBER", {}, "TEXT", {}, 42)).toEqual({ ok: true, value: "42" });
    expect(convertPropertyValue("TEXT", {}, "NUMBER", {}, "not-a-number").ok).toBe(false);
    expect(convertPropertyValue("SELECT", selectConfig, "TEXT", {}, "20000000-0000-4000-8000-000000000001"))
      .toEqual({ ok: true, value: "Offen" });
  });
});
