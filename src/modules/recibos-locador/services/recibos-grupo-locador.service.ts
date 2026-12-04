import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { DespesasService } from '../../despesas/services/despesas.service';
import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';
import { MemoriaGrupoService } from '../../memoria-calculo/services/memoria-grupo.service';
import { calcularRepasse } from '../calculo/calcular-repasse';
import { aplicarSelecao, listarItensDoLocador, selecionarItens, ItemDoLocador, SelecaoDaPrestacao } from '../calculo/itens-do-locador';
import { gerarPdfReciboGrupoLocador, DadosPdfReciboGrupo } from '../pdf/gerar-pdf-grupo';
import { formatarEnderecoDoImovel } from '../../../common/utils/formatar-endereco';
import type { DadosExibicaoRecibo } from './recibos-locador.service';

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

//Prestação de Contas (recibo do locador) de um GRUPO: um documento por locador no mês, somando as lojas. Cada
//contrato do grupo em que o locador é dono entra com a sua própria comissão (a porcentagem do contrato, sobre o
//aluguel dele); o aluguel e a fatia do locador seguem as mesmas regras do recibo por imóvel (calcularRepasse).
//Nunca bloqueia por "aluguel ainda não pago": o contrato pendente aparece como pendente no documento.
@Injectable()
export class RecibosGrupoLocadorService {
    private readonly baseUrlRepasses = process.env.REPASSES_MICROSERVICE_URL || 'http://localhost:3005';

    constructor(
        private readonly memoriaGrupoService: MemoriaGrupoService,
        private readonly despesasService: DespesasService,
        private readonly httpService: HttpService,
    ) {}

    //Consulta o repasse JÁ REGISTRADO para este locador e grupo no mês (api-repasses, um lançamento por locador e mês com
    //o total do grupo). Falha, 404 ou sem token nunca bloqueiam a geração: o documento cai na data de pagamento.
    private async buscarDataRepasse(idLocador: number, idGrupo: number, competencia: string, authorization?: string): Promise<string | null> {
        if (!authorization) return null;

        try {
            const resposta = await firstValueFrom(
                this.httpService.get(`${this.baseUrlRepasses}/repasses/buscar`, {
                    headers: { Authorization: authorization },
                    params: { idLocador, idGrupo, competencia },
                }),
            );
            return resposta.data?.dataRepasse ?? null;
        } catch {
            return null;
        }
    }

