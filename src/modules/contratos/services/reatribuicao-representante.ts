import { BadRequestException } from '@nestjs/common';

// Achado real: contratolocacao.idLocador só era validado como "um proprietário atual do imóvel" na
// CRIAÇÃO do contrato (ver ContratosService.criar) — depois disso, nada revalidava esse vínculo.
// Remover um proprietário da posse partilhada (ImoveisService.atualizar) ou excluir um locador em
// api-locador (soft ou hard) nunca tocava em contratolocacao: o contrato continuava apontando pro
// idLocador antigo, virando uma referência órfã de verdade no caso de hard delete.
//
// Esta função centraliza a regra (chamada tanto de dentro de ImoveisService.atualizar() quanto do
// endpoint que api-locador chama antes de inativar/excluir um locador — ver imoveis.controller.ts):
// - Só mexe em contratos com status ATIVO; ENCERRADO/CANCELADO nunca são reatribuídos (preserva a
//   veracidade histórica de quem era sócio na época, mesmo que o nome não resolva mais depois de um
//   hard delete — custo aceito nesse caso).
// - Se não sobrar NENHUM proprietário e houver um contrato ATIVO: quando "bloquearSeVazio" for true
//   (remover da posse, ou hard delete do locador), lança BadRequestException — o chamador deve
//   deixar isso propagar e dar rollback na transação inteira, nunca deixando um contrato ativo sem
//   representante. Quando for false (soft delete — inativar), NÃO bloqueia nem lança nada: a posse
//   em si não muda nesse caso (o locador continua existindo, só inativo), então não há "contrato
//   órfão" de verdade — o contrato só continua apontando pra esse locador, agora inativo mas com o
//   nome ainda resolvendo normalmente; é uma pendência a resolver quando der, não uma trava.
// - Caso contrário (sobra pelo menos um), reatribui pro proprietário de maior percentualParticipacao;
//   empate é resolvido pelo menor idLocador (determinístico — microsservico-imoveis não tem acesso a
//   nomes de locador, que moram em api-locador, serviço separado).
//
// "prisma" aqui é sempre o client de uma transação em andamento (Prisma.TransactionClient) — a
// reatribuição precisa acontecer no mesmo commit atômico da remoção/exclusão que a motivou.
export interface ProprietarioResultante {
  idLocador: bigint;
  percentualParticipacao: unknown; // Prisma.Decimal — convertido com Number() só para comparar
}

export async function reatribuirRepresentanteSeNecessario(
  prisma: any,
  idImovel: number,
  proprietariosResultantes: ProprietarioResultante[],
  bloquearSeVazio: boolean,
): Promise<void> {
  //Contrato de um imóvel só ou contrato compartilhado em que este imóvel entra como adicional
  const contratoAtivo = await prisma.contratolocacao.findFirst({
    where: { status: 'ATIVO', OR: [{ idImovel }, { contratoimoveladicional: { some: { idImovel } } }] },
  });

  if (!contratoAtivo) return; // nenhum contrato ativo nesse imóvel — nada a reatribuir

  if (proprietariosResultantes.length === 0) {
    if (!bloquearSeVazio) return; // soft delete: sem bloqueio, contrato fica como está (ver nota acima)
    throw new BadRequestException(
      `Não é possível concluir a operação: o imóvel ${idImovel} tem um contrato ativo (#${contratoAtivo.id}) que precisa de pelo menos um proprietário para representá-lo.`,
    );
  }

  const aindaEhProprietario = proprietariosResultantes.some(
    (p) => p.idLocador === contratoAtivo.idLocador,
  );
  if (aindaEhProprietario) return; // representante atual continua sendo dono — nada a fazer

  const [maiorProprietario] = [...proprietariosResultantes].sort((a, b) => {
    const diferencaPercentual = Number(b.percentualParticipacao) - Number(a.percentualParticipacao);
    if (diferencaPercentual !== 0) return diferencaPercentual;
    return a.idLocador < b.idLocador ? -1 : a.idLocador > b.idLocador ? 1 : 0;
  });

  await prisma.contratolocacao.update({
    where: { id: contratoAtivo.id },
    data: { idLocador: maiorProprietario.idLocador },
  });
}
