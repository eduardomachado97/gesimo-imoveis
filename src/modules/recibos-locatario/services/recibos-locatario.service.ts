import { Injectable, NotFoundException } from '@nestjs/common';
import { ImoveisService } from '../../imoveis/services/imoveis.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';
import { calcularQuitacao } from '../calculo/calcular-quitacao';
import { gerarPdfReciboAluguelLocatario, DadosPdfReciboLocatario } from '../pdf/gerar-pdf';

export interface PessoaExibicao {
    nome: string;
    documento?: string | null;
}

//Locador exibido no recibo precisa do idLocador para ser casado com o percentual de posse real
//(este sim, vindo do banco — ver montarRecibo) — nome/documento continuam vindo do FRONT, só para exibição.
export interface LocadorExibicao extends PessoaExibicao {
    idLocador: number;
}

//Dados de exibição que o FRONT já resolve (nome/documento do locatário vêm de
//api-microservico-locatario, dos locadores vêm de api-locador) — mesma decisão já tomada no recibo do
//locador: o backend só confia nesses campos para exibição/impressão, nunca para decidir valores.
export interface DadosExibicaoReciboLocatario {
    locatario: PessoaExibicao;
    locadores?: LocadorExibicao[];
}

//Recibo de Aluguel endereçado ao LOCATÁRIO — comprova que ele quitou o aluguel do mês com a
//imobiliária. Ver RecibosLocadorService para o recibo endereçado ao locador (repasse líquido, com
//rateio por posse partilhada e comissão retida) — os dois nunca compartilham cálculo, só o leiaute
//visual (recibos-comum/pdf).
@Injectable()
export class RecibosLocatarioService {
    constructor(
        private readonly imoveisService: ImoveisService,
        private readonly contratosService: ContratosService,
        private readonly despesasService: DespesasService,
    ) {}

    //Mesma simplificação já assumida no recibo do locador e no Informe de Rendimentos: usa o contrato
    //ATIVO do imóvel — um histórico de troca de contrato no meio do caminho não é resolvido aqui.
    async montarRecibo(idImovel: number, idLocatario: number, competencia: Date) {
        const imovel = await this.imoveisService.buscarPorId(idImovel);

        const contratos = await this.contratosService.listarTodos({ idImovel });
        const contratoAtivo = contratos.find((c: any) => c.status === 'ATIVO');
        if (!contratoAtivo) {
            throw new NotFoundException(`Este imóvel não tem um contrato de locação ATIVO. Não é possível gerar o recibo.`);
        }
        if (String(contratoAtivo.idLocatario) !== String(idLocatario)) {
            throw new NotFoundException(`O locatário ${idLocatario} não é o locatário atual do imóvel ${idImovel}.`);
        }

        const anoMesAlvo = competencia.toISOString().slice(0, 7);
        const despesas = await this.despesasService.listarDespesas(Number(contratoAtivo.id));
        const despesaAluguel = despesas.find(
            (d: any) => d.tipo === 'ALUGUEL' && mesDeCompetencia(d) === anoMesAlvo,
        );

        //Diferente do recibo do locador: o locatário deve o valor CHEIO do aluguel, nunca uma fatia —
        //a divisão por posse partilhada é um assunto entre os locadores, não afeta a dívida dele.
        const quitacao = calcularQuitacao({
            valorAluguel: despesaAluguel ? Number(despesaAluguel.valor) : 0,
            aluguelPago: despesaAluguel?.status === 'PAGA',
        });

        const dataPagamento = despesaAluguel?.dataPagamento ? new Date(despesaAluguel.dataPagamento).toISOString().slice(0, 10) : null;

        //Proprietário(s) reais do imóvel (idLocador + percentual, vindos do banco) — o nome/documento
        //de cada um só chega depois, via "exibicao.locadores" (gerarPdf), resolvido pelo FRONT.
        const proprietarios = (imovel.propriedadeimovel ?? []).map((p: any) => ({
            idLocador: Number(p.idLocador),
            percentualParticipacao: Number(p.percentualParticipacao),
        }));

        return {
            idImovel,
            idLocatario,
            competencia: competencia.toISOString().slice(0, 10),
            imovel: {
                endereco: imovel.endereco ? `${imovel.endereco.rua}, ${imovel.endereco.numero ?? 'S/N'}` : `Imóvel ${idImovel}`,
            },
            contrato: { id: contratoAtivo.id },
            quitacao,
            dataPagamento,
            proprietarios,
        };
    }

    async gerarPdf(idImovel: number, idLocatario: number, competencia: Date, exibicao: DadosExibicaoReciboLocatario): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const recibo = await this.montarRecibo(idImovel, idLocatario, competencia);

        //Casa cada proprietário real (idLocador + percentual) com o nome/documento resolvido pelo
        //front; um locador sem exibição correspondente ainda aparece no recibo (identificado por ID) —
        //nunca omite um proprietário por falta desse dado cosmético.
        const locadoresPdf = recibo.proprietarios.map((proprietario) => {
            const exibicaoLocador = exibicao.locadores?.find((l) => l.idLocador === proprietario.idLocador);
            return {
                nome: exibicaoLocador?.nome || `Locador #${proprietario.idLocador}`,
                documento: exibicaoLocador?.documento ?? null,
                percentualParticipacao: proprietario.percentualParticipacao,
            };
        });

        const dadosPdf: DadosPdfReciboLocatario = {
            idImovel,
            idLocatario,
            competencia: recibo.competencia,
            locatario: exibicao.locatario,
            imovel: recibo.imovel,
            quitacao: recibo.quitacao,
            dataPagamento: recibo.dataPagamento,
            locadores: locadoresPdf,
        };

        const buffer = await gerarPdfReciboAluguelLocatario(dadosPdf);
        const mesAno = competencia.toISOString().slice(0, 7);
        const nomeArquivo = `Recibo de Aluguel ${mesAno} - ${exibicao.locatario.nome}.pdf`;

        return { buffer, nomeArquivo };
    }
}
