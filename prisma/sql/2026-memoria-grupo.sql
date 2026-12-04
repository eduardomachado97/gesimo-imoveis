-- Memória de cálculo do GRUPO de imóveis (um documento por mês para o grupo). Para bancos já existentes (o
-- "prisma db push" faz o mesmo sozinho). Faça backup antes.
CREATE TABLE `memoriagrupo` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `idGrupo` INT NOT NULL,
  `nomeGrupo` VARCHAR(150) NOT NULL,
  `competencia` DATE NOT NULL,
  `totalAPagar` DECIMAL(10,2) NOT NULL,
  `detalhamento` JSON NOT NULL,
  `contaDescricao` VARCHAR(100) NULL,
  `contaBanco` VARCHAR(100) NULL,
  `contaAgencia` VARCHAR(20) NULL,
  `contaNumero` VARCHAR(30) NULL,
  `contaTipoChavePix` VARCHAR(20) NULL,
  `contaChavePix` VARCHAR(140) NULL,
  `contaTitular` VARCHAR(150) NULL,
  `contaDocumentoTitular` VARCHAR(20) NULL,
  `geradoPorUsuarioId` INT NOT NULL,
  `criadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_memoriagrupo_grupo_competencia` (`idGrupo`, `competencia`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `memoriagrupoitem` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `idMemoriaGrupo` INT NOT NULL,
  `idLocador` BIGINT NOT NULL,
  `nomeLocador` VARCHAR(150) NOT NULL,
  `documentoLocador` VARCHAR(20) NULL,
  `valorAluguel` DECIMAL(10,2) NOT NULL,
  `valorReembolsos` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `valorDescontos` DECIMAL(10,2) NOT NULL DEFAULT 0,
  `baseCalculoIrrf` DECIMAL(10,2) NOT NULL,
  `valorIrrf` DECIMAL(10,2) NULL,
  `valorAPagar` DECIMAL(10,2) NOT NULL,
  `detalhesExtras` JSON NULL,
  PRIMARY KEY (`id`),
  KEY `idx_memoriagrupoitem_idMemoriaGrupo` (`idMemoriaGrupo`),
  CONSTRAINT `memoriagrupoitem_idMemoriaGrupo_fkey` FOREIGN KEY (`idMemoriaGrupo`) REFERENCES `memoriagrupo` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
