-- Grupos de imóveis, fase 2: contrato compartilhado por mais de um imóvel e despesa por imóvel.
-- Para bancos já existentes (o "prisma db push" faz o mesmo sozinho). Faça backup antes.

-- Imóveis a mais de um contrato compartilhado (o principal continua em contratolocacao.idImovel)
CREATE TABLE `contratoimoveladicional` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `idContrato` BIGINT NOT NULL,
  `idImovel` INT NOT NULL,
  `criadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_contratoimoveladicional_contrato_imovel` (`idContrato`, `idImovel`),
  KEY `idx_contratoimoveladicional_idImovel` (`idImovel`),
  CONSTRAINT `contratoimoveladicional_idContrato_fkey` FOREIGN KEY (`idContrato`) REFERENCES `contratolocacao` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `contratoimoveladicional_idImovel_fkey` FOREIGN KEY (`idImovel`) REFERENCES `imovel` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Despesa: imóvel de origem (contrato compartilhado) e vínculo entre cópias de uma despesa do grupo
ALTER TABLE `despesa`
  ADD COLUMN `idImovel` INT NULL,
  ADD COLUMN `grupoReplicacao` VARCHAR(36) NULL,
  ADD INDEX `idx_despesa_idImovel` (`idImovel`),
  ADD INDEX `idx_despesa_grupoReplicacao` (`grupoReplicacao`);
