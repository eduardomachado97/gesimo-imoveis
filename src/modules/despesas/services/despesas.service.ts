import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../database/prisma.service';
import { CriarDespesaDto } from '../dto/criar-despesa.dto';
import { CriarDespesaParceladaDto } from '../dto/criar-despesa-parcelada.dto';
import { AtualizarDespesaDto } from '../dto/atualizar-despesa.dto';
import { CriarDespesaGrupoDto } from '../dto/criar-despesa-grupo.dto';
import 'multer';

// Campos devolvidos ao front em toda listagem/consulta de despesa — centralizado aqui para as
// colunas de parcelamento (adicionadas numa única leva) não ficarem esquecidas numa das consultas.
const CAMPOS_DESPESA = {
    id: true,
    idContratoLocacao: true,
    descricao: true,
    valor: true,
    tipo: true,
    status: true,
    dataVencimento: true,
    competencia: true,
    dataPagamento: true,
    idImovel: true,
    grupoReplicacao: true,
    grupoParcelamento: true,
    numeroParcela: true,
    totalParcelas: true,
    idLocadorDestino: true,
} as const;

@Injectable()
export class DespesasService {
    constructor(private readonly prisma: PrismaService) { }

    //Auxiliador para resolver o problema do BigInt
    private formatarDespesa(despesa: any) {
        return {
            ...despesa,
            id: despesa.id.toString(),
            idContratoLocacao: despesa.idContratoLocacao.toString(),
            ...(despesa.idLocadorDestino !== undefined && { idLocadorDestino: despesa.idLocadorDestino?.toString() ?? null }),
            valor: Number(despesa.valor) //isso vai garantir que o decimal do MySQL volte como number
        };
    }

