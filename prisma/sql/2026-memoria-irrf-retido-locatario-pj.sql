-- Locatário Pessoa Jurídica retém o IRRF e deposita só o total já abatido (pedido de 27/11/2026).
-- "locatarioPessoaJuridica" marca a memória; "valorIrrfRetido" guarda o que foi abatido de "totalAPagar".
-- Memórias já geradas ficam com 0/false e continuam como estavam (total cheio, IRRF só informativo).
-- Para bancos já existentes (o "prisma db push" faz o mesmo sozinho). Aditivo. Faça backup antes.
ALTER TABLE `memoriacalculo`
  ADD COLUMN `locatarioPessoaJuridica` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `valorIrrfRetido` DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE `memoriagrupo`
  ADD COLUMN `locatarioPessoaJuridica` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `valorIrrfRetido` DECIMAL(10,2) NOT NULL DEFAULT 0;
