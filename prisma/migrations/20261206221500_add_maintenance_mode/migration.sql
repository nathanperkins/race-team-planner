-- CreateTable
CREATE TABLE "MaintenanceMode" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "activatedByUserId" TEXT,
    "activatedByName" TEXT,
    "activatedAt" TIMESTAMP(3),
    "expectedDurationMinutes" INTEGER,
    "message" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaintenanceMode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MaintenanceMode_activatedByUserId_idx" ON "MaintenanceMode"("activatedByUserId");

-- AddForeignKey
ALTER TABLE "MaintenanceMode" ADD CONSTRAINT "MaintenanceMode_activatedByUserId_fkey" FOREIGN KEY ("activatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
