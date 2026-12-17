-- CreateEnum
CREATE TYPE "EstadoCobranza" AS ENUM ('ACTIVA', 'PAUSADA', 'TERMINADA');

-- AlterEnum
ALTER TYPE "TipoMensajeWhatsApp" ADD VALUE 'COBRANZA';

-- CreateTable
CREATE TABLE "CobranzaDeudor" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "deudorId" TEXT NOT NULL,
    "estado" "EstadoCobranza" NOT NULL DEFAULT 'ACTIVA',
    "cadaDias" INTEGER NOT NULL,
    "nivelInicial" INTEGER NOT NULL,
    "escalarCada" INTEGER,
    "terminaEn" TIMESTAMP(3),
    "maxMensajes" INTEGER,
    "pausarAlResponder" BOOLEAN NOT NULL DEFAULT true,
    "enviados" INTEGER NOT NULL DEFAULT 0,
    "ultimoEnvio" TIMESTAMP(3),
    "motivo" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CobranzaDeudor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RespuestaDeudor" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "deudorId" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "waMensajeId" TEXT NOT NULL,
    "recibidaEn" TIMESTAMP(3) NOT NULL,
    "leida" BOOLEAN NOT NULL DEFAULT false,
    "notificadaEn" TIMESTAMP(3),

    CONSTRAINT "RespuestaDeudor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CobranzaDeudor_deudorId_key" ON "CobranzaDeudor"("deudorId");

-- CreateIndex
CREATE INDEX "CobranzaDeudor_ownerId_estado_idx" ON "CobranzaDeudor"("ownerId", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "RespuestaDeudor_waMensajeId_key" ON "RespuestaDeudor"("waMensajeId");

-- CreateIndex
CREATE INDEX "RespuestaDeudor_ownerId_leida_idx" ON "RespuestaDeudor"("ownerId", "leida");

-- CreateIndex
CREATE INDEX "RespuestaDeudor_deudorId_recibidaEn_idx" ON "RespuestaDeudor"("deudorId", "recibidaEn");

-- AddForeignKey
ALTER TABLE "CobranzaDeudor" ADD CONSTRAINT "CobranzaDeudor_deudorId_fkey" FOREIGN KEY ("deudorId") REFERENCES "Deudor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RespuestaDeudor" ADD CONSTRAINT "RespuestaDeudor_deudorId_fkey" FOREIGN KEY ("deudorId") REFERENCES "Deudor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
