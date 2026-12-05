import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle } from "./theme-toggle";

const { setTheme } = vi.hoisted(() => ({ setTheme: vi.fn() }));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light", setTheme }),
}));

describe("ThemeToggle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("switches from the resolved light theme to dark", async () => {
    render(<ThemeToggle />);

    const button = await screen.findByRole("button", {
      name: "Dunkles Erscheinungsbild aktivieren",
    });
    fireEvent.click(button);

    expect(setTheme).toHaveBeenCalledWith("dark");
  });
});