-- Coluna própria para o complemento do endereço do imóvel (apto, loja, bloco...).
-- Antes, o complemento era gravado DENTRO de `rua`, separado por " - " (ex.: "Rua São Cristóvão - LOJA 1C").
-- Este script cria a coluna e separa os registros antigos. Faça um BACKUP antes e rode os passos em ordem.
-- O "prisma db push" cria só a coluna (passo 1); a separação dos dados (passo 3) é sempre manual.

-- 1) Coluna nova (pule se o "prisma db push" já a criou)
ALTER TABLE `endereco` ADD COLUMN `complemento` VARCHAR(100) NULL AFTER `numero`;

-- 2) CONFERÊNCIA: veja como cada rua será separada antes de gravar. O complemento é o que vem depois do
--    ÚLTIMO " - " (mesma regra que o front usava para exibir).
SELECT id,
       rua AS rua_atual,
       TRIM(SUBSTRING(rua, 1, CHAR_LENGTH(rua) - CHAR_LENGTH(SUBSTRING_INDEX(rua, ' - ', -1)) - 3)) AS rua_nova,
       TRIM(SUBSTRING_INDEX(rua, ' - ', -1)) AS complemento_novo
FROM `endereco`
WHERE rua LIKE '% - %' AND complemento IS NULL;

-- 3) Separação (idempotente: só toca linhas que ainda têm " - " e nenhum complemento)
UPDATE `endereco`
SET complemento = TRIM(SUBSTRING_INDEX(rua, ' - ', -1)),
    rua = TRIM(SUBSTRING(rua, 1, CHAR_LENGTH(rua) - CHAR_LENGTH(SUBSTRING_INDEX(rua, ' - ', -1)) - 3))
WHERE rua LIKE '% - %' AND complemento IS NULL;
