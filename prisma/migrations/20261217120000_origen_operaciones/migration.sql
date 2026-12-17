-- Rastreo de movimientos: desde qué pantalla/botón salió cada operación y qué pidió.
ALTER TABLE "ProcessedOperation" ADD COLUMN "origen" TEXT;
ALTER TABLE "ProcessedOperation" ADD COLUMN "solicitud" JSONB;
