-- Nome da despesa de aluguel usada na memória de cálculo (ex.: "ALUGUEL DEZEMBRO"), fotografado na geração.
-- Memórias antigas ficam com NULL e continuam imprimindo "Aluguel". Para bancos já existentes (o
-- "prisma db push" faz o mesmo sozinho). Faça backup antes.
ALTER TABLE `memoriacalculo` ADD COLUMN `descricaoAluguel` VARCHAR(255) NULL AFTER `valorAluguelBase`;
