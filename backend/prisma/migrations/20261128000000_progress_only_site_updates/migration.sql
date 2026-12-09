-- Progress-only entries may not claim worker hours; partial indexes prevent duplicate daily entries.
ALTER TABLE "SiteUpdate"
  ADD CONSTRAINT "site_update_progress_without_allocation"
  CHECK (
    "allocationId" IS NOT NULL
    OR (
      "recordedHours" IS NULL
      AND ("progressPercent" IS NOT NULL OR "actualFinishDate" IS NOT NULL)
    )
  );

CREATE UNIQUE INDEX "SiteUpdate_one_current_progress_per_day"
  ON "SiteUpdate" ("taskId", "workDate")
  WHERE "allocationId" IS NULL AND "status" = 'APPROVED' AND "isCurrent" = true;

CREATE UNIQUE INDEX "SiteUpdate_one_pending_progress_per_day"
  ON "SiteUpdate" ("taskId", "workDate")
  WHERE "allocationId" IS NULL AND "status" = 'SUBMITTED' AND "supersedesId" IS NULL;
