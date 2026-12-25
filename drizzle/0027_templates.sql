CREATE TABLE "template_files" (
	"templateId" text NOT NULL,
	"fileId" text NOT NULL,
	"mimeType" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	CONSTRAINT "template_files_templateId_fileId_pk" PRIMARY KEY("templateId","fileId")
);
--> statement-breakpoint
CREATE TABLE "templates" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"data" text NOT NULL,
	"space" text NOT NULL,
	"createdBy" text,
	"createdAt" timestamp NOT NULL,
	CONSTRAINT "templates_creator_unless_shared" CHECK ("templates"."space" <> 'private' OR "templates"."createdBy" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "template_files" ADD CONSTRAINT "template_files_templateId_templates_id_fk" FOREIGN KEY ("templateId") REFERENCES "public"."templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_createdBy_users_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "templates_space" ON "templates" USING btree ("space","createdBy");