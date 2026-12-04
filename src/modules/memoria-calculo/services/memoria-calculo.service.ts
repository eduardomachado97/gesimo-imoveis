import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { ImoveisService } from '../../imoveis/services/imoveis.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { IrrfService } from '../../irrf/services/irrf.service';
import { TipoPessoaIrrf } from '../../irrf/dto/criar-tabela-irrf.dto';
import { CriarMemoriaCalculoDto } from '../dto/criar-memoria-calculo.dto';
import { montarRateio, calcularTotalDoDeposito, DespesaExtraParaRateio, AjusteManualParaRateio } from '../calculo/montar-rateio';
import { aplicarRetencaoDoLocatarioPj } from '../calculo/retencao-irrf-pj';
import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';
import { gerarPlanilhaMemoriaCalculo } from '../excel/gerar-planilha';
import { escolherAluguelDoMes, AluguelDoMes } from '../calculo/escolher-aluguel-do-mes';
import { formatarEnderecoDoImovel } from '../../../common/utils/formatar-endereco';
import { descricaoDeDespesaComTipo } from '../../../common/utils/descricao-de-despesa';

//Primeiro dia do mês da competência informada, em UTC (a coluna no banco é DATE, sem horário)
function primeiroDiaDoMes(data: Date): Date {
    return new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), 1));
}

const NOMES_MESES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

