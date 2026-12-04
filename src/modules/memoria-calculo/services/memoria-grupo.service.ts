import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { IrrfService } from '../../irrf/services/irrf.service';
import { aplicarRetencaoDoLocatarioPj } from '../calculo/retencao-irrf-pj';
import { TipoPessoaIrrf } from '../../irrf/dto/criar-tabela-irrf.dto';
import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';
import { formatarEnderecoDoImovel } from '../../../common/utils/formatar-endereco';
import { descricaoDeDespesaComTipo } from '../../../common/utils/descricao-de-despesa';
import { CriarMemoriaGrupoDto } from '../dto/criar-memoria-grupo.dto';
import { escolherAluguelDoMes } from '../calculo/escolher-aluguel-do-mes';
import { AjusteManualParaRateio, ProprietarioRateio } from '../calculo/montar-rateio';
import { BlocoDoGrupo, DespesaDoGrupo, consolidarGrupo } from '../calculo/consolidar-grupo';
import { gerarPlanilhaMemoriaGrupo } from '../excel/gerar-planilha-grupo';

const NOMES_MESES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

//Primeiro dia do mês da competência informada, em UTC (a coluna no banco é DATE, sem horário)
function primeiroDiaDoMes(data: Date): Date {
    return new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), 1));
}

export interface ImovelDoGrupo {
    id: number;
    status: string;
    endereco: any;
    propriedadeimovel: { idLocador: bigint; percentualParticipacao: unknown }[];
}

//Um contrato ATIVO do grupo e as lojas do grupo que ele cobre (um contrato compartilhado cobre várias)
interface ContratoDoGrupo {
    contrato: any;
    imoveis: ImovelDoGrupo[];
}

//Uma linha do documento: o que o locatário paga num contrato, com as despesas de cada loja
export interface BlocoDetalhado {
    idContrato: string;
    nomeContrato: string | null;
    compartilhado: boolean;
    imoveis: { idImovel: number; endereco: string }[];
    aluguel: { descricao: string | null; valor: number };
    despesas: { idDespesa: string; idImovel: number | null; endereco: string | null; tipo: string; descricao: string; valor: number }[];
    ajustes: { tipo: 'ACRESCIMO' | 'DESCONTO'; descricao: string; valor: number; idImovel: number | null; endereco: string | null }[];
    subtotal: number;
}

export interface DetalhamentoDoGrupo {
    blocos: BlocoDetalhado[];
    ajustesDoGrupo: { tipo: 'ACRESCIMO' | 'DESCONTO'; descricao: string; valor: number }[];
    reajustes: { idContrato: string; nomeContrato: string | null; indice: string; percentual: number; valorAnterior: number }[];
}

/**
 * Memória de cálculo de um GRUPO de imóveis: um documento por mês com o aluguel e as despesas de cada loja/contrato
 * e um depósito único do locatário. Regras (combinadas com o usuário):
 *  - cada contrato ATIVO que cobre uma loja do grupo vira um bloco (um contrato compartilhado é um bloco só, com o
 *    aluguel único); loja sem contrato ativo no mês fica de fora do documento (o aviso aparece só na preparação);
 *  - o aluguel de cada contrato segue a mesma regra da memória por imóvel (despesa de ALUGUEL do mês, ver
 *    escolherAluguelDoMes);
 *  - o IRRF de cada locador é calculado sobre a SOMA do que ele recebe em todas as lojas;
 *  - tudo é fotografado: o documento gerado não muda se o grupo mudar depois.
 */
