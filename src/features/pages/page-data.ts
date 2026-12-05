export type PageIconName =
  | "home"
  | "folder"
  | "sparkles"
  | "lightbulb"
  | "check-square"
  | "book"
  | "file-text"
  | "images"
  | "table";

export type PageSummary = {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  defaultFavorite?: boolean;
  description: string;
};

const pageIconNames: readonly PageIconName[] = [
  "home",
  "folder",
  "sparkles",
  "lightbulb",
  "check-square",
  "book",
  "file-text",
  "images",
  "table",
];

export function isPageIconName(value: unknown): value is PageIconName {
  return typeof value === "string" && pageIconNames.some((name) => name === value);
}

export function normalizePageIcon(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const icon = value.trim();
  if (!icon) return null;
  if (isPageIconName(icon)) return icon;
  if (Array.from(icon).length <= 8 && /\p{Extended_Pictographic}/u.test(icon) && !/[\p{L}\p{N}<>"&]/u.test(icon)) {
    return icon;
  }
  return undefined;
}

export const defaultWorkspaceId = "00000000-0000-4000-8000-000000000001";
export const welcomePageId = "10000000-0000-4000-8000-000000000001";

export const samplePageIds: Readonly<Record<string, string>> = {
  welcome: welcomePageId,
  projects: "10000000-0000-4000-8000-000000000002",
  "product-development": "10000000-0000-4000-8000-000000000003",
  "ideas-notes": "10000000-0000-4000-8000-000000000004",
  tasks: "10000000-0000-4000-8000-000000000005",
  "knowledge-base": "10000000-0000-4000-8000-000000000006",
  documentation: "10000000-0000-4000-8000-000000000007",
  resources: "10000000-0000-4000-8000-000000000008",
};

export type PageContentBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "checklist"; items: readonly { text: string; checked: boolean }[] }
  | { type: "list"; items: readonly string[] }
  | { type: "callout"; text: string };

export type ExamplePage = {
  id: string;
  title: string;
  icon: PageIconName;
  parentId: string | null;
  defaultFavorite?: boolean;
  description: string;
  content: readonly PageContentBlock[];
};

const welcomeContent = [
  { type: "paragraph", text: "Ein ruhiger Ort, um Gedanken zu sammeln, Projekte zu strukturieren und den Überblick zu behalten." },
  { type: "heading", level: 2, text: "Ein Ort für die Arbeit" },
  { type: "paragraph", text: "Diese Seite zeigt, wie Inhalte in einem klaren, flexiblen Arbeitsbereich organisiert werden können." },
  {
    type: "checklist",
    items: [
      { text: "Arbeitsbereich einrichten", checked: true },
      { text: "Erste Ideen sammeln", checked: false },
      { text: "Wichtige Seiten markieren", checked: false },
    ],
  },
  { type: "heading", level: 2, text: "Gut organisiert" },
  { type: "paragraph", text: "Verschachtelte Seiten halten zusammengehörige Notizen nah beieinander." },
  { type: "list", items: ["Projekte und Ziele", "Ideen und Notizen", "Wissen und Ressourcen"] },
  { type: "callout", text: "Nächster Schritt: die wichtigsten Punkte festhalten." },
] satisfies readonly PageContentBlock[];

function sampleContent(description: string): readonly PageContentBlock[] {
  return [
    { type: "paragraph", text: description },
    { type: "heading", level: 2, text: "Überblick" },
    { type: "paragraph", text: "Notiere hier wichtige Informationen und halte nächste Schritte fest." },
    { type: "list", items: ["Wichtige Informationen sammeln", "Nächste Schritte festhalten"] },
    { type: "callout", text: "Nächster Schritt: die wichtigsten Punkte festhalten." },
  ];
}

export const examplePages: readonly ExamplePage[] = [
  {
    id: "welcome",
    title: "Willkommen",
    icon: "home",
    parentId: null,
    defaultFavorite: true,
    description: "Ein gemeinsamer Ausgangspunkt für deine Arbeit.",
    content: welcomeContent,
  },
  {
    id: "projects",
    title: "Projekte",
    icon: "folder",
    parentId: null,
    defaultFavorite: true,
    description: "Ziele, laufende Arbeit und Projektideen an einem Ort.",
    content: sampleContent("Sammle hier Projektziele, Entscheidungen und nächste Schritte."),
  },
  {
    id: "product-development",
    title: "Produktentwicklung",
    icon: "sparkles",
    parentId: "projects",
    description: "Planung und Notizen zur Produktentwicklung.",
    content: sampleContent("Halte hier Produktideen und Entwicklungsnotizen fest."),
  },
  {
    id: "ideas-notes",
    title: "Ideen & Notizen",
    icon: "lightbulb",
    parentId: "projects",
    description: "Ein Platz für erste Gedanken und Entwürfe.",
    content: sampleContent("Notiere lose Gedanken, bevor sie zu konkreten Vorhaben werden."),
  },
  {
    id: "tasks",
    title: "Aufgaben",
    icon: "check-square",
    parentId: "projects",
    description: "Kleine nächste Schritte für den Arbeitsalltag.",
    content: sampleContent("Eine übersichtliche Sammlung offener Aufgaben."),
  },
  {
    id: "knowledge-base",
    title: "Wissensdatenbank",
    icon: "book",
    parentId: "projects",
    description: "Dokumentation und hilfreiche Ressourcen.",
    content: sampleContent("Strukturiere Wissen so, dass es später schnell wiederzufinden ist."),
  },
  {
    id: "documentation",
    title: "Dokumentation",
    icon: "file-text",
    parentId: "knowledge-base",
    description: "Technische und organisatorische Dokumentation.",
    content: sampleContent("Sammle Anleitungen, Entscheidungen und technische Hinweise."),
  },
  {
    id: "resources",
    title: "Ressourcen",
    icon: "images",
    parentId: "knowledge-base",
    description: "Links, Referenzen und wiederverwendbare Materialien.",
    content: sampleContent("Bewahre nützliche Links und Materialien in einer klaren Struktur auf."),
  },
];