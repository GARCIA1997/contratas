-- Bandeja de avisos por persona (pantalla Notificaciones) y lo que cada quien apaga.
-- Solo agrega: la columna nueva trae valor por defecto y no reescribe filas de "User".
-- CreateEnum
CREATE TYPE "TipoNotificacion" AS ENUM ('COBROS_HOY', 'RESPUESTA_DEUDOR', 'RESUMEN_SEMANAL', 'INCIDENTE_WHATSAPP');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notificacionesApagadas" "TipoNotificacion"[] DEFAULT ARRAY[]::"TipoNotificacion"[];

-- CreateTable
CREATE TABLE "Notificacion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tipo" "TipoNotificacion" NOT NULL,
    "titulo" TEXT NOT NULL,
    "cuerpo" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "leidaEn" TIMESTAMP(3),
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notificacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notificacion_userId_creadaEn_idx" ON "Notificacion"("userId", "creadaEn");

-- CreateIndex
CREATE INDEX "Notificacion_creadaEn_idx" ON "Notificacion"("creadaEn");

-- CreateIndex
CREATE UNIQUE INDEX "Notificacion_userId_clave_key" ON "Notificacion"("userId", "clave");

-- AddForeignKey
ALTER TABLE "Notificacion" ADD CONSTRAINT "Notificacion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

