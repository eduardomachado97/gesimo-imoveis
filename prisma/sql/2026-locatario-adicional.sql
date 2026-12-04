-- Co-locatários: contratos alugados por mais de uma pessoa. O locatário principal continua em
-- contratolocacao.idLocatario; cada pessoa adicional é uma linha aqui. Apagar o contrato (hard delete)
-- apaga os vínculos junto (ON DELETE CASCADE).
-- Para bancos já existentes: aplique este script antes de subir a versão que usa a tabela
-- (o "prisma db push" cria a tabela sozinho em bancos novos).
CREATE TABLE `locatarioadicional` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `idContrato` BIGINT NOT NULL,
  `idLocatario` BIGINT NOT NULL,
  `criadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `uq_locatarioadicional_contrato_locatario` (`idContrato`, `idLocatario`),
  CONSTRAINT `locatarioadicional_idContrato_fkey` FOREIGN KEY (`idContrato`) REFERENCES `contratolocacao` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
