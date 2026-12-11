// cypress/e2e/layout/app-shell-scroll.cy.ts
// The app shell (header and main area) must stay in place when the app scrolls
// content into view, for example to show a validation error near the bottom.

export {};

function requiredEnv(env: Record<string, unknown>, name: string): string {
  const value = env[name] ?? env[name.toLowerCase()];
  if ((typeof value === "string" || typeof value === "number") && String(value).trim().length > 0) {
    return String(value);
  }

  throw new Error(`Configura CYPRESS_${name}=<valor> para ejecutar este spec.`);
}

describe("App shell scroll", () => {
  beforeEach(() => {
    cy.clearCookies();
    cy.clearLocalStorage();
    // @ts-expect-error The typings omit the options argument; { log: false } keeps the password out of the command log.
    cy.env(["giofDni", "giofPassword"], { log: false }).then((env) => {
      cy.login(requiredEnv(env, "giofDni"), requiredEnv(env, "giofPassword"));
    });
  });

  it("keeps the header in place when content near the bottom is scrolled into view", () => {
    cy.visit("/help");
    cy.get("main > header", { timeout: 12000 }).should("be.visible");

    cy.get("main").children().last().then(($content) => {
      const doc = $content[0].ownerDocument;
      const filler = doc.createElement("div");
      filler.style.height = "2000px";
      // Visually hidden text is positioned against <main>, not against the scrolling
      // content, so it gives <main> extra height that nobody sees.
      const hidden = doc.createElement("span");
      hidden.className = "sr-only";
      hidden.textContent = "Hidden status";
      const target = doc.createElement("button");
      target.type = "button";
      target.textContent = "Bottom target";
      $content[0].append(filler, hidden, target);
      target.scrollIntoView({ block: "center" });
    });

    cy.get("main").should(($main) => {
      expect($main[0].scrollTop, "main scrollTop").to.equal(0);
      expect($main[0].parentElement?.scrollTop, "shell scrollTop").to.equal(0);
    });
    cy.get("main > header").should(($header) => {
      expect($header[0].getBoundingClientRect().top, "header top").to.equal(0);
    });
  });

  it("keeps the main area inside the screen when content is wider than it", () => {
    cy.viewport(1280, 720);
    cy.visit("/help");
    cy.get("main > header", { timeout: 12000 }).should("be.visible");

    // A wide table must scroll inside the content area; the shell must not grow past the screen.
    cy.get("main > header").parent().children().last().then(($content) => {
      const wide = $content[0].ownerDocument.createElement("div");
      wide.style.width = "3000px";
      wide.textContent = "Wide content";
      $content[0].append(wide);
    });

    cy.window().then((win) => {
      cy.get("main > header").parent().should(($main) => {
        expect($main[0].getBoundingClientRect().right, "main right edge").to.be.at.most(win.innerWidth);
      });
    });
  });
});