    async criarAvulsa(dados: CriarDespesaDto) {
        //Validando se o contrato realmente existe
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(dados.idContratoLocacao) },
            include: { contratoimoveladicional: { select: { idImovel: true } } },
        });

        if (!contrato) {
            throw new NotFoundException(`Impossível lançar despesa. Contrato de locação com ID ${dados.idContratoLocacao} não encontrado.`)
        }

        //O imóvel de origem (contrato compartilhado) precisa ser um dos imóveis que o contrato cobre
        if (dados.idImovel !== undefined) {
            const idsDoContrato = [contrato.idImovel, ...(contrato.contratoimoveladicional ?? []).map((vinculo) => vinculo.idImovel)];

            if (!idsDoContrato.includes(dados.idImovel)) {
                throw new BadRequestException(`O imóvel ${dados.idImovel} não faz parte do contrato ${dados.idContratoLocacao}.`);
            }
        }

        const pertencimento = await this.resolverProprietario(dados.tipo, dados.idLocadorDestino, BigInt(dados.idContratoLocacao), dados.idImovel);

        //Gravando a despesa avulsa no banco
        //O status padrão será "EM_ABERTO"
        const novaDespesa = await this.prisma.despesa.create({
            data: {
                idContratoLocacao: BigInt(dados.idContratoLocacao),
                descricao: dados.descricao,
                valor: dados.valor,
                tipo: dados.tipo,
                dataVencimento: dados.dataVencimento,
                competencia: dados.competencia,
                idImovel: dados.idImovel,
                ...pertencimento,
            }
        });

        return this.formatarDespesa(novaDespesa);
    }

    //Lança uma despesa comum a vários imóveis de um grupo: uma despesa por imóvel, todas com o MESMO valor
    //(não é um total dividido), cada uma no contrato ATIVO que cobre aquele imóvel e com o idImovel gravado.
    //As cópias são ligadas por "grupoReplicacao" e depois seguem independentes: cada uma é editada, paga
    //e excluída sozinha. Um imóvel sem contrato ativo não tem onde receber a despesa: a operação inteira é
    //recusada, dizendo quais são, para o usuário desmarcá-los ou cadastrar o contrato (nunca pula em silêncio).
    async criarParaGrupo(dados: CriarDespesaGrupoDto) {
        const grupo = await this.prisma.grupoimovel.findUnique({
            where: { id: dados.idGrupo },
            include: { imovel: { where: { status: { not: 'INATIVO' } }, select: { id: true }, orderBy: { id: 'asc' } } },
        });

        if (!grupo) {
            throw new NotFoundException(`Grupo com ID ${dados.idGrupo} não encontrado.`);
        }

        const idsDoGrupo = grupo.imovel.map((imovel) => imovel.id);
        const idsAlvo = dados.idsImoveis ?? idsDoGrupo;

        if (idsAlvo.length === 0) {
            throw new BadRequestException('Escolha ao menos um imóvel para receber a despesa.');
        }

        const idsForaDoGrupo = idsAlvo.filter((id) => !idsDoGrupo.includes(id));
        if (idsForaDoGrupo.length > 0) {
            throw new BadRequestException(`O imóvel ${idsForaDoGrupo.join(', ')} não faz parte do grupo "${grupo.nome}".`);
        }

        const contratoPorImovel = new Map<number, bigint>();
        const idsSemContrato: number[] = [];
        for (const idImovel of idsAlvo) {
            const contrato = await this.prisma.contratolocacao.findFirst({
                where: { status: 'ATIVO', OR: [{ idImovel }, { contratoimoveladicional: { some: { idImovel } } }] },
                select: { id: true },
            });

            if (contrato) {
                contratoPorImovel.set(idImovel, contrato.id);
            } else {
                idsSemContrato.push(idImovel);
            }
        }

        if (idsSemContrato.length > 0) {
            throw new BadRequestException(
                `Estes imóveis não têm contrato ativo para receber a despesa: ${idsSemContrato.join(', ')}. Desmarque-os ou cadastre o contrato antes.`,
            );
        }

        //Cada loja valida o locador escolhido contra os donos dela (a operação inteira é recusada se alguma não tiver)
        const pertencimentoPorImovel = new Map<number, Awaited<ReturnType<DespesasService['resolverProprietario']>>>();
        for (const idImovel of idsAlvo) {
            pertencimentoPorImovel.set(
                idImovel,
                await this.resolverProprietario(dados.tipo, dados.idLocadorDestino, contratoPorImovel.get(idImovel)!, idImovel),
            );
        }

        const grupoReplicacao = randomUUID();

        const despesasCriadas = await this.prisma.$transaction(
            idsAlvo.map((idImovel) =>
                this.prisma.despesa.create({
                    data: {
                        idContratoLocacao: contratoPorImovel.get(idImovel)!,
                        descricao: dados.descricao,
                        valor: dados.valor,
                        tipo: dados.tipo,
                        dataVencimento: dados.dataVencimento,
                        competencia: dados.competencia,
                        idImovel,
                        grupoReplicacao,
                        ...pertencimentoPorImovel.get(idImovel),
                    },
                }),
            ),
        );

        return despesasCriadas.map((despesa) => this.formatarDespesa(despesa));
    }

    //Lança um conjunto de parcelas já definidas (ex.: IPTU em 10x). O front sugere a divisão (valor
    //total ÷ quantidade, com a sobra de centavos na última) mas o usuário pode ajustar qualquer
    //parcela antes de confirmar — por isso aqui só persistimos o que já chegou decidido, nunca
    //recalculamos. Cada parcela nasce como uma despesa EM_ABERTO independente, pronta para ser paga e
    //incluída na Memória de Cálculo do mês em que vencer — sem nenhuma diferença de tratamento frente
    //a uma despesa avulsa comum.
    async criarParcelada(dados: CriarDespesaParceladaDto) {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(dados.idContratoLocacao) },
        });

        if (!contrato) {
            throw new NotFoundException(`Impossível lançar despesa. Contrato de locação com ID ${dados.idContratoLocacao} não encontrado.`);
        }

        const totalParcelas = dados.parcelas.length;
        const pertencimento = await this.resolverProprietario(dados.tipo, dados.idLocadorDestino, BigInt(dados.idContratoLocacao));

        //Todas as parcelas pertencem ao mesmo lançamento — esse ID é o que permite, no futuro,
        //localizar "todas as parcelas deste IPTU" sem depender de interpretar a descrição.
        const grupoParcelamento = randomUUID();

        //Gravação atômica: ou o parcelamento inteiro é lançado, ou nenhuma parcela é criada. Um
        //lançamento "pela metade" (ex.: 10 parcelas pedidas, só 6 gravadas por uma falha no meio do
        //caminho) seria um erro contábil silencioso — pior do que simplesmente falhar por completo.
        const despesasCriadas = await this.prisma.$transaction(
            dados.parcelas.map((parcela, indice) =>
                this.prisma.despesa.create({
                    data: {
                        idContratoLocacao: BigInt(dados.idContratoLocacao),
                        descricao: `${dados.descricao} (${indice + 1}/${totalParcelas})`,
                        valor: parcela.valor,
                        tipo: dados.tipo,
                        dataVencimento: parcela.dataVencimento,
                        competencia: parcela.competencia,
                        grupoParcelamento,
                        numeroParcela: indice + 1,
                        totalParcelas,
                        ...pertencimento,
                    },
                }),
            ),
        );

        return despesasCriadas.map((despesa) => this.formatarDespesa(despesa));
    }

    //O comprovante é opcional (decisão do usuário, 12/10/2026): a baixa financeira não pode ficar
    //bloqueada por falta de arquivo. O risco de marcar como paga sem comprovante é sinalizado para o
    //usuário na tela do imóvel (badge "Paga, falta comprovante" + banner de alerta), não impedido aqui.
    async liquidarDespesa(id: number, dataPagamento: Date, arquivo?: Express.Multer.File) {
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) }
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        //Bloqueia só quando já está PAGA *e com comprovante* — uma despesa PAGA sem comprovante (seja
        //porque foi liquidada sem arquivo, seja por dado importado/editado por fora) precisa poder
        //anexar o arquivo que falta, e não ficar travada para sempre sem conseguir corrigir a pendência.
        if (despesa.status === 'PAGA' && despesa.comprovantePagamento) {
            throw new BadRequestException(`Esta despesa já foi liquidada anteriormente.`);
        }

        //comprovantePagamento só entra no update quando um arquivo é enviado — omitir a chave (em vez
        //de atribuir undefined/null) evita apagar um comprovante já existente numa nova chamada sem arquivo.
        const despesaAtualizada = await this.prisma.despesa.update({
            where: { id: BigInt(id) },
            data: {
                status: 'PAGA',
                dataPagamento: dataPagamento,
                ...(arquivo && { comprovantePagamento: arquivo.buffer as any }),
            }
        });

        return this.formatarDespesa(despesaAtualizada);
    }

    async buscarPorId(id: number) {
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) },
            select: CAMPOS_DESPESA,
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        return this.formatarDespesa(despesa);
    }

    async listarDespesas(idContratoLocacao?: number) {
        //Se o corretor passou um ID, filtramos. Se não, trazemos tudo
        const condicao = idContratoLocacao ? { idContratoLocacao: BigInt(idContratoLocacao) } : {};

        const despesas = await this.prisma.despesa.findMany({
            where: condicao,
            //comprovantePagamento (Bytes) é omitido propositalmente — ver CAMPOS_DESPESA
            select: CAMPOS_DESPESA,
            orderBy: {
                dataVencimento: 'asc' //Ordena das mais antigas para as mais novas
            }
        });

        //Formata o array para converter os BigInts antes de devolver ao Front-end
        return despesas.map(despesa => this.formatarDespesa(despesa));
    }


    //Despesas de todos os contratos (histórico incluso) de um imóvel — usado para "quais despesas em
    //aberto existem para este imóvel" na tela do imóvel e na geração da Memória de Cálculo.
    //"emAberto": status EM_ABERTO, OU status PAGA sem comprovante anexado (não deveria acontecer pelo
    //fluxo normal, que exige o arquivo para liquidar, mas fica como rede de segurança contra dados
    //importados/editados por fora).
    async listarPorImovel(idImovel: number, emAberto?: boolean) {
        //Contrato de um imóvel só OU contrato compartilhado em que o imóvel entra como adicional.
        //Contrato apagado (exclusão lógica) não conta.
        const contratosDoImovel = await this.prisma.contratolocacao.findMany({
            where: {
                status: { not: 'INATIVO' },
                OR: [{ idImovel }, { contratoimoveladicional: { some: { idImovel } } }],
            },
            select: { id: true },
        });

        if (contratosDoImovel.length === 0) return [];

        //Diferente de CAMPOS_DESPESA (usado em listarDespesas, que pode trazer TODAS as despesas do
        //sistema sem filtro nenhum): aqui o resultado já está limitado às despesas de um único
        //imóvel, então é seguro trazer a coluna comprovantePagamento (Bytes) só pra derivar o
        //booleano "temComprovante" (usado pela tela do imóvel pra decidir o badge "Quitada"/"Paga,
        //falta comprovante" e se mostra o botão de baixar) — o buffer em si nunca sai desta função,
        //nunca é repassado ao front (ver baixarComprovante, endpoint dedicado a isso).
        const despesas = await this.prisma.despesa.findMany({
            where: {
                idContratoLocacao: { in: contratosDoImovel.map((c) => c.id) },
                //Num contrato compartilhado, a despesa de OUTRA loja não é deste imóvel; a sem imóvel
                //(a do contrato inteiro, como o aluguel) aparece para todos os imóveis do contrato.
                AND: [
                    { OR: [{ idImovel: null }, { idImovel }] },
                    ...(emAberto ? [{ OR: [{ status: 'EM_ABERTO' as const }, { status: 'PAGA' as const, comprovantePagamento: null }] }] : []),
                ],
            },
            select: { ...CAMPOS_DESPESA, comprovantePagamento: true },
            orderBy: { dataVencimento: 'asc' },
        });

        return despesas.map(({ comprovantePagamento, ...despesa }) => ({
            ...this.formatarDespesa(despesa),
            temComprovante: !!comprovantePagamento,
        }));
    }

    async baixarComprovante(id: number) {
        //Buscamos a despesa trazendo APENAS a coluna do arquivo para poupar memória
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) },
            select: { comprovantePagamento: true, status: true }
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        if (!despesa.comprovantePagamento) {
            throw new NotFoundException(`Esta despesa não possui um comprovante anexado ou ainda não foi paga.`);
        }

        //Retorna o arquivo convertendo para o formato Buffer do Node
        return Buffer.from(despesa.comprovantePagamento as any);
    }

    //Correção pontual (ver AtualizarCompetenciaDto) — nunca bloqueia pelo status, ao contrário de
    //deletarDespesa/liquidarDespesa: uma despesa já PAGA é exatamente o caso mais comum que precisa
    //disso (lançada antes do campo existir, ou com o mês errado por engano).
    async atualizarCompetencia(id: number, competencia: Date) {
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) },
            select: { id: true },
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        const despesaAtualizada = await this.prisma.despesa.update({
            where: { id: BigInt(id) },
            data: { competencia },
            select: CAMPOS_DESPESA,
        });

        return this.formatarDespesa(despesaAtualizada);
    }

    //Corrige os dados de uma despesa já lançada. Só o que vier no DTO é alterado. Descrição e competência
    //podem mudar sempre; valor, tipo e vencimento não mudam numa despesa PAGA (o caixa já foi
    //movimentado com eles — quem precisar corrigir isso exclui definitivamente e relança).
    async atualizarDados(id: number, dados: AtualizarDespesaDto) {
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) },
            select: { id: true, status: true, tipo: true, idLocadorDestino: true, idContratoLocacao: true, idImovel: true },
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        const alteraCamposFinanceiros =
            dados.valor !== undefined || dados.tipo !== undefined || dados.dataVencimento !== undefined;
        if (despesa.status === 'PAGA' && alteraCamposFinanceiros) {
            throw new BadRequestException(
                'Uma despesa já paga só permite corrigir a descrição e o mês de referência. Valor, tipo e vencimento estão travados.',
            );
        }

        //O proprietário responsável pode ser corrigido MESMO numa despesa paga: não mexe no caixa, só em de quem ela
        //é abatida. Trocar o tipo para aluguel ou acréscimo (que não abatem do locador) limpa o campo.
        let pertencimento = {};
        if (dados.idLocadorDestino !== undefined || dados.tipo !== undefined) {
            const tipoFinal = dados.tipo ?? despesa.tipo;
            const atual = despesa.idLocadorDestino ? Number(despesa.idLocadorDestino) : null;
            const pedido = dados.idLocadorDestino !== undefined ? dados.idLocadorDestino : this.abateDoLocador(tipoFinal) ? atual : null;
            pertencimento = await this.resolverProprietario(tipoFinal, pedido, despesa.idContratoLocacao, despesa.idImovel ?? undefined);
        }

        const despesaAtualizada = await this.prisma.despesa.update({
            where: { id: BigInt(id) },
            data: {
                ...pertencimento,
                ...(dados.descricao !== undefined && { descricao: dados.descricao.trim() }),
                ...(dados.valor !== undefined && { valor: dados.valor }),
                ...(dados.tipo !== undefined && { tipo: dados.tipo }),
                ...(dados.dataVencimento !== undefined && { dataVencimento: dados.dataVencimento }),
                ...(dados.competencia !== undefined && { competencia: dados.competencia }),
            },
            select: CAMPOS_DESPESA,
        });

        return this.formatarDespesa(despesaAtualizada);
    }

    //Aluguel é o crédito do locador e acréscimo é cobrado direto do locatário: nenhum dos dois abate do repasse
    private abateDoLocador(tipo: string) {
        return tipo !== 'ALUGUEL' && tipo !== 'ACRESCIMO';
    }

    //Confere o proprietário responsável: precisa ser dono do imóvel da despesa (ou de algum imóvel do contrato, quando
    //a despesa não é de uma loja) e a despesa precisa ser das que abatem do locador.
    private async resolverProprietario(tipo: string, idLocadorDestino: number | null | undefined, idContrato: bigint, idImovel?: number) {
        if (!idLocadorDestino) return { idLocadorDestino: null };

        if (!this.abateDoLocador(tipo)) {
            throw new BadRequestException('Aluguel e acréscimo não abatem do locador: não têm proprietário responsável.');
        }

        let idsImoveis = idImovel !== undefined ? [idImovel] : [];
        if (idsImoveis.length === 0) {
            const contrato = await this.prisma.contratolocacao.findUnique({
                where: { id: idContrato },
                select: { idImovel: true, contratoimoveladicional: { select: { idImovel: true } } },
            });
            idsImoveis = contrato ? [contrato.idImovel, ...(contrato.contratoimoveladicional ?? []).map((v) => v.idImovel)] : [];
        }

        const dono = await this.prisma.propriedadeimovel.findFirst({
            where: { idImovel: { in: idsImoveis }, idLocador: BigInt(idLocadorDestino) },
            select: { idImovel: true },
        });
        if (!dono) {
            throw new BadRequestException(`O locador ${idLocadorDestino} não é proprietário do imóvel desta despesa.`);
        }

        return { idLocadorDestino: BigInt(idLocadorDestino) };
    }

    async deletarDespesa(id: number) {
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) }
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        if (despesa.status === 'PAGA') {
            throw new BadRequestException('Operação bloqueada: Não é possível excluir uma despesa que já foi PAGA, pois o caixa já foi movimentado.');
        }

        await this.prisma.despesa.delete({
            where: { id: BigInt(id) }
        });

        return { message: `Despesa ${id} cancelada e excluída com sucesso do sistema.` };
    }

    async removerDefinitivo(id: number) {
        const despesa = await this.prisma.despesa.findUnique({
            where: { id: BigInt(id) }
        });

        if (!despesa) {
            throw new NotFoundException(`Despesa com ID ${id} não encontrada.`);
        }

        await this.prisma.despesa.delete({
            where: { id: BigInt(id) }
        });

        return { message: 'Despesa removida definitivamente com sucesso.' };
    }
}
