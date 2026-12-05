export type GlobalSearchResult = {
  id: string;
  title: string;
  context: string;
  snippet: string;
  href: string;
  kind: "page" | "database" | "record";
};
