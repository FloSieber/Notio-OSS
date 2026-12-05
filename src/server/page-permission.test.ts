import { describe, expect, it } from "vitest";
import { capPagePermissionForRole } from "@/server/page-permission";

describe("effective page permission role ceiling", () => {
  it("caps direct or inherited EDIT grants at READ for Viewers", () => {
    expect(capPagePermissionForRole("EDIT", "VIEWER")).toBe("READ");
    expect(capPagePermissionForRole("READ", "VIEWER")).toBe("READ");
    expect(capPagePermissionForRole(null, "VIEWER")).toBeNull();
  });

  it("preserves EDIT grants for Editors", () => {
    expect(capPagePermissionForRole("EDIT", "EDITOR")).toBe("EDIT");
    expect(capPagePermissionForRole("READ", "EDITOR")).toBe("READ");
  });
});