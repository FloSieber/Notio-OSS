CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'ADMIN', 'EDITOR', 'VIEWER');
CREATE TYPE "PagePermissionLevel" AS ENUM ('READ', 'EDIT');

ALTER TABLE "workspaces"
ADD COLUMN "settings_json" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "media_assets"
ADD COLUMN "created_by_user_id" UUID;

ALTER TABLE "media_assets"
ADD CONSTRAINT "media_assets_created_by_user_id_fkey"
FOREIGN KEY ("created_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "workspace_memberships" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'EDITOR',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "workspace_memberships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workspace_memberships_workspace_id_user_id_key" UNIQUE ("workspace_id", "user_id"),
    CONSTRAINT "workspace_memberships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workspace_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "workspace_memberships" ("id", "workspace_id", "user_id", "role", "created_at", "updated_at")
SELECT gen_random_uuid(), "id", "owner_user_id", 'OWNER', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "workspaces"
WHERE "owner_user_id" IS NOT NULL;

CREATE UNIQUE INDEX "workspace_memberships_single_owner_idx"
ON "workspace_memberships"("workspace_id") WHERE "role" = 'OWNER';
CREATE INDEX "workspace_memberships_user_id_created_at_idx"
ON "workspace_memberships"("user_id", "created_at");

CREATE FUNCTION enforce_workspace_owner_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    target_workspace UUID;
    required_owner UUID;
    owner_role "WorkspaceRole";
BEGIN
    IF TG_TABLE_NAME = 'workspaces' THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        target_workspace := NEW.id;
        required_owner := NEW.owner_user_id;
    ELSE
        IF TG_OP = 'DELETE' THEN
            target_workspace := OLD.workspace_id;
        ELSE
            target_workspace := NEW.workspace_id;
        END IF;
        SELECT owner_user_id INTO required_owner FROM workspaces WHERE id = target_workspace;
        IF NOT FOUND THEN
            RETURN NULL;
        END IF;
    END IF;

    IF required_owner IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT role INTO owner_role FROM workspace_memberships
    WHERE workspace_id = target_workspace AND user_id = required_owner;
    IF owner_role IS DISTINCT FROM 'OWNER' THEN
        RAISE EXCEPTION 'Workspace owner pointer must reference an OWNER membership'
            USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER workspaces_owner_membership_check
AFTER INSERT OR UPDATE ON workspaces
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_workspace_owner_membership();

CREATE CONSTRAINT TRIGGER workspace_memberships_owner_check
AFTER INSERT OR UPDATE OR DELETE ON workspace_memberships
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_workspace_owner_membership();

CREATE TABLE "workspace_invitations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'EDITOR',
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "invited_by_user_id" UUID,
    "accepted_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "workspace_invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workspace_invitations_role_not_owner_check" CHECK ("role" <> 'OWNER'),
    CONSTRAINT "workspace_invitations_token_hash_key" UNIQUE ("token_hash"),
    CONSTRAINT "workspace_invitations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workspace_invitations_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "workspace_invitations_workspace_id_expires_at_idx"
ON "workspace_invitations"("workspace_id", "expires_at");
CREATE UNIQUE INDEX "workspace_invitations_pending_email_idx"
ON "workspace_invitations"("workspace_id", "email")
WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;

CREATE TABLE "page_grants" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "permission" "PagePermissionLevel" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "page_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "page_grants_workspace_id_page_id_user_id_key" UNIQUE ("workspace_id", "page_id", "user_id"),
    CONSTRAINT "page_grants_page_id_workspace_id_fkey" FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_grants_workspace_id_user_id_fkey" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_memberships"("workspace_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "page_grants_workspace_id_user_id_idx" ON "page_grants"("workspace_id", "user_id");