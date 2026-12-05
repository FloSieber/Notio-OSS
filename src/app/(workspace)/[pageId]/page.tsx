import { notFound, redirect } from "next/navigation";
import { PageEditor } from "@/components/page-editor";
import { normalizePageIcon } from "@/features/pages/page-data";
import { getWorkspacePage } from "@/features/pages/page-repository";
import { validateEditorContent } from "@/features/pages/page-validation";
import { DatabaseTable } from "@/features/databases/database-table";
import { getDatabasePageByPageId, getDatabasePageData, getDatabaseRecordPageData } from "@/features/databases/database-repository";
import { getWorkspaceAccess, withWorkspaceAccessContext } from "@/server/workspace-access";
import { getPagePermission } from "@/server/page-access";
import { getCollaborationGeneration } from "@/../services/collaboration/collaboration-service";

export default async function PageRoute({
  params,
}: {
  params: Promise<{ pageId: string }>;
}) {
  const access = await getWorkspaceAccess();
  if (!access) redirect("/login");
  return withWorkspaceAccessContext(access, async () => {
    const { pageId } = await params;
    const page = await getWorkspacePage(pageId);

    if (!page) notFound();
    const permission = await getPagePermission(pageId);
    if (!permission) notFound();
    const database = await getDatabasePageByPageId(pageId);
    if (database) {
      const data = await getDatabasePageData(database.id);
      if (!data) notFound();
      return <DatabaseTable database={data} readOnly={permission === "READ"} commentUserId={access.user.id} canManageGrants={access.role === "OWNER" || access.role === "ADMIN"} />;
    }

    const record = await getDatabaseRecordPageData(pageId);
    const initialContent = page.contentMode === "JSON_CAS" ? validateEditorContent(page.content) : [];
    const collaborationGeneration = page.contentMode === "YJS"
      ? await getCollaborationGeneration({ workspaceId: access.workspaceId, pageId })
      : 0;
    if (page.contentMode === "JSON_CAS" && !initialContent) {
      return <p className="document-page page-load-error" role="alert">Der gespeicherte Seiteninhalt ist ungültig und wurde nicht im Editor geladen.</p>;
    }

    return (
      <PageEditor
        key={page.id}
        workspaceId={access.workspaceId}
        userId={access.user.id}
        displayName={access.user.name}
        readOnly={permission === "READ"}
        canManageGrants={access.role === "OWNER" || access.role === "ADMIN"}
        collaborationGeneration={collaborationGeneration}
        initialContent={initialContent}
        databaseRecord={record ? {
          databaseId: record.databaseId,
          databasePageId: record.databasePageId,
          databaseTitle: record.databaseTitle,
          recordId: record.recordId,
          recordRevision: record.recordRevision,
          properties: record.properties,
          values: record.values,
          relations: record.relations,
        } : undefined}
        page={{ id: page.id, title: page.title, icon: normalizePageIcon(page.icon) ?? null, coverMediaId: page.coverMediaId, coverPosition: page.coverPosition, description: page.description, revision: page.revision }}
      />
    );
  });
}