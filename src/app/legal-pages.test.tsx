import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import SupportPage from "@/app/support/page";
import ZoomDocsPage from "@/app/docs/zoom/page";
import { SiteFooter } from "@/components/site-footer";
import { LEGAL, legalTodos } from "@/lib/legal";

describe("legal and support pages", () => {
  it.each([
    ["Privacy Policy", PrivacyPage],
    ["Terms of Use", TermsPage],
    ["Support", SupportPage],
    ["Timer for Zoom", ZoomDocsPage],
  ])("%s renders with the shared footer", (title, Page) => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    const footer = screen.getByRole("navigation", { name: "Legal and support" });
    for (const href of ["/privacy", "/terms", "/support", "/docs/zoom"]) {
      expect(within(footer).getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(href);
    }
  });

  it("names the same owner on the privacy policy and terms", () => {
    const { unmount } = render(<PrivacyPage />);
    expect(document.body.textContent).toContain(LEGAL.ownerName);
    unmount();
    render(<TermsPage />);
    expect(document.body.textContent).toContain(LEGAL.ownerName);
  });

  it("privacy policy states that Zoom tokens are not stored and covers retention and removal", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/do not store\s+Zoom access or refresh tokens/);
    expect(screen.getByRole("heading", { name: "How long we keep it" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Removing the Zoom app" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your rights" })).toBeInTheDocument();
  });

  it("support page states hours and a first-response time", () => {
    render(<SupportPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain(LEGAL.supportHours);
    expect(text).toContain("within 2 business days");
  });

  it("Zoom docs cover adding, using, troubleshooting, and removing the app", () => {
    render(<ZoomDocsPage />);
    for (const name of ["Adding the app", "Using the app", "Troubleshooting", "Removing the app", "What happens when you remove it"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
  });

  it("keeps outstanding placeholders visible rather than invented", () => {
    // When the owner fills these in, update this list — it documents what is left.
    expect(legalTodos()).toEqual(["ownerName", "contactEmail", "governingLaw", "supportHours"]);
  });

  it("footer links to the product guide", () => {
    render(<SiteFooter />);
    expect(screen.getByRole("link", { name: "Product guide" })).toHaveAttribute("href", "/guide");
  });
});
