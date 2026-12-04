-- Contrato: guarda o status que ele tinha ao ser apagado (exclusão lógica), para o "reativar" do ADMIN
-- restaurá-lo. Aplique DEPOIS de 2026-contrato-prorrogacao-exclusao-logica.sql (que cria o status INATIVO).
ALTER TABLE `contratolocacao`
  ADD COLUMN `statusAnteriorInativacao` ENUM('ATIVO', 'ENCERRADO', 'CANCELADO', 'INATIVO') NULL AFTER `status`;
