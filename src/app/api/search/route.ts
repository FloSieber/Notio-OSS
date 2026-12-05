import { searchWorkspace } from "@/features/search/search-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

export const GET = withWorkspaceAccess(async (request: Request) => {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  const hasControlCharacters = [...query].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint < 32 || codePoint === 127;
  });
  if (query.length > 100 || hasControlCharacters) {
    return Response.json({ error: "Suchanfrage ist ungültig." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const results = await searchWorkspace(query);
    return Response.json({ results }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Global search failed.", error);
    return Response.json({ error: "Die Suche ist vorübergehend nicht verfügbar." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
});