@Injectable()
export class MemoriaGrupoService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly contratosService: ContratosService,
        private readonly despesasService: DespesasService,
        private readonly irrfService: IrrfService,
    ) {}

    private formatar(memoria: any) {
        return {
            id: memoria.id,
            idGrupo: memoria.idGrupo,
            nomeGrupo: memoria.nomeGrupo,
            competencia: memoria.competencia.toISOString().slice(0, 10),
            totalAPagar: Number(memoria.totalAPagar),
            //Locatário Pessoa Jurídica: ela retém o IRRF e deposita só o total já abatido ("totalAPagar"); o valor
            //cheio, antes do IRRF, é "totalAntesDoIrrf" (para o documento mostrar o abatimento)
            locatarioPessoaJuridica: Boolean(memoria.locatarioPessoaJuridica),
            valorIrrfRetido: Number(memoria.valorIrrfRetido ?? 0),
            totalAntesDoIrrf: Math.round((Number(memoria.totalAPagar) + Number(memoria.valorIrrfRetido ?? 0)) * 100) / 100,
            detalhamento: memoria.detalhamento as DetalhamentoDoGrupo,
            contaBancaria: memoria.contaDescricao || memoria.contaBanco
                ? {
                      descricao: memoria.contaDescricao,
                      banco: memoria.contaBanco,
                      agencia: memoria.contaAgencia,
                      numero: memoria.contaNumero,
                      tipoChavePix: memoria.contaTipoChavePix,
                      chavePix: memoria.contaChavePix,
                      titular: memoria.contaTitular,
                      documentoTitular: memoria.contaDocumentoTitular,
                  }
                : null,
            geradoPorUsuarioId: memoria.geradoPorUsuarioId,
            criadoEm: memoria.criadoEm,
            tabelaIrAusente: (memoria.itens ?? []).some((item: any) => item.valorIrrf === null),
            itens: (memoria.itens ?? []).map((item: any) => ({
                idLocador: item.idLocador.toString(),
                nomeLocador: item.nomeLocador,
                documentoLocador: item.documentoLocador,
                valorAluguel: Number(item.valorAluguel),
                valorReembolsos: Number(item.valorReembolsos),
                valorDescontos: Number(item.valorDescontos),
                baseCalculoIrrf: Number(item.baseCalculoIrrf),
                valorIrrf: item.valorIrrf === null ? null : Number(item.valorIrrf),
                valorAPagar: Number(item.valorAPagar),
                detalhesExtras: item.detalhesExtras ?? [],
            })),
        };
    }

    async buscarPorId(id: number) {
        const memoria = await this.prisma.memoriagrupo.findUnique({ where: { id }, include: { itens: true } });

        if (!memoria) {
            throw new NotFoundException(`Memória de cálculo de grupo com ID ${id} não encontrada.`);
        }

        return this.formatar(memoria);
    }

    async listarPorGrupo(idGrupo: number) {
        const memorias = await this.prisma.memoriagrupo.findMany({
            where: { idGrupo },
            orderBy: { competencia: 'desc' },
            include: { itens: true },
        });

        return memorias.map((memoria) => this.formatar(memoria));
    }

    async carregarGrupo(idGrupo: number) {
        const grupo = await this.prisma.grupoimovel.findUnique({
            where: { id: idGrupo },
            include: {
                imovel: {
                    where: { status: { not: 'INATIVO' } },
                    orderBy: { id: 'asc' },
                    include: { endereco: true, propriedadeimovel: true },
                },
            },
        });

        if (!grupo) {
            throw new NotFoundException(`Grupo com ID ${idGrupo} não encontrado.`);
        }

        return grupo as { id: number; nome: string; imovel: ImovelDoGrupo[] };
    }

    //Separa as lojas do grupo que têm contrato ATIVO (agrupadas por contrato, cada um uma vez só) das que não têm
    async separarContratosAtivos(imoveis: ImovelDoGrupo[]) {
        const contratos = new Map<string, ContratoDoGrupo>();
        const imoveisSemContrato: ImovelDoGrupo[] = [];

        for (const imovel of imoveis) {
            const contrato = await this.contratosService.buscarContratoAtivoDoImovel(imovel.id);

            if (!contrato) {
                imoveisSemContrato.push(imovel);
                continue;
            }

            const chave = contrato.id.toString();
            const existente = contratos.get(chave);
            if (existente) {
                existente.imoveis.push(imovel);
            } else {
                contratos.set(chave, { contrato, imoveis: [imovel] });
            }
        }

        return { contratos: [...contratos.values()], imoveisSemContrato };
    }

    //Os donos usados para dividir o aluguel de um contrato. Num contrato compartilhado as lojas precisam ter os
    //MESMOS donos (e percentuais): com donos diferentes, não há como dividir um aluguel único sem inventar uma regra.
    proprietariosDoBloco(imoveis: ImovelDoGrupo[]): ProprietarioRateio[] {
        const listas = imoveis.map((imovel) => {
            if (imovel.propriedadeimovel.length === 0) {
                throw new BadRequestException(
                    `O imóvel ${formatarEnderecoDoImovel(imovel.endereco)} não tem proprietário cadastrado. Vincule ao menos um locador antes de gerar a memória.`,
                );
            }

            return imovel.propriedadeimovel
                .map((p) => ({ idLocador: p.idLocador.toString(), percentualParticipacao: Number(p.percentualParticipacao) }))
                .sort((a, b) => a.idLocador.localeCompare(b.idLocador));
        });

        const assinaturaDaPrimeira = JSON.stringify(listas[0]);
        if (listas.some((lista) => JSON.stringify(lista) !== assinaturaDaPrimeira)) {
            throw new BadRequestException(
                'As lojas deste contrato compartilhado têm proprietários diferentes. Para dividir um aluguel único, os donos e os percentuais precisam ser os mesmos.',
            );
        }

        return listas[0];
    }

    private idsCobertosPeloContrato(contrato: any): number[] {
        return [contrato.idImovel, ...(contrato.contratoimoveladicional ?? []).map((vinculo: any) => vinculo.idImovel)];
    }

    //Tudo que o modal de "Gerar memória do grupo" precisa numa única chamada
    async montarPreparacao(idGrupo: number, competencia: Date) {
        const grupo = await this.carregarGrupo(idGrupo);
        const { contratos, imoveisSemContrato } = await this.separarContratosAtivos(grupo.imovel);
        const competenciaNormalizada = primeiroDiaDoMes(competencia);
        const mesDaMemoria = competenciaNormalizada.toISOString().slice(0, 7);

        const despesasEmAberto = new Map<string, any>();
        const enderecoPorImovel = new Map(grupo.imovel.map((imovel) => [imovel.id, formatarEnderecoDoImovel(imovel.endereco)]));

        for (const { contrato, imoveis } of contratos) {
            for (const imovel of imoveis) {
                for (const despesa of await this.despesasService.listarPorImovel(imovel.id, true)) {
                    //Um contrato de vários imóveis devolve as mesmas despesas do contrato a cada imóvel: conta uma vez
                    if (String(despesa.idContratoLocacao) !== contrato.id.toString()) continue;

                    const idImovelDaDespesa = despesa.idImovel ?? null;
                    despesasEmAberto.set(String(despesa.id), {
                        ...despesa,
                        idImovel: idImovelDaDespesa,
                        enderecoImovel: idImovelDaDespesa !== null ? enderecoPorImovel.get(idImovelDaDespesa) ?? null : null,
                    });
                }
            }
        }

        const memoriaExistente = await this.prisma.memoriagrupo.findUnique({
            where: { idGrupo_competencia: { idGrupo, competencia: competenciaNormalizada } },
            include: { itens: true },
        });

        const locadores = new Set<string>();
        for (const { imoveis } of contratos) {
            for (const imovel of imoveis) imovel.propriedadeimovel.forEach((p) => locadores.add(p.idLocador.toString()));
        }

        return {
            grupo: { id: grupo.id, nome: grupo.nome },
            //Só para o modal avisar o usuário; nunca aparecem no documento gerado
            imoveisSemContrato: imoveisSemContrato.map((imovel) => ({ id: imovel.id, endereco: formatarEnderecoDoImovel(imovel.endereco) })),
            contratos: await Promise.all(
                contratos.map(async ({ contrato, imoveis }) => {
                    const despesasDoContrato = await this.despesasService.listarDespesas(Number(contrato.id));
                    const aluguelDaDespesa = escolherAluguelDoMes(despesasDoContrato as any[], mesDaMemoria, Number(contrato.valorAluguel), false);

                    return {
                        id: contrato.id.toString(),
                        nome: contrato.nome,
                        valorAluguel: Number(contrato.valorAluguel),
                        dataReajuste: contrato.dataReajuste,
                        idLocatario: contrato.idLocatario.toString(),
                        compartilhado: this.idsCobertosPeloContrato(contrato).length > 1,
                        imoveis: imoveis.map((imovel) => ({ id: imovel.id, endereco: formatarEnderecoDoImovel(imovel.endereco) })),
                        //O valor e o nome que a memória vai usar para o aluguel deste mês (a despesa, se existir)
                        aluguelDoMes: { valor: aluguelDaDespesa.valorAluguelBase, descricao: aluguelDaDespesa.descricaoAluguel },
                    };
                }),
            ),
            proprietarios: [...locadores].map((idLocador) => ({ idLocador })),
            despesasEmAberto: [...despesasEmAberto.values()],
            memoriaExistente: memoriaExistente ? this.formatar(memoriaExistente) : null,
        };
    }

    async gerar(dados: CriarMemoriaGrupoDto, usuarioId: number) {
        const grupo = await this.carregarGrupo(dados.idGrupo);
        const competencia = primeiroDiaDoMes(dados.competencia);
        const mesDaMemoria = competencia.toISOString().slice(0, 7);

        const { contratos } = await this.separarContratosAtivos(grupo.imovel);

        if (contratos.length === 0) {
            throw new BadRequestException('Nenhum imóvel deste grupo tem contrato de locação ATIVO. Não é possível gerar a memória de cálculo.');
        }

        const existente = await this.prisma.memoriagrupo.findUnique({
            where: { idGrupo_competencia: { idGrupo: dados.idGrupo, competencia } },
            include: { itens: true },
        });

        if (existente && !dados.regerar) {
            return this.formatar(existente);
        }

        const infoPorLocador = new Map(dados.proprietarios.map((p) => [String(p.idLocador), p]));
        const contratoPorId = new Map(contratos.map((c) => [c.contrato.id.toString(), c]));
        const enderecoPorImovel = new Map(grupo.imovel.map((imovel) => [imovel.id, formatarEnderecoDoImovel(imovel.endereco)]));

        const blocos: BlocoDoGrupo[] = [];
        const detalhados = new Map<string, BlocoDetalhado>();

        for (const { contrato, imoveis } of contratos) {
            const proprietarios = this.proprietariosDoBloco(imoveis);

            for (const proprietario of proprietarios) {
                if (!infoPorLocador.has(proprietario.idLocador)) {
                    throw new BadRequestException(`Faltam os dados (nome) do proprietário ${proprietario.idLocador} para gerar a memória.`);
                }
            }

            const idContrato = contrato.id.toString();
            const reajusteDesteContrato = (dados.reajustes ?? []).some((r) => String(r.idContrato) === idContrato);
            const despesasDoContrato = await this.despesasService.listarDespesas(Number(contrato.id));
            const aluguel = escolherAluguelDoMes(despesasDoContrato as any[], mesDaMemoria, Number(contrato.valorAluguel), reajusteDesteContrato);

            blocos.push({ idContrato, proprietarios, aluguelBase: aluguel.valorAluguelBase, despesas: [], ajustes: [] });
            detalhados.set(idContrato, {
                idContrato,
                nomeContrato: contrato.nome,
                compartilhado: this.idsCobertosPeloContrato(contrato).length > 1,
                imoveis: imoveis.map((imovel) => ({ idImovel: imovel.id, endereco: enderecoPorImovel.get(imovel.id)! })),
                aluguel: { descricao: aluguel.descricaoAluguel, valor: aluguel.valorAluguelBase },
                despesas: [],
                ajustes: [],
                subtotal: 0,
            });
        }

        const blocoDoContrato = (idContrato: string) => blocos.find((bloco) => bloco.idContrato === idContrato)!;

        //Despesas extras: cada uma entra no bloco do contrato a que pertence
        for (const extra of dados.despesasExtras ?? []) {
            let despesa: any;

            if (extra.origem === 'EXISTENTE') {
                despesa = await this.despesasService.buscarPorId(extra.idDespesa!);
                const idContrato = String(despesa.idContratoLocacao);

                if (!contratoPorId.has(idContrato)) {
                    throw new BadRequestException(`A despesa ${extra.idDespesa} não pertence a nenhum contrato ativo deste grupo.`);
                }

                //O aluguel do mês já é a base do bloco (mesma regra da memória por imóvel)
                if (despesa.tipo === 'ALUGUEL' && mesDeCompetencia(despesa) === mesDaMemoria) continue;
            } else {
                if (extra.tipo === 'ALUGUEL') {
                    throw new BadRequestException('O aluguel do mês já é incluído automaticamente na memória; não é uma despesa extra.');
                }

                if (extra.idImovel === undefined) {
                    throw new BadRequestException('Informe a loja (idImovel) de cada despesa nova do grupo.');
                }

                const dono = contratos.find(({ imoveis }) => imoveis.some((imovel) => imovel.id === extra.idImovel));
                if (!dono) {
                    throw new BadRequestException(`O imóvel ${extra.idImovel} não tem contrato ativo neste grupo para receber a despesa.`);
                }

                despesa = await this.despesasService.criarAvulsa({
                    idContratoLocacao: Number(dono.contrato.id),
                    idImovel: extra.idImovel,
                    tipo: extra.tipo!,
                    descricao: extra.descricao!,
                    valor: extra.valor!,
                    dataVencimento: extra.dataVencimento!,
                });
            }

            const idContrato = String(despesa.idContratoLocacao);
            const idImovel: number | null = despesa.idImovel ?? null;
            const descricao = descricaoDeDespesaComTipo(despesa.descricao, despesa.tipo);
            const despesaDoGrupo: DespesaDoGrupo = { idDespesa: despesa.id, tipo: despesa.tipo, descricao, valor: despesa.valor, idImovel };

            //Despesa do tipo DESCONTO é um abatimento daquela loja (reduz o depósito e a base do IRRF)
            if (despesa.tipo === 'DESCONTO') {
                const abatimento: AjusteManualParaRateio = { tipo: 'DESCONTO', descricao, valor: despesa.valor };
                blocoDoContrato(idContrato).ajustes.push(abatimento);
                detalhados.get(idContrato)!.ajustes.push({
                    ...abatimento,
                    idImovel,
                    endereco: idImovel !== null ? enderecoPorImovel.get(idImovel) ?? null : null,
                });
                continue;
            }

            blocoDoContrato(idContrato).despesas.push(despesaDoGrupo);
            detalhados.get(idContrato)!.despesas.push({
                idDespesa: String(despesa.id),
                idImovel,
                endereco: idImovel !== null ? enderecoPorImovel.get(idImovel) ?? null : null,
                tipo: despesa.tipo,
                descricao,
                valor: despesa.valor,
            });
        }

        //Abatimentos/acréscimos: de uma loja (entra no contrato que a cobre) ou do grupo todo
        const ajustesDoGrupo: AjusteManualParaRateio[] = [];
        const ajustesDoGrupoDetalhados: DetalhamentoDoGrupo['ajustesDoGrupo'] = [];

        for (const ajuste of dados.ajustesManuais ?? []) {
            const base: AjusteManualParaRateio = { tipo: ajuste.tipo, descricao: ajuste.descricao, valor: ajuste.valor };

            if (ajuste.idImovel === undefined) {
                ajustesDoGrupo.push(base);
                ajustesDoGrupoDetalhados.push(base);
                continue;
            }

            const dono = contratos.find(({ imoveis }) => imoveis.some((imovel) => imovel.id === ajuste.idImovel));
            if (!dono) {
                throw new BadRequestException(`O imóvel ${ajuste.idImovel} não tem contrato ativo neste grupo para receber o abatimento/acréscimo.`);
            }

            const idContrato = dono.contrato.id.toString();
            blocoDoContrato(idContrato).ajustes.push(base);
            detalhados.get(idContrato)!.ajustes.push({ ...base, idImovel: ajuste.idImovel, endereco: enderecoPorImovel.get(ajuste.idImovel) ?? null });
        }

        const { itens: itensRateio, totalAPagar: totalCheio } = consolidarGrupo(blocos, ajustesDoGrupo);

        for (const bloco of blocos) {
            const detalhe = detalhados.get(bloco.idContrato)!;
            const somaAjustes = bloco.ajustes.reduce((soma, a) => soma + (a.tipo === 'DESCONTO' ? -a.valor : a.valor), 0);
            const somaDespesas = bloco.despesas.reduce((soma, d) => soma + d.valor, 0);
            detalhe.subtotal = Math.round((bloco.aluguelBase + somaDespesas + somaAjustes) * 100) / 100;
        }

        //IRRF por locador sobre a SOMA do mês em todas as lojas. Como na memória por imóvel, com locatário Pessoa
        //Física ele só é informado (o locatário deposita o total cheio; a retenção ocorre no repasse) e a falta de
        //tabela de IR não bloqueia; com locatário Pessoa Jurídica ele é abatido do depósito (mais abaixo).
        const itensComIrrf = await Promise.all(
            itensRateio.map(async (item) => {
                const info = infoPorLocador.get(item.idLocador)!;

                let valorIrrf: number | null;
                try {
                    const resultado = await this.irrfService.calcular({
                        tipoPessoa: info.tipoPessoa ?? TipoPessoaIrrf.FISICA,
                        baseCalculo: item.baseCalculoIrrf,
                        dataCompetencia: competencia,
                        numeroDependentes: info.numeroDependentes ?? 0,
                    });
                    valorIrrf = resultado.valorIrrf;
                } catch (erro) {
                    if (!(erro instanceof NotFoundException)) throw erro;
                    valorIrrf = null;
                }

                return {
                    idLocador: BigInt(item.idLocador),
                    nomeLocador: info.nome,
                    documentoLocador: info.documento ?? null,
                    valorAluguel: item.valorAluguel,
                    valorReembolsos: item.valorReembolsos,
                    valorDescontos: item.valorDescontos,
                    baseCalculoIrrf: item.baseCalculoIrrf,
                    valorIrrf,
                    valorAPagar: Math.round((item.valorAluguel + item.valorReembolsos - item.valorDescontos) * 100) / 100,
                    detalhesExtras: item.detalhesExtras as any,
                };
            }),
        );

        let itensFinais = itensComIrrf;
        let totalAPagar = totalCheio;
        let valorIrrfRetido = 0;

        if (dados.locatarioPessoaJuridica) {
            try {
                const retencao = aplicarRetencaoDoLocatarioPj(totalCheio, itensComIrrf);
                itensFinais = retencao.itens;
                totalAPagar = retencao.totalAPagar;
                valorIrrfRetido = retencao.valorIrrfRetido;
            } catch (erro: any) {
                throw new BadRequestException(erro.message);
            }
        }

        const detalhamento: DetalhamentoDoGrupo = {
            blocos: [...detalhados.values()],
            ajustesDoGrupo: ajustesDoGrupoDetalhados,
            reajustes: (dados.reajustes ?? [])
                .filter((reajuste) => contratoPorId.has(String(reajuste.idContrato)))
                .map((reajuste) => ({
                    idContrato: String(reajuste.idContrato),
                    nomeContrato: contratoPorId.get(String(reajuste.idContrato))!.contrato.nome,
                    indice: reajuste.indice,
                    percentual: reajuste.percentual,
                    valorAnterior: reajuste.valorAnterior,
                })),
        };

        const dadosMemoria = {
            idGrupo: grupo.id,
            nomeGrupo: grupo.nome,
            competencia,
            totalAPagar,
            locatarioPessoaJuridica: Boolean(dados.locatarioPessoaJuridica),
            valorIrrfRetido,
            detalhamento: detalhamento as any,
            contaDescricao: dados.contaBancaria?.descricao,
            contaBanco: dados.contaBancaria?.banco,
            contaAgencia: dados.contaBancaria?.agencia,
            contaNumero: dados.contaBancaria?.numero,
            contaTipoChavePix: dados.contaBancaria?.tipoChavePix,
            contaChavePix: dados.contaBancaria?.chavePix,
            contaTitular: dados.contaBancaria?.titular,
            contaDocumentoTitular: dados.contaBancaria?.documentoTitular,
            geradoPorUsuarioId: usuarioId,
        };

        const criada = await this.prisma.$transaction(async (tx) => {
            if (existente) {
                //regerar = true: substitui a versão anterior (o cascade remove os itens antigos)
                await tx.memoriagrupo.delete({ where: { id: existente.id } });
            }

            return tx.memoriagrupo.create({
                data: { ...dadosMemoria, itens: { create: itensFinais } },
                include: { itens: true },
            });
        });

        return this.formatar(criada);
    }

    async gerarExcel(id: number): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const memoria = await this.buscarPorId(id);
        const buffer = await gerarPlanilhaMemoriaGrupo(memoria);
        const [ano, mes] = memoria.competencia.split('-');
        const nomeArquivo = `Memória Cálculo ${memoria.nomeGrupo} ${NOMES_MESES[Number(mes) - 1]} ${ano}.xlsx`;

        return { buffer, nomeArquivo };
    }
}