    async montarRecibo(idGrupo: number, idLocador: number, competencia: Date, authorization?: string, selecao: SelecaoDaPrestacao = {}) {
        const grupo = await this.memoriaGrupoService.carregarGrupo(idGrupo);
        const { contratos } = await this.memoriaGrupoService.separarContratosAtivos(grupo.imovel);
        const idLocadorStr = String(idLocador);
        const anoMesAlvo = competencia.toISOString().slice(0, 7);
        const competenciaIso = competencia.toISOString().slice(0, 10);

        const blocos: {
            idContrato: string;
            nomeContrato: string | null;
            idLocatario: string;
            imoveis: { idImovel: number; endereco: string }[];
            repasseDoAluguel: ReturnType<typeof calcularRepasse>;
            aluguelLancado: ReturnType<typeof calcularRepasse>;
            itensDisponiveis: ItemDoLocador[];
            dataPagamento: string | null;
            idImovelPrincipal: number;
        }[] = [];

        for (const { contrato, imoveis } of contratos) {
            const proprietario = this.memoriaGrupoService.proprietariosDoBloco(imoveis).find((p) => p.idLocador === idLocadorStr);

            //Contrato de lojas que não são deste locador não entra no recibo dele
            if (!proprietario) continue;

            const despesas = await this.despesasService.listarDespesas(Number(contrato.id));
            const despesaAluguel = despesas.find((d: any) => d.tipo === 'ALUGUEL' && mesDeCompetencia(d) === anoMesAlvo);

            blocos.push({
                idContrato: contrato.id.toString(),
                nomeContrato: contrato.nome,
                idLocatario: contrato.idLocatario.toString(),
                imoveis: imoveis.map((imovel) => ({ idImovel: imovel.id, endereco: formatarEnderecoDoImovel(imovel.endereco) })),
                itensDisponiveis: listarItensDoLocador(despesas as any[], idLocadorStr, proprietario.percentualParticipacao, anoMesAlvo),
                aluguelLancado: calcularRepasse({
                    valorAluguel: despesaAluguel ? Number(despesaAluguel.valor) : 0,
                    aluguelPago: true,
                    percentualParticipacao: proprietario.percentualParticipacao,
                    comissaoFracao: Number(contrato.comissao),
                }),
                repasseDoAluguel: calcularRepasse({
                    valorAluguel: despesaAluguel ? Number(despesaAluguel.valor) : 0,
                    aluguelPago: despesaAluguel?.status === 'PAGA',
                    percentualParticipacao: proprietario.percentualParticipacao,
                    comissaoFracao: Number(contrato.comissao),
                }),
                dataPagamento: despesaAluguel?.dataPagamento ? new Date(despesaAluguel.dataPagamento).toISOString().slice(0, 10) : null,
                idImovelPrincipal: contrato.idImovel,
            });
        }

        if (blocos.length === 0) {
            throw new NotFoundException(`O locador ${idLocador} não é proprietário de nenhum imóvel com contrato ativo neste grupo.`);
        }

        //A escolha do usuário vale para o documento inteiro: cada contrato fica com os itens escolhidos que são dele
        const itensDisponiveis = blocos.flatMap((bloco) => bloco.itensDisponiveis);
        let escolhidos: Set<string>;
        try {
            escolhidos = new Set(selecionarItens(itensDisponiveis, selecao.idsDespesas).map((item) => item.idDespesa));
        } catch (erro: any) {
            throw new BadRequestException(erro.message);
        }

        const blocosComSelecao = blocos.map(({ repasseDoAluguel, aluguelLancado, itensDisponiveis: disponiveis, ...bloco }) => {
            const itens = disponiveis.filter((item) => escolhidos.has(item.idDespesa));
            return {
                ...bloco,
                itens,
                itensDisponiveis: disponiveis,
                aluguel: { valorBruto: aluguelLancado.valorBruto, valorComissao: aluguelLancado.valorComissao, pendente: repasseDoAluguel.pendente },
                repasse: aplicarSelecao(repasseDoAluguel, itens, selecao),
            };
        });

        const somar = (valor: (bloco: (typeof blocosComSelecao)[number]) => number) => arredondar(blocosComSelecao.reduce((soma, bloco) => soma + valor(bloco), 0));
        const total = {
            valorBruto: somar((bloco) => bloco.repasse.valorBruto),
            valorComissao: somar((bloco) => bloco.repasse.valorComissao),
            valorDespesas: somar((bloco) => bloco.repasse.valorDespesas),
            valorLiquido: somar((bloco) => bloco.repasse.valorLiquido),
        };
        const aluguel = {
            valorBruto: somar((bloco) => bloco.aluguel.valorBruto),
            valorComissao: somar((bloco) => bloco.aluguel.valorComissao),
            pendente: blocosComSelecao.every((bloco) => bloco.aluguel.pendente),
        };
        const pendente = blocosComSelecao.every((bloco) => bloco.repasse.pendente);

        //A data vem do repasse do grupo registrado em api-repasses; sem registro, o documento usa a data de pagamento
        const dataRepasse = pendente ? null : await this.buscarDataRepasse(idLocador, idGrupo, competenciaIso, authorization);

        return {
            idGrupo,
            idLocador,
            competencia: competenciaIso,
            grupo: { nome: grupo.nome },
            blocos: blocosComSelecao.map(({ idImovelPrincipal: _ignorado, ...bloco }) => bloco),
            total,
            aluguel,
            itensDisponiveis,
            pendente,
            dataRepasse,
            //Para registrar o repasse do grupo: o imóvel "âncora" é o principal do primeiro contrato (api-repasses
            //guarda o repasse do grupo sob um imóvel, e a chave única impede lançar duas vezes)
            idImovelAncora: blocos[0].idImovelPrincipal,
        };
    }

    async gerarPdf(idGrupo: number, idLocador: number, competencia: Date, exibicao: DadosExibicaoRecibo, authorization?: string, selecao: SelecaoDaPrestacao = {}): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const recibo = await this.montarRecibo(idGrupo, idLocador, competencia, authorization, selecao);

        const dadosPdf: DadosPdfReciboGrupo = {
            idLocador,
            competencia: recibo.competencia,
            nomeGrupo: recibo.grupo.nome,
            locador: exibicao.locador,
            locatario: exibicao.locatario ?? null,
            administradora: exibicao.administradora ?? null,
            blocos: recibo.blocos.map((bloco) => ({
                idContrato: bloco.idContrato,
                imoveis: bloco.imoveis,
                repasse: bloco.repasse,
                itens: bloco.itens,
                dataPagamento: bloco.dataPagamento,
            })),
            total: recibo.total,
            dataRepasse: recibo.dataRepasse,
        };

        const buffer = await gerarPdfReciboGrupoLocador(dadosPdf);
        const mesAno = competencia.toISOString().slice(0, 7);
        const nomeArquivo = `Recibo de Aluguel ${recibo.grupo.nome} ${mesAno} - ${exibicao.locador.nome}.pdf`;

        return { buffer, nomeArquivo };
    }
}
