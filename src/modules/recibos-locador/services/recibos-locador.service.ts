import { Injectable, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { ImoveisService } from '../../imoveis/services/imoveis.service';
import { ContratosService } from '../../contratos/services/contratos.service';
import { DespesasService } from '../../despesas/services/despesas.service';
import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';
import { calcularRepasse } from '../calculo/calcular-repasse';
import { gerarPdfReciboAluguelLocador, DadosPdfReciboLocador } from '../pdf/gerar-pdf';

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

//Recibo de Aluguel endereçado ao LOCADOR — comprova o repasse líquido feito a ele (aluguel recebido do
//locatário, menos a comissão retida). Ver RecibosLocatarioService para o recibo endereçado ao
//locatário (que comprova o pagamento dele, sem rateio nem comissão).
@Injectable()
export class RecibosLocadorService {
    //Lido direto de process.env (igual ao PrismaService deste serviço) — este projeto não registra
    //o ConfigModule globalmente, então ConfigService não está disponível para injeção aqui.
    private readonly baseUrlRepasses = process.env.REPASSES_MICROSERVICE_URL || 'http://localhost:3005';

    constructor(
        private readonly imoveisService: ImoveisService,
        private readonly contratosService: ContratosService,
        private readonly despesasService: DespesasService,
        private readonly httpService: HttpService,
    ) {}

    //Consulta a API de Repasses (microsserviço próprio, api-repasses) por um registro já feito para
    //este locador/imóvel/mês — "authorization" é o MESMO token do pedido original, repassado adiante
    //(todos os serviços compartilham o JWT_SECRET). Sem registro, sem token, ou se a API estiver fora
    //do ar, devolve null — nunca lança erro: o recibo é gerado assim mesmo (cai no fallback de
    //dataPagamento), mesma filosofia de "nunca bloquear a geração" de todo o resto do sistema.
    private async buscarDataRepasse(idLocador: number, idImovel: number, competencia: string, authorization?: string): Promise<string | null> {
        if (!authorization) return null;

        try {
            const resposta = await firstValueFrom(
                this.httpService.get(`${this.baseUrlRepasses}/repasses/buscar`, {
                    headers: { Authorization: authorization },
                    params: { idLocador, idImovel, competencia },
                }),
            );
            return resposta.data?.dataRepasse ?? null;
        } catch {
            return null;
        }
    }

    //Este recibo é endereçado ao LOCADOR: comprova que o corretor recebeu o aluguel do locatário e está
    //repassando o valor líquido (descontada a comissão) a ESTE locador especificamente. Em posse
    //partilhada, cada locador vê só a sua fatia — nunca o total do imóvel.
    async montarRecibo(idImovel: number, idLocador: number, competencia: Date, authorization?: string) {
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
            (d: any) => d.tipo === 'ALUGUEL' && mesDeCompetencia(d) === anoMesAlvo,
        );

        const repasse = calcularRepasse({
            valorAluguel: despesaAluguel ? Number(despesaAluguel.valor) : 0,
            aluguelPago: despesaAluguel?.status === 'PAGA',
            percentualParticipacao: Number(proprietario.percentualParticipacao),
            comissaoFracao: Number(contratoAtivo.comissao),
        });

        const dataPagamento = despesaAluguel?.dataPagamento ? new Date(despesaAluguel.dataPagamento).toISOString().slice(0, 10) : null;
        const competenciaIso = competencia.toISOString().slice(0, 10);
        const dataRepasse = repasse.pendente ? null : await this.buscarDataRepasse(idLocador, idImovel, competenciaIso, authorization);

        return {
            idImovel,
            idLocador,
            competencia: competenciaIso,
            imovel: {
                endereco: imovel.endereco ? `${imovel.endereco.rua}, ${imovel.endereco.numero ?? 'S/N'}` : `Imóvel ${idImovel}`,
            },
            contrato: { id: contratoAtivo.id, idLocatario: contratoAtivo.idLocatario },
            repasse,
            dataPagamento,
            dataRepasse,
        };
    }

    async gerarPdf(idImovel: number, idLocador: number, competencia: Date, exibicao: DadosExibicaoRecibo, authorization?: string): Promise<{ buffer: Buffer; nomeArquivo: string }> {
        const recibo = await this.montarRecibo(idImovel, idLocador, competencia, authorization);

        const dadosPdf: DadosPdfReciboLocador = {
            idImovel,
            idLocador,
            competencia: recibo.competencia,
            locador: exibicao.locador,
            locatario: exibicao.locatario ?? null,
            administradora: exibicao.administradora ?? null,
            imovel: recibo.imovel,
            repasse: recibo.repasse,
            dataPagamento: recibo.dataPagamento,
            dataRepasse: recibo.dataRepasse,
        };

        const buffer = await gerarPdfReciboAluguelLocador(dadosPdf);
        const mesAno = competencia.toISOString().slice(0, 7);
        const nomeArquivo = `Recibo de Aluguel ${mesAno} - ${exibicao.locador.nome}.pdf`;

        return { buffer, nomeArquivo };
    }
}
