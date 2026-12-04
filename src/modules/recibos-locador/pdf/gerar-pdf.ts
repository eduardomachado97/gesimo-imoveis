import PDFDocument from 'pdfkit';
import { desenharCabecalho, desenharCaixaIdentificacao, desenharRodape, iniciarTabelaHistorico, mesAnoCurto } from '../../recibos-comum/pdf/pdf-comum';

//Engenharia reversa de um "Demonstrativo de Recebimentos e Pagamentos" real (modelo fornecido pelo
//usuário, de outra imobiliária) — ENDEREÇADO AO LOCADOR. O cabeçalho, a caixa de identificação e o
//rodapé são as mesmas primitivas de recibos-comum/pdf usadas pelo recibo do locatário — só o conteúdo
//da tabela HISTÓRICO (este arquivo) muda entre os dois.
export interface PessoaReciboPdf {
    nome: string;
    documento?: string | null;
}

export interface RepasseReciboPdf {
    valorBruto: number;
    valorComissao: number;
    valorLiquido: number;
    pendente: boolean;
}

export interface DadosPdfReciboLocador {
    idImovel: number;
    idLocador: number;
    competencia: string; // "AAAA-MM-DD"
    locador: PessoaReciboPdf;
    locatario: PessoaReciboPdf | null;
    administradora?: PessoaReciboPdf | null;
    imovel: { endereco: string };
    repasse: RepasseReciboPdf & { incluirAluguel?: boolean; incluirComissao?: boolean };
    //Despesas escolhidas, que abatem do repasse (valores positivos)
    itens?: { descricao: string; valor: number; dataPagamento: string | null }[];
    dataPagamento: string | null; // "AAAA-MM-DD" ou null se ainda pendente
    //Data em que o repasse foi de fato feito ao locador, vinda da API de Repasses (microsservico
    //api-repasses) — null quando o repasse ainda não foi registrado lá; nesse caso a linha "PAGO /
    //CREDITADO" cai de volta para dataPagamento (ver RecibosLocadorService.montarRecibo).
    dataRepasse?: string | null;
}

export async function gerarPdfReciboAluguelLocador(dados: DadosPdfReciboLocador): Promise<Buffer> {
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

function desenharHistorico(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, dados: DadosPdfReciboLocador): number {
    const tabela = iniciarTabelaHistorico(doc, x0, y, largura);

    //Bloco 1: o imóvel e quem o ocupa — Recebimentos (aluguel do locatário) e Pagamentos (comissão retida)
    tabela.linhaTexto(`(${dados.idImovel}) ${dados.imovel.endereco}`, { negrito: true });
    if (dados.locatario) tabela.linhaTexto(dados.locatario.nome, { negrito: true, recuo: 18 });

    const itens = dados.itens ?? [];

    tabela.linhaTexto('Recebimentos', { recuo: 12 });
    if (dados.repasse.incluirAluguel ?? true) {
        tabela.linhaLancamento(
            dados.dataPagamento,
            `ALUGUEL   ${mesAnoCurto(dados.competencia)}`,
            dados.repasse.pendente ? null : dados.repasse.valorBruto,
            'recebimentos',
        );
    }

    tabela.linhaTexto('Pagamentos', { recuo: 12 });
    if (dados.repasse.incluirComissao ?? true) {
        tabela.linhaLancamento(
            dados.dataPagamento,
            `N/COMISSÃO   ${mesAnoCurto(dados.competencia)}`,
            dados.repasse.pendente ? null : dados.repasse.valorComissao,
            'pagamentos',
        );
    }
    for (const despesa of itens) {
        tabela.linhaLancamento(despesa.dataPagamento, despesa.descricao.toLocaleUpperCase('pt-BR'), despesa.valor, 'pagamentos');
    }

    tabela.espacar();

    //Bloco 2: o locador — Pagamentos (valor líquido efetivamente repassado a ele)
    tabela.linhaTexto(`(${dados.idLocador}) ${dados.locador.nome}`, { negrito: true });
    tabela.linhaTexto('Pagamentos', { recuo: 12 });
    tabela.linhaLancamento(
        dados.dataRepasse ?? dados.dataPagamento,
        'PAGO / CREDITADO',
        dados.repasse.pendente ? null : dados.repasse.valorLiquido,
        'pagamentos',
    );

    if (dados.repasse.pendente) {
        tabela.linhaAviso('O aluguel deste mês ainda não foi confirmado como pago — nenhum valor foi retido ou repassado.');
    }

    return tabela.finalizar();
}
