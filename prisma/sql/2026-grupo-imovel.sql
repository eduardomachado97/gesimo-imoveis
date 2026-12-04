-- Grupos de imóveis (Beta): agrupamento visual. Um imóvel pertence a no máximo um grupo (coluna
-- imovel.idGrupo). Apagar o grupo solta os imóveis (ON DELETE SET NULL); nunca os apaga.
-- Para bancos já existentes (o "prisma db push" faz o mesmo sozinho).
CREATE TABLE `grupoimovel` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `nome` VARCHAR(150) NOT NULL,
  `criadoEm` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `imovel`
  ADD COLUMN `idGrupo` INT NULL,
  ADD INDEX `idx_imovel_idGrupo` (`idGrupo`),
  ADD CONSTRAINT `imovel_idGrupo_fkey` FOREIGN KEY (`idGrupo`) REFERENCES `grupoimovel` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT;
