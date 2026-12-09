-- CreateSchema
-- Establish the default PostgreSQL schema used by the application tables.
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
-- Define role names used for system users and project memberships.
CREATE TYPE "RoleName" AS ENUM ('ADMIN', 'PROJECT_MANAGER', 'SITE_OFFICER', 'VIEWER');

-- CreateEnum
-- Track whether a construction project is active or archived.
CREATE TYPE "ProjectStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
-- Track whether a task is currently working or inactive.
CREATE TYPE "TaskStatus" AS ENUM ('WORKING', 'INACTIVE');

-- CreateEnum
-- Track allocation state; superseded allocations retain revision history.
CREATE TYPE "AllocationStatus" AS ENUM ('APPROVED', 'CANCELLED', 'SUPERSEDED');

-- CreateEnum
-- Define the lifecycle states for site progress updates.
CREATE TYPE "SiteUpdateStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PUBLISHED', 'WITHDRAWN', 'SUPERSEDED');

-- CreateTable
-- Store construction projects and their lifecycle status.
CREATE TABLE "Project" (
    "sharedId" TEXT,
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "ProjectStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Store project activities, planned dates, milestone flags, and task status.
CREATE TABLE "Task" (
    "sharedId" TEXT,
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "taskCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "startDate" DATE NOT NULL,
    "finishDate" DATE NOT NULL,
    "isMilestone" BOOLEAN NOT NULL DEFAULT false,
    "status" "TaskStatus" NOT NULL DEFAULT 'WORKING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Represent directed predecessor-to-successor relationships between tasks.
CREATE TABLE "TaskDependency" (
    "predecessorId" INTEGER NOT NULL,
    "successorId" INTEGER NOT NULL,

    CONSTRAINT "TaskDependency_pkey" PRIMARY KEY ("predecessorId","successorId")
);

-- CreateTable
-- Store approved project schedule baselines and optional revision links.
CREATE TABLE "Baseline" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "previousBaselineId" INTEGER,
    "approvedById" INTEGER NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,

    CONSTRAINT "Baseline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Capture the task values and planned dates sealed into a baseline.
CREATE TABLE "BaselineTask" (
    "baselineId" INTEGER NOT NULL,
    "taskId" INTEGER NOT NULL,
    "taskCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "finishDate" DATE NOT NULL,
    "isMilestone" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "BaselineTask_pkey" PRIMARY KEY ("baselineId","taskId")
);

-- CreateTable
-- Preserve task dependencies as part of an approved baseline.
CREATE TABLE "BaselineDependency" (
    "baselineId" INTEGER NOT NULL,
    "predecessorId" INTEGER NOT NULL,
    "successorId" INTEGER NOT NULL,

    CONSTRAINT "BaselineDependency_pkey" PRIMARY KEY ("baselineId","predecessorId","successorId")
);

-- CreateTable
-- Store reusable skills that can be required by tasks or held by workers.
CREATE TABLE "Skill" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Link skills required for a task to the Skill table.
CREATE TABLE "TaskSkill" (
    "taskId" INTEGER NOT NULL,
    "skillId" INTEGER NOT NULL,

    CONSTRAINT "TaskSkill_pkey" PRIMARY KEY ("taskId","skillId")
);

-- CreateTable
-- Store workers and their daily capacity.
CREATE TABLE "Worker" (
    "sharedId" TEXT,
    "id" SERIAL NOT NULL,
    "label" TEXT NOT NULL,
    "dailyCapacityHours" DECIMAL(5,2) NOT NULL,

    CONSTRAINT "Worker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Link each worker to their qualified skills.
CREATE TABLE "WorkerSkill" (
    "workerId" INTEGER NOT NULL,
    "skillId" INTEGER NOT NULL,

    CONSTRAINT "WorkerSkill_pkey" PRIMARY KEY ("workerId","skillId")
);

-- CreateTable
-- Track how many hours each worker is available on a given date.
CREATE TABLE "WorkerAvailability" (
    "id" SERIAL NOT NULL,
    "workerId" INTEGER NOT NULL,
    "workDate" DATE NOT NULL,
    "availableHours" DECIMAL(5,2) NOT NULL,

    CONSTRAINT "WorkerAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Store approved worker allocations to tasks and allocation revisions.
CREATE TABLE "Allocation" (
    "id" SERIAL NOT NULL,
    "workerId" INTEGER NOT NULL,
    "taskId" INTEGER NOT NULL,
    "workDate" DATE NOT NULL,
    "allocatedHours" DECIMAL(5,2) NOT NULL,
    "status" "AllocationStatus" NOT NULL DEFAULT 'APPROVED',
    "replacesId" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Store system role definitions.
CREATE TABLE "Role" (
    "id" SERIAL NOT NULL,
    "name" "RoleName" NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Store application users, credentials, account status, and system role.
CREATE TABLE "User" (
    "sharedId" TEXT,
    "id" SERIAL NOT NULL,
    "loginLabel" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "roleId" INTEGER NOT NULL,
    "accountStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
    "recoveryContact" TEXT,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Assign users to projects with an optional project-specific role.
CREATE TABLE "ProjectMembership" (
    "roleName" "RoleName",
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,

    CONSTRAINT "ProjectMembership_pkey" PRIMARY KEY ("userId","projectId")
);

-- CreateTable
-- Store site progress updates, approvals, and revision history.
CREATE TABLE "SiteUpdate" (
    "id" SERIAL NOT NULL,
    "taskId" INTEGER NOT NULL,
    "allocationId" INTEGER,
    "authorId" INTEGER NOT NULL,
    "approvedById" INTEGER,
    "supersedesId" INTEGER,
    "workDate" DATE NOT NULL,
    "progressPercent" INTEGER,
    "recordedHours" DECIMAL(5,2),
    "actualFinishDate" DATE,
    "note" TEXT,
    "status" "SiteUpdateStatus" NOT NULL DEFAULT 'DRAFT',
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Store hashed one-time recovery codes and their usage and expiry dates.
CREATE TABLE "RecoveryCode" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "codeHash" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Record auditable state actions and the user responsible for each change.
CREATE TABLE "ProvenanceEvent" (
    "id" SERIAL NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "fromState" TEXT,
    "toState" TEXT,
    "actorId" INTEGER NOT NULL,
    "reason" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProvenanceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Keep each fixture project's public identifier unique.
CREATE UNIQUE INDEX "Project_sharedId_key" ON "Project"("sharedId");

-- CreateIndex
-- Keep each task's public identifier unique.
CREATE UNIQUE INDEX "Task_sharedId_key" ON "Task"("sharedId");

-- CreateIndex
-- Speed up lookups of tasks belonging to a project.
CREATE INDEX "Task_projectId_idx" ON "Task"("projectId");

-- CreateIndex
-- Prevent duplicate task codes within the same project.
CREATE UNIQUE INDEX "Task_projectId_taskCode_key" ON "Task"("projectId", "taskCode");

-- CreateIndex
-- Keep baseline versions unique for each project.
CREATE UNIQUE INDEX "Baseline_projectId_versionNo_key" ON "Baseline"("projectId", "versionNo");

-- CreateIndex
-- Keep skill names unique.
CREATE UNIQUE INDEX "Skill_name_key" ON "Skill"("name");

-- CreateIndex
-- Keep each worker's public identifier unique.
CREATE UNIQUE INDEX "Worker_sharedId_key" ON "Worker"("sharedId");

-- CreateIndex
-- Prevent duplicate worker display labels.
CREATE UNIQUE INDEX "Worker_label_key" ON "Worker"("label");

-- CreateIndex
-- Prevent duplicate availability entries for the same worker and date.
CREATE UNIQUE INDEX "WorkerAvailability_workerId_workDate_key" ON "WorkerAvailability"("workerId", "workDate");

-- CreateIndex
-- Allow only one allocation to reference a particular allocation revision.
CREATE UNIQUE INDEX "Allocation_replacesId_key" ON "Allocation"("replacesId");

-- CreateIndex
-- Speed up allocation queries by worker and date.
CREATE INDEX "Allocation_workerId_workDate_idx" ON "Allocation"("workerId", "workDate");

-- CreateIndex
-- Keep role names unique.
CREATE UNIQUE INDEX "Role_name_key" ON "Role"("name");

-- CreateIndex
-- Keep each user's public fixture identifier unique.
CREATE UNIQUE INDEX "User_sharedId_key" ON "User"("sharedId");

-- CreateIndex
-- Require unique login labels for authentication and account lookup.
CREATE UNIQUE INDEX "User_loginLabel_key" ON "User"("loginLabel");

-- CreateIndex
-- Ensure a site update can supersede at most one previous update.
CREATE UNIQUE INDEX "SiteUpdate_supersedesId_key" ON "SiteUpdate"("supersedesId");

-- CreateIndex
-- Speed up task update queries filtered by status.
CREATE INDEX "SiteUpdate_taskId_status_idx" ON "SiteUpdate"("taskId", "status");

-- CreateIndex
-- Speed up provenance queries for a specific entity.
CREATE INDEX "ProvenanceEvent_entityType_entityId_idx" ON "ProvenanceEvent"("entityType", "entityId");

-- AddForeignKey
-- A task belongs to one project; deleting a referenced project is restricted.
ALTER TABLE "Task" ADD CONSTRAINT "Task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Task dependency relations: protect both ends of predecessor/successor links.
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_predecessorId_fkey" FOREIGN KEY ("predecessorId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_successorId_fkey" FOREIGN KEY ("successorId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Baseline relations: baselines belong to projects and may reference prior revisions.
ALTER TABLE "Baseline" ADD CONSTRAINT "Baseline_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Baseline" ADD CONSTRAINT "Baseline_previousBaselineId_fkey" FOREIGN KEY ("previousBaselineId") REFERENCES "Baseline"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Baseline approval: every baseline must identify a user who approved it.
ALTER TABLE "Baseline" ADD CONSTRAINT "Baseline_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Snapshot relations: preserve the baseline and task records that make up a baseline.
ALTER TABLE "BaselineTask" ADD CONSTRAINT "BaselineTask_baselineId_fkey" FOREIGN KEY ("baselineId") REFERENCES "Baseline"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BaselineTask" ADD CONSTRAINT "BaselineTask_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Snapshot dependencies belong to a baseline and block deletion while referenced.
ALTER TABLE "BaselineDependency" ADD CONSTRAINT "BaselineDependency_baselineId_fkey" FOREIGN KEY ("baselineId") REFERENCES "Baseline"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Task-skill relations link task requirements to reusable skill records.
ALTER TABLE "TaskSkill" ADD CONSTRAINT "TaskSkill_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskSkill" ADD CONSTRAINT "TaskSkill_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "Skill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Worker-skill relations link worker qualifications to reusable skill records.
ALTER TABLE "WorkerSkill" ADD CONSTRAINT "WorkerSkill_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerSkill" ADD CONSTRAINT "WorkerSkill_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "Skill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Worker availability belongs to a worker and blocks deletion while referenced.
ALTER TABLE "WorkerAvailability" ADD CONSTRAINT "WorkerAvailability_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Allocation relations link worker assignments to workers and tasks.
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Allocation revisions retain the allocation replaced by a newer record.
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Allocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Each user has one system role.
ALTER TABLE "User" ADD CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Project memberships are deleted when their associated user or project is deleted.
ALTER TABLE "ProjectMembership" ADD CONSTRAINT "ProjectMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMembership" ADD CONSTRAINT "ProjectMembership_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- Site updates belong to tasks and may refer to a specific allocation.
ALTER TABLE "SiteUpdate" ADD CONSTRAINT "SiteUpdate_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteUpdate" ADD CONSTRAINT "SiteUpdate_allocationId_fkey" FOREIGN KEY ("allocationId") REFERENCES "Allocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Site update audit fields identify the author, approver, and previous update.
ALTER TABLE "SiteUpdate" ADD CONSTRAINT "SiteUpdate_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteUpdate" ADD CONSTRAINT "SiteUpdate_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteUpdate" ADD CONSTRAINT "SiteUpdate_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "SiteUpdate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Recovery codes belong to users and are removed with the user account.
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- Provenance events identify the user who performed an auditable action.
ALTER TABLE "ProvenanceEvent" ADD CONSTRAINT "ProvenanceEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
