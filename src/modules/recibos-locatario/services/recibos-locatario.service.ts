import { Injectable, NotFoundException } from '@nestjs/common';
import { ImoveisService } from '../../imoveis/services/imoveis.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { calcularQuitacao } from '../calculo/calcular-quitacao';
import { gerarPdfReciboAluguelLocatario, DadosPdfReciboLocatario } from '../pdf/gerar-pdf';

export interface PessoaExibicao {
    nome: string;
    documento?: string | null;
}

//Dados de exibição que o FRONT já resolve (nome/documento do locatário vêm de
//api-microservico-locatario) — mesma decisão já tomada no recibo do locador: o backend só confia
//nesse campo para exibição/impressão, nunca para decidir valores.
export interface DadosExibicaoReciboLocatario {
    locatario: PessoaExibicao;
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
            (d: any) => d.tipo === 'ALUGUEL' && new Date(d.dataVencimento).toISOString().slice(0, 7) === anoMesAlvo,
        );

        //Diferente do recibo do locador: o locatário deve o valor CHEIO do aluguel, nunca uma fatia —
        //a divisão por posse partilhada é um assunto entre os locadores, não afeta a dívida dele.
        const quitacao = calcularQuitacao({
            valorAluguel: despesaAluguel ? Number(despesaAluguel.valor) : 0,
            aluguelPago: despesaAluguel?.status === 'PAGA',
        });

        const dataPagamento = despesaAluguel?.dataPagamento ? new Date(despesaAluguel.dataPagamento).toISOString().slice(0, 10) : null;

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
        };
    }

    async gerarPdf(idImovel: number, idLocatario: number, competencia: Date, exibicao: DadosExibicaoReciboLocatario): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const recibo = await this.montarRecibo(idImovel, idLocatario, competencia);

        const dadosPdf: DadosPdfReciboLocatario = {
            idImovel,
            idLocatario,
            competencia: recibo.competencia,
            locatario: exibicao.locatario,
            imovel: recibo.imovel,
            quitacao: recibo.quitacao,
            dataPagamento: recibo.dataPagamento,
        };

        const buffer = await gerarPdfReciboAluguelLocatario(dadosPdf);
        const mesAno = competencia.toISOString().slice(0, 7);
        const nomeArquivo = `Recibo de Aluguel ${mesAno} - ${exibicao.locatario.nome}.pdf`;

        return { buffer, nomeArquivo };
    }
}
