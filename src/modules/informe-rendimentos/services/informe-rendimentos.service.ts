import { Injectable } from '@nestjs/common';
import { ImoveisService } from '../../imoveis/services/imoveis.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { MemoriaCalculoService } from '../../memoria-calculo/services/memoria-calculo.service';
import { IrrfService } from '../../irrf/services/irrf.service';
import { TipoPessoaIrrf } from '../../irrf/dto/criar-tabela-irrf.dto';
import { montarRateio } from '../../memoria-calculo/calculo/montar-rateio';
import { montarLinhasAnuais, encontrarContratoMaisRecente, ItemMemoriaParaInforme } from '../calculo/montar-linhas-anuais';
import { lerDataIso } from '../../irrf/calculo/datas';
import { gerarPdfInformeRendimentos, DadosPdfInforme } from '../pdf/gerar-pdf';

export interface PessoaExibicao {
    nome: string;
    documento?: string | null;
}

//Dados de exibição que o front já resolve (nome/documento de locador, locatário e administradora vêm
//de outros microsserviços — api-locador e api-microservico-locatario — e este serviço não os chama
//diretamente, mesma decisão já tomada na Memória de Cálculo: o front resolve, o backend só confia
//nesses campos para exibição/impressão, nunca para decidir valores).
export interface DadosExibicaoInforme {
    locador: PessoaExibicao;
    locatario?: PessoaExibicao | null;
    administradora?: PessoaExibicao | null;
}

@Injectable()
export class InformeRendimentosService {
    constructor(
        private readonly imoveisService: ImoveisService,
        private readonly contratosService: ContratosService,
        private readonly despesasService: DespesasService,
        private readonly memoriaCalculoService: MemoriaCalculoService,
        private readonly irrfService: IrrfService,
    ) {}

