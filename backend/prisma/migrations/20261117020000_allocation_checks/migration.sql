-- Allocations must have positive hours even when inserted outside the API.
ALTER TABLE "Allocation" ADD CONSTRAINT "allocation_positive_hours" CHECK ("allocatedHours" > 0);
