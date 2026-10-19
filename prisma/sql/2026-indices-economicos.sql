-- CreateTable
CREATE TABLE `indiceeconomico` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `tipo` ENUM('IGPM', 'IPCA') NOT NULL,
    `dataReferencia` DATE NOT NULL,
    `valorAcumulado12Meses` DECIMAL(7, 4) NOT NULL,
    `origem` ENUM('MANUAL', 'API_BCB') NOT NULL DEFAULT 'MANUAL',
    `criadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `atualizadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    INDEX `idx_indiceeconomico_tipo`(`tipo`),
    UNIQUE INDEX `uq_indiceeconomico_tipo_dataReferencia`(`tipo`, `dataReferencia`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

