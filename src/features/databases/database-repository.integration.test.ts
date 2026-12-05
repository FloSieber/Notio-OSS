import { afterAll, beforeAll, describe, expect, it as baseIt, vi } from "vitest";
import { defaultWorkspaceId } from "@/features/pages/page-data";
import { withWorkspaceContext } from "@/server/workspace-context";
import * as Y from "yjs";

vi.mock("server-only", () => ({}));

const legacyContext = { workspaceId: defaultWorkspaceId, userId: "integration-fixture-owner", role: "OWNER" as const };
function it(name: string, callback: () => unknown) {
  return baseIt(name, () => withWorkspaceContext(legacyContext, callback));
}

const databaseConfigured = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseConfigured)("PostgreSQL database repository", () => {
  let databaseRepository: typeof import("./database-repository");
  let pageRepository: typeof import("@/features/pages/page-repository");
  let database: typeof import("@/server/database");
  let databasePageId: string | null = null;
  let databaseId: string | null = null;
  let recordPageId: string | null = null;
  let sourcePageId: string | null = null;
  let inlineSourcePageId: string | null = null;
  let relationSourceDatabaseId: string | null = null;
  const foreignWorkspaceIds: string[] = [];
  const relationIds: string[] = [];
  const additionalPageIds: string[] = [];

  beforeAll(async () => {
    pageRepository = await import("@/features/pages/page-repository");
    database = await import("@/server/database");
    databaseRepository = await import("./database-repository");
    await pageRepository.ensureSingleUserWorkspace();
  });

  afterAll(() => withWorkspaceContext(legacyContext, async () => {
    if (relationIds.length) await database.prisma.databaseRelation.deleteMany({ where: { id: { in: relationIds } } });
    if (sourcePageId) {
      await pageRepository.softDeletePage(sourcePageId);
      await pageRepository.permanentlyDeletePage(sourcePageId);
    }
    if (inlineSourcePageId) {
      await database.prisma.pageDatabaseReference.deleteMany({ where: { pageId: inlineSourcePageId } });
      await pageRepository.softDeletePage(inlineSourcePageId);
      await pageRepository.permanentlyDeletePage(inlineSourcePageId);
    }
    if (databasePageId) {
      await pageRepository.softDeletePage(databasePageId);
      await pageRepository.permanentlyDeletePage(databasePageId);
    }
    for (const pageId of additionalPageIds.reverse()) {
      await pageRepository.softDeletePage(pageId);
      await pageRepository.permanentlyDeletePage(pageId);
    }
    if (foreignWorkspaceIds.length) await database.prisma.workspace.deleteMany({ where: { id: { in: foreignWorkspaceIds } } });
    if (database) await database.prisma.$disconnect();
  }));

  it("keeps record titles and title properties atomic and protects embedded databases from purge", async () => {
    const createdDatabase = await databaseRepository.createDatabase(`Integration ${crypto.randomUUID()}`, null);
    expect(createdDatabase.kind).toBe("created");
    if (createdDatabase.kind !== "created") throw new Error("Expected database creation.");
    databaseId = createdDatabase.databaseId;
    databasePageId = createdDatabase.pageId;
    await expect(database.prisma.databaseProperty.count({ where: { databaseId, isTitle: true } })).resolves.toBe(1);

    const createdRecord = await databaseRepository.createDatabaseRecord(databaseId);
    expect(createdRecord.kind).toBe("created");
    if (createdRecord.kind !== "created") throw new Error("Expected record creation.");
    recordPageId = createdRecord.pageId;

    const firstTitleUpdate = await pageRepository.updatePageMetadata(recordPageId, {
      title: "Record title from page",
      expectedRecordRevision: createdRecord.revision,
    });
    expect(firstTitleUpdate.kind).toBe("updated");
    if (firstTitleUpdate.kind !== "updated") throw new Error("Expected record title update.");
    expect(firstTitleUpdate.recordRevision).toBe(createdRecord.revision + 1);
    expect(firstTitleUpdate.page.title).toBe("Record title from page");

    const titleProperty = await database.prisma.databaseProperty.findFirstOrThrow({
      where: { databaseId, isTitle: true },
    });
    await expect(databaseRepository.deleteDatabaseProperty(databaseId, titleProperty.id, titleProperty.revision))
      .resolves.toEqual({ kind: "title-property-protected" });
    const titleValue = await database.prisma.databasePropertyValue.findFirstOrThrow({
      where: { recordId: createdRecord.recordId, propertyId: titleProperty.id },
    });
    expect(titleValue.value).toBe("Record title from page");
    await expect(databaseRepository.updateDatabaseRecordValue(
      databaseId,
      createdRecord.recordId,
      createdRecord.revision + 1,
      titleProperty.id,
      null,
    )).resolves.toMatchObject({ kind: "invalid-value" });
    await expect(database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: createdRecord.recordId } }))
      .resolves.toMatchObject({ revision: createdRecord.revision + 1 });
    expect((await pageRepository.getWorkspacePage(recordPageId))?.title).toBe("Record title from page");
    await expect(databaseRepository.getDatabaseRecordPageData(recordPageId)).resolves.toMatchObject({
      recordId: createdRecord.recordId,
      values: { [titleProperty.id]: "Record title from page" },
    });

    const staleTitleUpdate = await pageRepository.updatePageMetadata(recordPageId, {
      title: "Must not commit",
      expectedRecordRevision: createdRecord.revision,
    });
    expect(staleTitleUpdate).toEqual({ kind: "conflict", revision: createdRecord.revision + 1 });
    expect((await pageRepository.getWorkspacePage(recordPageId))?.title).toBe("Record title from page");

    const notesProperty = await databaseRepository.createDatabaseProperty(databaseId, "Notizen", "TEXT");
    expect(notesProperty.kind).toBe("created");
    if (notesProperty.kind !== "created") throw new Error("Expected text property creation.");
    const savedValue = await databaseRepository.updateDatabaseRecordValue(
      databaseId,
      createdRecord.recordId,
      createdRecord.revision + 1,
      notesProperty.property.id,
      "PostgreSQL value",
    );
    expect(savedValue).toMatchObject({ kind: "updated", revision: createdRecord.revision + 2, value: "PostgreSQL value" });
    await expect(databaseRepository.getDatabasePageData(databaseId)).resolves.toMatchObject({
      records: [expect.objectContaining({
        pageId: recordPageId,
        values: { [titleProperty.id]: "Record title from page", [notesProperty.property.id]: "PostgreSQL value" },
      })],
    });
    await expect(databaseRepository.updateDatabaseRecordValue(
      databaseId,
      createdRecord.recordId,
      createdRecord.revision + 1,
      notesProperty.property.id,
      "Stale overwrite",
    )).resolves.toEqual({ kind: "conflict", revision: createdRecord.revision + 2 });
    const afterStaleWrite = await databaseRepository.getDatabasePageData(databaseId);
    expect(afterStaleWrite?.records[0]?.values[notesProperty.property.id]).toBe("PostgreSQL value");
    await expect(databaseRepository.getDatabasePageData(crypto.randomUUID())).resolves.toBeNull();

    const optionId = crypto.randomUUID();
    const choiceProperty = await databaseRepository.createDatabaseProperty(databaseId, "Statuswahl", "SELECT", {
      options: [{ id: optionId, name: "Bereit", color: "green" }],
    });
    expect(choiceProperty.kind).toBe("created");
    if (choiceProperty.kind !== "created") throw new Error("Expected select property creation.");
    const savedChoice = await databaseRepository.updateDatabaseRecordValue(
      databaseId,
      createdRecord.recordId,
      createdRecord.revision + 2,
      choiceProperty.property.id,
      optionId,
    );
    expect(savedChoice).toMatchObject({ kind: "updated", revision: createdRecord.revision + 3, value: optionId });

    const renamedChoiceProperty = await databaseRepository.updateDatabaseProperty(databaseId, choiceProperty.property.id, choiceProperty.property.revision, {
      config: { options: [{ id: optionId, name: "Fertig", color: "green" }] },
    });
    expect(renamedChoiceProperty).toMatchObject({ kind: "updated" });
    if (renamedChoiceProperty.kind !== "updated") throw new Error("Expected select option rename.");
    await expect(databaseRepository.deleteDatabaseProperty(databaseId, choiceProperty.property.id, choiceProperty.property.revision))
      .resolves.toMatchObject({ kind: "conflict" });
    await expect(databaseRepository.updateDatabaseProperty(databaseId, choiceProperty.property.id, choiceProperty.property.revision, {
      config: { options: [] },
    })).resolves.toMatchObject({ kind: "conflict" });
    await expect(databaseRepository.updateDatabaseProperty(databaseId, choiceProperty.property.id, renamedChoiceProperty.property.revision, {
      config: { options: [] },
    })).resolves.toMatchObject({ kind: "conversion-failed" });
    const convertedProperty = await databaseRepository.updateDatabaseProperty(databaseId, choiceProperty.property.id, renamedChoiceProperty.property.revision, {
      type: "TEXT",
      config: {},
    });
    expect(convertedProperty.kind).toBe("updated");
    expect(await database.prisma.databasePropertyValue.findFirstOrThrow({
      where: { recordId: createdRecord.recordId, propertyId: choiceProperty.property.id },
    })).toMatchObject({ value: "Fertig" });
    await expect(databaseRepository.updateDatabaseProperty(databaseId, choiceProperty.property.id, convertedProperty.kind === "updated" ? convertedProperty.property.revision : -1, {
      type: "CHECKBOX",
      config: {},
    })).resolves.toMatchObject({ kind: "conversion-failed" });

    const reordered = await databaseRepository.reorderDatabaseProperties(databaseId, [
      titleProperty.id,
      choiceProperty.property.id,
      notesProperty.property.id,
    ]);
    expect(reordered.kind).toBe("updated");
    const tableView = await database.prisma.databaseView.findFirstOrThrow({ where: { databaseId } });
    expect(tableView.config).toMatchObject({ columnOrder: [titleProperty.id, choiceProperty.property.id, notesProperty.property.id] });
    await expect(databaseRepository.deleteDatabaseProperty(databaseId, choiceProperty.property.id, convertedProperty.kind === "updated" ? convertedProperty.property.revision : -1)).resolves.toEqual({ kind: "deleted" });
    const updatedView = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: tableView.id } });
    expect(updatedView.config).toMatchObject({ columnOrder: [titleProperty.id, notesProperty.property.id] });

    const renamedView = await databaseRepository.updateDatabaseView(databaseId, updatedView.id, updatedView.revision, {
      name: "QA Tabelle",
    });
    expect(renamedView.kind).toBe("updated");
    if (renamedView.kind !== "updated") throw new Error("Expected view rename.");
    expect(renamedView.view.name).toBe("QA Tabelle");
    const staleViewUpdate = await databaseRepository.updateDatabaseView(databaseId, updatedView.id, updatedView.revision, {
      config: updatedView.config,
    });
    expect(staleViewUpdate).toEqual({ kind: "conflict", revision: renamedView.view.revision });
    const currentView = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: updatedView.id } });
    const currentConfig = currentView.config as { columnWidths: Record<string, number> };
    const resizedView = await databaseRepository.updateDatabaseView(databaseId, currentView.id, currentView.revision, {
      config: {
        ...(currentView.config as Record<string, unknown>),
        columnWidths: { ...currentConfig.columnWidths, [titleProperty.id]: 340 },
      },
    });
    expect(resizedView).toMatchObject({ kind: "updated", view: { revision: currentView.revision + 1 } });
    if (resizedView.kind !== "updated") throw new Error("Expected per-view width update.");
    expect(resizedView.view.config).toMatchObject({ columnWidths: { [titleProperty.id]: 340 } });
    const otherView = await database.prisma.databaseView.create({
      data: {
        workspaceId: "00000000-0000-4000-8000-000000000001",
        databaseId,
        name: "Andere Breite",
        type: "TABLE",
        config: {
          ...(resizedView.view.config as Record<string, unknown>),
          columnWidths: { ...currentConfig.columnWidths, [titleProperty.id]: 410 },
        },
      },
    });
    expect(otherView.id).not.toBe(resizedView.view.id);
    expect(otherView.config).toMatchObject({ columnWidths: { [titleProperty.id]: 410 } });
    const persistedResizedView = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: resizedView.view.id } });
    expect(persistedResizedView.config).toMatchObject({ columnWidths: { [titleProperty.id]: 340 } });
    await expect(databaseRepository.updateDatabaseView(crypto.randomUUID(), currentView.id, currentView.revision, {
      name: "Cross database",
    })).resolves.toEqual({ kind: "not-found" });
    const secondView = await databaseRepository.createDatabaseView(databaseId, "Zweite Tabelle");
    expect(secondView.kind).toBe("created");
    if (secondView.kind !== "created") throw new Error("Expected second table view.");
    const renamedSecondView = await databaseRepository.updateDatabaseView(databaseId, secondView.view.id, secondView.view.revision, {
      name: "Umbenannte zweite Tabelle",
    });
    expect(renamedSecondView).toMatchObject({ kind: "updated", view: { name: "Umbenannte zweite Tabelle" } });
    await expect(databaseRepository.deleteDatabaseView(databaseId, secondView.view.id, secondView.view.revision))
      .resolves.toMatchObject({ kind: "conflict" });
    if (renamedSecondView.kind !== "updated") throw new Error("Expected second view rename.");
    await expect(databaseRepository.deleteDatabaseView(databaseId, secondView.view.id, renamedSecondView.view.revision))
      .resolves.toMatchObject({ kind: "deleted" });
    await expect(databaseRepository.deleteDatabaseView(databaseId, otherView.id, otherView.revision))
      .resolves.toMatchObject({ kind: "conflict" });
    const shiftedOtherView = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: otherView.id } });
    expect(shiftedOtherView).toMatchObject({ position: 1, revision: otherView.revision + 1 });
    await expect(databaseRepository.deleteDatabaseView(databaseId, otherView.id, shiftedOtherView.revision)).resolves.toMatchObject({ kind: "deleted" });
    await expect(databaseRepository.deleteDatabaseView(databaseId, tableView.id, resizedView.view.revision))
      .resolves.toEqual({ kind: "last-view" });

    const sourcePage = await pageRepository.createPage(`Embed source ${crypto.randomUUID()}`, null);
    if (!sourcePage) throw new Error("Expected embed source page creation.");
    sourcePageId = sourcePage.id;
    const embedSave = await pageRepository.savePageContent(sourcePage.id, sourcePage.revision, [{
      id: "database-embed-integration",
      type: "databaseEmbed",
      props: { databaseId },
    }]);
    expect(embedSave.kind).toBe("saved");
    expect(await database.prisma.pageDatabaseReference.count({ where: { pageId: sourcePage.id, databaseId } })).toBe(1);

    const beforeTrash = await database.prisma.database.findUniqueOrThrow({
      where: { id: databaseId },
      include: { properties: { orderBy: { id: "asc" } }, views: { orderBy: { id: "asc" } }, records: { include: { values: true }, orderBy: { id: "asc" } } },
    });
    await expect(pageRepository.softDeletePage(databasePageId)).resolves.toBe(2);
    expect((await pageRepository.listTrashedWorkspacePages()).some((page) => page.id === databasePageId && page.descendantCount === 1)).toBe(true);
    expect(await databaseRepository.getDatabasePageData(databaseId)).toBeNull();
    await expect(pageRepository.permanentlyDeletePage(databasePageId)).resolves.toMatchObject({ kind: "database-in-use", deletedCount: 0 });
    await expect(pageRepository.restorePage(databasePageId)).resolves.toMatchObject({ kind: "restored", restoredCount: 2 });
    const afterRestore = await database.prisma.database.findUniqueOrThrow({
      where: { id: databaseId },
      include: { properties: { orderBy: { id: "asc" } }, views: { orderBy: { id: "asc" } }, records: { include: { values: true }, orderBy: { id: "asc" } } },
    });
    expect(afterRestore.properties).toEqual(beforeTrash.properties);
    expect(afterRestore.views).toEqual(beforeTrash.views);
    expect(afterRestore.records).toEqual(beforeTrash.records);
    expect(await databaseRepository.getDatabasePageData(databaseId)).not.toBeNull();

    const removeEmbed = await pageRepository.savePageContent(sourcePage.id, sourcePage.revision + 1, [{ type: "paragraph", content: "Embed removed" }]);
    expect(removeEmbed.kind).toBe("saved");
    expect(await database.prisma.pageDatabaseReference.count({ where: { pageId: sourcePage.id, databaseId } })).toBe(0);
  });

  it("loads and restores a database without concurrent PostgreSQL transaction queries", async () => {
    const warning = vi.spyOn(process, "emitWarning");
    try {
      const created = await databaseRepository.createDatabase(`Warning regression ${crypto.randomUUID()}`, null);
      if (created.kind !== "created") throw new Error("Expected database creation.");
      additionalPageIds.push(created.pageId);
      const record = await databaseRepository.createDatabaseRecord(created.databaseId);
      expect(record.kind).toBe("created");
      expect(await databaseRepository.getDatabasePageData(created.databaseId)).not.toBeNull();
      expect(await pageRepository.softDeletePage(created.pageId)).toBe(2);
      expect(await pageRepository.restorePage(created.pageId)).toMatchObject({ kind: "restored", restoredCount: 2 });
      expect(await databaseRepository.getDatabasePageData(created.databaseId)).not.toBeNull();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(warning.mock.calls.some(([message]) => String(message).includes("Calling client.query() when the client is already executing a query"))).toBe(false);
    } finally {
      warning.mockRestore();
    }
  });

  it("executes typed nested filters and stable sorts in PostgreSQL without modifying records", async () => {
    const created = await databaseRepository.createDatabase("Query integration", null);
    if (created.kind !== "created") throw new Error("Expected database.");
    additionalPageIds.push(created.pageId);
    const optionA = crypto.randomUUID(); const optionB = crypto.randomUUID();
    const definitions = [["Text", "TEXT", {}], ["Zahl", "NUMBER", {}], ["Datum", "DATE", {}], ["Check", "CHECKBOX", {}], ["Auswahl", "SELECT", { options: [{ id: optionA, name: "A", color: "gray" }, { id: optionB, name: "B", color: "blue" }] }], ["Tags", "MULTI_SELECT", { options: [{ id: optionA, name: "A", color: "gray" }, { id: optionB, name: "B", color: "blue" }] }], ["Status", "STATUS", undefined], ["URL", "URL", {}], ["Mail", "EMAIL", {}]] as const;
    const properties = new Map<string, { id: string; config: unknown }>();
    for (const [name, type, config] of definitions) {
      const property = await databaseRepository.createDatabaseProperty(created.databaseId, name, type, config);
      if (property.kind !== "created") throw new Error(`Expected ${name}.`);
      properties.set(name, property.property);
    }
    const status = properties.get("Status")!;
    const open = (status.config as { groups: Array<{ options: Array<{ id: string }> }> }).groups[0].options[0].id;
    const rows = [
      { title: "Alpha", text: "Projekt Nord", number: 2, date: "2026-10-01", check: true, select: optionB, tags: [optionA, optionB] },
      { title: "beta", text: "Projekt Süd", number: 10, date: "2026-10-31", check: false, select: optionA, tags: [optionB] },
      { title: "Gamma", text: "Anderes", number: -1, date: "2026-11-01", check: null, select: null, tags: [] },
      { title: "delta", text: null, number: null, date: null, check: null, select: null, tags: [] },
      { title: "Epsilon", text: "Projekt Nord", number: 2, date: "2026-10-15", check: true, select: optionA, tags: [optionA] },
    ];
    for (const row of rows) {
      const record = await databaseRepository.createDatabaseRecord(created.databaseId);
      if (record.kind !== "created") throw new Error("Expected record.");
      let revision = record.revision;
      const data = await databaseRepository.getDatabaseRecordPageData(record.pageId);
      const titleProperty = data!.properties.find((property) => property.isTitle)!;
      const values: Array<[string, unknown]> = [[titleProperty.id, row.title], [properties.get("Text")!.id, row.text], [properties.get("Zahl")!.id, row.number], [properties.get("Datum")!.id, row.date], [properties.get("Check")!.id, row.check], [properties.get("Auswahl")!.id, row.select], [properties.get("Tags")!.id, row.tags], [status.id, row.title === "delta" ? null : open], [properties.get("URL")!.id, row.title === "Alpha" ? "https://example.com/project" : null], [properties.get("Mail")!.id, row.title === "Alpha" ? "alpha@example.com" : null]];
      for (const [propertyId, value] of values) {
        const saved = await databaseRepository.updateDatabaseRecordValue(created.databaseId, record.recordId, revision, propertyId, value);
        if (saved.kind !== "updated") throw new Error("Expected value save.");
        revision = saved.revision;
      }
    }
    const initial = await databaseRepository.getDatabasePageData(created.databaseId);
    let view = initial!.views[0];
    const query = { version: 1, filter: { conjunction: "and", children: [] as unknown[] }, sorts: [] as unknown[], groupBy: null, collapsedGroups: [], groupOrder: [] };
    async function execute(filter: unknown, sorts: unknown[] = []) {
      const saved = await databaseRepository.updateDatabaseView(created.kind === "created" ? created.databaseId : "", view.id, view.revision, { config: { ...view.config as Record<string, unknown>, query: { ...query, filter, sorts } } });
      if (saved.kind !== "updated") throw new Error(`Expected query save: ${saved.kind}`);
      view = saved.view;
      return (await databaseRepository.getDatabasePageData(created.kind === "created" ? created.databaseId : "", view.id))!.records.map((record) => record.title);
    }
    const rule = (name: string, operator: string, value?: unknown) => ({ propertyId: properties.get(name)!.id, operator, ...(value === undefined ? {} : { value }) });
    const filter = (condition: unknown) => ({ conjunction: "and", children: [condition] });
    expect(await execute(filter(rule("Text", "contains", "projekt")))).toEqual(["Alpha", "beta", "Epsilon"]);
    expect(await execute(filter(rule("Text", "not_contains", "Nord")))).toEqual(["beta", "Gamma", "delta"]);
    expect(await execute(filter(rule("Text", "starts_with", "Projekt")))).toEqual(["Alpha", "beta", "Epsilon"]);
    expect(await execute(filter(rule("Text", "ends_with", "Nord")))).toEqual(["Alpha", "Epsilon"]);
    expect(await execute(filter(rule("Zahl", "gt", 2)))).toEqual(["beta"]);
    expect(await execute(filter(rule("Datum", "lte", "2026-10-15")))).toEqual(["Alpha", "Epsilon"]);
    expect(await execute(filter(rule("Check", "checked")))).toEqual(["Alpha", "Epsilon"]);
    expect(await execute(filter(rule("Check", "unchecked")))).toEqual(["beta", "Gamma", "delta"]);
    expect(await execute(filter(rule("Auswahl", "eq", optionA)))).toEqual(["beta", "Epsilon"]);
    expect(await execute(filter(rule("Tags", "any", [optionA])))).toEqual(["Alpha", "Epsilon"]);
    expect(await execute(filter(rule("Tags", "not_contains", optionB)))).toEqual(["Gamma", "delta", "Epsilon"]);
    expect(await execute(filter(rule("Status", "empty")))).toEqual(["delta"]);
    expect(await execute(filter(rule("URL", "contains", "example.com")))).toEqual(["Alpha"]);
    expect(await execute(filter(rule("Mail", "eq", "ALPHA@example.com")))).toEqual(["Alpha"]);
    expect(await execute({ conjunction: "and", children: [{ conjunction: "or", children: [rule("Zahl", "eq", 2), rule("Zahl", "eq", 10)] }, rule("Datum", "lt", "2026-10-20")] })).toEqual(["Alpha", "Epsilon"]);
    expect(await execute(query.filter, [{ propertyId: properties.get("Zahl")!.id, direction: "asc" }])).toEqual(["Gamma", "Alpha", "Epsilon", "beta", "delta"]);
    expect(await execute(query.filter, [{ propertyId: properties.get("Zahl")!.id, direction: "desc" }])).toEqual(["beta", "Alpha", "Epsilon", "Gamma", "delta"]);
    expect(await execute(query.filter, [{ propertyId: properties.get("Zahl")!.id, direction: "asc" }, { propertyId: properties.get("Datum")!.id, direction: "desc" }])).toEqual(["Gamma", "Epsilon", "Alpha", "beta", "delta"]);
    const titleId = initial!.properties.find((property) => property.isTitle)!.id;
    expect(await execute(query.filter, [{ propertyId: titleId, direction: "asc" }])).toEqual(["Alpha", "beta", "delta", "Epsilon", "Gamma"]);
    expect(await execute(query.filter, [{ propertyId: titleId, direction: "desc" }])).toEqual(["Gamma", "Epsilon", "delta", "beta", "Alpha"]);
    expect(await execute(query.filter, [{ propertyId: properties.get("Datum")!.id, direction: "asc" }])).toEqual(["Alpha", "Epsilon", "beta", "Gamma", "delta"]);
    expect(await execute(query.filter, [{ propertyId: properties.get("Auswahl")!.id, direction: "asc" }])).toEqual(["beta", "Epsilon", "Alpha", "Gamma", "delta"]);
    expect(await execute(filter(rule("Text", "eq", "PROJEKT NORD")))).toEqual(["Alpha", "Epsilon"]);
    expect(await execute(filter(rule("Zahl", "empty")))).toEqual(["delta"]);
    expect(await execute(filter(rule("Tags", "contains", optionB)))).toEqual(["Alpha", "beta"]);
    expect(await execute(filter(rule("Text", "contains", "%' OR true --")))).toEqual([]);
    expect(await database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).toBe(5);
    const duplicate = await databaseRepository.createDatabaseView(created.databaseId, "Query Kopie", "TABLE", view.id);
    expect(duplicate).toMatchObject({ kind: "created", view: { config: view.config } });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, view.id, 0, { config: view.config })).resolves.toMatchObject({ kind: "conflict" });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, view.id, view.revision, { config: { ...view.config as Record<string, unknown>, query: { ...query, filter: filter({ propertyId: crypto.randomUUID(), operator: "empty" }) } } })).resolves.toEqual({ kind: "invalid-config" });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, view.id, view.revision, { config: { ...view.config as Record<string, unknown>, query: [] } })).resolves.toEqual({ kind: "invalid-config" });
    const { buildRecordQuery } = await import("./database-query-sql");
    const { Prisma } = await import("@/generated/prisma/client");
    const { emptyQuery } = await import("./database-query");
    const plan = await database.prisma.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${buildRecordQuery(created.databaseId, "00000000-0000-4000-8000-000000000001", { ...emptyQuery(), filter: { conjunction: "and", children: [{ propertyId: properties.get("Zahl")!.id, operator: "gte", value: 2 }] }, sorts: [{ propertyId: properties.get("Zahl")!.id, direction: "asc" }] }, initial!.properties)}`);
    expect(JSON.stringify(plan)).toContain("database_property_values");
    const document = plan as Array<{ "QUERY PLAN": Array<{ Plan: Record<string, unknown>; "Execution Time": number }> }>;
    const explained = document[0]["QUERY PLAN"][0];
    const indexes = new Set<string>();
    const inspect = (node: Record<string, unknown>) => { if (typeof node["Index Name"] === "string") indexes.add(node["Index Name"]); if (Array.isArray(node.Plans)) node.Plans.forEach((child) => inspect(child as Record<string, unknown>)); };
    inspect(explained.Plan);
    console.log("006B.3 EXPLAIN", { executionMs: explained["Execution Time"], actualRows: explained.Plan["Actual Rows"], sortMemoryKb: explained.Plan["Sort Space Used"], indexes: [...indexes] });
    await databaseRepository.deleteDatabaseProperty(created.databaseId, properties.get("Text")!.id, 0);
    const invalidated = await databaseRepository.getDatabasePageData(created.databaseId, view.id);
    expect(invalidated?.records).toHaveLength(0);
    expect(invalidated?.queryWarning).toContain("geänderte Properties");
    expect(invalidated?.totalCount).toBe(5);
    expect(invalidated?.views.find((item) => item.id === view.id)?.config).toHaveProperty("query");
  });

  it("filters a 1000-record database before transfer and checks the PostgreSQL execution plan", async () => {
    const { emptyQuery } = await import("./database-query");
    const { buildRecordQuery } = await import("./database-query-sql");
    const { Prisma } = await import("@/generated/prisma/client");
    const created = await databaseRepository.createDatabase("Query plan 1000", null);
    if (created.kind !== "created") throw new Error("Expected database.");
    additionalPageIds.push(created.pageId);
    const number = await databaseRepository.createDatabaseProperty(created.databaseId, "Zahl", "NUMBER");
    if (number.kind !== "created") throw new Error("Expected number.");
    const initial = (await databaseRepository.getDatabasePageData(created.databaseId))!;
    const title = initial.properties.find((property) => property.isTitle)!;
    const rows = Array.from({ length: 1000 }, (_, index) => ({ pageId: crypto.randomUUID(), recordId: crypto.randomUUID(), title: `Plan ${index}`, index }));
    const workspaceId = "00000000-0000-4000-8000-000000000001";
    await database.prisma.page.createMany({ data: rows.map((row) => ({ id: row.pageId, workspaceId, parentId: created.pageId, title: row.title, sortOrder: row.index })) });
    await database.prisma.databaseRecord.createMany({ data: rows.map((row) => ({ id: row.recordId, workspaceId, databaseId: created.databaseId, pageId: row.pageId, position: row.index })) });
    await database.prisma.databasePropertyValue.createMany({ data: rows.flatMap((row) => [{ workspaceId, databaseId: created.databaseId, recordId: row.recordId, propertyId: title.id, value: row.title }, { workspaceId, databaseId: created.databaseId, recordId: row.recordId, propertyId: number.property.id, value: row.index }]) });
    await database.prisma.$executeRaw`ANALYZE database_records, database_property_values, pages`;
    const query = { ...emptyQuery(), filter: { conjunction: "and" as const, children: [{ propertyId: number.property.id, operator: "gte", value: 990 }] }, sorts: [{ propertyId: number.property.id, direction: "desc" as const }] };
    const view = initial.views[0];
    await databaseRepository.updateDatabaseView(created.databaseId, view.id, view.revision, { config: { ...view.config as Record<string, unknown>, query } });
    const result = await databaseRepository.getDatabasePageData(created.databaseId, view.id);
    expect(result).toMatchObject({ totalCount: 1000, filteredCount: 10 });
    expect(result?.records.map((record) => record.values[number.property.id])).toEqual([999, 998, 997, 996, 995, 994, 993, 992, 991, 990]);
    await expect(database.prisma.$queryRaw(buildRecordQuery(created.databaseId, crypto.randomUUID(), query, initial.properties))).resolves.toEqual([]);
    const plan = await database.prisma.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${buildRecordQuery(created.databaseId, workspaceId, query, initial.properties)}`) as Array<{ "QUERY PLAN": Array<{ Plan: Record<string, unknown>; "Execution Time": number }> }>;
    const explained = plan[0]["QUERY PLAN"][0];
    const indexes = new Set<string>();
    const inspect = (node: Record<string, unknown>) => { if (typeof node["Index Name"] === "string") indexes.add(node["Index Name"]); if (Array.isArray(node.Plans)) node.Plans.forEach((child) => inspect(child as Record<string, unknown>)); };
    inspect(explained.Plan);
    console.log("006B.3 EXPLAIN 1000", { executionMs: explained["Execution Time"], actualRows: explained.Plan["Actual Rows"], sortMemoryKb: explained.Plan["Sort Space Used"], indexes: [...indexes] });
    expect(await database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).toBe(1000);
  });

  it("creates grouped records atomically for Table and Gallery and preserves group state per view", async () => {
    const { emptyQuery } = await import("./database-query");
    const created = await databaseRepository.createDatabase("Grouped records", null);
    if (created.kind !== "created") throw new Error("Expected database.");
    additionalPageIds.push(created.pageId);
    const check = await databaseRepository.createDatabaseProperty(created.databaseId, "Fertig", "CHECKBOX");
    if (check.kind !== "created") throw new Error("Expected checkbox.");
    const initial = await databaseRepository.getDatabasePageData(created.databaseId);
    const table = initial!.views[0];
    const saved = await databaseRepository.updateDatabaseView(created.databaseId, table.id, table.revision, { config: { ...table.config as Record<string, unknown>, query: { ...emptyQuery(), groupBy: check.property.id, collapsedGroups: ["false"], groupOrder: ["true", "false", "unassigned"] } } });
    if (saved.kind !== "updated") throw new Error("Expected grouped view.");
    const record = await databaseRepository.createDatabaseRecord(created.databaseId, { viewId: table.id, expectedViewRevision: saved.view.revision, groupId: "true", title: "Grouped Page" });
    expect(record).toMatchObject({ kind: "created", values: { [check.property.id]: true } });
    await expect(databaseRepository.createDatabaseRecord(created.databaseId, { viewId: table.id, expectedViewRevision: saved.view.revision, groupId: "false", title: "Stale" })).resolves.toEqual({ kind: "conflict" });
    const gallery = await databaseRepository.createDatabaseView(created.databaseId, "Galerie", "GALLERY");
    if (gallery.kind !== "created") throw new Error("Expected gallery.");
    const galleryConfig = await databaseRepository.updateDatabaseView(created.databaseId, gallery.view.id, gallery.view.revision, { config: { ...gallery.view.config as Record<string, unknown>, query: { ...emptyQuery(), groupBy: check.property.id } } });
    if (galleryConfig.kind !== "updated") throw new Error("Expected grouped gallery.");
    await expect(databaseRepository.createDatabaseRecord(created.databaseId, { viewId: gallery.view.id, expectedViewRevision: galleryConfig.view.revision, groupId: "false", title: "Gallery Page" })).resolves.toMatchObject({ kind: "created", values: { [check.property.id]: false } });
    const reloaded = await databaseRepository.getDatabasePageData(created.databaseId, table.id);
    expect(reloaded?.records).toHaveLength(2);
    expect(reloaded?.views.find((item) => item.id === table.id)?.config).toMatchObject({ query: { collapsedGroups: ["false"] } });
    const board = await databaseRepository.createDatabaseView(created.databaseId, "Board", "BOARD");
    if (board.kind !== "created") throw new Error("Expected board.");
    const titleId = reloaded!.properties.find((property) => property.isTitle)!.id;
    const sorted = await databaseRepository.updateDatabaseView(created.databaseId, board.view.id, board.view.revision, { config: { ...board.view.config as Record<string, unknown>, query: { ...emptyQuery(), sorts: [{ propertyId: titleId, direction: "asc" }] } } });
    if (sorted.kind !== "updated") throw new Error("Expected sorted board.");
    await expect(databaseRepository.moveDatabaseBoardRecord({ databaseId: created.databaseId, viewId: board.view.id, recordId: reloaded!.records[0].id, expectedViewRevision: sorted.view.revision, expectedRecordRevision: reloaded!.records[0].revision, targetGroupId: "unassigned" })).resolves.toEqual({ kind: "sorting-active" });
    await databaseRepository.updateDatabaseProperty(created.databaseId, check.property.id, 0, { type: "TEXT", config: {} });
    const invalidated = await databaseRepository.getDatabasePageData(created.databaseId, table.id);
    expect(invalidated?.queryWarning).not.toBeNull();
    expect(invalidated?.records).toHaveLength(0);
    const invalidatedView = invalidated!.views.find((view) => view.id === table.id)!;
    expect(invalidatedView.config).toMatchObject({ queryInvalid: true, query: { groupBy: check.property.id } });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, table.id, invalidatedView.revision, { name: "Invalid query preserved" }))
      .resolves.toMatchObject({ kind: "updated", view: { config: invalidatedView.config } });
    const renamedInvalid = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: table.id } });
    await expect(databaseRepository.createDatabaseView(created.databaseId, "Invalid query copy", "TABLE", table.id))
      .resolves.toMatchObject({ kind: "created", view: { config: renamedInvalid.config } });
    const latestInvalid = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: table.id } });
    await expect(databaseRepository.createDatabaseRecord(created.databaseId, { viewId: table.id, expectedViewRevision: latestInvalid.revision, groupId: "true", title: "Must not use invalid grouping" })).resolves.toEqual({ kind: "invalid-config" });
    expect(await database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).toBe(2);
  });

  it("creates and validates Calendar and Gallery views on the existing database without record copies", async () => {
    const created = await databaseRepository.createDatabase("Calendar gallery views", null);
    if (created.kind !== "created") throw new Error("Expected database creation.");
    additionalPageIds.push(created.pageId);
    const date = await databaseRepository.createDatabaseProperty(created.databaseId, "Termin", "DATE");
    if (date.kind !== "created") throw new Error("Expected date property.");
    const calendar = await databaseRepository.createDatabaseView(created.databaseId, "Kalender", "CALENDAR");
    const gallery = await databaseRepository.createDatabaseView(created.databaseId, "Galerie", "GALLERY");
    if (calendar.kind !== "created" || gallery.kind !== "created") throw new Error("Expected new views.");
    expect(calendar.view.config).toEqual({ version: 1, datePropertyId: date.property.id });
    expect(gallery.view.config).toEqual({ version: 1, cardPropertyIds: [], imageSource: "cover", cardSize: "medium" });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, calendar.view.id, calendar.view.revision, {
      config: { version: 1, datePropertyId: crypto.randomUUID() },
    })).resolves.toEqual({ kind: "invalid-config" });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, gallery.view.id, gallery.view.revision, {
      config: { ...gallery.view.config as Record<string, unknown>, imageSource: "https://external.invalid/image.png" },
    })).resolves.toEqual({ kind: "invalid-config" });
    await expect(databaseRepository.updateDatabaseView(created.databaseId, gallery.view.id, gallery.view.revision, {
      config: { ...gallery.view.config as Record<string, unknown>, imageSource: ["cover"] },
    })).resolves.toEqual({ kind: "invalid-config" });
    await expect(databaseRepository.createDatabaseView(created.databaseId, "Kalender Kopie", "TABLE", calendar.view.id))
      .resolves.toMatchObject({ kind: "created", view: { type: "CALENDAR", config: calendar.view.config } });
    await expect(database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).resolves.toBe(0);
    const visible = await databaseRepository.updateDatabaseView(created.databaseId, gallery.view.id, gallery.view.revision, { config: { ...gallery.view.config as Record<string, unknown>, cardPropertyIds: [date.property.id] } });
    expect(visible.kind).toBe("updated");
    await expect(databaseRepository.deleteDatabaseProperty(created.databaseId, date.property.id, date.property.revision)).resolves.toEqual({ kind: "deleted" });
    await expect(database.prisma.databaseView.findUniqueOrThrow({ where: { id: calendar.view.id } })).resolves.toMatchObject({ config: { datePropertyId: null } });
    await expect(database.prisma.databaseView.findUniqueOrThrow({ where: { id: gallery.view.id } })).resolves.toMatchObject({ config: { cardPropertyIds: [] } });
  });

  it("creates Calendar pages atomically and persists only the selected date with CAS", async () => {
    const created = await databaseRepository.createDatabase("Calendar records", null);
    if (created.kind !== "created") throw new Error("Expected database.");
    additionalPageIds.push(created.pageId);
    const date = await databaseRepository.createDatabaseProperty(created.databaseId, "Datum", "DATE");
    if (date.kind !== "created") throw new Error("Expected date.");
    const calendar = await databaseRepository.createDatabaseView(created.databaseId, "Kalender", "CALENDAR");
    if (calendar.kind !== "created") throw new Error("Expected calendar.");
    const context = { viewId: calendar.view.id, expectedViewRevision: calendar.view.revision, date: "2028-02-29", title: "Leap day" };
    await expect(databaseRepository.createDatabaseRecord(created.databaseId, { ...context, date: "2027-02-29" })).resolves.toEqual({ kind: "invalid-date" });
    await expect(databaseRepository.createDatabaseRecord(created.databaseId, { ...context, date: "" })).resolves.toEqual({ kind: "invalid-date" });
    const record = await databaseRepository.createDatabaseRecord(created.databaseId, context);
    if (record.kind !== "created") throw new Error("Expected calendar record.");
    expect(record.values[date.property.id]).toBe("2028-02-29");
    await expect(databaseRepository.createDatabaseRecord(created.databaseId, context)).resolves.toEqual({ kind: "conflict" });
    await expect(databaseRepository.updateDatabaseRecordValue(created.databaseId, record.recordId, 0, date.property.id, "2028-03-01"))
      .resolves.toMatchObject({ kind: "updated", revision: 1 });
    await expect(databaseRepository.updateDatabaseRecordValue(created.databaseId, record.recordId, 0, date.property.id, "2028-03-02"))
      .resolves.toMatchObject({ kind: "conflict" });
    const reloaded = await databaseRepository.getDatabasePageData(created.databaseId);
    expect(reloaded?.records).toHaveLength(1);
    expect(reloaded?.records[0]).toMatchObject({ pageId: record.pageId, values: { [date.property.id]: "2028-03-01" } });
    expect(await database.prisma.page.findUniqueOrThrow({ where: { id: record.pageId } })).toMatchObject({ title: "Leap day", content: [] });
    await databaseRepository.updateDatabaseProperty(created.databaseId, date.property.id, date.property.revision, { type: "TEXT", config: {} });
    await expect(database.prisma.databaseView.findUniqueOrThrow({ where: { id: calendar.view.id } })).resolves.toMatchObject({ config: { datePropertyId: null } });
  });

  it("projects Gallery cover and first referenced content image without copying media", async () => {
    const created = await databaseRepository.createDatabase("Gallery media", null);
    if (created.kind !== "created") throw new Error("Expected database.");
    additionalPageIds.push(created.pageId);
    const record = await databaseRepository.createDatabaseRecord(created.databaseId);
    const gallery = await databaseRepository.createDatabaseView(created.databaseId, "Galerie", "GALLERY");
    if (record.kind !== "created" || gallery.kind !== "created") throw new Error("Expected record and gallery.");
    const media = await database.prisma.mediaAsset.create({ data: { workspaceId: "00000000-0000-4000-8000-000000000001", originalFilename: "gallery.png", storageKey: `${crypto.randomUUID()}.png`, mimeType: "image/png", byteSize: 8, status: "ACTIVE" } });
    await database.prisma.page.update({ where: { id: record.pageId }, data: { coverMediaId: media.id } });
    await pageRepository.savePageContent(record.pageId, 0, [{ id: "gallery-image", type: "image", props: { url: `/api/media/${media.id}`, name: "Gallery" } }]);
    const references = await database.prisma.pageMediaReference.count({ where: { mediaId: media.id } });
    const configured = await databaseRepository.updateDatabaseView(created.databaseId, gallery.view.id, gallery.view.revision, { config: { ...gallery.view.config as Record<string, unknown>, imageSource: "content", cardSize: "small" } });
    expect(configured.kind).toBe("updated");
    const reloaded = await databaseRepository.getDatabasePageData(created.databaseId);
    expect(reloaded?.records[0]).toMatchObject({ pageId: record.pageId, coverUrl: `/api/media/${media.id}`, contentImageUrl: `/api/media/${media.id}` });
    expect(reloaded?.views.find((view) => view.id === gallery.view.id)?.config).toMatchObject({ imageSource: "content", cardSize: "small" });
    expect(await database.prisma.pageMediaReference.count({ where: { mediaId: media.id } })).toBe(references);
    expect(await database.prisma.mediaAsset.count({ where: { id: media.id } })).toBe(1);
  });

  it("persists explicit grouping-property visibility per Board without changing shared values", async () => {
    const created = await databaseRepository.createDatabase("Board visibility regression", null);
    if (created.kind !== "created") throw new Error("Expected database creation.");
    additionalPageIds.push(created.pageId);
    const status = await databaseRepository.createDatabaseProperty(created.databaseId, "Status", "STATUS");
    if (status.kind !== "created") throw new Error("Expected status creation.");
    const board = await databaseRepository.createDatabaseView(created.databaseId, "Board", "BOARD");
    if (board.kind !== "created") throw new Error("Expected Board creation.");
    expect(board.view.config).toMatchObject({ cardPropertyIds: [] });
    const visible = await databaseRepository.updateDatabaseView(created.databaseId, board.view.id, board.view.revision, {
      config: { ...board.view.config as Record<string, unknown>, cardPropertyIds: [status.property.id] },
    });
    if (visible.kind !== "updated") throw new Error("Expected visibility update.");
    const reloaded = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: board.view.id } });
    expect(reloaded.config).toMatchObject({ cardPropertyIds: [status.property.id], groupBy: status.property.id });
    const hidden = await databaseRepository.updateDatabaseView(created.databaseId, board.view.id, reloaded.revision, {
      config: { ...reloaded.config as Record<string, unknown>, cardPropertyIds: [] },
    });
    expect(hidden.kind).toBe("updated");
    await expect(database.prisma.databaseView.findUniqueOrThrow({ where: { id: board.view.id } }))
      .resolves.toMatchObject({ config: { cardPropertyIds: [], groupBy: status.property.id } });
    await expect(database.prisma.databasePropertyValue.count({ where: { databaseId: created.databaseId } })).resolves.toBe(0);
  });

  it("creates a full-page database beneath its parent with one title property and a TABLE view", async () => {
    const parent = await pageRepository.createPage(`Full-page parent ${crypto.randomUUID()}`, null);
    if (!parent) throw new Error("Expected full-page database parent.");
    additionalPageIds.push(parent.id);

    const created = await databaseRepository.createDatabase(`Full-page database ${crypto.randomUUID()}`, parent.id);
    expect(created.kind).toBe("created");
    if (created.kind !== "created") throw new Error("Expected full-page database creation.");
    additionalPageIds.push(created.pageId);

    const databasePage = await database.prisma.page.findUniqueOrThrow({ where: { id: created.pageId } });
    expect(databasePage.parentId).toBe(parent.id);
    expect(await database.prisma.databaseProperty.count({ where: { databaseId: created.databaseId, isTitle: true } })).toBe(1);
    await expect(database.prisma.databaseView.findMany({ where: { databaseId: created.databaseId }, select: { type: true, config: true } }))
      .resolves.toMatchObject([{ type: "TABLE", config: { columnOrder: [expect.any(String)] } }]);

    const statusProperty = await databaseRepository.createDatabaseProperty(created.databaseId, "Phase", "STATUS");
    if (statusProperty.kind !== "created") throw new Error("Expected status property creation.");
    const titleProperty = await database.prisma.databaseProperty.findFirstOrThrow({ where: { databaseId: created.databaseId, isTitle: true } });
    const boardView = await databaseRepository.createDatabaseView(created.databaseId, "Board", "BOARD");
    expect(boardView.kind).toBe("created");
    if (boardView.kind !== "created") throw new Error("Expected board view creation.");
    expect(boardView.view).toMatchObject({
      type: "BOARD",
      position: 1,
      config: { version: 1, groupBy: statusProperty.property.id, cardPropertyIds: [], cardOrder: {} },
    });

    const invalidGrouping = await databaseRepository.updateDatabaseView(created.databaseId, boardView.view.id, boardView.view.revision, {
      config: { ...boardView.view.config as Record<string, unknown>, groupBy: titleProperty.id },
    });
    expect(invalidGrouping).toEqual({ kind: "invalid-config" });

    const cardProperty = await databaseRepository.createDatabaseProperty(created.databaseId, "Priorität", "SELECT");
    if (cardProperty.kind !== "created") throw new Error("Expected select property creation.");
    const boardBeforePropertyReorder = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } });
    const propertyReorder = await databaseRepository.reorderDatabaseProperties(created.databaseId, [titleProperty.id, statusProperty.property.id, cardProperty.property.id]);
    expect(propertyReorder.kind).toBe("updated");
    const boardAfterPropertyReorder = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } });
    expect(boardAfterPropertyReorder.config).toEqual(boardBeforePropertyReorder.config);
    expect(boardAfterPropertyReorder.revision).toBe(boardBeforePropertyReorder.revision);
    const persistedBoard = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } });
    expect(persistedBoard.config).not.toHaveProperty("columnOrder");
    const boardConfigured = await databaseRepository.updateDatabaseView(created.databaseId, boardView.view.id, persistedBoard.revision, {
      config: { ...(persistedBoard.config as Record<string, unknown>), cardPropertyIds: [cardProperty.property.id] },
    });
    expect(boardConfigured).toMatchObject({ kind: "updated", view: { type: "BOARD", config: { groupBy: statusProperty.property.id, cardPropertyIds: [cardProperty.property.id] } } });
    if (boardConfigured.kind !== "updated") throw new Error("Expected board configuration update.");
    const statusGroups = statusProperty.property.config as { groups: Array<{ options: Array<{ id: string }> }> };
    const [notStarted, inProgress] = statusGroups.groups.flatMap((group) => group.options.map((option) => option.id));
    const foreignRecordOrder = await databaseRepository.updateDatabaseView(created.databaseId, boardView.view.id, boardConfigured.view.revision, {
      config: { ...(boardConfigured.view.config as Record<string, unknown>), cardOrder: { [notStarted]: [crypto.randomUUID()] } },
    });
    expect(foreignRecordOrder).toEqual({ kind: "invalid-config" });
    await expect(database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } }))
      .resolves.toMatchObject({ revision: boardConfigured.view.revision, config: boardConfigured.view.config });
    const invalidCardGroup = await databaseRepository.createDatabaseBoardRecord(created.databaseId, boardView.view.id, boardConfigured.view.revision, crypto.randomUUID(), "Invalid group");
    expect(invalidCardGroup).toEqual({ kind: "invalid-group" });
    await expect(database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).resolves.toBe(0);
    const firstCard = await databaseRepository.createDatabaseBoardRecord(created.databaseId, boardView.view.id, boardConfigured.view.revision, notStarted, "Board card one");
    expect(firstCard).toMatchObject({
      kind: "created",
      record: { title: "Board card one", revision: 0, values: { [titleProperty.id]: "Board card one", [statusProperty.property.id]: notStarted } },
      view: { revision: boardConfigured.view.revision + 1 },
    });
    if (firstCard.kind !== "created") throw new Error("Expected first board card creation.");
    const secondCard = await databaseRepository.createDatabaseBoardRecord(created.databaseId, boardView.view.id, firstCard.view.revision, notStarted, "Board card two");
    expect(secondCard.kind).toBe("created");
    if (secondCard.kind !== "created") throw new Error("Expected second board card creation.");
    const sourceContent = await database.prisma.page.findUniqueOrThrow({ where: { id: firstCard.record.pageId }, select: { content: true, title: true } });

    const renamedStatusConfig = {
      groups: statusGroups.groups.map((group, groupIndex) => ({
        ...group,
        name: `Statusgruppe ${groupIndex + 1}`,
        options: group.options.map((option) => ({ ...option, name: `Status ${option.id}` })),
      })),
    };
    const renamedStatus = await databaseRepository.updateDatabaseProperty(created.databaseId, statusProperty.property.id, statusProperty.property.revision, {
      config: renamedStatusConfig,
    });
    expect(renamedStatus.kind).toBe("updated");
    const boardAfterOptionRename = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } });
    expect(boardAfterOptionRename.revision).toBe(secondCard.view.revision);
    expect((boardAfterOptionRename.config as { cardOrder: Record<string, string[]> }).cardOrder[notStarted]).toEqual([firstCard.record.id, secondCard.record.id]);

    const movedCard = await databaseRepository.moveDatabaseBoardRecord({
      databaseId: created.databaseId,
      viewId: boardView.view.id,
      recordId: firstCard.record.id,
      expectedViewRevision: boardAfterOptionRename.revision,
      expectedRecordRevision: firstCard.record.revision,
      targetGroupId: inProgress,
    });
    expect(movedCard).toMatchObject({ kind: "updated", recordRevision: 1, groupId: inProgress });
    if (movedCard.kind !== "updated") throw new Error("Expected cross-column card move.");
    await expect(database.prisma.databasePropertyValue.findUniqueOrThrow({
      where: { workspaceId_recordId_propertyId: { workspaceId: "00000000-0000-4000-8000-000000000001", recordId: firstCard.record.id, propertyId: statusProperty.property.id } },
    })).resolves.toMatchObject({ value: inProgress });
    await expect(database.prisma.page.findUniqueOrThrow({ where: { id: firstCard.record.pageId }, select: { content: true, title: true } })).resolves.toEqual(sourceContent);
    await expect(databaseRepository.moveDatabaseBoardRecord({
      databaseId: created.databaseId,
      viewId: boardView.view.id,
      recordId: firstCard.record.id,
      expectedViewRevision: secondCard.view.revision,
      expectedRecordRevision: firstCard.record.revision,
      targetGroupId: notStarted,
    })).resolves.toMatchObject({ kind: "conflict" });
    await expect(databaseRepository.moveDatabaseBoardRecord({
      databaseId: created.databaseId,
      viewId: boardView.view.id,
      recordId: firstCard.record.id,
      expectedViewRevision: movedCard.view.revision,
      expectedRecordRevision: movedCard.recordRevision,
      targetGroupId: crypto.randomUUID(),
    })).resolves.toMatchObject({ kind: "invalid-group" });

    const boardCopy = await databaseRepository.createDatabaseView(created.databaseId, "Board Kopie", "TABLE", boardView.view.id);
    expect(boardCopy).toMatchObject({ kind: "created", view: { type: "BOARD", config: movedCard.view.config } });
    if (boardCopy.kind !== "created") throw new Error("Expected independent board view copy.");
    await expect(database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).resolves.toBe(2);

    const thirdCard = await databaseRepository.createDatabaseBoardRecord(created.databaseId, boardView.view.id, movedCard.view.revision, inProgress, "Board card three");
    expect(thirdCard.kind).toBe("created");
    if (thirdCard.kind !== "created") throw new Error("Expected third board card creation.");
    const reorderedCard = await databaseRepository.moveDatabaseBoardRecord({
      databaseId: created.databaseId,
      viewId: boardView.view.id,
      recordId: thirdCard.record.id,
      expectedViewRevision: thirdCard.view.revision,
      expectedRecordRevision: thirdCard.record.revision,
      targetGroupId: inProgress,
      beforeRecordId: firstCard.record.id,
    });
    expect(reorderedCard).toMatchObject({ kind: "updated", recordRevision: 0, groupId: inProgress });
    if (reorderedCard.kind !== "updated") throw new Error("Expected same-column card reorder.");
    expect((reorderedCard.view.config as { cardOrder: Record<string, string[]> }).cardOrder[inProgress]).toEqual([thirdCard.record.id, firstCard.record.id]);
    const persistedBoardCopy = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardCopy.view.id } });
    expect(persistedBoardCopy.config).toEqual(boardCopy.view.config);
    const tableData = await databaseRepository.getDatabasePageData(created.databaseId);
    expect(tableData?.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: firstCard.record.id, pageId: firstCard.record.pageId, values: expect.objectContaining({ [statusProperty.property.id]: inProgress }) }),
      expect.objectContaining({ id: secondCard.record.id, values: expect.objectContaining({ [statusProperty.property.id]: notStarted }) }),
    ]));
    await expect(database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).resolves.toBe(3);

    await pageRepository.softDeletePage(firstCard.record.pageId);
    const trashedBoard = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } });
    expect((trashedBoard.config as { cardOrder: Record<string, string[]> }).cardOrder[inProgress]).toContain(firstCard.record.id);
    await expect(databaseRepository.getDatabasePageData(created.databaseId)).resolves.toMatchObject({
      records: expect.not.arrayContaining([expect.objectContaining({ id: firstCard.record.id })]),
    });
    await pageRepository.restorePage(firstCard.record.pageId);
    await expect(databaseRepository.getDatabasePageData(created.databaseId)).resolves.toMatchObject({
      records: expect.arrayContaining([expect.objectContaining({ id: firstCard.record.id })]),
    });
    await pageRepository.softDeletePage(firstCard.record.pageId);
    const purgedCard = await pageRepository.permanentlyDeletePage(firstCard.record.pageId);
    expect(purgedCard.kind).toBe("deleted");
    const purgedBoard = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: boardView.view.id } });
    expect(purgedBoard.revision).toBe(trashedBoard.revision + 1);
    expect((purgedBoard.config as { cardOrder: Record<string, string[]> }).cardOrder[inProgress]).not.toContain(firstCard.record.id);
    await expect(database.prisma.databaseRecord.findUnique({ where: { id: firstCard.record.id } })).resolves.toBeNull();

    const priority = await databaseRepository.createDatabaseProperty(created.databaseId, "Kategorie", "SELECT");
    if (priority.kind !== "created") throw new Error("Expected select property creation.");
    const highOptionId = crypto.randomUUID();
    const priorityConfigured = await databaseRepository.updateDatabaseProperty(created.databaseId, priority.property.id, priority.property.revision, {
      config: { options: [{ id: highOptionId, name: "Hoch", color: "red" }] },
    });
    if (priorityConfigured.kind !== "updated") throw new Error("Expected select option configuration.");
    const priorityBoard = await databaseRepository.createDatabaseView(created.databaseId, "Kategorie Board", "BOARD");
    if (priorityBoard.kind !== "created") throw new Error("Expected SELECT board creation.");
    const priorityBoardConfig = await databaseRepository.updateDatabaseView(created.databaseId, priorityBoard.view.id, priorityBoard.view.revision, {
      config: { ...(priorityBoard.view.config as Record<string, unknown>), groupBy: priority.property.id },
    });
    if (priorityBoardConfig.kind !== "updated") throw new Error("Expected SELECT board grouping configuration.");
    const priorityCard = await databaseRepository.createDatabaseBoardRecord(created.databaseId, priorityBoard.view.id, priorityBoardConfig.view.revision, highOptionId, "Select grouped card");
    expect(priorityCard).toMatchObject({ kind: "created", record: { values: { [priority.property.id]: highOptionId } } });
    await expect(database.prisma.databaseRecord.count({ where: { databaseId: created.databaseId } })).resolves.toBe(3);
    const priorityValue = await database.prisma.databasePropertyValue.findUniqueOrThrow({
      where: { workspaceId_recordId_propertyId: { workspaceId: "00000000-0000-4000-8000-000000000001", recordId: priorityCard.kind === "created" ? priorityCard.record.id : "", propertyId: priority.property.id } },
    });
    const priorityBoardBeforeInvalidOptionRemoval = await database.prisma.databaseView.findUniqueOrThrow({ where: { id: priorityBoard.view.id } });
    await expect(databaseRepository.updateDatabaseProperty(created.databaseId, priority.property.id, priorityConfigured.property.revision, {
      config: { options: [] },
    })).resolves.toMatchObject({ kind: "conversion-failed" });
    await expect(database.prisma.databasePropertyValue.findUniqueOrThrow({
      where: { workspaceId_recordId_propertyId: { workspaceId: "00000000-0000-4000-8000-000000000001", recordId: priorityCard.kind === "created" ? priorityCard.record.id : "", propertyId: priority.property.id } },
    })).resolves.toEqual(priorityValue);
    await expect(database.prisma.databaseView.findUniqueOrThrow({ where: { id: priorityBoard.view.id } })).resolves.toEqual(priorityBoardBeforeInvalidOptionRemoval);
  });

  it("creates an inline database and its embed atomically with CAS and idempotent retries", async () => {
    const sourcePage = await pageRepository.createPage(`Inline database host ${crypto.randomUUID()}`, null);
    if (!sourcePage) throw new Error("Expected inline database host page.");
    inlineSourcePageId = sourcePage.id;
    const currentPage = await database.prisma.page.findUniqueOrThrow({ where: { id: sourcePage.id }, select: { revision: true, content: true } });
    const databaseIdForFailure = crypto.randomUUID();
    const blockIdForFailure = crypto.randomUUID();
    const failedContent = [{ id: blockIdForFailure, type: "databaseEmbed", props: { databaseId: databaseIdForFailure, viewId: "" } }];

    await expect(databaseRepository.createInlineDatabase({
      pageId: sourcePage.id,
      databaseId: databaseIdForFailure,
      blockId: blockIdForFailure,
      expectedRevision: currentPage.revision + 1,
      title: "Should not exist",
      content: failedContent,
    })).resolves.toMatchObject({ kind: "conflict" });
    await expect(database.prisma.database.count({ where: { id: databaseIdForFailure } })).resolves.toBe(0);
    await expect(database.prisma.page.findUniqueOrThrow({ where: { id: sourcePage.id } })).resolves.toMatchObject({ revision: currentPage.revision, content: currentPage.content });

    const databaseId = crypto.randomUUID();
    const blockId = crypto.randomUUID();
    const content = [...(Array.isArray(currentPage.content) ? currentPage.content : []), {
      id: blockId,
      type: "databaseEmbed",
      props: { databaseId, viewId: "" },
    }];
    const input = { pageId: sourcePage.id, databaseId, blockId, expectedRevision: currentPage.revision, title: "Inline database", content };
    const created = await databaseRepository.createInlineDatabase(input);
    expect(created).toMatchObject({ kind: "created", databaseId, pageRevision: currentPage.revision + 1 });
    const retried = await databaseRepository.createInlineDatabase(input);
    expect(retried).toEqual(created);
    await expect(database.prisma.database.count({ where: { id: databaseId } })).resolves.toBe(1);
    await expect(database.prisma.pageDatabaseReference.count({ where: { pageId: sourcePage.id, databaseId, blockId } })).resolves.toBe(1);
    await expect(database.prisma.page.findUniqueOrThrow({ where: { id: sourcePage.id } })).resolves.toMatchObject({
      revision: currentPage.revision + 1,
      content,
    });
  });

  it("creates inline database metadata in YJS mode without writing the legacy content or revision", async () => {
    const sourcePage = await pageRepository.createPage(`Yjs inline database host ${crypto.randomUUID()}`, null);
    if (!sourcePage) throw new Error("Expected YJS inline database host page.");
    additionalPageIds.push(sourcePage.id);
    const original = await database.prisma.page.findUniqueOrThrow({ where: { id: sourcePage.id }, select: { revision: true, content: true } });
    await database.prisma.page.update({ where: { id: sourcePage.id }, data: { contentMode: "YJS" } });
    const emptyDocument = new Y.Doc();
    await database.prisma.collaborationDocument.create({
      data: {
        workspaceId: defaultWorkspaceId,
        pageId: sourcePage.id,
        formatVersion: 1,
        snapshotState: Uint8Array.from(Y.encodeStateAsUpdate(emptyDocument)),
        snapshotSequence: BigInt(0),
        nextSequence: BigInt(0),
      },
    });
    emptyDocument.destroy();

    const input = {
      pageId: sourcePage.id,
      databaseId: crypto.randomUUID(),
      blockId: crypto.randomUUID(),
      expectedRevision: original.revision,
      title: "YJS inline database",
      content: [],
      contentMode: "YJS" as const,
    };
    const created = await databaseRepository.createInlineDatabase(input);
    expect(created).toMatchObject({ kind: "created", databaseId: input.databaseId, pageRevision: original.revision });
    expect(await databaseRepository.createInlineDatabase(input)).toEqual(created);
    await expect(database.prisma.page.findUniqueOrThrow({ where: { id: sourcePage.id } })).resolves.toMatchObject({
      revision: original.revision,
      content: original.content,
      contentMode: "YJS",
    });
    await expect(database.prisma.pageDatabaseReference.findFirstOrThrow({ where: { pageId: sourcePage.id, databaseId: input.databaseId, blockId: input.blockId } })).resolves.toBeTruthy();
    await expect(database.prisma.collaborationDocument.count({ where: { pageId: sourcePage.id } })).resolves.toBe(1);
  });

  it("rejects databases and parent Pages owned by another workspace", async () => {
    const foreignWorkspace = await database.prisma.workspace.create({
      data: { name: `Foreign integration workspace ${crypto.randomUUID()}` },
    });
    foreignWorkspaceIds.push(foreignWorkspace.id);
    const foreignPage = await database.prisma.page.create({
      data: {
        workspaceId: foreignWorkspace.id,
        title: "Foreign database page",
      },
    });
    const foreignDatabase = await database.prisma.database.create({
      data: {
        workspaceId: foreignWorkspace.id,
        pageId: foreignPage.id,
        title: "Foreign database",
      },
    });

    if (relationSourceDatabaseId) {
      await expect(databaseRepository.createDatabaseRelation({
        sourceDatabaseId: relationSourceDatabaseId,
        name: `Foreign target ${crypto.randomUUID()}`,
        targetDatabaseId: foreignDatabase.id,
        sourceMultiple: true,
        reciprocal: false,
      })).resolves.toEqual({ kind: "not-found" });
      await expect(databaseRepository.searchRelationDatabases(relationSourceDatabaseId, "Foreign", 0)).resolves.toMatchObject({
        kind: "ok",
        items: [],
      });
    }

    await expect(pageRepository.getWorkspacePage(foreignPage.id)).resolves.toBeNull();
    await expect(databaseRepository.getDatabasePageData(foreignDatabase.id)).resolves.toBeNull();
    await expect(databaseRepository.createDatabaseRecord(foreignDatabase.id)).resolves.toEqual({ kind: "not-found" });
    await expect(databaseRepository.createDatabase("Invalid parent", foreignPage.id)).resolves.toEqual({ kind: "invalid-parent" });
    await expect(databaseRepository.createDatabaseView(foreignDatabase.id, "Foreign view")).resolves.toEqual({ kind: "not-found" });
    const foreignView = await database.prisma.databaseView.create({
      data: {
        workspaceId: foreignWorkspace.id,
        databaseId: foreignDatabase.id,
        name: "Foreign direct view",
        config: { version: 1, columnOrder: [], visiblePropertyIds: [], columnWidths: {}, filters: [], sorts: [], groupBy: null },
      },
    });
    await expect(databaseRepository.updateDatabaseView(foreignDatabase.id, foreignView.id, 0, { name: "Leaked" }))
      .resolves.toEqual({ kind: "not-found" });
    await expect(databaseRepository.deleteDatabaseView(foreignDatabase.id, foreignView.id, 0)).resolves.toEqual({ kind: "not-found" });
  });

  it("stores bidirectional relations as shared links with CAS, bounded search, restore and purge protection", async () => {
    const source = await databaseRepository.createDatabase(`Relation source ${crypto.randomUUID()}`, null);
    expect(source.kind).toBe("created");
    if (source.kind !== "created") throw new Error("Expected source database creation.");
    relationSourceDatabaseId = source.databaseId;
    additionalPageIds.push(source.pageId);
    const target = await databaseRepository.createDatabase(`Relation target ${crypto.randomUUID()}`, null);
    expect(target.kind).toBe("created");
    if (target.kind !== "created") throw new Error("Expected target database creation.");
    additionalPageIds.push(target.pageId);

    const definition = await databaseRepository.createDatabaseRelation({
      sourceDatabaseId: source.databaseId,
      name: "Projekt",
      targetDatabaseId: target.databaseId,
      sourceMultiple: true,
      reciprocal: true,
      reciprocalName: "Aufgaben",
    });
    expect(definition.kind).toBe("created");
    if (definition.kind !== "created") throw new Error("Expected bidirectional relation creation.");
    relationIds.push(definition.relationId);
    expect(definition.sourceProperty).toMatchObject({ type: "RELATION", relation: { targetDatabaseId: target.databaseId, isMultiple: true } });
    expect(definition.targetProperty).toMatchObject({ type: "RELATION", relation: { targetDatabaseId: source.databaseId, isMultiple: true } });
    if (!definition.targetProperty) throw new Error("Expected reciprocal property creation.");
    await expect(databaseRepository.createDatabaseRelation({
      sourceDatabaseId: source.databaseId,
      name: "Projekt",
      targetDatabaseId: target.databaseId,
      sourceMultiple: true,
      reciprocal: true,
      reciprocalName: "Aufgaben",
    })).resolves.toEqual({ kind: "duplicate-name" });
    const renamedReciprocal = await databaseRepository.updateDatabaseProperty(target.databaseId, definition.targetProperty.id, definition.targetProperty.revision, { name: "Vorgänge" });
    expect(renamedReciprocal).toMatchObject({ kind: "updated", property: { name: "Vorgänge", type: "RELATION" } });
    if (renamedReciprocal.kind !== "updated") throw new Error("Expected reciprocal property rename.");

    const sourceRecord = await databaseRepository.createDatabaseRecord(source.databaseId);
    const secondSourceRecord = await databaseRepository.createDatabaseRecord(source.databaseId);
    expect(sourceRecord.kind).toBe("created");
    expect(secondSourceRecord.kind).toBe("created");
    if (sourceRecord.kind !== "created" || secondSourceRecord.kind !== "created") throw new Error("Expected source records.");
    const targetRecords = [];
    for (let index = 0; index < 21; index += 1) {
      const created = await databaseRepository.createDatabaseRecord(target.databaseId);
      expect(created.kind).toBe("created");
      if (created.kind !== "created") throw new Error("Expected target record.");
      targetRecords.push(created);
    }

    const linked = await databaseRepository.updateDatabaseRelationLinks(
      source.databaseId,
      definition.sourceProperty.id,
      sourceRecord.recordId,
      sourceRecord.revision,
      [targetRecords[0].recordId, targetRecords[1].recordId],
    );
    expect(linked).toMatchObject({ kind: "updated", revision: 1 });
    await expect(databaseRepository.updateDatabaseRelationLinks(
      source.databaseId,
      definition.sourceProperty.id,
      sourceRecord.recordId,
      sourceRecord.revision,
      [targetRecords[0].recordId],
    )).resolves.toMatchObject({ kind: "conflict", revision: 1 });
    await expect(databaseRepository.updateDatabaseRelationLinks(
      source.databaseId,
      definition.sourceProperty.id,
      secondSourceRecord.recordId,
      secondSourceRecord.revision,
      [targetRecords[0].recordId, targetRecords[0].recordId],
    )).resolves.toEqual({ kind: "invalid" });
    await expect(databaseRepository.updateDatabaseRelationLinks(
      source.databaseId,
      definition.sourceProperty.id,
      secondSourceRecord.recordId,
      secondSourceRecord.revision,
      [sourceRecord.recordId],
    )).resolves.toEqual({ kind: "invalid-targets" });

    const sourceData = await databaseRepository.getDatabasePageData(source.databaseId);
    expect(sourceData?.properties.find((property) => property.id === definition.sourceProperty.id)).toMatchObject({
      relation: { targetDatabaseId: target.databaseId, reciprocalPropertyId: definition.targetProperty?.id, reciprocalPropertyName: "Vorgänge" },
    });
    expect(sourceData?.records.find((record) => record.id === sourceRecord.recordId)?.relations[definition.sourceProperty.id])
      .toHaveLength(2);
    const targetPageData = await databaseRepository.getDatabaseRecordPageData(targetRecords[0].pageId);
    expect(targetPageData?.relations[definition.targetProperty!.id]).toEqual([
      expect.objectContaining({ recordId: sourceRecord.recordId }),
    ]);
    await expect(database.prisma.databasePropertyValue.count({ where: { propertyId: definition.sourceProperty.id } })).resolves.toBe(0);

    const reverseLinked = await databaseRepository.updateDatabaseRelationLinks(
      target.databaseId,
      definition.targetProperty!.id,
      targetRecords[2].recordId,
      targetRecords[2].revision,
      [secondSourceRecord.recordId],
    );
    expect(reverseLinked).toMatchObject({ kind: "updated", revision: 1 });
    const reverseData = await databaseRepository.getDatabasePageData(source.databaseId);
    expect(reverseData?.records.find((record) => record.id === secondSourceRecord.recordId)?.relations[definition.sourceProperty.id])
      .toEqual([expect.objectContaining({ recordId: targetRecords[2].recordId })]);

    const secondSourceRevision = (await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: secondSourceRecord.recordId }, select: { revision: true } })).revision;
    const temporarilyDuplicatedTarget = await databaseRepository.updateDatabaseRelationLinks(
      source.databaseId,
      definition.sourceProperty.id,
      secondSourceRecord.recordId,
      secondSourceRevision,
      [targetRecords[2].recordId, targetRecords[0].recordId],
    );
    expect(temporarilyDuplicatedTarget).toMatchObject({ kind: "updated" });
    await expect(databaseRepository.updateDatabaseRelationReciprocal({
      sourceDatabaseId: source.databaseId,
      sourcePropertyId: definition.sourceProperty.id,
      expectedRevision: definition.sourceProperty.revision,
      reciprocal: true,
      reciprocalName: "Vorgänge",
      reciprocalMultiple: false,
    })).resolves.toEqual({ kind: "cardinality-conflict" });
    const secondSourceRevisionAfterDuplicate = (await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: secondSourceRecord.recordId }, select: { revision: true } })).revision;
    await expect(databaseRepository.updateDatabaseRelationLinks(
      source.databaseId,
      definition.sourceProperty.id,
      secondSourceRecord.recordId,
      secondSourceRevisionAfterDuplicate,
      [targetRecords[2].recordId],
    )).resolves.toMatchObject({ kind: "updated" });

    const search = await databaseRepository.searchRelationTargets(
      source.databaseId,
      definition.sourceProperty.id,
      sourceRecord.recordId,
      "",
      0,
    );
    expect(search).toMatchObject({ kind: "ok", nextOffset: 20 });
    if (search.kind === "ok") expect(search.items).toHaveLength(20);

    const foreignWorkspace = await database.prisma.workspace.create({ data: { name: `Relation foreign ${crypto.randomUUID()}` } });
    foreignWorkspaceIds.push(foreignWorkspace.id);
    const foreignPage = await database.prisma.page.create({ data: { workspaceId: foreignWorkspace.id, title: "Foreign target" } });
    const foreignDatabase = await database.prisma.database.create({ data: { workspaceId: foreignWorkspace.id, pageId: foreignPage.id, title: "Foreign target" } });
    await expect(databaseRepository.createDatabaseRelation({
      sourceDatabaseId: source.databaseId,
      name: "Cross workspace",
      targetDatabaseId: foreignDatabase.id,
      sourceMultiple: true,
      reciprocal: false,
    })).resolves.toEqual({ kind: "not-found" });
    expect(await databaseRepository.searchRelationDatabases(source.databaseId, "Foreign target", 0)).toMatchObject({ kind: "ok", items: [] });

    const sourceRevisionAfterLink = (await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: sourceRecord.recordId }, select: { revision: true } })).revision;
    await pageRepository.softDeletePage(targetRecords[0].pageId);
    const withDeletedTargetHidden = await databaseRepository.getDatabasePageData(source.databaseId);
    expect(withDeletedTargetHidden?.records.find((record) => record.id === sourceRecord.recordId)?.relations[definition.sourceProperty.id])
      .toHaveLength(1);
    expect((await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: sourceRecord.recordId }, select: { revision: true } })).revision)
      .toBe(sourceRevisionAfterLink + 1);
    await pageRepository.restorePage(targetRecords[0].pageId);
    const afterRestore = await databaseRepository.getDatabasePageData(source.databaseId);
    expect(afterRestore?.records.find((record) => record.id === sourceRecord.recordId)?.relations[definition.sourceProperty.id])
      .toHaveLength(2);
    expect((await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: sourceRecord.recordId }, select: { revision: true } })).revision)
      .toBe(sourceRevisionAfterLink + 2);

    const reciprocalPeerRevision = (await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: secondSourceRecord.recordId }, select: { revision: true } })).revision;
    await pageRepository.softDeletePage(targetRecords[2].pageId);
    expect((await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: secondSourceRecord.recordId }, select: { revision: true } })).revision)
      .toBe(reciprocalPeerRevision + 1);
    await expect(pageRepository.permanentlyDeletePage(targetRecords[2].pageId)).resolves.toMatchObject({ kind: "deleted" });
    await expect(database.prisma.databaseRelationLink.count({ where: { relationId: definition.relationId, targetRecordId: targetRecords[2].recordId } })).resolves.toBe(0);
    expect((await database.prisma.databaseRecord.findUniqueOrThrow({ where: { id: secondSourceRecord.recordId }, select: { revision: true } })).revision)
      .toBe(reciprocalPeerRevision + 2);

    await pageRepository.softDeletePage(target.pageId);
    await expect(pageRepository.permanentlyDeletePage(target.pageId)).resolves.toMatchObject({ kind: "relation-in-use", deletedCount: 0 });
    await pageRepository.restorePage(target.pageId);
    const detached = await databaseRepository.updateDatabaseRelationReciprocal({
      sourceDatabaseId: source.databaseId,
      sourcePropertyId: definition.sourceProperty.id,
      expectedRevision: definition.sourceProperty.revision,
      reciprocal: false,
    });
    expect(detached).toMatchObject({ kind: "updated", targetProperty: null, affectedDatabaseId: target.databaseId });
    expect(await database.prisma.databaseRelationLink.count({ where: { relationId: definition.relationId } })).toBe(2);
    if (detached.kind !== "updated") throw new Error("Expected reciprocal detach.");
    const reattached = await databaseRepository.updateDatabaseRelationReciprocal({
      sourceDatabaseId: source.databaseId,
      sourcePropertyId: definition.sourceProperty.id,
      expectedRevision: detached.sourceProperty.revision,
      reciprocal: true,
      reciprocalName: "Neu verbundene Aufgaben",
      reciprocalMultiple: false,
    });
    expect(reattached).toMatchObject({ kind: "updated", targetProperty: { name: "Neu verbundene Aufgaben" } });
    if (reattached.kind !== "updated" || !reattached.targetProperty) throw new Error("Expected reciprocal reattachment.");
    expect(await database.prisma.databaseRelationLink.count({ where: { relationId: definition.relationId } })).toBe(2);
    const deletedReciprocal = await databaseRepository.deleteDatabaseProperty(source.databaseId, definition.sourceProperty.id, reattached.sourceProperty.revision);
    expect(deletedReciprocal).toMatchObject({ kind: "deleted", affectedDatabaseId: target.databaseId });
    await expect(database.prisma.databaseRelation.count({ where: { id: definition.relationId } })).resolves.toBe(0);
    await expect(database.prisma.databaseProperty.findUnique({ where: { id: definition.sourceProperty.id } })).resolves.toBeNull();
    await expect(database.prisma.databaseProperty.findUnique({ where: { id: reattached.targetProperty.id } })).resolves.toBeNull();
    await pageRepository.softDeletePage(target.pageId);
    await expect(pageRepository.permanentlyDeletePage(target.pageId)).resolves.toMatchObject({ kind: "deleted" });
  });

  it("enforces single relations and accepts self-database relations without recursion", async () => {
    const created = await databaseRepository.createDatabase(`Self relation ${crypto.randomUUID()}`, null);
    expect(created.kind).toBe("created");
    if (created.kind !== "created") throw new Error("Expected self relation database.");
    additionalPageIds.push(created.pageId);
    const relation = await databaseRepository.createDatabaseRelation({
      sourceDatabaseId: created.databaseId,
      name: "Parent",
      targetDatabaseId: created.databaseId,
      sourceMultiple: false,
      reciprocal: true,
      reciprocalName: "Children",
      reciprocalMultiple: false,
    });
    expect(relation.kind).toBe("created");
    if (relation.kind !== "created") throw new Error("Expected self relation creation.");
    relationIds.push(relation.relationId);
    const parent = await databaseRepository.createDatabaseRecord(created.databaseId);
    const child = await databaseRepository.createDatabaseRecord(created.databaseId);
    const anotherChild = await databaseRepository.createDatabaseRecord(created.databaseId);
    expect(parent.kind).toBe("created");
    expect(child.kind).toBe("created");
    expect(anotherChild.kind).toBe("created");
    if (parent.kind !== "created" || child.kind !== "created" || anotherChild.kind !== "created") throw new Error("Expected self-relation records.");
    await expect(databaseRepository.updateDatabaseRelationLinks(
      created.databaseId,
      relation.sourceProperty.id,
      parent.recordId,
      parent.revision,
      [child.recordId, crypto.randomUUID()],
    )).resolves.toMatchObject({ kind: "invalid-targets" });
    await expect(databaseRepository.updateDatabaseRelationLinks(
      created.databaseId,
      relation.sourceProperty.id,
      parent.recordId,
      parent.revision,
      [child.recordId, anotherChild.recordId],
    )).resolves.toEqual({ kind: "invalid-value" });
    const linked = await databaseRepository.updateDatabaseRelationLinks(
      created.databaseId,
      relation.sourceProperty.id,
      parent.recordId,
      parent.revision,
      [child.recordId],
    );
    expect(linked).toMatchObject({ kind: "updated" });
    const pageData = await databaseRepository.getDatabasePageData(created.databaseId);
    expect(pageData?.records.find((record) => record.id === child.recordId)?.relations[relation.targetProperty!.id])
      .toEqual([expect.objectContaining({ recordId: parent.recordId })]);
    await expect(databaseRepository.updateDatabaseRelationLinks(
      created.databaseId,
      relation.sourceProperty.id,
      anotherChild.recordId,
      anotherChild.revision,
      [child.recordId],
    )).resolves.toEqual({ kind: "cardinality-conflict" });
    await expect(databaseRepository.deleteDatabaseProperty(created.databaseId, relation.sourceProperty.id, relation.sourceProperty.revision))
      .resolves.toMatchObject({ kind: "deleted", affectedDatabaseId: created.databaseId });
  });

  it("supports one-way relations without adding a target property or deleting target pages", async () => {
    const source = await databaseRepository.createDatabase(`One way source ${crypto.randomUUID()}`, null);
    const target = await databaseRepository.createDatabase(`One way target ${crypto.randomUUID()}`, null);
    expect(source.kind).toBe("created");
    expect(target.kind).toBe("created");
    if (source.kind !== "created" || target.kind !== "created") throw new Error("Expected relation databases.");
    additionalPageIds.push(source.pageId, target.pageId);
    const relation = await databaseRepository.createDatabaseRelation({
      sourceDatabaseId: source.databaseId,
      name: "Verknüpftes Projekt",
      targetDatabaseId: target.databaseId,
      sourceMultiple: false,
      reciprocal: false,
    });
    expect(relation.kind).toBe("created");
    if (relation.kind !== "created") throw new Error("Expected one-way relation.");
    relationIds.push(relation.relationId);
    expect(relation.targetProperty).toBeNull();
    const sourceRecord = await databaseRepository.createDatabaseRecord(source.databaseId);
    const targetRecord = await databaseRepository.createDatabaseRecord(target.databaseId);
    expect(sourceRecord.kind).toBe("created");
    expect(targetRecord.kind).toBe("created");
    if (sourceRecord.kind !== "created" || targetRecord.kind !== "created") throw new Error("Expected relation records.");
    await expect(databaseRepository.updateDatabaseRelationLinks(source.databaseId, relation.sourceProperty.id, sourceRecord.recordId, sourceRecord.revision, [targetRecord.recordId]))
      .resolves.toMatchObject({ kind: "updated" });
    await expect(databaseRepository.getDatabaseRecordPageData(targetRecord.pageId)).resolves.toMatchObject({ relations: {} });
    await expect(databaseRepository.deleteDatabaseProperty(source.databaseId, relation.sourceProperty.id, relation.sourceProperty.revision))
      .resolves.toEqual({ kind: "deleted" });
    await expect(database.prisma.databaseRelation.count({ where: { id: relation.relationId } })).resolves.toBe(0);
    await expect(database.prisma.databaseRecord.findUnique({ where: { id: targetRecord.recordId } })).resolves.not.toBeNull();
    await expect(database.prisma.database.findUnique({ where: { id: target.databaseId } })).resolves.not.toBeNull();
  });
});