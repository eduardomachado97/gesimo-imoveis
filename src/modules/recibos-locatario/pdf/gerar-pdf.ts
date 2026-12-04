import PDFDocument from 'pdfkit';
import { desenharCabecalho, desenharCaixaIdentificacao, desenharListaLocadores, desenharRodape, iniciarTabelaHistorico, mesAnoCurto, LocadorReciboPdf } from '../../recibos-comum/pdf/pdf-comum';

//Mesmo leiaute visual do recibo do locador (cabeçalho, caixa de identificação, tabela HISTÓRICO,
//rodapé — todos de recibos-comum/pdf), mas ENDEREÇADO AO LOCATÁRIO: comprova que ele quitou o aluguel
//do mês com a imobiliária. Sem rateio por posse partilhada (o locatário deve o valor cheio) e sem
//comissão (assunto interno entre corretor e locador, não pertence a este recibo).
export interface PessoaReciboPdf {
    nome: string;
    documento?: string | null;
}

export interface QuitacaoReciboPdf {
    valorPago: number;
    pendente: boolean;
}

export interface DadosPdfReciboLocatario {
    idImovel: number;
    idLocatario: number;
    competencia: string; // "AAAA-MM-DD"
    locatario: PessoaReciboPdf;
    imovel: { endereco: string };
    quitacao: QuitacaoReciboPdf;
    dataPagamento: string | null; // "AAAA-MM-DD" ou null se ainda pendente
    //Demais despesas PAGAS do mês (condomínio, fundo de reserva...), uma linha cada; valor negativo = desconto
    outrosPagamentos: { descricao: string; dataPagamento: string | null; valor: number }[];
    //Proprietário(s) do imóvel alugado — exibidos no recibo só para transparência de quem é o dono do
    //imóvel; não entram em nenhum cálculo deste recibo (o locatário deve o valor cheio, sem rateio).
    locadores: LocadorReciboPdf[];
}

export async function gerarPdfReciboAluguelLocatario(dados: DadosPdfReciboLocatario): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margin: 40 });
        const pedacos: Buffer[] = [];
        doc.on('data', (pedaco) => pedacos.push(pedaco));
        doc.on('end', () => resolve(Buffer.concat(pedacos)));
        doc.on('error', reject);

        const larguraUtil = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const x0 = doc.page.margins.left;

        desenharCabecalho(doc, x0, larguraUtil, ['RECIBO', 'ALUGUEL']);
        let y = 140;

        y = desenharCaixaIdentificacao(doc, x0, y, larguraUtil, {
            codigo: `#${dados.idLocatario}`,
            cliente: dados.locatario.nome,
            competencia: dados.competencia,
        });
        y = desenharListaLocadores(doc, x0, y + 10, larguraUtil, dados.locadores);
        y = desenharHistorico(doc, x0, y, larguraUtil, dados);
        desenharRodape(doc, x0, doc.page.height - 60, larguraUtil);

        doc.end();
    });
}

function desenharHistorico(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, dados: DadosPdfReciboLocatario): number {
    const tabela = iniciarTabelaHistorico(doc, x0, y, largura);

    //Um único bloco: o imóvel alugado, o pagamento do aluguel do mês e as demais despesas pagas no mês. Sem bloco de comissão/repasse —
    //isso é assunto entre o corretor e o locador, não pertence ao recibo do locatário.
    tabela.linhaTexto(`(${dados.idImovel}) ${dados.imovel.endereco}`, { negrito: true });

    tabela.linhaTexto('Pagamentos', { recuo: 12 });
    tabela.linhaLancamento(
        dados.dataPagamento,
        `ALUGUEL   ${mesAnoCurto(dados.competencia)}`,
        dados.quitacao.pendente ? null : dados.quitacao.valorPago,
        'pagamentos',
    );

    for (const pagamento of dados.outrosPagamentos) {
        tabela.linhaLancamento(pagamento.dataPagamento, pagamento.descricao.toLocaleUpperCase('pt-BR'), pagamento.valor, 'pagamentos');
    }

    if (dados.quitacao.pendente) {
        tabela.linhaAviso('O aluguel deste mês ainda não foi confirmado como pago — nenhum valor foi quitado.');
    }

    return tabela.finalizar();
}
