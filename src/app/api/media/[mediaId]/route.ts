import { readPageMedia } from "@/features/media/media-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function encodeFilename(filename: string) {
  const fallback = filename.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[.]+/, "") || "download";
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export const GET = withWorkspaceAccess(async (_request: Request, context: { params: Promise<{ mediaId: string }> }) => {
  try {
    const { mediaId } = await context.params;
    const media = await readPageMedia(mediaId);
    if (!media) return Response.json({ error: "Datei nicht gefunden." }, { status: 404 });

    const isImage = media.asset.mimeType.startsWith("image/");
    const responseBody = new ArrayBuffer(media.data.byteLength);
    new Uint8Array(responseBody).set(media.data);
    return new Response(responseBody, {
      headers: {
        "Content-Type": isImage ? media.asset.mimeType : "application/octet-stream",
        "Content-Disposition": `${isImage ? "inline" : "attachment"}; ${encodeFilename(media.asset.originalFilename)}`,
        "Content-Length": String(responseBody.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return Response.json({ error: "Datei konnte nicht gelesen werden." }, { status: 503 });
  }
});