    //Monta o informe anual (todos os meses, mesmo os sem despesa confirmada) de UM locador, em UM
    //imóvel, para UM ano-calendário. Não soma dados "inventados": um mês sem o aluguel confirmado como
    //recebido (ver abaixo) aparece com os valores zerados.
    async montarInforme(idImovel: number, idLocador: number, ano: number) {
        const imovel = await this.imoveisService.buscarPorId(idImovel);
        const memorias = await this.memoriaCalculoService.listarPorImovel(idImovel);

        const idLocadorStr = String(idLocador);

        //A Memória de Cálculo é só um documento INFORMATIVO (a cobrança enviada ao locatário) — ela NÃO
        //decide se o mês entra no informe (decisão do usuário, 12/10/2026). Quando existe uma memória
        //para o mês confirmado como pago (ver abaixo), seus valores são reaproveitados por já trazerem o
        //rateio entre locadores, descontos/reembolsos e o IRRF calculados; por isso ainda é indexada aqui.
        const itensMemoriaDoAno: ItemMemoriaParaInforme[] = [];
        const itemMemoriaPorContratoMes = new Map<string, ItemMemoriaParaInforme>();

        for (const memoria of memorias) {
            if (!memoria.competencia.startsWith(`${ano}-`)) continue;

            const item = memoria.itens.find((i: any) => i.idLocador === idLocadorStr);
            if (!item) continue; //este locador não participou desta memória específica

            const itemFormatado: ItemMemoriaParaInforme = {
                idContrato: memoria.idContrato,
                competencia: memoria.competencia,
                valorAluguel: item.valorAluguel,
                baseCalculoIrrf: item.baseCalculoIrrf,
                valorIrrf: item.valorIrrf,
            };
            itensMemoriaDoAno.push(itemFormatado);
            itemMemoriaPorContratoMes.set(`${memoria.idContrato}|${memoria.competencia.slice(0, 7)}`, itemFormatado);
        }

        //O FATOR DECISIVO para um mês entrar no informe é a despesa tipo ALUGUEL, do mesmo contrato e
        //mês, estar com status PAGA (decisão do usuário, 12/10/2026 — o comprovante não é exigido, só a
        //baixa do status) — independente de existir ou não uma Memória de Cálculo gerada para esse mês.
        const despesasDoImovel = await this.despesasService.listarPorImovel(idImovel);
        const despesasAluguelPagasDoAno = despesasDoImovel
            .filter((d: any) => d.tipo === 'ALUGUEL' && d.status === 'PAGA')
            .map((d: any) => ({
                idContratoLocacao: String(d.idContratoLocacao),
                anoMes: new Date(d.dataVencimento).toISOString().slice(0, 7),
                valor: Number(d.valor),
            }))
            .filter((d) => d.anoMes.startsWith(`${ano}-`));

        //% de participação deste locador neste imóvel (posse partilhada) — só é usado no mês confirmado
        //SEM memória, para ratear o valor da despesa (que é o aluguel cheio, sem distinguir locadores).
        const percentualParticipacao = (imovel.propriedadeimovel ?? []).find(
            (p: any) => String(p.idLocador) === idLocadorStr,
        )?.percentualParticipacao;

        const itensConfirmados: ItemMemoriaParaInforme[] = [];
        const mesesJaProcessados = new Set<string>();

        for (const despesa of despesasAluguelPagasDoAno) {
            const chave = `${despesa.idContratoLocacao}|${despesa.anoMes}`;
            if (mesesJaProcessados.has(chave)) continue; //2 despesas ALUGUEL pagas no mesmo mês/contrato: usa só a 1ª
            mesesJaProcessados.add(chave);

            const itemMemoria = itemMemoriaPorContratoMes.get(chave);
            if (itemMemoria) {
                itensConfirmados.push(itemMemoria);
                continue;
            }

            if (percentualParticipacao === undefined) continue; //este locador não é proprietário deste imóvel

            //Sem Memória para ratear: usa o próprio valor da despesa (aluguel cheio) e calcula o IRRF na
            //hora, com a tabela vigente na competência do mês — reaproveita a mesma função pura de
            //rateio da Memória de Cálculo para não duplicar essa matemática.
            const [rateio] = montarRateio([{ idLocador: idLocadorStr, percentualParticipacao: Number(percentualParticipacao) }], despesa.valor);
            const competenciaDoMes = `${despesa.anoMes}-01`;

            let valorIrrf = 0;
            const dataCompetencia = lerDataIso(competenciaDoMes);
            if (dataCompetencia) {
                try {
                    // O Informe de Rendimentos ainda não distingue locador PF/PJ (fora do escopo desta
                    // etapa, que só adicionou a estrutura PF/PJ na Tabela IR e na Memória de Cálculo) —
                    // por ora assume sempre FISICA, mesmo comportamento de antes desta distinção existir.
                    const resultado = await this.irrfService.calcular({
                        tipoPessoa: TipoPessoaIrrf.FISICA,
                        baseCalculo: rateio.baseCalculoIrrf,
                        dataCompetencia,
                        numeroDependentes: 0,
                    });
                    valorIrrf = resultado.valorIrrf;
                } catch {
                    //Sem tabela IRRF vigente para essa competência: não bloqueia a emissão (mesma decisão
                    //já tomada para a ausência de Memória) — o mês entra com o IRRF zerado.
                }
            }

            itensConfirmados.push({
                idContrato: despesa.idContratoLocacao,
                competencia: competenciaDoMes,
                valorAluguel: rateio.valorAluguel,
                baseCalculoIrrf: rateio.baseCalculoIrrf,
                valorIrrf,
            });
        }

        //Comissão de cada contrato envolvido no ano (normalmente só um; mais de um só se o imóvel
        //trocou de contrato no meio do ano) — cada mês usa a comissão do SEU próprio contrato. Busca
        //pelos contratos de toda Memória OU despesa confirmada do ano: o cabeçalho (Número do Contrato,
        //Fonte Pagadora) precisa identificar o locatário mesmo num ano sem nenhum mês confirmado — isso
        //é cadastro, não depende de o aluguel ter sido recebido.
        const idsContratos = [...new Set([...itensMemoriaDoAno.map((i) => i.idContrato), ...itensConfirmados.map((i) => i.idContrato)])];
        const contratos = await Promise.all(idsContratos.map((id) => this.contratosService.buscarPorId(Number(id))));
        const comissaoPorContrato = new Map(contratos.map((c: any) => [c.id, Number(c.comissao)]));
        const contratoPorId = new Map(contratos.map((c: any) => [c.id, c]));

        const { linhas, totais } = montarLinhasAnuais(itensConfirmados, comissaoPorContrato);
        const idContratoMaisRecente = encontrarContratoMaisRecente([...itensMemoriaDoAno, ...itensConfirmados]);
        const contratoRepresentativo = idContratoMaisRecente ? contratoPorId.get(idContratoMaisRecente) : null;

        return {
            ano,
            idImovel,
            idLocador,
            imovel: {
                endereco: imovel.endereco ? `${imovel.endereco.rua}, ${imovel.endereco.numero ?? 'S/N'}` : `Imóvel ${idImovel}`,
                bairro: imovel.endereco?.bairro ?? null,
                uf: imovel.endereco?.estado ?? null,
                municipio: imovel.endereco?.cidade ?? null,
                cep: imovel.endereco?.cep ?? null,
                //A Receita classifica o imóvel como Urbano ou Rural; nosso cadastro usa uma classificação
                //mais detalhada (RESIDENCIAL/COMERCIAL/RURAL/INDUSTRIAL) — só RURAL mapeia para "Rural",
                //as demais (todas urbanas por natureza) mapeiam para "Urbano".
                tipo: imovel.classificacao === 'RURAL' ? 'Rural' : 'Urbano',
            },
            contrato: contratoRepresentativo
                ? {
                      id: contratoRepresentativo.id,
                      numero: contratoRepresentativo.id,
                      //dataInicio vem como Date "crua" do Prisma (formatarContrato só trata os BigInt) —
                      //por isso convertida aqui, e não com String(), que daria "Wed Jan 01 2026...".
                      dataInicio: new Date(contratoRepresentativo.dataInicio).toISOString().slice(0, 10),
                      idLocatario: contratoRepresentativo.idLocatario,
                  }
                : null,
            linhas,
            totais,
        };
    }

    async gerarPdf(idImovel: number, idLocador: number, ano: number, exibicao: DadosExibicaoInforme): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const informe = await this.montarInforme(idImovel, idLocador, ano);

        const dadosPdf: DadosPdfInforme = {
            ano,
            locador: exibicao.locador,
            locatario: exibicao.locatario ?? null,
            administradora: exibicao.administradora ?? null,
            imovel: informe.imovel as DadosPdfInforme['imovel'],
            contrato: informe.contrato ? { numero: String(informe.contrato.numero), dataInicio: informe.contrato.dataInicio } : null,
            linhas: informe.linhas,
            totais: informe.totais,
        };

        const buffer = await gerarPdfInformeRendimentos(dadosPdf);
        const nomeArquivo = `Informe de Rendimentos ${ano} - ${exibicao.locador.nome}.pdf`;

        return { buffer, nomeArquivo };
    }
}
