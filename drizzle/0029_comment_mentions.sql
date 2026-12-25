CREATE TABLE "comment_mentions" (
	"commentId" text NOT NULL,
	"userId" text NOT NULL,
	"name" text NOT NULL,
	"createdAt" timestamp NOT NULL,
	"readAt" timestamp,
	"announcedAt" timestamp,
	CONSTRAINT "comment_mentions_commentId_userId_pk" PRIMARY KEY("commentId","userId")
);
--> statement-breakpoint
ALTER TABLE "comment_mentions" ADD CONSTRAINT "comment_mentions_commentId_comments_id_fk" FOREIGN KEY ("commentId") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_mentions" ADD CONSTRAINT "comment_mentions_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_mentions_user" ON "comment_mentions" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "comment_mentions_waiting" ON "comment_mentions" USING btree ("commentId") WHERE "comment_mentions"."announcedAt" is null;