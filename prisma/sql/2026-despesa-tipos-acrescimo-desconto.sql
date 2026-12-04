-- Novos tipos de despesa: ACRESCIMO (ex.: Fundo de Reserva) e DESCONTO, lançáveis na aba Despesas do imóvel
-- para terem status pago/em aberto e aparecerem no recibo do locatário. Aditivo: as despesas existentes não mudam.
-- Para bancos já existentes (o "prisma db push" faz o mesmo sozinho). Faça backup antes.
ALTER TABLE `despesa` MODIFY COLUMN `tipo`
  ENUM('ALUGUEL','CONDOMINIO','IPTU','TAXA_BOMBEIRO','SEGURO_INCENDIO','MANUTENCAO','OUTRA','ACRESCIMO','DESCONTO') NOT NULL;
