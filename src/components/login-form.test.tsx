import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signInEmail: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { email: mocks.signInEmail } },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }),
}));

import { LoginForm } from "@/components/login-form";

function submitForm() {
  const submitButton = screen.getByRole("button", { name: "Anmelden" });
  const form = submitButton.closest("form");
  if (!form) throw new Error("Login form was not rendered.");
  fireEvent.submit(form);
}

describe("LoginForm", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows and hides the password and offers no registration", () => {
    render(<LoginForm returnTo="/" />);
    const password = screen.getByLabelText("Passwort");

    expect(screen.getByText("Notio OSS")).toBeInTheDocument();
    expect(password).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Passwort anzeigen" }));
    expect(screen.getByLabelText("Passwort")).toHaveAttribute("type", "text");
    expect(screen.queryByRole("link", { name: /registrieren/i })).not.toBeInTheDocument();
  });

  it("shows a generic error for credential failures", async () => {
    mocks.signInEmail.mockResolvedValue({ error: { message: "Internal credential detail" } });
    render(<LoginForm returnTo="/" />);
    fireEvent.change(screen.getByRole("textbox", { name: "E-Mail-Adresse" }), { target: { value: "person@example.test" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "wrong-password" } });

    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent("E-Mail-Adresse oder Passwort ist ungültig.");
    expect(screen.queryByText("Internal credential detail")).not.toBeInTheDocument();
  });

  it("redirects to a same-origin destination after successful login", async () => {
    mocks.signInEmail.mockResolvedValue({ error: null });
    render(<LoginForm returnTo="/settings/account" />);
    fireEvent.change(screen.getByRole("textbox", { name: "E-Mail-Adresse" }), { target: { value: "person@example.test" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "correct-password" } });

    submitForm();

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/settings/account"));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.signInEmail).toHaveBeenCalledWith({ email: "person@example.test", password: "correct-password", rememberMe: true });
  });
});
