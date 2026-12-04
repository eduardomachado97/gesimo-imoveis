-- Proprietário responsável pela despesa (imóvel com vários donos). Nulo = dividida pela posse.
-- Para bancos já existentes (o "prisma db push" faz o mesmo sozinho). Aditivo. Faça backup antes.
-- Se você chegou a aplicar o script antigo (com a coluna "destinatario", que deixou de existir), a coluna
-- idLocadorDestino já está criada: rode só  ALTER TABLE `despesa` DROP COLUMN `destinatario`;
ALTER TABLE `despesa` ADD COLUMN `idLocadorDestino` BIGINT NULL;
