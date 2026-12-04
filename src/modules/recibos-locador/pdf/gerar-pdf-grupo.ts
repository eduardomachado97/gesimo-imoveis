import PDFDocument from 'pdfkit';
import { desenharCabecalho, desenharCaixaIdentificacao, desenharRodape, iniciarTabelaHistorico, mesAnoCurto } from '../../recibos-comum/pdf/pdf-comum';
import type { PessoaReciboPdf, RepasseReciboPdf } from './gerar-pdf';

//Prestação de Contas (recibo do locador) de um GRUPO de imóveis: um documento por locador no mês, que soma todas as
//lojas do grupo. Mesmo leiaute do recibo por imóvel (primitivas de recibos-comum): um bloco por contrato com o
//aluguel recebido e a comissão retida (cada contrato com a sua porcentagem) e, no fim, o total líquido repassado.
export interface BlocoReciboGrupoPdf {
    //Despesas escolhidas deste contrato, que abatem do repasse (valores positivos)
    itens?: { descricao: string; valor: number; dataPagamento: string | null }[];
    idContrato: string;
    imoveis: { idImovel: number; endereco: string }[];
    repasse: RepasseReciboPdf;
    dataPagamento: string | null;
}

export interface DadosPdfReciboGrupo {
    idLocador: number;
    competencia: string; // "AAAA-MM-DD"
    nomeGrupo: string;
    locador: PessoaReciboPdf;
    locatario: PessoaReciboPdf | null;
    administradora?: PessoaReciboPdf | null;
    blocos: BlocoReciboGrupoPdf[];
    total: { valorBruto: number; valorComissao: number; valorDespesas?: number; valorLiquido: number };
    //Data do repasse registrado em api-repasses; null = ainda não registrado (cai na data de pagamento)
    dataRepasse: string | null;
}

export async function gerarPdfReciboGrupoLocador(dados: DadosPdfReciboGrupo): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margin: 40 });
        const pedacos: Buffer[] = [];
        doc.on('data', (pedaco) => pedacos.push(pedaco));
        doc.on('end', () => resolve(Buffer.concat(pedacos)));
        doc.on('error', reject);

        const larguraUtil = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const x0 = doc.page.margins.left;

        desenharCabecalho(doc, x0, larguraUtil, ['PRESTAÇÃO DE', 'CONTAS']);
        let y = 140;

        y = desenharCaixaIdentificacao(doc, x0, y, larguraUtil, {
            codigo: `#${dados.idLocador}`,
            cliente: dados.locador.nome,
            competencia: dados.competencia,
        });
        y = desenharHistorico(doc, x0, y + 10, larguraUtil, dados);
        desenharRodape(doc, x0, doc.page.height - 60, larguraUtil);

        doc.end();
    });
}

function desenharHistorico(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, dados: DadosPdfReciboGrupo): number {
    const tabela = iniciarTabelaHistorico(doc, x0, y, largura);

    tabela.linhaTexto(dados.nomeGrupo.toUpperCase(), { negrito: true });
    if (dados.locatario) tabela.linhaTexto(dados.locatario.nome, { negrito: true, recuo: 18 });
    tabela.espacar();

    //Um bloco por contrato: o aluguel recebido e a comissão retida DESTE contrato
    for (const bloco of dados.blocos) {
        tabela.linhaTexto(bloco.imoveis.map((imovel) => `(${imovel.idImovel}) ${imovel.endereco}`).join('  /  '), { negrito: true });

        const itens = bloco.itens ?? [];
        const { incluirAluguel = true, incluirComissao = true } = bloco.repasse as { incluirAluguel?: boolean; incluirComissao?: boolean };

        tabela.linhaTexto('Recebimentos', { recuo: 12 });
        if (incluirAluguel) {
            tabela.linhaLancamento(
                bloco.dataPagamento,
                `ALUGUEL   ${mesAnoCurto(dados.competencia)}`,
                bloco.repasse.pendente ? null : bloco.repasse.valorBruto,
                'recebimentos',
            );
        }

        tabela.linhaTexto('Pagamentos', { recuo: 12 });
        if (incluirComissao) {
            tabela.linhaLancamento(
                bloco.dataPagamento,
                `N/COMISSÃO   ${mesAnoCurto(dados.competencia)}`,
                bloco.repasse.pendente ? null : bloco.repasse.valorComissao,
                'pagamentos',
            );
        }
        for (const despesa of itens) {
            tabela.linhaLancamento(despesa.dataPagamento, despesa.descricao.toLocaleUpperCase('pt-BR'), despesa.valor, 'pagamentos');
        }

        if (bloco.repasse.pendente) {
            tabela.linhaAviso('O aluguel deste contrato ainda não foi confirmado como pago — nenhum valor foi retido ou repassado.');
        }

        tabela.espacar();
    }

    //O locador: um único repasse com a soma de todos os contratos do grupo
    tabela.linhaTexto(`(${dados.idLocador}) ${dados.locador.nome}`, { negrito: true });
    tabela.linhaTexto('Pagamentos', { recuo: 12 });
    const dataDoRepasse = dados.dataRepasse ?? dados.blocos.find((bloco) => bloco.dataPagamento)?.dataPagamento ?? null;
    const todosPendentes = dados.blocos.every((bloco) => bloco.repasse.pendente);
    tabela.linhaLancamento(dataDoRepasse, 'PAGO / CREDITADO', todosPendentes ? null : dados.total.valorLiquido, 'pagamentos');

    return tabela.finalizar();
}
