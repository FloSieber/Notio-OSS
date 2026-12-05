import type { CommentFailure } from "@/features/comments/page-comment-repository";

const noStore = { "Cache-Control": "private, no-store" };

export function commentFailureResponse(result: CommentFailure) {
  switch (result.kind) {
    case "not-found":
      return Response.json({ error: "Kommentardiskussion nicht gefunden." }, { status: 404, headers: noStore });
    case "forbidden":
      return Response.json({ error: "Für diese Aktion fehlt die Seitenberechtigung." }, { status: 403, headers: noStore });
    case "conflict":
      return Response.json({ error: "Der Kommentar wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409, headers: noStore });
    case "idempotency-conflict":
      return Response.json({ error: "Der Idempotency-Key wurde bereits für einen anderen Kommentar verwendet." }, { status: 409, headers: noStore });
    case "thread-resolved":
      return Response.json({ error: "Die Diskussion ist erledigt. Öffne sie erneut, bevor du antwortest." }, { status: 409, headers: noStore });
    case "invalid-mention":
      return Response.json({ error: "Eine erwähnte Person hat keinen Zugriff auf diese Seite." }, { status: 400, headers: noStore });
  }
}

export function invalidCommentRequestResponse() {
  return Response.json({ error: "Die Kommentaranfrage ist ungültig." }, { status: 400, headers: noStore });
}

export function commentServiceUnavailableResponse(error: unknown) {
  console.error("Page comment request failed.", error instanceof Error ? error.name : "UnknownError");
  return Response.json({ error: "Kommentare konnten nicht gespeichert oder geladen werden." }, { status: 503, headers: noStore });
}

export { noStore };
