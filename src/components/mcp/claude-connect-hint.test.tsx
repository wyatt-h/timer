import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClaudeConnectHint } from "@/components/mcp/claude-connect-hint";

describe("ClaudeConnectHint", () => {
  it("reveals the connector link and copies it", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    render(<ClaudeConnectHint />);
    const toggle = screen.getByRole("button", { name: /Use Timer from Claude/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Connector link")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const link = await screen.findByLabelText("Connector link");
    const expected = `${window.location.origin}/api/mcp`;
    await vi.waitFor(() => expect(link).toHaveTextContent(expected));

    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(expected);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("explains when the browser cannot copy", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });

    render(<ClaudeConnectHint />);
    await user.click(screen.getByRole("button", { name: /Use Timer from Claude/ }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(screen.getByRole("alert")).toHaveTextContent("could not copy");
  });
});
