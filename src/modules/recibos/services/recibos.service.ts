import { Injectable, NotFoundException } from '@nestjs/common';
import { ImoveisService } from '../../imoveis/services/imoveis.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { calcularRepasse } from '../calculo/calcular-repasse';
import { gerarPdfReciboAluguel, DadosPdfRecibo } from '../pdf/gerar-pdf';

export interface PessoaExibicao {
    nome: string;
    documento?: string | null;
}

//Dados de exibição que o FRONT já resolve (nome/documento de locador, locatário e administradora vêm
//de outros microsserviços) — mesma decisão já tomada na Memória de Cálculo e no Informe de Rendimentos:
//o backend só confia nesses campos para exibição/impressão, nunca para decidir valores.
export interface DadosExibicaoRecibo {
    locador: PessoaExibicao;
    locatario?: PessoaExibicao | null;
    administradora?: PessoaExibicao | null;
}

@Injectable()
export class RecibosService {
    constructor(
        private readonly imoveisService: ImoveisService,
        private readonly contratosService: ContratosService,
        private readonly despesasService: DespesasService,
    ) {}

    //Este recibo é endereçado ao LOCADOR: comprova que o corretor recebeu o aluguel do locatário e está
    //repassando o valor líquido (descontada a comissão) a ESTE locador especificamente. Em posse
    //partilhada, cada locador vê só a sua fatia — nunca o total do imóvel.
    async montarRecibo(idImovel: number, idLocador: number, competencia: Date) {
        const imovel = await this.imoveisService.buscarPorId(idImovel);
        const idLocadorStr = String(idLocador);

        const proprietario = (imovel.propriedadeimovel ?? []).find((p: any) => String(p.idLocador) === idLocadorStr);
        if (!proprietario) {
            throw new NotFoundException(`O locador ${idLocador} não é proprietário do imóvel ${idImovel}.`);
        }

        //Mesma simplificação já assumida no Informe de Rendimentos: usa o contrato ATIVO do imóvel —
        //um histórico de troca de contrato no meio do caminho não é resolvido aqui.
        const contratos = await this.contratosService.listarTodos({ idImovel });
        const contratoAtivo = contratos.find((c: any) => c.status === 'ATIVO');
        if (!contratoAtivo) {
            throw new NotFoundException(`Este imóvel não tem um contrato de locação ATIVO. Não é possível gerar o recibo.`);
        }

        const anoMesAlvo = competencia.toISOString().slice(0, 7);
        const despesas = await this.despesasService.listarDespesas(Number(contratoAtivo.id));
        const despesaAluguel = despesas.find(
            (d: any) => d.tipo === 'ALUGUEL' && new Date(d.dataVencimento).toISOString().slice(0, 7) === anoMesAlvo,
        );

        const repasse = calcularRepasse({
            valorAluguel: despesaAluguel ? Number(despesaAluguel.valor) : 0,
            aluguelPago: despesaAluguel?.status === 'PAGA',
            percentualParticipacao: Number(proprietario.percentualParticipacao),
            comissaoFracao: Number(contratoAtivo.comissao),
        });

        //"dataRepasse" ainda não é um dado real do sistema (ver docs/recibo-de-aluguel.md, seção
        //"Preparado para o futuro") — por ora usa a mesma data do pagamento do aluguel pelo locatário.
        const dataPagamento = despesaAluguel?.dataPagamento ? new Date(despesaAluguel.dataPagamento).toISOString().slice(0, 10) : null;

        return {
            idImovel,
            idLocador,
            competencia: competencia.toISOString().slice(0, 10),
            imovel: {
                endereco: imovel.endereco ? `${imovel.endereco.rua}, ${imovel.endereco.numero ?? 'S/N'}` : `Imóvel ${idImovel}`,
            },
            contrato: { id: contratoAtivo.id, idLocatario: contratoAtivo.idLocatario },
            repasse,
            dataPagamento,
            //Campos reservados para quando o livro-razão por locador existir (ver docs/recibo-de-aluguel.md)
            saldoAnterior: null,
            saldoDisponivel: null,
        };
    }

    async gerarPdf(idImovel: number, idLocador: number, competencia: Date, exibicao: DadosExibicaoRecibo): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const recibo = await this.montarRecibo(idImovel, idLocador, competencia);

        const dadosPdf: DadosPdfRecibo = {
            idImovel,
            idLocador,
            competencia: recibo.competencia,
            locador: exibicao.locador,
            locatario: exibicao.locatario ?? null,
            administradora: exibicao.administradora ?? null,
            imovel: recibo.imovel,
            repasse: recibo.repasse,
            dataPagamento: recibo.dataPagamento,
            dataRepasse: recibo.dataPagamento, // mesma data por ora — ver docs/recibo-de-aluguel.md
            saldoAnterior: recibo.saldoAnterior,
            saldoDisponivel: recibo.saldoDisponivel,
        };

        const buffer = await gerarPdfReciboAluguel(dadosPdf);
        const mesAno = competencia.toISOString().slice(0, 7);
        const nomeArquivo = `Recibo de Aluguel ${mesAno} - ${exibicao.locador.nome}.pdf`;

        return { buffer, nomeArquivo };
    }
}
