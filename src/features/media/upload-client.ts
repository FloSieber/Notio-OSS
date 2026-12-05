type UploadedMedia = {
  id: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  category: "image" | "attachment";
  url: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function uploadMediaForPage(
  pageId: string,
  file: File,
  onProgress: (percentage: number | null) => void,
  signal?: AbortSignal,
) {
  return new Promise<UploadedMedia>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file, file.name);
    const removeAbortListener = () => signal?.removeEventListener("abort", abortRequest);
    const abortRequest = () => request.abort();
    request.open("POST", `/api/pages/${pageId}/media`);
    request.responseType = "json";
    request.timeout = 120_000;
    if (signal?.aborted) {
      reject(new Error("Der Datei-Upload wurde abgebrochen."));
      return;
    }
    signal?.addEventListener("abort", abortRequest, { once: true });
    request.upload.onprogress = (event) => {
      onProgress(event.lengthComputable ? Math.round((event.loaded / event.total) * 100) : null);
    };
    request.onload = () => {
      const result: unknown = request.response;
      if (request.status < 200 || request.status >= 300 || !isRecord(result) || !isRecord(result.media)) {
        removeAbortListener();
        reject(new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Datei konnte nicht hochgeladen werden."));
        return;
      }
      const media = result.media;
      if (typeof media.id !== "string" || typeof media.url !== "string" ||
        typeof media.originalFilename !== "string" || typeof media.mimeType !== "string" ||
        typeof media.byteSize !== "number" || !["image", "attachment"].includes(String(media.category))) {
        removeAbortListener();
        reject(new Error("Die Uploadantwort war ungültig."));
        return;
      }
      removeAbortListener();
      resolve(media as UploadedMedia);
    };
    request.onerror = () => { removeAbortListener(); reject(new Error("Netzwerkfehler beim Datei-Upload.")); };
    request.ontimeout = () => { removeAbortListener(); reject(new Error("Der Datei-Upload hat das Zeitlimit überschritten.")); };
    request.onabort = () => { removeAbortListener(); reject(new Error("Der Datei-Upload wurde abgebrochen.")); };
    request.send(formData);
  });
}