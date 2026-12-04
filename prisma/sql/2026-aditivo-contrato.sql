-- Aditivos de contrato: documento (PDF) + período de vigência do aditivo. Um contrato pode ter vários.
-- Apagar o contrato (hard delete) apaga os aditivos junto (ON DELETE CASCADE).
-- Para bancos já existentes: aplique este script antes de subir a versão que usa a tabela
-- (o "prisma db push" cria a tabela sozinho em bancos novos).
CREATE TABLE `aditivocontrato` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `idContrato` BIGINT NOT NULL,
  `dataInicio` DATE NOT NULL,
  `dataFim` DATE NOT NULL,
  `prorrogacao` BOOLEAN NOT NULL DEFAULT false,
  `status` ENUM('ATIVO', 'INATIVO') NOT NULL DEFAULT 'ATIVO',
  `arquivo` LONGBLOB NOT NULL,
  `criadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  INDEX `idx_aditivocontrato_idContrato` (`idContrato`),
  CONSTRAINT `aditivocontrato_idContrato_fkey` FOREIGN KEY (`idContrato`) REFERENCES `contratolocacao` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
