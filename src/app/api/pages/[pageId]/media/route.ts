import { getWorkspacePage } from "@/features/pages/page-repository";
import { isSameOriginRequest } from "@/features/pages/page-validation";
import { MediaValidationError, getMaximumMediaUploadBytes } from "@/features/media/media-validation";
import { createPageMedia } from "@/features/media/media-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

const multipartOverheadLimit = 512 * 1024;

async function readLimitedBody(request: Request, maximumBytes: number) {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > maximumBytes) return null;
  }

  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export const POST = withWorkspaceAccess(async (request: Request, context: { params: Promise<{ pageId: string }> }) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });

  const { pageId } = await context.params;
  try {
    const page = await getWorkspacePage(pageId);
    if (!page) return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
      return Response.json({ error: "Ein Multipart-Dateiupload wird benötigt." }, { status: 415 });
    }

    const maximumBytes = getMaximumMediaUploadBytes();
    const body = await readLimitedBody(request, maximumBytes + multipartOverheadLimit);
    if (!body) return Response.json({ error: "Der Upload überschreitet das Größenlimit." }, { status: 413 });

    const form = await new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    }).formData();
    const files = form.getAll("file");
    if (files.length !== 1 || !(files[0] instanceof File)) {
      return Response.json({ error: "Es muss genau eine Datei hochgeladen werden." }, { status: 400 });
    }
    const file = files[0];
    if (file.size > maximumBytes) return Response.json({ error: "Der Upload überschreitet das Größenlimit." }, { status: 413 });

    const media = await createPageMedia(pageId, file.name, file.type, new Uint8Array(await file.arrayBuffer()));
    return Response.json({ media }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof MediaValidationError) {
      return Response.json({ error: error.message }, { status: error.code === "too-large" ? 413 : 415 });
    }
    return Response.json({ error: "Die Datei konnte nicht sicher gespeichert werden." }, { status: 503 });
  }
});