@Injectable()
export class MemoriaCalculoService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly imoveisService: ImoveisService,
        private readonly contratosService: ContratosService,
        private readonly despesasService: DespesasService,
        private readonly irrfService: IrrfService,
    ) {}

    //Devolve o mesmo formato de gerar()/buscarPorId(), a partir de um registro já carregado com itens
    private formatar(memoria: any) {
        return {
            id: memoria.id,
            idContrato: memoria.idContrato.toString(),
            idImovel: memoria.idImovel,
            competencia: memoria.competencia.toISOString().slice(0, 10),
            valorAluguelBase: Number(memoria.valorAluguelBase),
            descricaoAluguel: memoria.descricaoAluguel ?? null,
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
            reajuste: memoria.reajusteIndice
                ? {
                      indice: memoria.reajusteIndice,
                      percentual: Number(memoria.reajustePercentual),
                      valorAnterior: Number(memoria.reajusteValorAnterior),
                  }
                : null,
            totalAPagar: Number(memoria.totalAPagar),
            //Locatário Pessoa Jurídica: ela retém o IRRF e deposita só o total já abatido ("totalAPagar"); o valor
            //cheio, antes do IRRF, é "totalAntesDoIrrf" (para o documento mostrar o abatimento)
            locatarioPessoaJuridica: Boolean(memoria.locatarioPessoaJuridica),
            valorIrrfRetido: Number(memoria.valorIrrfRetido ?? 0),
            totalAntesDoIrrf: Math.round((Number(memoria.totalAPagar) + Number(memoria.valorIrrfRetido ?? 0)) * 100) / 100,
            geradoPorUsuarioId: memoria.geradoPorUsuarioId,
            criadoEm: memoria.criadoEm,
            //Reflete sempre o estado real dos itens (não um flag congelado na criação) — vale tanto para
            //a memória recém-gerada quanto para uma já existente, lida depois via buscarPorId/listarPorImovel.
            tabelaIrAusente: (memoria.itens ?? []).some((item: any) => item.valorIrrf === null),
            itens: (memoria.itens ?? []).map((item: any) => ({
                idLocador: item.idLocador.toString(),
                nomeLocador: item.nomeLocador,
                documentoLocador: item.documentoLocador,
                percentualParticipacao: Number(item.percentualParticipacao),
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
        const memoria = await this.prisma.memoriacalculo.findUnique({
            where: { id },
            include: { itens: true },
        });

        if (!memoria) {
            throw new NotFoundException(`Memória de cálculo com ID ${id} não encontrada.`);
        }

        return this.formatar(memoria);
    }

    async listarPorImovel(idImovel: number) {
        const memorias = await this.prisma.memoriacalculo.findMany({
            where: { idImovel },
            orderBy: { competencia: 'desc' },
            include: { itens: true },
        });

        return memorias.map((m) => this.formatar(m));
    }

    //Consulta geral (todos os imóveis) para a tela "Memórias de Cálculo": lista o que já foi gerado,
    //com o endereço do imóvel resolvido (a memória só guarda o idImovel) e sem os itens por locador —
    //desnecessários numa listagem e mais pesados de trazer para cada linha. "competencia" filtra pelo
    //mês (qualquer dia do mês serve, só mês/ano são usados); sem filtro, traz todas as competências.
    async listarTodas(filtros: { idImovel?: number; competencia?: Date } = {}) {
        const memorias = await this.prisma.memoriacalculo.findMany({
            where: {
                ...(filtros.idImovel !== undefined && { idImovel: filtros.idImovel }),
                ...(filtros.competencia !== undefined && { competencia: primeiroDiaDoMes(filtros.competencia) }),
            },
            orderBy: [{ competencia: 'desc' }, { criadoEm: 'desc' }],
            include: { imovel: { include: { endereco: true } } },
        });

        return memorias.map((m: any) => ({
            ...this.formatar(m),
            imovelEndereco: m.imovel?.endereco
                ? `${formatarEnderecoDoImovel(m.imovel.endereco)} — ${m.imovel.endereco.bairro}`
                : `Imóvel ${m.idImovel}`,
        }));
    }

    //Tudo que o modal de "Gerar Memória de Cálculo" precisa para se popular numa única chamada: o
    //contrato ativo, os proprietários (com percentual, sem nome — o front resolve o nome), as despesas
    //em aberto deste imóvel e se já existe uma memória gerada para o mês pedido.
    async montarPreparacao(idImovel: number, competencia: Date) {
        const imovel = await this.imoveisService.buscarPorId(idImovel);
        const contratos = await this.contratosService.listarTodos({ idImovel });
        const contratoAtivo = contratos.find((c: any) => c.status === 'ATIVO') ?? null;
        const despesasEmAberto = await this.despesasService.listarPorImovel(idImovel, true);
        const competenciaNormalizada = primeiroDiaDoMes(competencia);

        let memoriaExistente: any = null;
        if (contratoAtivo) {
            const existente = await this.prisma.memoriacalculo.findUnique({
                where: {
                    idContrato_competencia: { idContrato: BigInt(contratoAtivo.id), competencia: competenciaNormalizada },
                },
                include: { itens: true },
            });
            if (existente) memoriaExistente = this.formatar(existente);
        }

        return {
            imovel: { id: imovel.id, endereco: imovel.endereco, status: imovel.status },
            proprietarios: (imovel.propriedadeimovel ?? []).map((p: any) => ({
                idLocador: p.idLocador,
                percentualParticipacao: Number(p.percentualParticipacao),
            })),
            contratoAtivo: contratoAtivo
                ? {
                      id: contratoAtivo.id,
                      valorAluguel: Number(contratoAtivo.valorAluguel),
                      dataReajuste: contratoAtivo.dataReajuste,
                      idLocatario: contratoAtivo.idLocatario,
                      //O front avisa e manda para a memória do grupo em vez de abrir o formulário
                      compartilhado: (contratoAtivo.imoveisAdicionais ?? []).length > 0,
                  }
                : null,
            despesasEmAberto,
            memoriaExistente,
        };
    }

    //A regra de qual aluguel vale (despesa do mês x contrato x reajuste) mora em escolherAluguelDoMes, que o
    //grupo também usa
    private async resolverAluguelDoMes(
        idContrato: number,
        mesDaMemoria: string,
        valorDoContrato: number,
        reajusteAplicadoNestaGeracao: boolean,
    ): Promise<AluguelDoMes> {
        const despesasDoContrato = await this.despesasService.listarDespesas(idContrato);

        return escolherAluguelDoMes(despesasDoContrato as any[], mesDaMemoria, valorDoContrato, reajusteAplicadoNestaGeracao);
    }

    async gerar(dados: CriarMemoriaCalculoDto, usuarioId: number) {
        const imovel = await this.imoveisService.buscarPorId(dados.idImovel);
        const contratos = await this.contratosService.listarTodos({ idImovel: dados.idImovel });
        const contratoAtivo = contratos.find((c: any) => c.status === 'ATIVO');

        if (!contratoAtivo) {
            throw new BadRequestException('Este imóvel não tem um contrato de locação ATIVO. Não é possível gerar a memória de cálculo.');
        }

        //Contrato que cobre mais de um imóvel tem um aluguel só: gerar a memória por imóvel cobraria esse
        //aluguel uma vez em cada loja. O documento certo é o do grupo, que cobra o contrato uma única vez.
        if ((contratoAtivo.imoveisAdicionais ?? []).length > 0) {
            throw new BadRequestException(
                'Este imóvel está num contrato compartilhado por mais de um imóvel. Gere a memória de cálculo do grupo, que cobra o aluguel uma única vez.',
            );
        }

        const idContrato = Number(contratoAtivo.id);
        const competencia = primeiroDiaDoMes(dados.competencia);

        const existente = await this.prisma.memoriacalculo.findUnique({
            where: { idContrato_competencia: { idContrato: BigInt(idContrato), competencia } },
            include: { itens: true },
        });

        if (existente && !dados.regerar) {
            return this.formatar(existente);
        }

        //Confere que todo proprietário atual do imóvel foi informado (o percentual, fonte de verdade,
        //é sempre o de propriedadeimovel; o front só precisa mandar nome/documento/dependentes)
        const proprietarios: any[] = imovel.propriedadeimovel ?? [];
        if (proprietarios.length === 0) {
            throw new BadRequestException('Este imóvel não tem nenhum proprietário cadastrado. Vincule ao menos um locador antes de gerar a memória.');
        }

        const infoPorLocador = new Map(dados.proprietarios.map((p) => [String(p.idLocador), p]));
        for (const proprietario of proprietarios) {
            if (!infoPorLocador.has(proprietario.idLocador)) {
                throw new BadRequestException(`Faltam os dados (nome) do proprietário ${proprietario.idLocador} para gerar a memória.`);
            }
        }

        //Resolve as despesas extras: busca as existentes (e confere que pertencem a este imóvel) ou lança as novas
        const idsContratosDoImovel = new Set(contratos.map((c: any) => c.id));
        const despesasParaRateio: DespesaExtraParaRateio[] = [];
        //Despesa do tipo DESCONTO é um abatimento (reduz o depósito e a base do IRRF), não uma cobrança a mais
        const descontosLancadosComoDespesa: AjusteManualParaRateio[] = [];

        const mesDaMemoria = competencia.toISOString().slice(0, 7);

        for (const extra of dados.despesasExtras ?? []) {
            let despesa: any;

            if (extra.origem === 'EXISTENTE') {
                despesa = await this.despesasService.buscarPorId(extra.idDespesa!);
                if (!idsContratosDoImovel.has(despesa.idContratoLocacao)) {
                    throw new BadRequestException(`A despesa ${extra.idDespesa} não pertence a este imóvel.`);
                }

                //O aluguel do mês da memória já é a base do cálculo (resolvida mais abaixo a partir desta
                //mesma despesa): somá-la também como extra cobraria o aluguel duas vezes. Já um aluguel de
                //OUTRO mês (ex.: mês anterior em atraso) é uma cobrança legítima e segue como extra.
                if (despesa.tipo === 'ALUGUEL' && mesDeCompetencia(despesa) === mesDaMemoria) {
                    continue;
                }
            } else {
                if (extra.tipo === 'ALUGUEL') {
                    throw new BadRequestException('O aluguel do mês já é incluído automaticamente na memória; não é uma despesa extra.');
                }

                despesa = await this.despesasService.criarAvulsa({
                    idContratoLocacao: idContrato,
                    tipo: extra.tipo!,
                    descricao: extra.descricao!,
                    valor: extra.valor!,
                    dataVencimento: extra.dataVencimento!,
                });
            }

            if (despesa.tipo === 'DESCONTO') {
                descontosLancadosComoDespesa.push({
                    tipo: 'DESCONTO',
                    descricao: descricaoDeDespesaComTipo(despesa.descricao, despesa.tipo),
                    valor: despesa.valor,
                });
                continue;
            }

            despesasParaRateio.push({
                idDespesa: despesa.id,
                tipo: despesa.tipo,
                descricao: descricaoDeDespesaComTipo(despesa.descricao, despesa.tipo),
                valor: despesa.valor,
            });
        }

        const ajustesParaRateio: AjusteManualParaRateio[] = [
            ...descontosLancadosComoDespesa,
            ...(dados.ajustesManuais ?? []).map((a) => ({
                tipo: a.tipo,
                descricao: a.descricao,
                valor: a.valor,
            })),
        ];

        const { valorAluguelBase, descricaoAluguel } = await this.resolverAluguelDoMes(
            idContrato,
            mesDaMemoria,
            Number(contratoAtivo.valorAluguel),
            Boolean(dados.reajuste),
        );
        let itensRateio;
        try {
            itensRateio = montarRateio(
                proprietarios.map((p) => ({ idLocador: p.idLocador, percentualParticipacao: Number(p.percentualParticipacao) })),
                valorAluguelBase,
                despesasParaRateio,
                ajustesParaRateio,
            );
        } catch (erro: any) {
            throw new BadRequestException(erro.message);
        }

        //IRRF por proprietário (a competência decide qual versão da tabela vale — nunca a data de hoje).
        //IMPORTANTE: esta Memória de Cálculo é o aviso de cobrança que vai para o LOCATÁRIO. Com locatário
        //Pessoa FÍSICA, o valor que ele deposita NÃO é reduzido pelo IRRF dos locadores: essa retenção só ocorre
        //depois, no REPASSE da imobiliária ao locador. Então "valorIrrf" é só informativo/auditoria e
        //"valorAPagar" não o subtrai. Com locatário Pessoa JURÍDICA (dados.locatarioPessoaJuridica) é diferente:
        //ela é a fonte pagadora, recolhe o IRRF e deposita só o total já abatido (ver aplicarRetencaoDoLocatarioPj,
        //logo abaixo).
        const itensComIrrf = await Promise.all(
            itensRateio.map(async (item) => {
                const info = infoPorLocador.get(item.idLocador)!;

                //Sem tabela de IR vigente (comum: ainda não existe nenhuma tabela PJ cadastrada) não
                //bloqueia a geração — o aluguel em questão pode até ser isento, então falta de tabela
                //não é motivo para impedir o documento. valorIrrf fica null (≠ 0, que seria "calculado,
                //isento") e o front mostra um aviso amarelo (ver "tabelaIrAusente" em formatar() acima).
                //Qualquer outro erro continua propagando normalmente.
                let valorIrrf: number | null;
                try {
                    const resultadoIrrf = await this.irrfService.calcular({
                        tipoPessoa: info.tipoPessoa ?? TipoPessoaIrrf.FISICA,
                        baseCalculo: item.baseCalculoIrrf,
                        dataCompetencia: competencia,
                        numeroDependentes: info.numeroDependentes ?? 0,
                    });
                    valorIrrf = resultadoIrrf.valorIrrf;
                } catch (erro) {
                    if (!(erro instanceof NotFoundException)) throw erro;
                    valorIrrf = null;
                }

                const valorAPagar = Math.round((item.valorAluguel + item.valorReembolsos - item.valorDescontos) * 100) / 100;

                return {
                    idLocador: BigInt(item.idLocador),
                    nomeLocador: info.nome,
                    documentoLocador: info.documento ?? null,
                    percentualParticipacao: item.percentualParticipacao,
                    valorAluguel: item.valorAluguel,
                    valorReembolsos: item.valorReembolsos,
                    valorDescontos: item.valorDescontos,
                    baseCalculoIrrf: item.baseCalculoIrrf,
                    valorIrrf,
                    valorAPagar,
                    detalhesExtras: item.detalhesExtras,
                };
            }),
        );

        //Total do depósito único do locatário, sem IRRF (ver o comentário acima) e calculado dos valores
        //cheios — NÃO somando as partes rateadas: o rateio entre os locadores é só demonstrativo e
        //arredondamentos de centavos por proprietário jamais podem alterar o valor depositado.
        const totalCheio = calcularTotalDoDeposito(valorAluguelBase, despesasParaRateio, ajustesParaRateio);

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

        const dadosMemoria = {
            idContrato: BigInt(idContrato),
            idImovel: dados.idImovel,
            competencia,
            valorAluguelBase,
            descricaoAluguel,
            contaDescricao: dados.contaBancaria?.descricao,
            contaBanco: dados.contaBancaria?.banco,
            contaAgencia: dados.contaBancaria?.agencia,
            contaNumero: dados.contaBancaria?.numero,
            contaTipoChavePix: dados.contaBancaria?.tipoChavePix,
            contaChavePix: dados.contaBancaria?.chavePix,
            contaTitular: dados.contaBancaria?.titular,
            contaDocumentoTitular: dados.contaBancaria?.documentoTitular,
            reajusteIndice: dados.reajuste?.indice,
            reajustePercentual: dados.reajuste?.percentual,
            reajusteValorAnterior: dados.reajuste?.valorAnterior,
            totalAPagar,
            locatarioPessoaJuridica: Boolean(dados.locatarioPessoaJuridica),
            valorIrrfRetido,
            geradoPorUsuarioId: usuarioId,
        };

        const memoriaCriada = await this.prisma.$transaction(async (tx) => {
            if (existente) {
                //regerar = true: substitui a versão anterior (o cascade remove os itens antigos)
                await tx.memoriacalculo.delete({ where: { id: existente.id } });
            }

            return tx.memoriacalculo.create({
                data: { ...dadosMemoria, itens: { create: itensFinais } },
                include: { itens: true },
            });
        });

        return this.formatar(memoriaCriada);
    }

    async gerarExcel(id: number): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const memoria = await this.buscarPorId(id);
        const imovel = await this.imoveisService.buscarPorId(memoria.idImovel);
        const endereco = imovel.endereco
            ? `${formatarEnderecoDoImovel(imovel.endereco)} — ${imovel.endereco.bairro}`
            : `Imóvel ${memoria.idImovel}`;

        const buffer = await gerarPlanilhaMemoriaCalculo({ ...memoria, imovelEndereco: endereco });
        const [ano, mes] = memoria.competencia.split('-');
        const nomeArquivo = `Memória Cálculo ${NOMES_MESES[Number(mes) - 1]} ${ano}.xlsx`;

        return { buffer, nomeArquivo };
    }
}
