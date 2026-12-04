-- CreateTable
CREATE TABLE `inscricaoiptu` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `idImovel` INTEGER NOT NULL,
    `numero` VARCHAR(50) NOT NULL,

    UNIQUE INDEX `numero`(`numero`),
    INDEX `idImovel`(`idImovel`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inscricaobombeiro` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `idImovel` INTEGER NOT NULL,
    `numero` VARCHAR(50) NOT NULL,

    INDEX `idImovel`(`idImovel`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `inscricaoiptu` ADD CONSTRAINT `inscricaoiptu_idImovel_fkey` FOREIGN KEY (`idImovel`) REFERENCES `imovel`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `inscricaobombeiro` ADD CONSTRAINT `inscricaobombeiro_idImovel_fkey` FOREIGN KEY (`idImovel`) REFERENCES `imovel`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- MigrateData: leva pras tabelas novas o que já estava cadastrado na coluna única antiga, antes
-- de apagá-la — sem isso, todo imóvel que já tinha IPTU/Bombeiro cadastrado perderia esse dado.
INSERT INTO `inscricaoiptu` (`idImovel`, `numero`)
SELECT `id`, `inscricaoIPTU` FROM `imovel` WHERE `inscricaoIPTU` IS NOT NULL;

INSERT INTO `inscricaobombeiro` (`idImovel`, `numero`)
SELECT `id`, `inscricaoBombeiro` FROM `imovel` WHERE `inscricaoBombeiro` IS NOT NULL;

-- DropIndex
DROP INDEX `imovel_inscricaoIPTU_key` ON `imovel`;

-- AlterTable
ALTER TABLE `imovel` DROP COLUMN `inscricaoBombeiro`,
    DROP COLUMN `inscricaoIPTU`;
