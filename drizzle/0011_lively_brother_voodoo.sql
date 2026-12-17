ALTER TABLE "mail_account" ALTER COLUMN "color" SET DATA TYPE text;--> statement-breakpoint
-- Accounts with a dropped color take the closest one left, or another that their user has not used.
DO $$
DECLARE
	row record;
BEGIN
	FOR row IN
		SELECT "id", "user_id", "color" FROM "mail_account"
		WHERE "color" IN ('orange', 'teal', 'gray') ORDER BY "sort_order", "created_at"
	LOOP
		UPDATE "mail_account" SET "color" = (
			SELECT c.name
			FROM unnest(ARRAY['blue', 'red', 'green', 'yellow', 'purple', 'pink', 'neutral']) WITH ORDINALITY AS c(name, position)
			ORDER BY
				EXISTS (SELECT 1 FROM "mail_account" m WHERE m."user_id" = row."user_id" AND m."color" = c.name),
				c.name <> CASE row."color" WHEN 'orange' THEN 'yellow' WHEN 'teal' THEN 'green' ELSE 'neutral' END,
				c.position
			LIMIT 1
		) WHERE "id" = row."id";
	END LOOP;
END $$;--> statement-breakpoint
DROP TYPE "public"."account_color";--> statement-breakpoint
CREATE TYPE "public"."account_color" AS ENUM('blue', 'red', 'green', 'yellow', 'purple', 'pink', 'neutral');--> statement-breakpoint
ALTER TABLE "mail_account" ALTER COLUMN "color" SET DATA TYPE "public"."account_color" USING "color"::"public"."account_color";