-- Contrato: (1) exclusão lógica (novo status INATIVO) e (2) dataFimOriginal, que guarda a data de fim
-- anterior à prorrogação por aditivo para poder voltar a ela se o aditivo for apagado.
-- Aplique DEPOIS de 2026-aditivo-contrato.sql, antes de subir a versão que usa estes campos.
ALTER TABLE `contratolocacao`
  MODIFY COLUMN `status` ENUM('ATIVO', 'ENCERRADO', 'CANCELADO', 'INATIVO') NOT NULL DEFAULT 'ATIVO',
  ADD COLUMN `dataFimOriginal` DATE NULL AFTER `dataFim`;
